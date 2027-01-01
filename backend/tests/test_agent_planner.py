import json
from unittest.mock import AsyncMock

import httpx
import pytest
from pydantic import ValidationError

from app.core import agent_planner as planner


def test_direction_changes_tools_and_delivery() -> None:
    calls = planner.offline_plan("夜景分镜海报", "9:16", False).calls
    assert [c.tool for c in calls] == ["prompt", "shot_list", "checklist"]
    assert "9:16" in calls[0].document()
    assert "3. " in calls[1].document()
    assert "- [ ]" in calls[2].document()
    assert len(planner.offline_plan("Proofread", "1:1", False).calls) == 1


@pytest.mark.parametrize("calls", [
    [{"tool": "publish", "items": ["send"]}],
    [{"tool": "prompt", "items": ["a", "b"]}],
    [{"tool": "prompt", "items": ["a"], "engine": "cloud"}],
    [{"tool": "checklist", "items": ["a"]}] * 2,
])
def test_reject_expanded_authority(calls: list[dict[str, object]]) -> None:
    with pytest.raises(ValidationError):
        planner.Proposal(calls=calls)


@pytest.mark.asyncio
async def test_managed_only(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(planner.supervisor, "is_running", lambda: False)
    with pytest.raises(ValueError):
        await planner.propose("llama", "test", "1:1", False)
    monkeypatch.setattr(planner.supervisor, "is_running", lambda: True)
    monkeypatch.setattr(planner.supervisor, "check_health", AsyncMock(return_value=True))

    async def respond(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "127.0.0.1"
        assert not request.headers.get("authorization")
        content = json.dumps({"calls": [{"tool": "prompt", "items": ["Sunrise"]}]})
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: client(transport=httpx.MockTransport(respond), **kw))
    plan = await planner.propose("llama", "test", "1:1", True)
    assert plan[0].items == ["Sunrise"]
