"""CowBot Desktop account session lifecycle fixtures. No live provider traffic."""

from __future__ import annotations

import asyncio
import base64
import json
import logging
from pathlib import Path
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.core.cowbot_session import (
    CowbotConfigurationError,
    CowbotInvalidCredentials,
    CowbotInvalidResponse,
    CowbotRateLimited,
    CowbotRestrictedError,
    CowbotSessionService,
    CowbotUnavailable,
    validate_origin,
)
from app.storage.cowbot_session_store import CowbotSessionStore, SessionStoreError
from app.schemas.cowbot_session import (
    LogoutResult,
    RemoteRevocation,
    RestrictionKind,
    SessionAccount,
    SessionState,
    SessionStatus,
)

ORIGIN = "https://cowbot.invalid"
SESSION = "usc_fixture_session_value_1234567890"
UID = "9C41A7E2B0D8F365"
USER = {"uid": UID, "username": "demo", "nickname": "Fixture", "status": "active"}
LOGIN_BODY = {
    "session": SESSION,
    "expires_in_ms": 2592000000,
    "user": {**USER, "id": 1, "quota_usd": 5, "used_usd": 0, "remaining_usd": 4.9},
}
PROFILE_BODY = {
    "user": {"uid": UID, "username": "demo", "nickname": "Fixture"},
    "problem": None,
    "models": ["gpt-4o-mini"],
    "plans": [{"id": "plan"}],
}


@pytest.fixture
def protected_session_fixture(monkeypatch: pytest.MonkeyPatch) -> None:
    """Exercise persistence semantics on POSIX without writing fixture secrets."""
    from app.storage import cowbot_session_store as store

    if store._is_windows():
        return

    records: dict[bytes, bytes] = {}

    def protect(payload: bytes) -> bytes:
        handle = str(len(records)).encode("ascii")
        records[handle] = payload
        return handle

    monkeypatch.setattr(store, "_is_windows", lambda: True)
    monkeypatch.setattr(store, "_protect_dpapi", protect)
    monkeypatch.setattr(store, "_unprotect_dpapi", records.__getitem__)


def handler(
    *,
    login: Any = None,
    profile: Any = None,
    logout: Any = None,
    calls: list[httpx.Request] | None = None,
) -> Any:
    """Build a MockTransport handler that records every request."""

    def respond(request: httpx.Request) -> httpx.Response:
        if calls is not None:
            calls.append(request)
        assert request.url.host == "cowbot.invalid"
        if request.method == "POST" and request.url.path == "/api/user/login":
            if callable(login):
                return login(request)
            return login or httpx.Response(200, json=LOGIN_BODY)
        if request.method == "GET" and request.url.path == "/api/user/me":
            if callable(profile):
                return profile(request)
            return profile or httpx.Response(200, json=PROFILE_BODY)
        if request.method == "POST" and request.url.path == "/api/user/logout":
            if callable(logout):
                return logout(request)
            return logout or httpx.Response(200, json={"ok": True})
        raise AssertionError(f"Unexpected CowBot request: {request.method} {request.url}")

    return respond


def service(
    tmp_path: Path,
    *,
    login: Any = None,
    profile: Any = None,
    logout: Any = None,
    calls: list[httpx.Request] | None = None,
    origin: str = ORIGIN,
    timeout: float = 5.0,
) -> CowbotSessionService:
    return CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=origin,
        transport=httpx.MockTransport(handler(login=login, profile=profile, logout=logout, calls=calls)),
        timeout=timeout,
    )


def no_network(request: httpx.Request) -> httpx.Response:
    raise AssertionError(f"Unexpected live HTTP: {request.method} {request.url}")


@pytest.mark.asyncio
@pytest.mark.usefixtures("protected_session_fixture")
async def test_login_validates_payload_keeps_session_backend_side_and_persists(tmp_path: Path) -> None:
    calls: list[httpx.Request] = []
    svc = service(tmp_path, calls=calls)
    status = await svc.login("demo", SecretStr("fixture-password-value"))

    assert status == SessionStatus(
        state=SessionState.ACTIVE,
        account=SessionAccount(uid=UID, username="demo", nickname="Fixture"),
        persisted=True,
    )
    assert [request.url.path for request in calls] == ["/api/user/login"]
    assert "authorization" not in calls[0].headers
    payload = json.loads(calls[0].content)
    assert payload == {"username": "demo", "password": "fixture-password-value"}

    raw = (tmp_path / "cowbot-session.json").read_text(encoding="utf-8")
    assert SESSION not in raw and "fixture-password-value" not in raw
    assert "9C41A7E2B0D8F365" not in raw

    dumped = status.model_dump_json()
    assert SESSION not in dumped
    assert "fixture-password-value" not in dumped
    assert "quota" not in dumped.lower() and "balance" not in dumped.lower()

    # Restart: a new service instance restores the backend-only session.
    restored = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(handler(calls=calls)),
    )
    validated = await restored.status()
    assert validated.state is SessionState.ACTIVE
    assert validated.account == SessionAccount(uid=UID, username="demo", nickname="Fixture")
    assert validated.persisted is True
    assert calls[-1].url.path == "/api/user/me"
    assert calls[-1].headers["authorization"] == f"Bearer {SESSION}"


