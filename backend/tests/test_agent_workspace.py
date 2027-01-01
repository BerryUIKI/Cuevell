from pathlib import Path

import pytest
from fastapi import HTTPException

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
