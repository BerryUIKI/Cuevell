from pathlib import Path

import pytest
from fastapi import HTTPException

from app.api import agent_tasks as tasks
from app.api import agent_workspace as api
from app.core.session import should_require_token
from app.schemas.project import ProjectCreate
from app.storage.db import DatabaseManager
from app.storage.project_store import ProjectStore


@pytest.fixture
def workspace(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> DatabaseManager:
    db = DatabaseManager(tmp_path / "workspace.db")
    monkeypatch.setattr(api, "db_manager", db)
    return db


@pytest.mark.asyncio
async def test_explicit_share_and_revocation(workspace: DatabaseManager) -> None:
    projects = ProjectStore(workspace)
    a = await projects.create_project(ProjectCreate(name="First"))
    b = await projects.create_project(ProjectCreate(name="Second"))
    data = api.NoteInput(project_id=a.id, body="Warm sand")
    note = await api.create_note(data)
    await workspace.close()
    assert await api.notes(a.id) == [note]
    assert not await api.notes(b.id)
    assert not await api.notes()
    shared = await api.update_note(note.id, 1, data.model_copy(update={"shared_with": b.id}))
    pins = [api.Pin(id=shared.id, revision=shared.revision)]
    assert await api.context(b.id, pins) == ["Warm sand"]
    with pytest.raises(HTTPException):
        await api.delete_note(note.id, 2, b.id)
    await api.update_note(note.id, 2, data.model_copy(update={"enabled": False}))
    for project in [a.id, b.id]:
        with pytest.raises(HTTPException):
            await api.context(project, pins)
    with pytest.raises(HTTPException):
        await api.update_note(note.id, 2, data)
    await api.delete_note(note.id, 3, a.id)
    assert not await api.notes(a.id)


@pytest.mark.parametrize("method", ["GET", "POST", "PUT", "DELETE"])
def test_workspace_requires_session(method: str) -> None:
    assert should_require_token("/api/v1/agent/workspace/notes", method)


@pytest.mark.asyncio
async def test_revision_pause_and_manual_delivery(workspace: DatabaseManager) -> None:
    plan = await tasks.create(tasks.Brief(goal="First", model="local.safetensors"))
    for revision, action in enumerate(["approve", "pause", "resume"], start=1):
        await tasks.transition(plan.id, tasks.Command(action=action, revision=revision))
    await workspace.close()
    current = (await tasks.history())[0]
    assert current.cursor == 1
    with pytest.raises(HTTPException):
        await tasks.transition(plan.id, tasks.Command(action="approve", revision=1))
    await tasks.transition(plan.id, tasks.Command(
        action="revise", revision=4, replacement=tasks.Brief(goal="New direction")
    ))
    await tasks.transition(plan.id, tasks.Command(action="takeover", revision=5))
    with pytest.raises(HTTPException):
        await tasks.transition(plan.id, tasks.Command(action="approve", revision=6))
    result = await tasks.transition(plan.id, tasks.Command(
        action="deliver", delivery="Final copy", revision=6
    ))
    assert result.status == "completed"
    assert result.outputs[1].text == "Final copy"
    assert "First" in (result.outputs[0].text or "")


@pytest.mark.asyncio
async def test_memory_change_blocks_dispatch(workspace: DatabaseManager) -> None:
    note = await api.create_note(api.NoteInput(body="Direction"))
    brief = tasks.Brief(goal="Campaign", notes=[api.Pin(id=note.id, revision=1)])
    plan = await tasks.create(brief)
    await api.delete_note(note.id, 1)
    with pytest.raises(HTTPException):
        await tasks.transition(plan.id, tasks.Command(action="approve", revision=1))
    assert not (await tasks.load(plan.id, None)).outputs


@pytest.mark.asyncio
@pytest.mark.parametrize("planner", ["brief", "offline"])
async def test_recover_child_and_recheck_permissions(
    planner: tasks.Mode,
    workspace: DatabaseManager, monkeypatch: pytest.MonkeyPatch,
) -> None:
    import asyncio
    from unittest.mock import AsyncMock

    from app.core.creative_tasks import CreativeTaskService
    from app.schemas.creative import CreativeActionResult, CreativeActionRequest
    from app.storage.task_store import TaskStore

    queue = CreativeTaskService(TaskStore(workspace))
    monkeypatch.setattr(tasks, "creative_tasks", queue)
    monkeypatch.setattr(tasks, "local_ready", lambda: True)

    async def execute(req: CreativeActionRequest, run_id: str) -> CreativeActionResult:
        assert req.connection_id == "managed_comfyui"
        expected = plan.calls[0].items[0] if planner == "offline" else "Poster"
        assert req.prompt == expected + "\nSunlight"
        return CreativeActionResult(task_id=run_id, success=True, asset_id="image")

    runner = AsyncMock(side_effect=execute)
    monkeypatch.setattr(tasks.creative_runner, "execute", runner)
    note = await api.create_note(api.NoteInput(body="Sunlight"))
    plan = await tasks.create(tasks.Brief(
        goal="Poster", model="demo.safetensors", images=2, planner=planner,
        notes=[api.Pin(id=note.id, revision=1)],
    ))
    await tasks.transition(plan.id, tasks.Command(action="approve", revision=1))
    cmd = tasks.Command(action="approve", revision=2)
    results = await asyncio.gather(
        tasks.transition(plan.id, cmd), tasks.transition(plan.id, cmd), return_exceptions=True
    )
    assert sum(isinstance(result, HTTPException) for result in results) == 1
    await asyncio.gather(*list(queue._workers.values()))
    await workspace.close()
    restored = await tasks.transition(plan.id, tasks.Command(action="check", revision=3))
    assert restored.outputs[-1].asset_id == "image"
    await api.delete_note(note.id, 1)
    with pytest.raises(HTTPException):
        await tasks.transition(plan.id, tasks.Command(action="approve", revision=4))
    runner.assert_awaited_once()


@pytest.mark.asyncio
async def test_tool_snapshot_and_replanning(workspace: DatabaseManager) -> None:
    plan = await tasks.create(tasks.Brief(goal="Storyboards", planner="offline"))
    assert not plan.outputs
    assert [c.tool for c in plan.calls] == ["prompt", "shot_list", "checklist"]
    await workspace.close()
    restored = await tasks.load(plan.id, None)
    assert restored.calls == plan.calls
    revised = await tasks.transition(plan.id, tasks.Command(
        action="revise", revision=1, replacement=tasks.Brief(goal="Proofread", planner="offline")
    ))
    assert [c.tool for c in revised.calls] == ["checklist"]
    with pytest.raises(HTTPException):
        await tasks.transition(plan.id, tasks.Command(action="approve", revision=1))
    done = await tasks.transition(plan.id, tasks.Command(action="approve", revision=2))
    assert done.status == "completed"
    assert [o.step for o in done.outputs] == ["brief", "checklist"]
    assert done.outputs[-1].text == revised.calls[0].document()


@pytest.mark.asyncio
async def test_unavailable_planner_never_falls_back(
    workspace: DatabaseManager, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from unittest.mock import AsyncMock

    monkeypatch.setattr(tasks, "propose", AsyncMock(side_effect=ValueError("invalid")))
    with pytest.raises(HTTPException) as error:
        await tasks.create(tasks.Brief(goal="Poster", planner="llama"))
    assert error.value.status_code == 503
    assert not await tasks.history()


@pytest.mark.asyncio
async def test_refine_resume_and_recheck(workspace: DatabaseManager) -> None:
    plan = await tasks.create(tasks.Brief(goal="Storyboard, 5 shots", planner="offline", corrections=2))

    async def advance(action: str) -> None:
        nonlocal plan
        plan = await tasks.transition(plan.id, tasks.Command(action=action, revision=plan.revision))

    await advance("approve")
    assert plan.status == "refining"
    await advance("check")
    assert plan.attempts == 1
    assert len([o for o in plan.outputs if o.step == "shot_list"]) == 2
    await advance("pause")
    await workspace.close()
    with pytest.raises(HTTPException):
        await advance("check")
    await advance("resume")
    await advance("check")
    assert plan.status == "completed"
    assert [r.result for r in plan.rounds] == ["corrected", "passed"]


@pytest.mark.asyncio
async def test_bounded_correction_stops_before_render(
    workspace: DatabaseManager, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from unittest.mock import AsyncMock

    from app.core.agent_planner import Proposal, ToolCall
    from app.core.agent_quality import Review

    plan = await tasks.create(tasks.Brief(
        goal="Poster", planner="offline", model="local.safetensors", corrections=1,
    ))
    reviews = [Review(findings=["Conflict"], replacement=Proposal(calls=[
        ToolCall(tool="prompt", items=[name]), plan.calls[1]
    ])) for name in ("First", "Second")]
    monkeypatch.setattr(tasks, "evaluate", AsyncMock(side_effect=reviews))
    for action in ("approve", "check", "check", "takeover", "resume"):
        plan = await tasks.transition(plan.id, tasks.Command(action=action, revision=plan.revision))
    assert plan.status == "attention"
    assert plan.calls[0].items == ["First"]
    with pytest.raises(HTTPException):
        await tasks.transition(plan.id, tasks.Command(action="approve", revision=plan.revision))
    done = await tasks.transition(plan.id, tasks.Command(action="accept", revision=plan.revision))
    assert done.status == "review" and not any(o.run_id for o in done.outputs)


@pytest.mark.asyncio
async def test_stop_during_correction_discards_late_result(
    workspace: DatabaseManager, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.core.agent_quality import Review

    plan = await tasks.create(tasks.Brief(goal="Poster", planner="offline", corrections=2))
    await tasks.transition(plan.id, tasks.Command(action="approve", revision=1))

    async def interrupt(*args: object) -> Review:
        await tasks.transition(plan.id, tasks.Command(action="stop", revision=2))
        return Review(findings=[])

    monkeypatch.setattr(tasks, "evaluate", interrupt)
    with pytest.raises(HTTPException):
        await tasks.transition(plan.id, tasks.Command(action="check", revision=2))
    stopped = await tasks.load(plan.id, None)
    assert stopped.status == "stopped" and not stopped.rounds


@pytest.mark.asyncio
@pytest.mark.parametrize("readable", [True, False])
async def test_image_review_never_implicitly_rerenders(
    workspace: DatabaseManager, monkeypatch: pytest.MonkeyPatch, readable: bool,
) -> None:
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    plan = await tasks.create(tasks.Brief(goal="Poster", model="demo", corrections=1))
    plan.cursor = 1
    plan.status = "running"
    plan.outputs.append(tasks.Output(step="image", revision=1, run_id="one"))
    await tasks.save(plan)
    result = SimpleNamespace(status="succeeded", outputs={"asset_id": "art"})
    monkeypatch.setattr(tasks.creative_tasks.store, "get_task", AsyncMock(return_value=result))
    inspection = tasks.ImageReview(readable=readable, findings=["Blank or unavailable"])
    monkeypatch.setattr(tasks, "review_image", AsyncMock(return_value=inspection))
    render = AsyncMock()
    monkeypatch.setattr(tasks, "render", render)
    plan = await tasks.transition(plan.id, tasks.Command(action="check", revision=2))
    assert plan.status == "attention" and plan.cursor == 1
    await workspace.close()
    if readable:
        done = await tasks.transition(plan.id, tasks.Command(action="accept", revision=3))
        assert done.status == "completed" and done.cursor == 2
    else:
        with pytest.raises(HTTPException):
            await tasks.transition(plan.id, tasks.Command(action="accept", revision=3))
        retry = await tasks.transition(plan.id, tasks.Command(action="retry", revision=3))
        assert retry.status == "review" and retry.cursor == 1
        assert retry.outputs[-1].status == "rejected"
    render.assert_not_called()
