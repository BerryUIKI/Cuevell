from unittest.mock import AsyncMock

import pytest

from app.core.agent_service import AgentService
from app.schemas.agent import AgentChatRequest


@pytest.mark.asyncio
async def test_review_scope_and_plan_integrity(monkeypatch: pytest.MonkeyPatch) -> None:
    runner = AsyncMock()
    service = AgentService(creative_runner=runner, history_store=AsyncMock(load=AsyncMock(return_value=[])))
    monkeypatch.setattr(service, "_get_llm_client", lambda: None)
    response = await service.process_chat(
        AgentChatRequest(message="Draw a red sailboat", project_id="one")
    )
    plan = response.proposal
    assert plan is not None
    plan.approved = True
    with pytest.raises(PermissionError, match="current project"):
        await service.execute_proposal(plan, "two")
    changed = plan.model_copy(deep=True)
    changed.chain_steps[0].parameters["prompt"] = "different"
    with pytest.raises(PermissionError, match="changed"):
        await service.execute_proposal(changed, "one")
    monkeypatch.setattr("app.core.agent_service.monotonic", lambda: float("inf"))
    with pytest.raises(PermissionError, match="current project"):
        await service.execute_proposal(plan, "one")
    runner.execute.assert_not_called()


@pytest.mark.asyncio
async def test_action_approval_cannot_pay(monkeypatch: pytest.MonkeyPatch) -> None:
    runner = AsyncMock()
    service = AgentService(creative_runner=runner, history_store=AsyncMock(load=AsyncMock(return_value=[])))
    monkeypatch.setattr(service, "_get_llm_client", lambda: None)
    response = await service.process_chat(AgentChatRequest(message="Draw a boat on fal"))
    assert response.proposal is not None
    response.proposal.approved = True
    with pytest.raises(PermissionError, match="spending grant"):
        await service.execute_proposal(response.proposal)
    runner.execute.assert_not_called()