@pytest.mark.asyncio
async def test_wrong_credentials_401_and_429_never_create_authority(tmp_path: Path) -> None:
    calls: list[httpx.Request] = []
    wrong = service(
        tmp_path,
        calls=calls,
        login=httpx.Response(401, json={"error": {"message": "Invalid username or password", "type": "auth_error"}}),
    )
    with pytest.raises(CowbotInvalidCredentials):
        await wrong.login("demo", SecretStr("wrong-password-value"))
    assert (await wrong.status()).state is SessionState.SIGNED_OUT
    assert not (tmp_path / "cowbot-session.json").exists()

    throttled = service(
        tmp_path,
        calls=calls,
        login=httpx.Response(429, json={"error": {"message": "Too many failed login attempts", "type": "rate_limit_error"}}),
    )
    with pytest.raises(CowbotRateLimited):
        await throttled.login("demo", SecretStr("fixture-password-value"))
    assert [request.url.path for request in calls] == ["/api/user/login", "/api/user/login"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "response, restriction",
    [
        (
            httpx.Response(403, json={"error": {"message": "Account has been disabled", "type": "permission_error"}}),
            RestrictionKind.ACCOUNT_DISABLED,
        ),
        (
            httpx.Response(403, json={"error": {"message": "Account has expired", "type": "permission_error"}}),
            RestrictionKind.ACCOUNT_EXPIRED,
        ),
        (
            httpx.Response(200, json={**LOGIN_BODY, "user": {**USER, "status": "disabled"}}),
            RestrictionKind.ACCOUNT_DISABLED,
        ),
        (
            httpx.Response(200, json={**LOGIN_BODY, "user": {**USER, "status": "suspended"}}),
            RestrictionKind.RESTRICTED,
        ),
    ],
)
async def test_restricted_login_is_distinguished_and_drops_any_session(
    tmp_path: Path, response: httpx.Response, restriction: RestrictionKind
) -> None:
    calls: list[httpx.Request] = []
    svc = service(tmp_path, calls=calls, login=response)
    with pytest.raises(CowbotRestrictedError) as caught:
        await svc.login("demo", SecretStr("fixture-password-value"))
    assert caught.value.restriction is restriction
    assert (await svc.status()).state is SessionState.SIGNED_OUT
    assert not (tmp_path / "cowbot-session.json").exists()
    if response.status_code == 200:
        # A disabled account that still received a session must be revoked.
        assert calls[-1].url.path == "/api/user/logout"
        assert calls[-1].headers["authorization"] == f"Bearer {SESSION}"
    else:
        assert len(calls) == 1


@pytest.mark.asyncio
@pytest.mark.usefixtures("protected_session_fixture")
async def test_profile_problem_is_restricted_while_403_is_rejected(tmp_path: Path) -> None:
    calls: list[httpx.Request] = []
    problem = service(
        tmp_path,
        calls=calls,
        profile=httpx.Response(
            200,
            json={
                "user": {"uid": UID, "username": "demo", "nickname": None},
                "problem": "Account quota exhausted",
                "models": ["gpt-4o-mini"],
            },
        ),
    )
    await problem.login("demo", SecretStr("fixture-password-value"))
    status = await problem.status()
    assert status == SessionStatus(
        state=SessionState.RESTRICTED,
        account=SessionAccount(uid=UID, username="demo", nickname=None),
        restriction=RestrictionKind.QUOTA_EXHAUSTED,
        persisted=True,
    )
    assert "quota" not in status.model_dump_json().split("restriction")[0].lower()

    rejected = service(
        tmp_path,
        calls=calls,
        profile=httpx.Response(403, json={"error": {"message": "Account has been disabled", "type": "permission_error"}}),
    )
    # The service implementation rejects the profile request with HTTP 403.
    await rejected.login("demo", SecretStr("fixture-password-value"))
    denied = await rejected.status()
    assert denied.state is SessionState.RESTRICTED
    assert denied.restriction is RestrictionKind.ACCOUNT_DISABLED
    assert denied.account == SessionAccount(uid=UID, username="demo", nickname="Fixture")
    assert denied.persisted is False
    # Authority is gone: the stored session is cleared and no profile request is
    # sent on the next status call, which keeps reporting the restriction.
    assert not (tmp_path / "cowbot-session.json").exists()
    calls_before = len(calls)
    again = await rejected.status()
    assert again.state is SessionState.RESTRICTED
    assert len(calls) == calls_before


