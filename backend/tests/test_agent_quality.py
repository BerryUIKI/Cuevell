import json
from unittest.mock import AsyncMock

import pytest

from app.core import agent_quality as quality
from app.core.agent_planner import ToolCall


def test_check_repair_recheck() -> None:
    calls = [ToolCall(tool="shot_list", items=["Start", "Start", "End"]),
             ToolCall(tool="prompt", items=["Dawn"])]
    report = quality.inspect("5 shots", "16:9", calls)
    assert len(report.findings) == 3
    assert report.replacement
    fixed = report.replacement.calls
    assert len(fixed[0].items) == 5 and fixed[0].items[-1] == "End"
    assert not quality.inspect("5 shots", "16:9", fixed).findings
    assert calls[1].items == ["Dawn"]
    assert quality.inspect("12个镜头", "16:9", fixed).replacement is None


@pytest.mark.asyncio
async def test_reviewer_cannot_change_tool_scope(monkeypatch: pytest.MonkeyPatch) -> None:
    mock = AsyncMock(return_value=json.dumps({
        "findings": ["Missing detail"],
        "replacement": {"calls": [{"tool": "prompt", "items": ["Cloud"]}]},
    }))
    monkeypatch.setattr(quality, "local_completion", mock)
    with pytest.raises(ValueError):
        await quality.evaluate("llama", "Dawn", "1:1", [ToolCall(tool="checklist", items=["Start"])])
