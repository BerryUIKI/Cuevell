"""CowBot Desktop account session lifecycle, backend-only.

The remote account session never crosses the local API boundary. Callers can
sign in, inspect a display-safe status and sign out; account quota, balance and
model access are never treated as spending consent or as an inference key.
"""

from __future__ import annotations

import asyncio
import os
import time
from dataclasses import dataclass
from enum import Enum
from typing import Callable
from weakref import WeakKeyDictionary

import httpx
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SecretStr,
    ValidationError,
    field_validator,
)

from app.schemas.cowbot_billing import Statement, Totals, UsagePage
from app.core.workers import run_blocking
from app.storage.cowbot_session_store import (
    CowbotSessionStore,
    SessionStoreError,
    StoredCowbotSession,
)
from app.schemas.cowbot_session import (
    LogoutResult,
    RemoteRevocation,
    RestrictionKind,
    SessionAccount,
    SessionState,
    SessionStatus,
)

DEFAULT_ORIGIN = "https://api.cowbot.top"
ORIGIN_ENV = "COWBOT_API_ORIGIN"
MAX_RESPONSE_BYTES = 1024 * 1024

LOGIN_PATH = "/api/user/login"
PROFILE_PATH = "/api/user/me"
LOGOUT_PATH = "/api/user/logout"
BILLING_PATH = "/api/user/billing?limit=1"
USAGE_PATH = "/api/user/logs?limit=200"


class CowbotSessionError(RuntimeError):
    """Safe to display: never carries upstream bodies, headers or secrets."""


class CowbotConfigurationError(CowbotSessionError):
    """The configured CowBot origin is missing or not a plain HTTPS origin."""


class CowbotInvalidCredentials(CowbotSessionError):
    """The remote service rejected the username or password."""


class CowbotRestrictedError(CowbotSessionError):
    """The account cannot sign in because it is restricted."""

    def __init__(self, restriction: RestrictionKind) -> None:
        self.restriction = restriction
        super().__init__("CowBot account is restricted")


class CowbotRateLimited(CowbotSessionError):
    """The remote login throttle is active."""


class CowbotUnavailable(CowbotSessionError):
    """The remote service could not be reached or failed transiently."""


class CowbotInvalidResponse(CowbotSessionError):
    """The remote service answered with a redirect or an unexpected payload."""


class _LoginUser(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True, hide_input_in_errors=True)

    uid: str = Field(min_length=1, max_length=256)
    username: str = Field(min_length=1, max_length=256)
    nickname: str | None = Field(default=None, max_length=256)
    status: str | None = Field(default=None, max_length=64)


class _LoginPayload(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True, hide_input_in_errors=True)

    session: SecretStr
    expires_in_ms: int = Field(gt=0)
    user: _LoginUser

    @field_validator("session")
    @classmethod
    def _require_session(cls, value: SecretStr) -> SecretStr:
        token = value.get_secret_value()
        if not token or any(character.isspace() for character in token):
            raise ValueError("Session token is malformed")
        return value


class _ProfileUser(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True, hide_input_in_errors=True)

    uid: str = Field(min_length=1, max_length=256)
    username: str = Field(min_length=1, max_length=256)
    nickname: str | None = Field(default=None, max_length=256)


class _ProfilePayload(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True, hide_input_in_errors=True)

    user: _ProfileUser
    problem: str | None


class _LogoutAck(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True, hide_input_in_errors=True)

    ok: bool


class _ErrorBody(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True, hide_input_in_errors=True)

    message: str = Field(default="", max_length=1024)
    type: str | None = Field(default=None, max_length=128)


class _ErrorEnvelope(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True, hide_input_in_errors=True)

    error: _ErrorBody


class _OutcomeKind(str, Enum):
    ACTIVE = "active"
    RESTRICTED = "restricted"
    UNAUTHORIZED = "unauthorized"
    OFFLINE = "offline"


