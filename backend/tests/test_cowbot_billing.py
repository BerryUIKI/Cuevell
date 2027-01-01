import asyncio
from pathlib import Path

import httpx
import pytest
from pydantic import SecretStr

from app.core.cowbot_session import (
    CowbotInvalidCredentials, CowbotInvalidResponse, CowbotSessionService,
)
from app.storage.cowbot_session_store import CowbotSessionStore

USER = {"uid": "9C41A7E2B0D8F365", "username": "artist", "status": "active"}
TOKEN = "usc_fixture_session_value_1234567890"
TOTALS = dict(available_usd=8, reserved_usd=2, credits_usd=3,
              credits_reserved_usd=1, total_spent_usd=0.123456)
ROW = dict(request_id="one", model="art", cost_usd=0.000003, status_code=200,
           created_at=123, token_name="private")


@pytest.mark.asyncio
async def test_read_only_account_statement(tmp_path: Path) -> None:
    requests = []
    rows = [ROW]
    release = asyncio.Event()
    started = asyncio.Event()
    delay = False

    async def respond(req: httpx.Request) -> httpx.Response:
        requests.append(req.url.path)
        if req.url.path == "/api/user/login":
            return httpx.Response(200, json=dict(user=USER, session=TOKEN, expires_in_ms=3600000))
        assert req.headers["authorization"] == "Bearer " + TOKEN
        if req.url.path == "/api/user/logout":
            return httpx.Response(200, json={"ok": True})
        assert req.method == "GET"
        if req.url.path == "/api/user/me":
            return httpx.Response(200, json=dict(user=USER, problem=None, models=[]))
        if req.url.path == "/api/user/billing":
            return httpx.Response(200, json={**TOTALS, "ledger": "private"})
        assert req.url.path == "/api/user/logs"
        if delay:
            started.set()
            await release.wait()
        return httpx.Response(200, json=dict(total=len(rows), data=rows))

    service = CowbotSessionService(
        store=CowbotSessionStore(tmp_path), origin="https://cowbot.invalid",
        transport=httpx.MockTransport(respond),
    )
    with pytest.raises(CowbotInvalidCredentials):
        await service.statement()
    assert not requests
    await service.login("artist", SecretStr("placeholder"))
    report = await service.statement()
    assert report.match(USER["uid"], "one", "art") == 3
    assert report.match("other", "one", "art") is None
    assert report.match(USER["uid"], "one", "unknown") is None
    assert TOKEN not in report.model_dump_json()
    assert "private" not in report.model_dump_json()
    rows.append(ROW)
    assert (await service.statement()).match(USER["uid"], "one", "art") is None
    rows[:] = [{**ROW, "cost_usd": -1}]
    with pytest.raises(CowbotInvalidResponse):
        await service.statement()
    delay = True
    pending = asyncio.create_task(service.statement())
    await asyncio.wait_for(started.wait(), 2)
    await service.logout()
    release.set()
    with pytest.raises(CowbotInvalidCredentials):
        await pending
