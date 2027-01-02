"""Local, revision-bound tasks. No remote inference or payment routes."""

from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import uuid4

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.core.agent_image_review import ImageReview, review_image
from app.core.agent_vision import Critique, critique, vision_ready
from app.core.agent_quality import evaluate
from app.core.agent_planner import Mode, ToolCall, propose
from app.core.creative_tasks import CreativeQueueFull, creative_tasks
from app.core.workers import run_blocking
from app.runners.creative_runner import creative_runner
from app.runtime.engine_manager import engine_manager
from app.schemas.creative import CreativeActionRequest, CreativeActionResult, CreativeActionType
from app.schemas.engine import EngineOwnership, EngineStatus, EngineType
from app.storage.task_store import TERMINAL_STATUSES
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
    planner: Mode = "brief"
    background: bool = False
    vision: bool = False
    corrections: int = Field(default=0, ge=0, le=3)
    notes: list[Pin] = Field(default_factory=list, max_length=8)
    model: Key | None = None
    images: int = Field(default=1, ge=1, le=4)
    ratio: Literal["1:1", "16:9", "9:16"] = "1:1"


class Output(BaseModel):
    step: Literal["brief", "image", "manual", "prompt", "shot_list", "checklist"]
    revision: int
    created_at: str = Field(default_factory=now)
    text: str | None = None
    run_id: str | None = None
    asset_id: str | None = None
    inspection: ImageReview | None = None
    visual: Critique | None = None
    visual_unavailable: bool = False
    status: str = "completed"


class QualityRound(BaseModel):
    revision: int
    findings: list[str]
    result: Literal["passed", "corrected", "attention", "accepted"]


class Plan(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid4()))
    revision: int = 1
    brief: Brief
    calls: list[ToolCall] = Field(default_factory=list)
    rounds: list[QualityRound] = Field(default_factory=list)
    pending: Literal["refining", "attention"] | None = None
    attempts: int = 0
    status: Literal["refining", "attention", "review", "running", "paused", "manual", "stopped", "completed", "blocked"] = "review"
    outputs: list[Output] = Field(default_factory=list)
    created_at: str = Field(default_factory=now)
    updated_at: str = Field(default_factory=now)
    cursor: int = 0


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    project_id: Key | None = None
    revision: Revision
    action: Literal["retry", "accept", "approve", "pause", "resume", "takeover", "deliver", "stop", "revise", "check"]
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
    if brief.vision and not brief.model:
        raise HTTPException(422, "Visual review requires a local image step")
    if brief.model and any(part in brief.model for part in ("/", "\\", "..", ":")):
        raise HTTPException(422, "Select a local checkpoint filename")
    return await memory.context(brief.project_id, brief.notes)


async def plan_tools(brief: Brief) -> list[ToolCall]:
    await validate(brief)
    try:
        calls = await propose(brief.planner, brief.goal, brief.ratio, bool(brief.model))
    except (ValueError, KeyError, IndexError, TypeError, httpx.HTTPError) as exc:
        raise HTTPException(
            503, "Local planning unavailable or invalid. Start the managed model or choose offline planning."
        ) from exc
    # Memory may have changed while a local model was responding.
    if brief.planner == "llama":
        await validate(brief)
    return calls


@router.post("")
async def create(brief: Brief) -> Plan:
    plan = Plan(brief=brief, calls=await plan_tools(brief))
    db = await memory.db_manager.get_connection()
    await db.execute(
        "INSERT INTO agent_plans(id,project_id,revision,content,updated_at) VALUES (?,?,?,?,?)",
        (plan.id, brief.project_id, plan.revision, plan.model_dump_json(), plan.updated_at),
    )
    await db.commit()
    return plan


def local_ready() -> bool:
    engine = engine_manager.get_engine("managed_comfyui")
    return bool(
        engine and engine.ownership == EngineOwnership.MANAGED
        and engine.status == EngineStatus.RUNNING
        and engine.engine_type == EngineType.COMFYUI
        and engine.endpoint_url.startswith("http://127.0.0.1:")
        and engine.endpoint_url.split(":")[-1].isdigit()
        and engine.endpoint_url.count(":") == 2
    )


