import asyncio
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.storage.agent_budget import BudgetJournal, Grant, Quote, Scope

scope = Scope(
    account="studio", task="one", project=None, payer="credits",
    model="demo", price_revision="v1", currency="credits",
)


def quote(request: str) -> Quote:
    return Quote(scope=scope, request_id=request, maximum=70, expires_at=4102444800)


@pytest.mark.asyncio
async def test_concurrent_ceiling_and_recovery(tmp_path: Path) -> None:
    journal = BudgetJournal(tmp_path / "budget.db")
    await journal.initialize()
    await journal.record_approval(Grant(scope=scope, ceiling=100, expires_at=4102444800))
    results = await asyncio.gather(
        journal.reserve(quote("a")), journal.reserve(quote("b")), return_exceptions=True
    )
    assert results.count(None) == 1
    assert isinstance(results[1 - results.index(None)], PermissionError)
    request = ("a", "b")[results.index(None)]
    restored = BudgetJournal(journal.path)
    assert await restored.balance(scope) == (100, 70, 0, 30)
    with pytest.raises(ValueError):
        await restored.settle(scope, request, 71)
    assert await restored.balance(scope) == (100, 70, 0, 30)
    await restored.settle(scope, request, 20)
    await restored.settle(scope, request, 20)
    with pytest.raises(ValueError):
        await restored.settle(scope, request, 10)
    assert await restored.balance(scope) == (100, 0, 20, 80)


@pytest.mark.asyncio
async def test_missing_expired_and_changed_scope(tmp_path: Path) -> None:
    journal = BudgetJournal(tmp_path / "budget.db")
    await journal.initialize()
    with pytest.raises(PermissionError):
        await journal.reserve(quote("a"))
    await journal.record_approval(Grant(scope=scope, ceiling=100, expires_at=4102444800))
    with pytest.raises(PermissionError):
        await journal.reserve(quote("a").model_copy(update={"expires_at": 0}))
    for field in ("account", "task", "payer", "model", "project", "price_revision", "currency"):
        changed = scope.model_copy(update={field: "other"})
        with pytest.raises(PermissionError):
            await journal.reserve(quote("a").model_copy(update={"scope": changed}))
    assert await journal.balance(scope) == (100, 0, 0, 100)


@pytest.mark.parametrize("amount", [None, -1, True, 0.1, "5"])
def test_requires_known_integer_bound(amount: object) -> None:
    with pytest.raises(ValidationError):
        Quote.model_validate({**quote("a").model_dump(), "maximum": amount})
