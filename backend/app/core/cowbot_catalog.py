"""Read-only CowBot catalog. Display rates never authorize spending."""

from decimal import Decimal
from typing import Annotated

import httpx
from pydantic import BaseModel, Field, SecretStr, ValidationError

Rate = Annotated[Decimal, Field(ge=0, allow_inf_nan=False)]
ModelId = Annotated[str, Field(min_length=1)]


class CatalogError(RuntimeError):
    """Safe to display without upstream payloads or headers."""


class Model(BaseModel):
    id: ModelId


class Listing(BaseModel):
    data: list[Model]


class PublicModel(Model):
    pricing_available: bool = False
    pricing_unit: str | None = None
    input_price_usd_per_mtok: Rate | None = None
    output_price_usd_per_mtok: Rate | None = None
    image_input_price_usd_per_mtok: Rate | None = None
    image_input_tokens_price_usd_per_mtok: Rate | None = None
    image_output_price_usd_per_mtok: Rate | None = None


class PublicListing(BaseModel):
    data: list[PublicModel]


class BaseRates(BaseModel):
    """Uncached USD per million tokens, excluding discounts and schedules."""

    text_input: Rate
    image_input: Rate | None = None
    output: Rate


class CatalogEntry(Model):
    unit: str | None = None
    rates: BaseRates | None = None


def compare_catalog(public: PublicListing, allowed: Listing) -> list[CatalogEntry]:
    prices = {row.id: row for row in public.data}
    if len(prices) != len(public.data):
        raise CatalogError("Ambiguous public model prices")
    entries = []
    for model_id in dict.fromkeys(item.id for item in allowed.data):
        row = prices.get(model_id)
        entry = CatalogEntry(id=model_id, unit=row.pricing_unit if row else None)
        entries.append(entry)
        if not row or not row.pricing_available:
            continue
        if row.pricing_unit == "image":
            text = row.image_input_price_usd_per_mtok
            image = row.image_input_tokens_price_usd_per_mtok
            output = row.image_output_price_usd_per_mtok
            if image is None:
                continue
        elif row.pricing_unit == "token":
            text, image = row.input_price_usd_per_mtok, None
            output = row.output_price_usd_per_mtok
        else:
            continue
        if text is not None and output is not None:
            entry.rates = BaseRates(text_input=text, image_input=image, output=output)
    return entries


async def fetch_catalog(
    origin: str, key: SecretStr, *, transport: httpx.AsyncBaseTransport | None = None
) -> list[CatalogEntry]:
    """Use a trusted provider origin from backend settings only."""
    url = httpx.URL(origin)
    if url.scheme != "https" or not url.host or url.userinfo or url.raw_path != b"/":
        raise CatalogError("Expected an HTTPS provider origin")
    if not key.get_secret_value().strip():
        raise CatalogError("Missing provider key")
    try:
        async with httpx.AsyncClient(
            base_url=url, timeout=10, follow_redirects=False, transport=transport
        ) as client:
            public = await client.get("/api/public/models")
            public.raise_for_status()
            prices = PublicListing.model_validate_json(public.content)
            private = await client.get(
                "/v1/models",
                headers={"Authorization": f"Bearer {key.get_secret_value()}"},
            )
            private.raise_for_status()
            return compare_catalog(prices, Listing.model_validate_json(private.content))
    except httpx.HTTPStatusError as exc:
        raise CatalogError(f"Catalog HTTP {exc.response.status_code}") from None
    except (httpx.HTTPError, ValidationError, ValueError):
        raise CatalogError("Unable to read provider catalog") from None