async def render(plan: Plan, notes: list[str]) -> Plan:
    if not plan.brief.model or not await run_blocking(local_ready):
        raise HTTPException(409, "Start the managed local engine. Cloud fallback is disabled.")
    token = uuid4()
    prompt = next((call.items[0] for call in plan.calls if call.tool == "prompt"), plan.brief.goal)
    request = CreativeActionRequest(
        project_id=plan.brief.project_id,
        action=CreativeActionType.TXT2IMG,
        prompt="\n".join([prompt, *notes]),
        connection_id="managed_comfyui",
        model=plan.brief.model,
        aspect_ratio=plan.brief.ratio,
        seed=token.int % (2**31),
    )
    plan.outputs.append(Output(step="image", revision=plan.revision,
                               run_id=f"task_{token}", status="queued"))
    plan.status = "running"
    await save(plan)

    async def guarded(req: CreativeActionRequest, run_id: str) -> CreativeActionResult:
        current = await load(plan.id, plan.brief.project_id)
        if current.revision != plan.revision or current.status != "running":
            raise PermissionError("Task changed before dispatch")
        if not await run_blocking(local_ready):
            raise PermissionError("Local engine unavailable")
        await validate(current.brief)
        return await creative_runner.execute(req, run_id)

    try:
        await creative_tasks.submit(request, guarded, reservation=token)
    except CreativeQueueFull:
        plan.status = "review"
        plan.outputs[-1].status = "queue-full"
        return await save(plan)
    return plan


def advance_image(plan: Plan) -> None:
    plan.pending = None
    plan.cursor += 1
    plan.status = "completed" if plan.cursor > plan.brief.images else "review"


async def reconcile(plan: Plan) -> Plan:
    output = plan.outputs[-1]
    task = await creative_tasks.store.get_task(output.run_id or "")
    if task is None:
        # Never infer a safe retry from a missing or delayed queue record.
        raise HTTPException(409, "Run unconfirmed. Check again before taking action.")
    if task.status not in TERMINAL_STATUSES:
        return plan
    output.status = task.status
    output.asset_id = task.outputs.get("asset_id")
    if task.status in ("cached", "succeeded") and output.asset_id:
        if plan.brief.corrections or plan.brief.vision:
            output.inspection = await review_image(output.asset_id, plan.brief.project_id, plan.brief.ratio)
            if output.inspection.findings:
                plan.pending = plan.status = "attention"
                return await save(plan)
        if plan.brief.vision:
            brief = plan.brief
            prompt = next((c.items[0] for c in plan.calls if c.tool == "prompt"), brief.goal)
            try:
                await validate(brief)
                report = await critique(output.asset_id, brief.project_id, brief.goal, prompt)
                await validate(brief)
            except HTTPException:
                report = None
            output.visual = report
            output.visual_unavailable = report is None
            if report is None or not report.passed:
                plan.pending = plan.status = "attention"
                return await save(plan)
        advance_image(plan)
    elif task.status in ("interrupted", "outcome-unknown"):
        plan.status = "blocked"
    else:
        plan.status = "paused"
    return await save(plan)


def finish_documents(plan: Plan) -> None:
    plan.pending = None
    plan.status = "review" if plan.brief.model else "completed"


async def refine(plan: Plan) -> Plan:
    brief = plan.brief
    await validate(brief)
    try:
        review = await evaluate(brief.planner, brief.goal, brief.ratio, plan.calls)
    except (ValueError, TypeError, KeyError, IndexError, httpx.HTTPError):
        plan.pending = plan.status = "attention"
        plan.rounds.append(QualityRound(
            revision=plan.revision, findings=["Local review unavailable or invalid."], result="attention"
        ))
        return await save(plan)
    await validate(brief)
    change = review.replacement
    record = QualityRound(revision=plan.revision, findings=review.findings, result="passed")
    if not review.findings:
        finish_documents(plan)
    elif not change or change.calls == plan.calls or plan.attempts >= brief.corrections:
        record.result = "attention"
        plan.pending = plan.status = "attention"
    else:
        record.result = "corrected"
        plan.attempts += 1
        for previous, updated in zip(plan.calls, change.calls, strict=True):
            if updated != previous:
                plan.outputs.append(Output(
                    step=updated.tool, revision=plan.revision, text=updated.document()
                ))
        plan.calls = change.calls
    plan.rounds.append(record)
    return await save(plan)


