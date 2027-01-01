"""Apply server-read receipts to existing CowBot holds, never create authority."""

from decimal import Decimal
from pathlib import Path

import aiosqlite
from pydantic import BaseModel

from app.core.workers import run_blocking
from app.schemas.cowbot_billing import Statement


_ACCOUNT_SCOPE = """h.account=?
                 AND json_extract(g.approval,'$.scope.account')=h.account
                 AND json_extract(g.approval,'$.scope.task')=h.task
                 AND json_extract(g.approval,'$.scope.payer')='cowbot'
                 AND json_extract(g.approval,'$.scope.currency')='USD_MICRO'"""


class TaskCharge(BaseModel):
    task: str
    request_id: str
    reserved_usd: Decimal
    charged_usd: Decimal | None


class DesktopStatement(Statement):
    task_charges: list[TaskCharge]


async def desktop_statement(path: Path, statement: Statement) -> DesktopStatement:
    """Only the local journal can associate usage with a task."""
    charges: list[TaskCharge] = []
    if await run_blocking(path.is_file):
        async with aiosqlite.connect(path.as_uri() + "?mode=ro", uri=True) as db:
            rows = await db.execute_fetchall(
                """SELECT h.task, h.request, h.maximum, h.charged
                   FROM holds h JOIN grants g USING(account,task)
                   WHERE """ + _ACCOUNT_SCOPE + " ORDER BY h.rowid DESC LIMIT 200",
                (statement.uid,),
            )
        for task, request, maximum, charged in rows:
            charges.append(
                TaskCharge(
                    task=task,
                    request_id=request,
                    reserved_usd=Decimal(maximum).scaleb(-6),
                    charged_usd=None if charged is None else Decimal(charged).scaleb(-6),
                )
            )
    return DesktopStatement(**statement.model_dump(), task_charges=charges)


class Reconciliation(BaseModel):
    settled: int = 0
    pending: int = 0


async def reconcile(path: Path, statement: Statement) -> Reconciliation:
    result = Reconciliation()
    if not await run_blocking(path.is_file):
        return result
    async with aiosqlite.connect(path.as_uri() + "?mode=rw", uri=True) as db:
        await db.execute("BEGIN IMMEDIATE")
        rows = await db.execute_fetchall(
            """SELECT h.task, h.request, h.maximum, json_extract(g.approval,'$.scope.model')
               FROM holds h JOIN grants g USING(account,task)
               WHERE h.charged IS NULL AND """ + _ACCOUNT_SCOPE,
            (statement.uid,),
        )
        for task, request, maximum, model in rows:
            amount = statement.match(statement.uid, request, model)
            if amount is None or amount > maximum:
                result.pending += 1
                continue
            await db.execute(
                """UPDATE holds SET charged=? WHERE account=? AND task=?
                   AND request=? AND charged IS NULL""",
                (amount, statement.uid, task, request),
            )
            result.settled += 1
        await db.commit()
    return result
