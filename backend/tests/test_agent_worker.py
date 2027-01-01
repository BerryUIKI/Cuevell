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
