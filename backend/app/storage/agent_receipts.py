"""Apply server-read receipts to existing CowBot holds, never create authority."""

from pathlib import Path

import aiosqlite
from pydantic import BaseModel

from app.core.workers import run_blocking
from app.schemas.cowbot_billing import Statement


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
               WHERE h.charged IS NULL AND h.account=?
                 AND json_extract(g.approval,'$.scope.account')=h.account
                 AND json_extract(g.approval,'$.scope.task')=h.task
                 AND json_extract(g.approval,'$.scope.payer')='cowbot'
                 AND json_extract(g.approval,'$.scope.currency')='USD_MICRO'""",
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
