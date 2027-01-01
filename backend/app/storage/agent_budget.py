"""Local reservation journal for trusted, bounded quotes. No dispatch authority."""

import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, AsyncIterator, NamedTuple

import aiosqlite
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Identifier = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=256)]
Amount = Annotated[int, Field(strict=True, ge=0, le=2**63 - 1)]


class Scope(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)
    account: Identifier
    task: Identifier
    project: Identifier | None
    payer: Identifier
    model: Identifier
    price_revision: Identifier
    currency: Identifier


class Grant(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)
    scope: Scope
    ceiling: Amount
    expires_at: Amount


class Quote(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)
    scope: Scope
    request_id: Identifier
    maximum: Amount
    expires_at: Amount


class Balance(NamedTuple):
    approved: int
    reserved: int
    settled: int
    remaining: int


class BudgetJournal:
    """Amounts use the payer's integer minor units. Supply an app-owned database."""

    def __init__(self, path: Path) -> None:
        self.path = path

    async def initialize(self) -> None:
        async with aiosqlite.connect(self.path) as db:
            await db.executescript("""
                CREATE TABLE IF NOT EXISTS grants (
                    account TEXT, task TEXT, approval TEXT NOT NULL,
                    PRIMARY KEY(account, task)
                );
                CREATE TABLE IF NOT EXISTS holds (
                    account TEXT, task TEXT, request TEXT, maximum INTEGER NOT NULL,
                    charged INTEGER, PRIMARY KEY(account, request),
                    FOREIGN KEY(account, task) REFERENCES grants(account, task)
                );
                CREATE INDEX IF NOT EXISTS task_holds ON holds(account, task);
            """)

    async def record_approval(self, grant: Grant) -> None:
        """Called only after explicit budget consent, never from a proposal payload."""
        async with aiosqlite.connect(self.path) as db:
            if grant.expires_at <= time.time():
                raise PermissionError("Approval expired")
            await db.execute(
                "INSERT INTO grants VALUES (?, ?, ?)",
                (grant.scope.account, grant.scope.task, grant.model_dump_json()),
            )
            await db.commit()

    @asynccontextmanager
    async def _transaction(
        self, scope: Scope
    ) -> AsyncIterator[tuple[aiosqlite.Connection, Grant]]:
        async with aiosqlite.connect(self.path) as db:
            await db.execute("PRAGMA foreign_keys=ON")
            await db.execute("BEGIN IMMEDIATE")
            rows = await db.execute_fetchall(
                "SELECT approval FROM grants WHERE account=? AND task=?",
                (scope.account, scope.task),
            )
            if not rows:
                raise PermissionError("Budget approval required")
            grant = Grant.model_validate_json(rows[0][0])
            if grant.scope != scope:
                raise PermissionError("Budget scope changed")
            yield db, grant
            await db.commit()

    @staticmethod
    async def _balance(db: aiosqlite.Connection, grant: Grant) -> Balance:
        rows = await db.execute_fetchall(
            """SELECT COALESCE(SUM(CASE WHEN charged IS NULL THEN maximum END),0),
                      COALESCE(SUM(charged),0) FROM holds WHERE account=? AND task=?""",
            (grant.scope.account, grant.scope.task),
        )
        pending, spent = rows[0]
        return Balance(grant.ceiling, pending, spent, grant.ceiling - pending - spent)

    async def balance(self, scope: Scope) -> Balance:
        async with self._transaction(scope) as (db, grant):
            return await self._balance(db, grant)

    async def reserve(self, quote: Quote) -> None:
        """Reserve once before dispatch. Timeouts leave the full amount outstanding."""
        async with self._transaction(quote.scope) as (db, grant):
            available = await self._balance(db, grant)
            if min(quote.expires_at, grant.expires_at) <= time.time():
                raise PermissionError("Quote or approval expired")
            if quote.maximum > available.remaining:
                raise PermissionError("Budget exhausted")
            await db.execute(
                "INSERT INTO holds(account,task,request,maximum) VALUES (?,?,?,?)",
                (quote.scope.account, quote.scope.task, quote.request_id, quote.maximum),
            )

    async def settle(self, scope: Scope, request_id: str, charged: int) -> None:
        """Reconcile trusted receipts even after expiry. Zero releases a confirmed void."""
        async with self._transaction(scope) as (db, _):
            key = (scope.account, scope.task, request_id)
            rows = await db.execute_fetchall(
                "SELECT maximum, charged FROM holds WHERE account=? AND task=? AND request=?",
                key,
            )
            if not rows or type(charged) is not int or not 0 <= charged <= rows[0][0]:
                raise ValueError("Invalid receipt or charge exceeds the reserved maximum")
            prior = rows[0][1]
            if prior is not None and prior != charged:
                raise ValueError("Conflicting settlement")
            await db.execute(
                "UPDATE holds SET charged=? WHERE account=? AND task=? AND request=?",
                (charged, *key),
            )