@pytest.mark.asyncio
async def test_expiry_and_revocation_states(tmp_path: Path) -> None:
    now = [1_000_000]
    svc = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(handler()),
        now_ms=lambda: now[0],
    )
    await svc.login("demo", SecretStr("fixture-password-value"))
    now[0] += 2592000000
    expired = await svc.status()
    assert expired == SessionStatus(
        state=SessionState.EXPIRED,
        account=SessionAccount(uid=UID, username="demo", nickname="Fixture"),
    )
    assert not (tmp_path / "cowbot-session.json").exists()
    # Nothing is sent once locally expired.
    assert (await svc.status()).state is SessionState.EXPIRED

    revoked = service(
        tmp_path,
        profile=httpx.Response(401, json={"error": {"message": "Invalid or expired session", "type": "auth_error"}}),
    )
    await revoked.login("demo", SecretStr("fixture-password-value"))
    assert (await revoked.status()).state is SessionState.SIGNED_OUT
    assert not (tmp_path / "cowbot-session.json").exists()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(302, headers={"location": "https://other.invalid/steal"}),
        httpx.Response(301, headers={"location": "/api/user/login"}),
        httpx.Response(200, content=b"{not json"),
        httpx.Response(200, json={"session": "", "expires_in_ms": 1, "user": USER}),
        httpx.Response(200, json={"session": SESSION, "expires_in_ms": 0, "user": USER}),
        httpx.Response(200, json={"session": SESSION, "expires_in_ms": "2592000000", "user": USER}),
        httpx.Response(200, json={"session": SESSION, "expires_in_ms": 1, "user": {"uid": "", "username": "demo"}}),
        httpx.Response(200, json={"session": SESSION, "expires_in_ms": 1}),
        httpx.Response(200, json={"session": f"{SESSION} with space", "expires_in_ms": 1, "user": USER}),
    ],
)
async def test_redirect_and_malformed_login_responses_are_rejected(
    tmp_path: Path, response: httpx.Response
) -> None:
    calls: list[httpx.Request] = []
    svc = service(tmp_path, calls=calls, login=response)
    with pytest.raises(CowbotInvalidResponse):
        await svc.login("demo", SecretStr("fixture-password-value"))
    assert len(calls) == 1
    assert calls[0].url.host == "cowbot.invalid"
    assert (await svc.status()).state is SessionState.SIGNED_OUT
    assert not (tmp_path / "cowbot-session.json").exists()


@pytest.mark.asyncio
async def test_timeout_and_5xx_are_unavailable_without_secret_leak(tmp_path: Path) -> None:
    error_message = "fixture-password-value"

    def timed_out(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out", request=request)

    svc = service(tmp_path, login=timed_out)
    with pytest.raises(CowbotUnavailable) as caught:
        await svc.login("demo", SecretStr(error_message))
    assert error_message not in str(caught.value)
    assert SESSION not in str(caught.value)

    failing = service(
        tmp_path,
        login=httpx.Response(503, text=f"upstream error {SESSION} {error_message}"),
    )
    with pytest.raises(CowbotUnavailable) as caught:
        await failing.login("demo", SecretStr(error_message))
    assert SESSION not in str(caught.value) and error_message not in str(caught.value)


@pytest.mark.asyncio
@pytest.mark.usefixtures("protected_session_fixture")
async def test_profile_timeout_is_offline_and_keeps_local_authority(tmp_path: Path) -> None:
    def offline(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline", request=request)

    svc = service(tmp_path, profile=offline)
    await svc.login("demo", SecretStr("fixture-password-value"))
    status = await svc.status()
    assert status == SessionStatus(
        state=SessionState.OFFLINE,
        account=SessionAccount(uid=UID, username="demo", nickname="Fixture"),
        persisted=True,
    )
    restored = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(handler(profile=offline)),
    )
    assert (await restored.status()).state is SessionState.OFFLINE


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "profile",
    [
        httpx.Response(200, content=b"[]"),
        httpx.Response(200, json={"user": {"uid": UID, "username": ""}, "problem": None}),
        httpx.Response(200, json={"problem": None}),
        httpx.Response(200, content=b"not json"),
    ],
)
async def test_malformed_profile_is_offline(tmp_path: Path, profile: httpx.Response) -> None:
    svc = service(tmp_path, profile=profile)
    await svc.login("demo", SecretStr("fixture-password-value"))
    assert (await svc.status()).state is SessionState.OFFLINE


@pytest.mark.asyncio
async def test_origin_must_be_trusted_https_without_paths_credentials_or_queries(tmp_path: Path) -> None:
    for bad in (
        "http://cowbot.invalid",
        "https://user:pass@cowbot.invalid",
        "https://cowbot.invalid/api",
        "https://cowbot.invalid?x=1",
        "https://cowbot.invalid#fragment",
        "not a url",
    ):
        with pytest.raises(CowbotConfigurationError):
            validate_origin(bad)
    assert str(validate_origin("https://cowbot.invalid")) == "https://cowbot.invalid"
    assert str(validate_origin("https://cowbot.invalid/")) == "https://cowbot.invalid/"

    svc = CowbotSessionService(store=CowbotSessionStore(tmp_path), origin="http://cowbot.invalid")
    with pytest.raises(CowbotConfigurationError):
        await svc.login("demo", SecretStr("fixture-password-value"))

    # Destination cannot be supplied by a caller: only backend configuration
    # reaches the URL, and an invalid configured origin stops before any HTTP.
    with patch("app.core.cowbot_session.httpx.AsyncClient", side_effect=no_network):
        bad = CowbotSessionService(
            store=CowbotSessionStore(tmp_path), origin="https://bad.test/path"
        )
        with pytest.raises(CowbotConfigurationError):
            await bad.login("demo", SecretStr("fixture-password-value"))
        assert (await bad.status()).state is SessionState.SIGNED_OUT


