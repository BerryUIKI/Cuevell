import asyncio
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from app.api import agent_tasks as tasks
from app.api import agent_worker as worker
from app.api import agent_workspace as memory
from app.core.agent_quality import Review
from app.storage.db import DatabaseManager


@pytest.fixture
def workspace(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> DatabaseManager:
    db = DatabaseManager(tmp_path / "background.db")
    monkeypatch.setattr(memory, "db_manager", db)
    return db


async def start(background: bool = True) -> tasks.Plan:
    plan = await tasks.create(tasks.Brief(
        goal="Storyboard, 5 shots", planner="offline", corrections=2,
        model="local", background=background,
    ))
    return await tasks.transition(plan.id, tasks.Command(revision=1, action="approve"))


@pytest.mark.asyncio
async def test_resume_without_a_view_stops_at_approval(
    workspace: DatabaseManager, monkeypatch: pytest.MonkeyPatch,
) -> None:
    render = AsyncMock()
    monkeypatch.setattr(tasks, "render", render)
    legacy = await start(False)
    current = await start()
    await worker.sweep()
    await workspace.close()
    await worker.sweep()
    await worker.sweep()
    result = await tasks.task_snapshot(current.id)
    assert result.status == "review" and [r.result for r in result.rounds] == ["corrected", "passed"]
    assert await tasks.load(legacy.id, None) == legacy
    render.assert_not_called()
    with pytest.raises(HTTPException):
        await tasks.task_snapshot(current.id, "other")
    await workspace.close()


@pytest.mark.asyncio
async def test_concurrent_checks_and_pause(
    workspace: DatabaseManager, monkeypatch: pytest.MonkeyPatch,
) -> None:
    plan = await start()
    entered, release = asyncio.Event(), asyncio.Event()

    async def slow(*args: object) -> Review:
        entered.set()
        await release.wait()
        return Review(findings=[])

    mock = AsyncMock(side_effect=slow)
    monkeypatch.setattr(tasks, "evaluate", mock)
    running = asyncio.create_task(worker.sweep())
    await asyncio.wait_for(entered.wait(), 5)
    await worker.sweep()
    paused = await tasks.transition(plan.id, tasks.Command(action="pause", revision=plan.revision))
    release.set()
    await running
    assert await tasks.load(plan.id, None) == paused
    mock.assert_awaited_once()
    await workspace.close()


@pytest.mark.asyncio
async def test_alerts_persist_and_follow_only_the_current_revision(workspace: DatabaseManager) -> None:
    plan = await start()
    assert not await memory.alerts()
    await worker.sweep()
    await worker.sweep()
    await workspace.close()
    notice, = await memory.alerts()
    assert notice.task_id == plan.id and notice.status == "review"
    assert not await memory.alerts("another")
    assert not await memory.dismiss(plan.id, notice.revision, "another")
    manual = await tasks.transition(plan.id, tasks.Command(action="takeover", revision=notice.revision))
    assert not await memory.alerts()
    done = await tasks.transition(plan.id, tasks.Command(
        action="deliver", revision=manual.revision, delivery="Final",
    ))
    assert not await memory.dismiss(plan.id, notice.revision)
    assert (await memory.alerts())[0].status == "completed"
    assert await memory.dismiss(plan.id, done.revision)
    assert not await memory.alerts()
    await workspace.close()


@pytest.mark.asyncio
@pytest.mark.parametrize("verdict", [None, "match", "mismatch", "unclear"])
async def test_visual_review_background_decisions(
    workspace: DatabaseManager, monkeypatch: pytest.MonkeyPatch, verdict: str | None,
) -> None:
    from types import SimpleNamespace

    from app.core.agent_vision import Critique

    plan = await tasks.create(tasks.Brief(
        goal="Bridge", background=True, vision=True, model="local.safetensors"
    ))
    plan.cursor = 1
    plan.status = "running"
    plan.outputs.append(tasks.Output(step="image", revision=1, run_id="run"))
    await tasks.save(plan)
    result = SimpleNamespace(status="succeeded", outputs={"asset_id": "asset"})
    monkeypatch.setattr(tasks.creative_tasks.store, "get_task", AsyncMock(return_value=result))
    monkeypatch.setattr(tasks, "review_image", AsyncMock(return_value=tasks.ImageReview(readable=True, findings=[])))
    evidence = {"verdict": verdict, "evidence": "Example observation"}
    report = Critique.model_validate(dict(subject=evidence, composition=evidence, style=evidence)) if verdict else None
    assess = AsyncMock(return_value=report)
    monkeypatch.setattr(tasks, "critique", assess)
    await worker.sweep()
    await workspace.close()
    saved = await tasks.load(plan.id, None)
    assert saved.outputs[-1].visual == report
    assert saved.outputs[-1].visual_unavailable == (report is None)
    assert saved.status == ("completed" if verdict == "match" else "attention")
    assert (await memory.alerts())[0].status == saved.status
    if saved.status == "attention":
        done = await tasks.transition(saved.id, tasks.Command(action="accept", revision=saved.revision))
        assert done.status == "completed"
    assess.assert_awaited_once_with("asset", None, "Bridge", "Bridge")
    await workspace.close()
