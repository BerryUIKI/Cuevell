"""Minimal read-only account projections. Amounts are exact six-place USD."""

from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

Amount = Annotated[Decimal, Field(ge=0, max_digits=22, decimal_places=6, allow_inf_nan=False)]


class Projection(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True, hide_input_in_errors=True)


class Totals(Projection):
    available_usd: Amount
    reserved_usd: Amount
    credits_usd: Amount
    credits_reserved_usd: Amount
    total_spent_usd: Amount


class Usage(Projection):
    request_id: str | None
    model: str
    cost_usd: Amount
    status_code: int
    created_at: int
    error_code: str | None = None


class UsagePage(Projection):
    total: int = Field(ge=0)
    data: list[Usage] = Field(max_length=200)


class Statement(Projection):
    uid: str
    totals: Totals
    usage: UsagePage

    def match(self, uid: str, request_id: str, model: str) -> int | None:
        """Return micro-USD only for an unambiguous, complete account window."""
        if uid != self.uid or not request_id or self.usage.total != len(self.usage.data):
            return None
        matches = [row for row in self.usage.data if row.request_id == request_id]
        if len(matches) != 1 or matches[0].model != model:
            return None
        if matches[0].error_code or not 200 <= matches[0].status_code < 300:
            return None
        return int(matches[0].cost_usd * 1_000_000)