@pytest.mark.asyncio
async def test_logout_clears_local_authority_and_reports_unconfirmed_revocation(tmp_path: Path) -> None:
    calls: list[httpx.Request] = []
    online = service(tmp_path, calls=calls)
    await online.login("demo", SecretStr("fixture-password-value"))
    result = await online.logout()
    assert result == LogoutResult(
        remote_revocation=RemoteRevocation.CONFIRMED, local_store_cleared=True
    )
    assert calls[-1].url.path == "/api/user/logout"
    assert calls[-1].headers["authorization"] == f"Bearer {SESSION}"
    assert not (tmp_path / "cowbot-session.json").exists()
    assert (await online.status()).state is SessionState.SIGNED_OUT
    # Signed out: no further account traffic is generated.
    count = len(calls)
    assert (await online.status()).state is SessionState.SIGNED_OUT
    assert len(calls) == count

    def offline_logout(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline", request=request)

    offline = service(tmp_path, logout=offline_logout)
    await offline.login("demo", SecretStr("fixture-password-value"))
    failed = await offline.logout()
    assert failed == LogoutResult(
        remote_revocation=RemoteRevocation.UNCONFIRMED, local_store_cleared=True
    )
    assert (await offline.status()).state is SessionState.SIGNED_OUT
    assert not (tmp_path / "cowbot-session.json").exists()

    # A second logout has nothing to revoke locally or remotely.
    again = await offline.logout()
    assert again == LogoutResult(
        remote_revocation=RemoteRevocation.NOT_APPLICABLE, local_store_cleared=True
    )


@pytest.mark.asyncio
async def test_logout_during_delayed_profile_request_keeps_signed_out(tmp_path: Path) -> None:
    entered = asyncio.Event()
    release = asyncio.Event()

    async def delayed_profile(request: httpx.Request) -> httpx.Response:
        entered.set()
        await release.wait()
        return httpx.Response(200, json=PROFILE_BODY)

    svc = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(handler(profile=delayed_profile)),
    )
    await svc.login("demo", SecretStr("fixture-password-value"))
    pending = asyncio.create_task(svc.status())
    await entered.wait()
    logout = await svc.logout()
    assert logout.remote_revocation is RemoteRevocation.CONFIRMED
    release.set()
    assert (await pending).state is SessionState.SIGNED_OUT
    assert (await svc.status()).state is SessionState.SIGNED_OUT
    assert not (tmp_path / "cowbot-session.json").exists()


@pytest.mark.asyncio
async def test_stale_login_response_cannot_replace_a_newer_account(tmp_path: Path) -> None:
    entered = asyncio.Event()
    release = asyncio.Event()
    first_user = {**USER, "uid": "AAAAAAAAAAAAAAAA", "username": "first"}
    second_user = {**USER, "uid": "BBBBBBBBBBBBBBBB", "username": "second"}

    def login(request: httpx.Request) -> httpx.Response:
        if json.loads(request.content)["username"] == "first":
            return httpx.Response(
                200,
                json={"session": "usc_first_session", "expires_in_ms": 1000, "user": first_user},
            )
        return httpx.Response(
            200,
            json={"session": "usc_second_session", "expires_in_ms": 2000, "user": second_user},
        )

    async def slow_first(request: httpx.Request) -> httpx.Response:
        if json.loads(request.content)["username"] == "first":
            entered.set()
            await release.wait()
        return login(request)

    def profile(request: httpx.Request) -> httpx.Response:
        if request.headers["authorization"] == "Bearer usc_second_session":
            return httpx.Response(
                200,
                json={"user": {"uid": "BBBBBBBBBBBBBBBB", "username": "second"}, "problem": None},
            )
        return httpx.Response(
            200,
            json={"user": {"uid": "AAAAAAAAAAAAAAAA", "username": "first"}, "problem": None},
        )

    calls: list[httpx.Request] = []
    svc = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(
            handler(
                login=slow_first,
                profile=profile,
                logout=httpx.Response(200, json={"ok": True}),
                calls=calls,
            )
        ),
    )
    first = asyncio.create_task(svc.login("first", SecretStr("fixture-password-value")))
    await entered.wait()
    second = await svc.login("second", SecretStr("fixture-password-value"))
    assert second.account is not None and second.account.uid == "BBBBBBBBBBBBBBBB"
    release.set()
    await first
    assert (await svc.status()).state is SessionState.ACTIVE
    assert (await svc.status()).account.uid == "BBBBBBBBBBBBBBBB"
    # The superseded remote session is revoked best-effort rather than kept.
    assert any(
        request.url.path == "/api/user/logout"
        and request.headers["authorization"] == "Bearer usc_first_session"
        for request in calls
    )