@router.get("/vision-ready")
async def vision_capability() -> bool:
    return await vision_ready()


@router.get("/{task_id}")
async def task_snapshot(task_id: str, project_id: str | None = None) -> Plan:
    return await load(task_id, project_id)


_checking: set[str] = set()


@router.post("/{task_id}")
async def transition(task_id: str, command: Command) -> Plan:
    if command.action != "check":
        return await apply_command(task_id, command)
    # A manual refresh and the local worker must not start duplicate model reviews.
    if task_id in _checking:
        return await load(task_id, command.project_id)
    _checking.add(task_id)
    try:
        return await apply_command(task_id, command)
    finally:
        _checking.discard(task_id)


async def apply_command(task_id: str, command: Command) -> Plan:
    plan = await load(task_id, command.project_id)
    if plan.revision != command.revision:
        raise HTTPException(409, "Review the current task revision")
    action, status = command.action, plan.status
    if status in ("stopped", "completed"):
        raise HTTPException(409, "Task already closed")
    if action == "check" and status == "refining":
        return await refine(plan)
    if status == "attention" and plan.outputs[-1].inspection and action in ("accept", "retry"):
        output = plan.outputs[-1]
        if action == "retry":
            # Re-enter the approval gate without queuing a render.
            plan.pending = None
            plan.status = "review"
            output.status = "rejected"
        else:
            await validate(plan.brief)
            check = await review_image(output.asset_id or "", plan.brief.project_id, plan.brief.ratio)
            if not check.readable or check != output.inspection:
                raise HTTPException(409, "Image unavailable or changed. Review a new render.")
            output.status = "accepted"
            advance_image(plan)
        return await save(plan)
    if action == "accept" and status == "attention":
        await validate(plan.brief)
        plan.rounds.append(QualityRound(revision=plan.revision, findings=[], result="accepted"))
        finish_documents(plan)
        return await save(plan)
    if action == "check" and status in ("running", "blocked"):
        return await reconcile(plan)
    if action == "stop":
        plan.status = "stopped"
        await save(plan)
        if status == "running":
            await creative_tasks.cancel(plan.outputs[-1].run_id or "")
        return plan
    elif action == "pause" and status in ("review", "refining"):
        plan.status = "paused"
    elif action == "resume" and status in ("paused", "manual"):
        plan.status = plan.pending or "review"
    elif action == "takeover" and status in ("review", "paused", "attention", "refining"):
        plan.status = "manual"
    elif action == "deliver" and status == "manual" and command.delivery:
        plan.outputs.append(Output(step="manual", revision=plan.revision, text=command.delivery))
        plan.status = "completed"
    elif action == "revise" and status in ("review", "paused", "manual", "attention") and command.replacement:
        if command.replacement.project_id != plan.brief.project_id:
            raise HTTPException(409, "Cannot move a task between projects")
        plan.calls = await plan_tools(command.replacement)
        plan.brief = command.replacement
        plan.pending = None
        plan.attempts = 0
        plan.cursor = 0
        plan.status = "review"
    elif action == "approve" and status == "review":
        notes = await validate(plan.brief)
        if plan.cursor:
            return await render(plan, notes)
        sections = ["# Creative brief", plan.brief.goal]
        if notes:
            sections.extend(["## Selected direction", *notes])
        if plan.brief.model:
            sections.extend(["## Production", f"{plan.brief.images} × {plan.brief.ratio} · {plan.brief.model}"])
        plan.outputs.append(Output(step="brief", revision=plan.revision, text="\n\n".join(sections)))
        for call in plan.calls:
            plan.outputs.append(Output(step=call.tool, revision=plan.revision, text=call.document()))
        plan.cursor = 1
        if plan.calls and plan.brief.corrections:
            plan.pending = plan.status = "refining"
        else:
            finish_documents(plan)
    else:
        raise HTTPException(409, "Action unavailable in this state")
    return await save(plan)
