"""Local, revision-bound tasks. No remote inference or payment routes."""

from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.api import agent_workspace as memory
from app.api.agent_workspace import Key, Pin, Revision

router = APIRouter(prefix="/api/v1/agent/workspace/tasks", tags=["Agent workspace"])
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


class Brief(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    project_id: Key | None = None
    goal: Text
    notes: list[Pin] = Field(default_factory=list, max_length=8)
    model: Key | None = None
    images: int = Field(default=1, ge=1, le=4)
    ratio: Literal["1:1", "16:9", "9:16"] = "1:1"


class Output(BaseModel):
    step: Literal["brief", "image", "manual"]
    revision: int
    created_at: str = Field(default_factory=now)
    text: str | None = None
    run_id: str | None = None
    asset_id: str | None = None
    status: str = "completed"


class Plan(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid4()))
    revision: int = 1
    brief: Brief
    status: Literal["review", "running", "paused", "manual", "stopped", "completed", "blocked"] = "review"
    outputs: list[Output] = Field(default_factory=list)
    created_at: str = Field(default_factory=now)
    updated_at: str = Field(default_factory=now)
    cursor: int = 0


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    project_id: Key | None = None
    revision: Revision
    action: Literal["approve", "pause", "resume", "takeover", "deliver", "stop", "revise", "check"]
    replacement: Brief | None = None
    delivery: Text | None = None


async def save(plan: Plan) -> Plan:
    db = await memory.db_manager.get_connection()
    previous = plan.revision
    plan.revision += 1
    plan.updated_at = now()
    changed = await db.execute(
        """UPDATE agent_plans SET revision=?, content=?, updated_at=?
           WHERE id=? AND revision=? AND project_id IS ?""",
        (plan.revision, plan.model_dump_json(), plan.updated_at, plan.id,
         previous, plan.brief.project_id),
    )
    await db.commit()
    if not changed.rowcount:
        raise HTTPException(409, "Task changed. Refresh before continuing.")
    return plan


async def load(task_id: str, project_id: str | None) -> Plan:
    db = await memory.db_manager.get_connection()
    rows = await db.execute_fetchall(
        "SELECT content FROM agent_plans WHERE id=? AND project_id IS ?", (task_id, project_id)
    )
    if not rows:
        raise HTTPException(404, "Task unavailable")
    return Plan.model_validate_json(rows[0][0])


@router.get("")
async def history(project_id: str | None = None) -> list[Plan]:
    db = await memory.db_manager.get_connection()
    rows = await db.execute_fetchall(
        "SELECT content FROM agent_plans WHERE project_id IS ? ORDER BY updated_at DESC LIMIT 100",
        (project_id,),
    )
    return [Plan.model_validate_json(row[0]) for row in rows]


async def validate(brief: Brief) -> list[str]:
    await memory.require_project(brief.project_id)
    if brief.model and any(part in brief.model for part in ("/", "\\", "..", ":")):
        raise HTTPException(422, "Select a local checkpoint filename")
    return await memory.context(brief.project_id, brief.notes)


@router.post("")
async def create(brief: Brief) -> Plan:
    await validate(brief)
    plan = Plan(brief=brief)
    db = await memory.db_manager.get_connection()
    await db.execute(
        "INSERT INTO agent_plans(id,project_id,revision,content,updated_at) VALUES (?,?,?,?,?)",
        (plan.id, brief.project_id, plan.revision, plan.model_dump_json(), plan.updated_at),
    )
    await db.commit()
    return plan


@router.post("/{task_id}")
async def transition(task_id: str, command: Command) -> Plan:
    plan = await load(task_id, command.project_id)
    if plan.revision != command.revision:
        raise HTTPException(409, "Review the current task revision")
    action, status = command.action, plan.status
    if status in ("stopped", "completed"):
        raise HTTPException(409, "Task already closed")
    if action == "stop":
        plan.status = "stopped"
    elif action == "pause" and status == "review":
        plan.status = "paused"
    elif action == "resume" and status in ("paused", "manual"):
        plan.status = "review"
    elif action == "takeover" and status in ("review", "paused"):
        plan.status = "manual"
    elif action == "deliver" and status == "manual" and command.delivery:
        plan.outputs.append(Output(step="manual", revision=plan.revision, text=command.delivery))
        plan.status = "completed"
    elif action == "revise" and status in ("review", "paused", "manual") and command.replacement:
        if command.replacement.project_id != plan.brief.project_id:
            raise HTTPException(409, "Cannot move a task between projects")
        await validate(command.replacement)
        plan.brief = command.replacement
        plan.cursor = 0
        plan.status = "review"
    elif action == "approve" and status == "review":
        notes = await validate(plan.brief)
        if plan.cursor:
            raise HTTPException(409, "Image execution unavailable")
        sections = ["# Creative brief", plan.brief.goal]
        if notes:
            sections.extend(["## Selected direction", *notes])
        if plan.brief.model:
            sections.extend(["## Production", f"{plan.brief.images} × {plan.brief.ratio} · {plan.brief.model}"])
        plan.outputs.append(Output(step="brief", revision=plan.revision, text="\n\n".join(sections)))
        plan.cursor = 1
        if not plan.brief.model:
            plan.status = "completed"
    else:
        raise HTTPException(409, "Action unavailable in this state")
    return await save(plan)