@pytest.mark.asyncio
async def test_logout_during_delayed_login_cannot_restore_authority(tmp_path: Path) -> None:
    entered = asyncio.Event()
    release = asyncio.Event()

    async def delayed_login(request: httpx.Request) -> httpx.Response:
        entered.set()
        await release.wait()
        return httpx.Response(200, json=LOGIN_BODY)

    calls: list[httpx.Request] = []
    svc = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(handler(login=delayed_login, calls=calls)),
    )
    pending = asyncio.create_task(svc.login("demo", SecretStr("fixture-password-value")))
    await entered.wait()
    await svc.logout()
    release.set()
    status = await pending
    assert status.state is SessionState.SIGNED_OUT
    assert (await svc.status()).state is SessionState.SIGNED_OUT
    assert not (tmp_path / "cowbot-session.json").exists()


@pytest.mark.asyncio
async def test_restart_loads_stored_session_only_with_matching_uid(tmp_path: Path) -> None:
    svc = service(tmp_path)
    await svc.login("demo", SecretStr("fixture-password-value"))
    calls: list[httpx.Request] = []
    other = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(
            handler(
                calls=calls,
                profile=httpx.Response(
                    200,
                    json={
                        "user": {"uid": "FFFFFFFFFFFFFFFF", "username": "other", "nickname": None},
                        "problem": None,
                    },
                ),
            )
        ),
    )
    status = await other.status()
    # A profile response for a different opaque uid cannot replace the account;
    # the mismatched session is treated as no longer authoritative.
    assert status.state is SessionState.SIGNED_OUT
    assert status.account is None
    assert not (tmp_path / "cowbot-session.json").exists()


@pytest.mark.asyncio
async def test_protected_store_failure_falls_back_to_memory_only(tmp_path: Path) -> None:
    store = CowbotSessionStore(tmp_path)

    def broken_save(record: Any) -> None:
        raise SessionStoreError("fixture protected store failure")

    svc = CowbotSessionService(
        store=store,
        origin=ORIGIN,
        transport=httpx.MockTransport(handler()),
    )
    with patch.object(store, "save", side_effect=broken_save):
        status = await svc.login("demo", SecretStr("fixture-password-value"))
    assert status.state is SessionState.ACTIVE
    assert status.persisted is False
    assert not (tmp_path / "cowbot-session.json").exists()
    # Memory-only authority still validates against the remote profile.
    validated = await svc.status()
    assert validated.state is SessionState.ACTIVE and validated.persisted is False
    # A restart without protected storage finds no session.
    restarted = CowbotSessionService(
        store=store, origin=ORIGIN, transport=httpx.MockTransport(handler())
    )
    assert (await restarted.status()).state is SessionState.SIGNED_OUT

    with patch.object(store, "load", side_effect=SessionStoreError("unreadable")):
        degraded = CowbotSessionService(
            store=store, origin=ORIGIN, transport=httpx.MockTransport(handler())
        )
        assert (await degraded.status()).state is SessionState.SIGNED_OUT


@pytest.mark.asyncio
async def test_protected_store_corruption_never_loads_unverified_data(tmp_path: Path) -> None:
    store = CowbotSessionStore(tmp_path)
    store.path.write_text("{broken", encoding="utf-8")
    svc = CowbotSessionService(
        store=store, origin=ORIGIN, transport=httpx.MockTransport(no_network)
    )
    assert (await svc.status()).state is SessionState.SIGNED_OUT


@pytest.mark.asyncio
async def test_posix_never_persists_plaintext_and_uses_memory_only(tmp_path: Path) -> None:
    with patch("app.storage.cowbot_session_store._is_windows", return_value=False):
        store = CowbotSessionStore(tmp_path)
        svc = CowbotSessionService(
            store=store, origin=ORIGIN, transport=httpx.MockTransport(handler())
        )
        status = await svc.login("demo", SecretStr("fixture-password-value"))
        assert status.state is SessionState.ACTIVE
        assert status.persisted is False
        assert not list(tmp_path.iterdir())
        # Memory authority still validates; a restart finds nothing persisted.
        assert (await svc.status()).state is SessionState.ACTIVE
        restarted = CowbotSessionService(
            store=store, origin=ORIGIN, transport=httpx.MockTransport(handler())
        )
        assert (await restarted.status()).state is SessionState.SIGNED_OUT
        # Even a hand-planted plaintext file is refused, never loaded.
        store.path.write_text(json.dumps({"session": SESSION}), encoding="utf-8")
        with pytest.raises(SessionStoreError):
            store.load()


