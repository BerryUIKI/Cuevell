"""Resume authorized local checks for the lifetime of the Desktop backend."""

import asyncio
import logging
from datetime import datetime, timezone

from fastapi import HTTPException

from app.api import agent_tasks as tasks
from app.api import agent_workspace as memory

logger = logging.getLogger(__name__)


async def check_one(task_id: str, project: str | None, revision: int) -> None:
    try:
        await tasks.transition(task_id, tasks.Command(
            project_id=project, revision=revision, action="check",
        ))
    except HTTPException as exc:
        if exc.status_code != 409:
            raise
        plan = await tasks.load(task_id, project)
        if plan.revision != revision:
            return
        if plan.status == "refining":
            plan.pending = plan.status = "attention"
            plan.rounds.append(tasks.QualityRound(
                revision=revision, findings=["Review memory permissions before continuing."],
                result="attention",
            ))
        elif plan.status == "running":
            # The plan reservation precedes queue submission. Give it time to appear.
            age = datetime.now(timezone.utc) - datetime.fromisoformat(plan.updated_at)
            if age.total_seconds() < 30:
                return
            plan.status = "blocked"
        else:
            return
        await tasks.save(plan)


async def sweep() -> None:
    db = await memory.db_manager.get_connection()
    rows = await db.execute_fetchall(
        """SELECT id, project_id, revision FROM agent_plans
           WHERE json_extract(content, '$.brief.background') = 1
           AND json_extract(content, '$.status') IN ('running', 'refining')
           ORDER BY updated_at"""
    )
    for row in rows:
        try:
            await check_one(row["id"], row["project_id"], row["revision"])
        except HTTPException:
            # A task may have been stopped, revised or deleted since the snapshot.
            continue
        except Exception:
            logger.warning("Agent background check failed", exc_info=True)


async def run_worker() -> None:
    while True:
        try:
            await sweep()
        except Exception:
            logger.warning("Agent background scan failed", exc_info=True)
        await asyncio.sleep(2)
