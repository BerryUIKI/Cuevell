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