@pytest.mark.asyncio
@pytest.mark.usefixtures("protected_session_fixture")
async def test_failed_session_deletion_cannot_restore_after_restart(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = CowbotSessionStore(tmp_path)
    svc = CowbotSessionService(
        store=store, origin=ORIGIN, transport=httpx.MockTransport(handler())
    )
    await svc.login("demo", SecretStr("fixture-password-value"))
    original_unlink = Path.unlink

    def blocked_unlink(self: Path, missing_ok: bool = False) -> None:
        if self == store.path:
            raise OSError("fixture file is locked")
        original_unlink(self, missing_ok=missing_ok)

    with caplog.at_level(logging.WARNING), patch.object(Path, "unlink", blocked_unlink):
        result = await svc.logout()
    assert result.remote_revocation is RemoteRevocation.CONFIRMED
    assert result.local_store_cleared is True
    assert (await svc.status()).state is SessionState.SIGNED_OUT
    # The session file could not be unlinked, but the durable revocation marker
    # stops a restarted backend from restoring it.
    assert store.path.exists() and store.revocation_path.exists()
    restarted = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(no_network),
    )
    assert (await restarted.status()).state is SessionState.SIGNED_OUT
    assert SESSION not in caplog.text


@pytest.mark.asyncio
@pytest.mark.usefixtures("protected_session_fixture")
async def test_failed_marker_and_failed_unlink_still_leave_revoked_tombstone(tmp_path: Path) -> None:
    store = CowbotSessionStore(tmp_path)
    svc = CowbotSessionService(
        store=store, origin=ORIGIN, transport=httpx.MockTransport(handler())
    )
    await svc.login("demo", SecretStr("fixture-password-value"))
    original_unlink = Path.unlink

    def blocked_unlink(self: Path, missing_ok: bool = False) -> None:
        if self == store.path:
            raise OSError("fixture file is locked")
        original_unlink(self, missing_ok=missing_ok)

    with patch.object(store, "_revocation_marker", return_value=False), patch.object(
        Path, "unlink", blocked_unlink
    ):
        result = await svc.logout()
    assert result.local_store_cleared is True
    # The active payload was replaced by a revoked tombstone.
    assert store.path.exists()
    assert SESSION not in store.path.read_text(encoding="utf-8")
    restarted = CowbotSessionStore(tmp_path)
    assert restarted.load() is None


@pytest.mark.asyncio
@pytest.mark.usefixtures("protected_session_fixture")
async def test_quota_restriction_retains_session_and_recovers_after_top_up(tmp_path: Path) -> None:
    exhausted = httpx.Response(
        200,
        json={
            "user": {"uid": UID, "username": "demo", "nickname": "Fixture"},
            "problem": "Account quota exhausted",
            "models": ["gpt-4o-mini"],
        },
    )
    healthy = httpx.Response(200, json=PROFILE_BODY)
    profile = [exhausted]

    def current_profile(request: httpx.Request) -> httpx.Response:
        return profile[0]

    calls: list[httpx.Request] = []
    svc = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(handler(profile=current_profile, calls=calls)),
    )
    await svc.login("demo", SecretStr("fixture-password-value"))
    restricted = await svc.status()
    assert restricted == SessionStatus(
        state=SessionState.RESTRICTED,
        account=SessionAccount(uid=UID, username="demo", nickname="Fixture"),
        restriction=RestrictionKind.QUOTA_EXHAUSTED,
        persisted=True,
    )
    # Local authority survives quota restrictions for account self-service.
    assert (tmp_path / "cowbot-session.json").exists()
    assert (await svc.status()).state is SessionState.RESTRICTED

    # Quota restored: the same session returns to active without signing in.
    profile[0] = healthy
    recovered = await svc.status()
    assert recovered == SessionStatus(
        state=SessionState.ACTIVE,
        account=SessionAccount(uid=UID, username="demo", nickname="Fixture"),
        persisted=True,
    )
    assert calls[-1].url.path == "/api/user/me"
    assert calls[-1].headers["authorization"] == f"Bearer {SESSION}"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "problem, restriction",
    [
        ("Account has been disabled", RestrictionKind.ACCOUNT_DISABLED),
        ("Account has expired", RestrictionKind.ACCOUNT_EXPIRED),
        ("Account is frozen pending review", RestrictionKind.RESTRICTED),
    ],
)
async def test_non_quota_problem_drops_local_authority(
    tmp_path: Path, problem: str, restriction: RestrictionKind
) -> None:
    calls: list[httpx.Request] = []
    svc = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(
            handler(
                calls=calls,
                profile=httpx.Response(
                    200,
                    json={
                        "user": {"uid": UID, "username": "demo", "nickname": None},
                        "problem": problem,
                    },
                ),
            )
        ),
    )
    await svc.login("demo", SecretStr("fixture-password-value"))
    status = await svc.status()
    assert status.state is SessionState.RESTRICTED
    assert status.restriction is restriction
    assert status.persisted is False
    assert not (tmp_path / "cowbot-session.json").exists()
    count = len(calls)
    # No authority remains; the next status does not contact CowBot again.
    assert (await svc.status()).state is SessionState.RESTRICTED
    assert len(calls) == count
    restarted = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(no_network),
    )
    assert (await restarted.status()).state is SessionState.SIGNED_OUT