@dataclass(frozen=True)
class _ProfileOutcome:
    kind: _OutcomeKind
    account: SessionAccount | None = None
    restriction: RestrictionKind | None = None
    retain_session: bool = False


@dataclass
class _ActiveSession:
    token: SecretStr
    expires_at_ms: int
    account: SessionAccount
    persisted: bool = False


@dataclass(frozen=True)
class _HttpResult:
    status: int
    body: bytes


def configured_origin() -> str:
    """Return the trusted CowBot origin from backend configuration only."""
    value = os.environ.get(ORIGIN_ENV, DEFAULT_ORIGIN).strip()
    return value or DEFAULT_ORIGIN


def validate_origin(origin: str) -> httpx.URL:
    """Accept only a plain HTTPS origin; never a path, query or credentials."""
    try:
        url = httpx.URL(origin)
    except (httpx.InvalidURL, ValueError):
        raise CowbotConfigurationError("Invalid CowBot origin") from None
    if (
        url.scheme != "https"
        or not url.host
        or url.userinfo
        or url.raw_path not in (b"", b"/")
        or url.query
        or url.fragment
    ):
        raise CowbotConfigurationError("Invalid CowBot origin")
    return url


def _restriction_from_problem(problem: str) -> RestrictionKind:
    normalized = problem.strip().lower()
    if "disabled" in normalized:
        return RestrictionKind.ACCOUNT_DISABLED
    if "expired" in normalized:
        return RestrictionKind.ACCOUNT_EXPIRED
    if "quota" in normalized or "exhaust" in normalized:
        return RestrictionKind.QUOTA_EXHAUSTED
    if "balance" in normalized or "insufficient" in normalized:
        return RestrictionKind.INSUFFICIENT_BALANCE
    return RestrictionKind.RESTRICTED


def _is_retainable_restriction(restriction: RestrictionKind) -> bool:
    """Only quota-style restrictions may keep local authority for self-service.

    Disabled, expired and unknown restrictions must drop local authority.
    """
    return restriction in (
        RestrictionKind.QUOTA_EXHAUSTED,
        RestrictionKind.INSUFFICIENT_BALANCE,
    )


def _restriction_from_error_body(body: bytes) -> RestrictionKind:
    try:
        envelope = _ErrorEnvelope.model_validate_json(body)
    except ValidationError:
        return RestrictionKind.RESTRICTED
    return _restriction_from_problem(envelope.error.message)


def _now_ms() -> int:
    return int(time.time() * 1000)


