"""Explicitly saved notes for the local Desktop profile. No chat ingestion."""

from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.storage.db import db_manager

router = APIRouter(prefix="/api/v1/agent/workspace", tags=["Agent workspace"])
Key = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
Revision = Annotated[int, Field(ge=1, le=2**63 - 2)]


class NoteInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    project_id: Key | None = None
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    enabled: bool = True
    shared_with: Key | None = None


class Note(NoteInput):
    id: Key
    revision: Revision


class Pin(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: Key
    revision: Revision


async def require_project(project_id: str | None) -> None:
    db = await db_manager.get_connection()
    if project_id is not None and not await db.execute_fetchall(
        "SELECT 1 FROM projects WHERE id=?", (project_id,)
    ):
        raise HTTPException(404, "Project unavailable")


@router.get("/notes")
async def notes(project_id: str | None = None) -> list[Note]:
    db = await db_manager.get_connection()
    rows = await db.execute_fetchall(
        """SELECT * FROM agent_notes WHERE project_id IS ?
           OR (enabled=1 AND shared_with=?) ORDER BY rowid DESC""",
        (project_id, project_id),
    )
    return [Note(**{**dict(row), "enabled": bool(row["enabled"])}) for row in rows]


async def context(project_id: str | None, pins: list[Pin]) -> list[str]:
    if not pins:
        return []
    available = {note.id: note for note in await notes(project_id) if note.enabled}
    result = []
    for pin in pins:
        note = available.get(pin.id)
        if not note or pin.revision != note.revision:
            raise HTTPException(409, "Memory changed or was revoked. Review the task again.")
        result.append(note.body)
    return result


async def validate_note(data: NoteInput) -> None:
    await require_project(data.project_id)
    await require_project(data.shared_with)
    if data.shared_with and (data.shared_with == data.project_id or not data.enabled):
        raise HTTPException(422, "Share only active notes with another project")


@router.post("/notes")
async def create_note(data: NoteInput) -> Note:
    await validate_note(data)
    db = await db_manager.get_connection()
    note = Note(**data.model_dump(), id=str(uuid4()), revision=1)
    await db.execute(
        """INSERT INTO agent_notes(id, project_id, body, enabled, shared_with)
           VALUES (:id,:project_id,:body,:enabled,:shared_with)""",
        note.model_dump(),
    )
    await db.commit()
    return note


@router.put("/notes/{note_id}")
async def update_note(note_id: str, revision: Revision, data: NoteInput) -> Note:
    await validate_note(data)
    db = await db_manager.get_connection()
    cursor = await db.execute(
        """UPDATE agent_notes SET body=?, enabled=?, shared_with=?, revision=revision+1
           WHERE id=? AND project_id IS ? AND revision=?""",
        (data.body, data.enabled, data.shared_with, note_id, data.project_id, revision),
    )
    await db.commit()
    if cursor.rowcount != 1:
        raise HTTPException(409, "Memory changed or is outside this project")
    return Note(**data.model_dump(), id=note_id, revision=revision + 1)


@router.delete("/notes/{note_id}")
async def delete_note(note_id: str, revision: Revision, project_id: str | None = None) -> None:
    db = await db_manager.get_connection()
    cursor = await db.execute(
        "DELETE FROM agent_notes WHERE id=? AND project_id IS ? AND revision=?",
        (note_id, project_id, revision),
    )
    await db.commit()
    if cursor.rowcount != 1:
        raise HTTPException(409, "Memory changed or is outside this project")