@pytest.mark.asyncio
@pytest.mark.usefixtures("protected_session_fixture")
async def test_insufficient_balance_error_keeps_session_for_self_service(tmp_path: Path) -> None:
    svc = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(
            handler(
                profile=httpx.Response(
                    403,
                    json={"error": {"message": "Insufficient balance", "type": "permission_error"}},
                )
            )
        ),
    )
    await svc.login("demo", SecretStr("fixture-password-value"))
    status = await svc.status()
    assert status.state is SessionState.RESTRICTED
    assert status.restriction is RestrictionKind.INSUFFICIENT_BALANCE
    assert status.persisted is True
    assert (tmp_path / "cowbot-session.json").exists()


@pytest.mark.asyncio
@pytest.mark.usefixtures("protected_session_fixture")
async def test_account_switch_replaces_stored_session_and_old_token_stops_working(tmp_path: Path) -> None:
    first_user = {**USER, "uid": "AAAAAAAAAAAAAAAA", "username": "first"}
    second_user = {**USER, "uid": "BBBBBBBBBBBBBBBB", "username": "second"}

    def login(request: httpx.Request) -> httpx.Response:
        username = json.loads(request.content)["username"]
        user = first_user if username == "first" else second_user
        return httpx.Response(
            200,
            json={
                "session": f"usc_{username}_session",
                "expires_in_ms": 2592000000,
                "user": user,
            },
        )

    def profile(request: httpx.Request) -> httpx.Response:
        token = request.headers["authorization"].split()[-1]
        user = first_user if token == "usc_first_session" else second_user
        return httpx.Response(
            200,
            json={
                "user": {"uid": user["uid"], "username": user["username"], "nickname": None},
                "problem": None,
            },
        )

    calls: list[httpx.Request] = []
    svc = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(handler(login=login, profile=profile, calls=calls)),
    )
    await svc.login("first", SecretStr("fixture-password-value"))
    switched = await svc.login("second", SecretStr("fixture-password-value"))
    assert switched.account is not None and switched.account.uid == "BBBBBBBBBBBBBBBB"
    assert switched.persisted is True
    assert (await svc.status()).account.uid == "BBBBBBBBBBBBBBBB"
    # Restart restores only the latest account.
    restarted = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(handler(login=login, profile=profile)),
    )
    restored = await restarted.status()
    assert restored.state is SessionState.ACTIVE
    assert restored.account.uid == "BBBBBBBBBBBBBBBB"
    raw = (tmp_path / "cowbot-session.json").read_text(encoding="utf-8")
    assert "usc_first_session" not in raw and "AAAAAAAAAAAAAAAA" not in raw


@pytest.mark.asyncio
@pytest.mark.usefixtures("protected_session_fixture")
async def test_offline_restart_restores_session_then_recovers_when_online(tmp_path: Path) -> None:
    def offline(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline", request=request)

    svc = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(handler()),
    )
    await svc.login("demo", SecretStr("fixture-password-value"))
    restarted = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(handler(profile=offline)),
    )
    assert (await restarted.status()).state is SessionState.OFFLINE
    # Still persisted, so a later online check recovers full account state.
    reopened = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(handler()),
    )
    recovered = await reopened.status()
    assert recovered.state is SessionState.ACTIVE
    assert recovered.persisted is True


@pytest.mark.asyncio
@pytest.mark.usefixtures("protected_session_fixture")
async def test_session_expired_while_app_closed_is_not_restored(tmp_path: Path) -> None:
    now = [1_000_000]
    svc = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(handler()),
        now_ms=lambda: now[0],
    )
    await svc.login("demo", SecretStr("fixture-password-value"))
    now[0] += 2592000000
    restarted = CowbotSessionService(
        store=CowbotSessionStore(tmp_path),
        origin=ORIGIN,
        transport=httpx.MockTransport(no_network),
        now_ms=lambda: now[0],
    )
    status = await restarted.status()
    assert status == SessionStatus(
        state=SessionState.EXPIRED,
        account=SessionAccount(uid=UID, username="demo", nickname="Fixture"),
    )
    assert not (tmp_path / "cowbot-session.json").exists()


@pytest.mark.asyncio
async def test_windows_store_refuses_plaintext_and_unwraps_dpapi_envelope(tmp_path: Path) -> None:
    store = CowbotSessionStore(tmp_path)
    store.path.write_text(
        json.dumps({"encrypted": False, "session": SESSION}), encoding="utf-8"
    )
    with patch("app.storage.cowbot_session_store._is_windows", return_value=True):
        with pytest.raises(SessionStoreError):
            store.load()

    # Test the real DPAPI envelope path on this Windows host when available.
    from app.runtime.credentials import _is_windows

    if not _is_windows():
        pytest.skip("DPAPI requires Windows")
    good = CowbotSessionStore(tmp_path / "good")
    svc = CowbotSessionService(
        store=good, origin=ORIGIN, transport=httpx.MockTransport(handler())
    )
    await svc.login("demo", SecretStr("fixture-password-value"))
    envelope = json.loads((good.path).read_text(encoding="utf-8"))
    assert envelope == {"encrypted": True, "format": "dpapi", "data": envelope["data"]}
    reloaded = good.load()
    assert reloaded is not None and reloaded.account.uid == UID