class CowbotSessionService:
    """Serializes account authority changes without holding locks over HTTP."""

    def __init__(
        self,
        *,
        store: CowbotSessionStore | None = None,
        origin: str | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        timeout: float = 10.0,
        now_ms: Callable[[], int] | None = None,
    ) -> None:
        self._store = store if store is not None else CowbotSessionStore()
        self._origin = origin
        self._transport = transport
        self._timeout = timeout
        self._now_ms = now_ms or _now_ms
        self._session: _ActiveSession | None = None
        self._remembered: SessionStatus | None = None
        self._loaded = False
        self._auth_epoch = 0
        self._locks: WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Lock] = (
            WeakKeyDictionary()
        )

    def _lock(self) -> asyncio.Lock:
        loop = asyncio.get_running_loop()
        lock = self._locks.get(loop)
        if lock is None:
            lock = asyncio.Lock()
            self._locks[loop] = lock
        return lock

    async def _send(
        self,
        method: str,
        path: str,
        *,
        token: str | None = None,
        payload: dict[str, str] | None = None,
    ) -> _HttpResult:
        if path not in (LOGIN_PATH, PROFILE_PATH, LOGOUT_PATH, BILLING_PATH, USAGE_PATH):
            raise CowbotConfigurationError("Unsupported CowBot account path")
        origin = validate_origin(
            self._origin if self._origin is not None else configured_origin()
        )
        headers = {"Accept": "application/json"}
        if token is not None:
            headers["Authorization"] = f"Bearer {token}"
        try:
            async with httpx.AsyncClient(
                base_url=origin,
                timeout=self._timeout,
                follow_redirects=False,
                transport=self._transport,
                trust_env=False,
            ) as client:
                async with client.stream(
                    method, path, headers=headers, json=payload
                ) as response:
                    status = response.status_code
                    if 300 <= status < 400:
                        # Redirects are never followed; the Location is ignored.
                        return _HttpResult(status, b"")
                    data = bytearray()
                    async for chunk in response.aiter_bytes():
                        if len(data) + len(chunk) > MAX_RESPONSE_BYTES:
                            raise CowbotInvalidResponse(
                                "CowBot response exceeds the size limit"
                            )
                        data.extend(chunk)
                    return _HttpResult(status, bytes(data))
        except httpx.HTTPError:
            raise CowbotUnavailable("CowBot is unavailable") from None

    async def _revoke_remote(self, token: SecretStr) -> bool:
        try:
            result = await self._send("POST", LOGOUT_PATH, token=token.get_secret_value())
        except CowbotSessionError:
            return False
        if result.status != 200:
            return False
        try:
            ack = _LogoutAck.model_validate_json(result.body)
        except ValidationError:
            return False
        return ack.ok is True

    def _current_status_locked(self) -> SessionStatus:
        if self._session is not None:
            return SessionStatus(
                state=SessionState.ACTIVE,
                account=self._session.account,
                persisted=self._session.persisted,
            )
        if self._remembered is not None:
            return self._remembered
        return SessionStatus(state=SessionState.SIGNED_OUT, persisted=False)

    async def _load_if_needed_locked(self) -> None:
        if self._loaded:
            return
        self._loaded = True
        try:
            stored = await run_blocking(self._store.load)
        except SessionStoreError:
            stored = None
        if stored is not None and self._now_ms() >= stored.expires_at_ms:
            # A session that expired while the app was closed is not restored.
            self._remembered = SessionStatus(
                state=SessionState.EXPIRED,
                account=stored.account,
                persisted=False,
            )
            await self._clear_store_locked()
            return
        if stored is not None:
            self._session = _ActiveSession(
                token=stored.session,
                expires_at_ms=stored.expires_at_ms,
                account=stored.account,
                persisted=True,
            )

    async def _clear_store_locked(self) -> bool:
        try:
            await run_blocking(self._store.clear)
            return True
        except SessionStoreError:
            return False

    async def _expire_locked(self, session: _ActiveSession) -> None:
        self._session = None
        self._remembered = SessionStatus(
            state=SessionState.EXPIRED,
            account=session.account,
            persisted=False,
        )
        await self._clear_store_locked()

    async def _persist_locked(self, session: _ActiveSession) -> None:
        record = StoredCowbotSession(
            session=session.token,
            expires_at_ms=session.expires_at_ms,
            account=session.account,
        )
        try:
            await run_blocking(self._store.save, record)
            session.persisted = True
        except SessionStoreError:
            session.persisted = False
            # A replaced account's old stored session must not survive a failed
            # write and reappear after restart.
            try:
                await run_blocking(self._store.clear)
            except SessionStoreError:
                pass

    async def login(self, username: str, password: SecretStr) -> SessionStatus:
        """Exchange username and password once; keep the session backend-side."""
        async with self._lock():
            self._auth_epoch += 1
            epoch = self._auth_epoch
        raw_password = password.get_secret_value()
        result = await self._send(
            "POST",
            LOGIN_PATH,
            payload={"username": username, "password": raw_password},
        )
        del raw_password

        if result.status == 200:
            try:
                payload = _LoginPayload.model_validate_json(result.body)
            except ValidationError:
                raise CowbotInvalidResponse("Unexpected CowBot sign-in response") from None
            token = payload.session
            account = SessionAccount(
                uid=payload.user.uid,
                username=payload.user.username,
                nickname=payload.user.nickname,
            )
            if payload.user.status is not None and payload.user.status != "active":
                # Overview and login docs disagree on disabled accounts. If the
                # service ever issues a session for a non-active account, drop it.
                await self._revoke_remote(token)
                kind = (
                    RestrictionKind.ACCOUNT_DISABLED
                    if payload.user.status == "disabled"
                    else RestrictionKind.RESTRICTED
                )
                raise CowbotRestrictedError(kind)
            session = _ActiveSession(
                token=token,
                expires_at_ms=self._now_ms() + payload.expires_in_ms,
                account=account,
            )
            stale = False
            async with self._lock():
                if epoch != self._auth_epoch:
                    stale = True
                else:
                    self._session = session
                    self._remembered = None
                    self._loaded = True
                    await self._persist_locked(session)
                    return self._current_status_locked()
            if stale:
                # A logout or another sign-in superseded this response. The new
                # remote session was never exposed; revoke it best-effort.
                await self._revoke_remote(token)
                async with self._lock():
                    return self._current_status_locked()

        if result.status == 401:
            raise CowbotInvalidCredentials("Invalid credentials")
        if result.status == 403:
            raise CowbotRestrictedError(_restriction_from_error_body(result.body))
        if result.status == 429:
            raise CowbotRateLimited("Too many attempts")
        if result.status >= 500:
            raise CowbotUnavailable("CowBot sign-in is unavailable")
        raise CowbotInvalidResponse("Unexpected CowBot sign-in response")

    async def statement(self) -> Statement:
        """Read only on explicit request. Discard responses after an account switch."""
        async with self._lock():
            await self._load_if_needed_locked()
            current = self._session
            if current is None or self._now_ms() >= current.expires_at_ms:
                raise CowbotInvalidCredentials("Sign in to inspect usage")
            epoch = self._auth_epoch
            uid = current.account.uid
            token = current.token.get_secret_value()

        profile = await self._fetch_profile(uid, current.token)
        if profile.kind != _OutcomeKind.ACTIVE:
            raise CowbotUnavailable("Account verification unavailable")
        totals = await self._send("GET", BILLING_PATH, token=token)
        if totals.status != 200:
            raise CowbotUnavailable("Billing unavailable")
        usage = await self._send("GET", USAGE_PATH, token=token)
        if usage.status != 200:
            raise CowbotUnavailable("Usage unavailable")
        async with self._lock():
            if (self._auth_epoch != epoch or self._session is not current
                    or self._now_ms() >= current.expires_at_ms):
                raise CowbotInvalidCredentials("Account changed")
            try:
                return Statement(
                    uid=uid,
                    totals=Totals.model_validate_json(totals.body),
                    usage=UsagePage.model_validate_json(usage.body),
                )
            except ValidationError:
                raise CowbotInvalidResponse("Invalid account statement") from None

    async def status(self) -> SessionStatus:
        """Report display fields and state; never quota, balance or consent."""
        async with self._lock():
            await self._load_if_needed_locked()
            session = self._session
            if session is None:
                return self._current_status_locked()
            if self._now_ms() >= session.expires_at_ms:
                await self._expire_locked(session)
                return self._current_status_locked()
            epoch = self._auth_epoch
            token = session.token
            expected_uid = session.account.uid

        outcome = await self._fetch_profile(expected_uid, token)

        async with self._lock():
            current = self._session
            if (
                epoch != self._auth_epoch
                or current is None
                or current.token.get_secret_value() != token.get_secret_value()
            ):
                return self._current_status_locked()
            if self._now_ms() >= current.expires_at_ms:
                await self._expire_locked(current)
                return self._current_status_locked()
            return await self._apply_profile_locked(outcome, current)

    async def _fetch_profile(
        self, expected_uid: str, token: SecretStr
    ) -> _ProfileOutcome:
        try:
            result = await self._send("GET", PROFILE_PATH, token=token.get_secret_value())
        except CowbotInvalidResponse:
            return _ProfileOutcome(_OutcomeKind.OFFLINE)
        except CowbotConfigurationError:
            return _ProfileOutcome(_OutcomeKind.OFFLINE)
        except CowbotUnavailable:
            return _ProfileOutcome(_OutcomeKind.OFFLINE)

        if result.status == 200:
            try:
                payload = _ProfilePayload.model_validate_json(result.body)
                account = SessionAccount(
                    uid=payload.user.uid,
                    username=payload.user.username,
                    nickname=payload.user.nickname,
                )
            except ValidationError:
                return _ProfileOutcome(_OutcomeKind.OFFLINE)
            if account.uid != expected_uid:
                # The bearer session now resolves to a different opaque account
                # identity; never replace the stored account with it.
                return _ProfileOutcome(_OutcomeKind.UNAUTHORIZED)
            if payload.problem is None:
                return _ProfileOutcome(_OutcomeKind.ACTIVE, account=account)
            restriction = _restriction_from_problem(payload.problem)
            return _ProfileOutcome(
                _OutcomeKind.RESTRICTED,
                account=account,
                restriction=restriction,
                retain_session=_is_retainable_restriction(restriction),
            )
        if result.status == 401:
            return _ProfileOutcome(_OutcomeKind.UNAUTHORIZED)
        if result.status == 403:
            # Service implementation: disabled or expired accounts are rejected
            # here even though the profile problem field documents them too.
            # Unknown restriction text must fail closed, dropping authority.
            restriction = _restriction_from_error_body(result.body)
            return _ProfileOutcome(
                _OutcomeKind.RESTRICTED,
                restriction=restriction,
                retain_session=_is_retainable_restriction(restriction),
            )
        return _ProfileOutcome(_OutcomeKind.OFFLINE)

    async def _apply_profile_locked(
        self, outcome: _ProfileOutcome, session: _ActiveSession
    ) -> SessionStatus:
        if outcome.kind is _OutcomeKind.ACTIVE:
            if outcome.account is not None:
                session.account = outcome.account
            return self._current_status_locked()
        if outcome.kind is _OutcomeKind.RESTRICTED:
            if outcome.account is not None:
                session.account = outcome.account
            restriction = outcome.restriction or RestrictionKind.RESTRICTED
            if outcome.retain_session and _is_retainable_restriction(restriction):
                return SessionStatus(
                    state=SessionState.RESTRICTED,
                    account=session.account,
                    restriction=restriction,
                    persisted=session.persisted,
                )
            self._session = None
            self._remembered = SessionStatus(
                state=SessionState.RESTRICTED,
                account=session.account,
                restriction=restriction,
                persisted=False,
            )
            await self._clear_store_locked()
            return self._remembered
        if outcome.kind is _OutcomeKind.UNAUTHORIZED:
            self._session = None
            self._remembered = None
            await self._clear_store_locked()
            return self._current_status_locked()
        return SessionStatus(
            state=SessionState.OFFLINE,
            account=session.account,
            persisted=session.persisted,
        )

    async def logout(self) -> LogoutResult:
        """Clear local authority first, then report whether remote revocation confirmed."""
        async with self._lock():
            self._auth_epoch += 1
            token = self._session.token if self._session is not None else None
            if token is None and not self._loaded:
                try:
                    stored = await run_blocking(self._store.load)
                except SessionStoreError:
                    stored = None
                if stored is not None:
                    token = stored.session
            self._session = None
            self._remembered = None
            self._loaded = True
            local_cleared = await self._clear_store_locked()

        if token is None:
            return LogoutResult(
                remote_revocation=RemoteRevocation.NOT_APPLICABLE,
                local_store_cleared=local_cleared,
            )
        revoked = await self._revoke_remote(token)
        return LogoutResult(
            remote_revocation=(
                RemoteRevocation.CONFIRMED
                if revoked
                else RemoteRevocation.UNCONFIRMED
            ),
            local_store_cleared=local_cleared,
        )


cowbot_session_service = CowbotSessionService()