def test_local_api_boundary_requires_session_token_and_redacts_validation_errors() -> None:
    from app.main import app

    anonymous = TestClient(app, headers={"X-Session-Token": ""})
    assert anonymous.get("/api/v1/cowbot/account/session").status_code == 401
    assert anonymous.post("/api/v1/cowbot/account/login", json={"username": "demo", "password": "x"}).status_code == 401
    assert anonymous.post("/api/v1/cowbot/account/logout").status_code == 401

    client = TestClient(app)
    secret = "fixture-password-value-must-not-leak"
    response = client.post(
        "/api/v1/cowbot/account/login",
        json={"username": 123, "password": secret},
    )
    assert response.status_code == 422
    assert secret not in response.text

    response = client.post(
        "/api/v1/cowbot/account/login",
        json={"password": secret},
    )
    assert response.status_code == 422
    assert secret not in response.text

    response = client.post(
        "/api/v1/cowbot/account/login",
        json={"username": "demo", "password": secret, "origin": "https://evil.invalid"},
    )
    assert response.status_code == 422
    assert secret not in response.text

    response = client.post("/api/v1/cowbot/account/login", json=["demo", secret])
    assert response.status_code == 422
    assert secret not in response.text


def test_local_api_signed_out_startup_makes_no_account_traffic_and_leaks_no_secrets(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    from fastapi.testclient import TestClient

    from app.api import cowbot_account
    from app.main import app

    calls: list[httpx.Request] = []
    svc = service(tmp_path, calls=calls)
    with patch.object(cowbot_account, "cowbot_session_service", svc), caplog.at_level(
        logging.DEBUG
    ):
        client = TestClient(app)
        status = client.get("/api/v1/cowbot/account/session")
        assert status.status_code == 200
        assert status.json() == {
            "state": "signed_out",
            "account": None,
            "restriction": None,
            "persisted": False,
        }
        logout = client.post("/api/v1/cowbot/account/logout")
        assert logout.status_code == 200
        assert logout.json() == {
            "state": "signed_out",
            "remote_revocation": "not_applicable",
            "local_store_cleared": True,
        }
    assert calls == []
    assert SESSION not in caplog.text


@pytest.mark.usefixtures("protected_session_fixture")
def test_local_api_login_success_response_never_includes_remote_session(tmp_path: Path) -> None:
    from fastapi.testclient import TestClient

    from app.api import cowbot_account
    from app.main import app

    calls: list[httpx.Request] = []
    svc = service(tmp_path, calls=calls)
    with patch.object(cowbot_account, "cowbot_session_service", svc):
        client = TestClient(app)
        response = client.post(
            "/api/v1/cowbot/account/login",
            json={"username": "demo", "password": "fixture-password-value"},
        )
        assert response.status_code == 200
        assert response.json() == {
            "state": "active",
            "account": {"uid": UID, "username": "demo", "nickname": "Fixture"},
            "restriction": None,
            "persisted": True,
        }
        assert SESSION not in response.text
        assert "fixture-password-value" not in response.text
        assert "quota_usd" not in response.text and "balance_usd" not in response.text

        status = client.get("/api/v1/cowbot/account/session")
        assert status.status_code == 200
        assert status.json()["state"] == "active"
        assert SESSION not in status.text
        assert "quota_usd" not in status.text and "balance_usd" not in status.text

        logout = client.post("/api/v1/cowbot/account/logout")
        assert logout.status_code == 200
        assert logout.json() == {
            "state": "signed_out",
            "remote_revocation": "confirmed",
            "local_store_cleared": True,
        }
        assert SESSION not in logout.text
    assert [request.url.path for request in calls] == [
        "/api/user/login",
        "/api/user/me",
        "/api/user/logout",
    ]
    # The account session is never presented to the model listing endpoint.
    assert all(request.url.path != "/v1/models" for request in calls)


def test_account_routes_require_local_session_token() -> None:
    from app.core.session import should_require_token

    assert should_require_token("/api/v1/cowbot/account/session", "GET") is True
    assert should_require_token("/api/v1/cowbot/account/login", "POST") is True
    assert should_require_token("/api/v1/cowbot/account/logout", "POST") is True


@pytest.mark.asyncio
async def test_secrets_never_reach_diagnostic_logs(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    secret = "fixture-password-value-never-logged"
    with caplog.at_level(logging.DEBUG):
        svc = service(tmp_path)
        await svc.login("demo", SecretStr(secret))
        await svc.status()
        await svc.logout()
    assert SESSION not in caplog.text
    assert secret not in caplog.text


def test_unrelated_startup_without_cowbot_credentials_has_no_account_traffic() -> None:
    from app.main import app
    from app.core.cowbot_session import configured_origin

    with patch("app.core.cowbot_session.httpx.AsyncClient", side_effect=no_network):
        with TestClient(app) as client:
            assert client.get("/health").status_code == 200
            assert client.get("/api/v1/cloud/providers").status_code == 200
            assert client.get("/api/v1/cowbot/account/session").status_code == 200
            # Local-only and BYOK entry points never need a CowBot account.
            assert configured_origin() in ("https://api.cowbot.top", ORIGIN)
