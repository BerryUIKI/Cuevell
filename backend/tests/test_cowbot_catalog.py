"""Catalog fixtures never contact a live provider."""

import httpx
import pytest
from pydantic import SecretStr

from app.core.cowbot_catalog import BaseRates, CatalogError, fetch_catalog

ORIGIN = "https://provider.invalid"
KEY = SecretStr("test-value")


@pytest.mark.asyncio
async def test_model_visibility_and_image_rates() -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        assert request.method == "GET"
        if request.url.path == "/api/public/models":
            assert "authorization" not in request.headers
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"id": "hidden"},
                        {
                            "id": "art",
                            "pricing_unit": "image",
                            "pricing_available": True,
                            "input_price_usd_per_mtok": 0,
                            "output_price_usd_per_mtok": 0,
                            "image_input_price_usd_per_mtok": 5,
                            "image_input_tokens_price_usd_per_mtok": 8,
                            "image_output_price_usd_per_mtok": 30,
                        },
                        {
                            "id": "partial",
                            "pricing_unit": "image",
                            "pricing_available": True,
                            "input_price_usd_per_mtok": 0,
                            "output_price_usd_per_mtok": 0,
                        },
                        {
                            "id": "text",
                            "pricing_unit": "token",
                            "pricing_available": True,
                            "input_price_usd_per_mtok": 1,
                            "output_price_usd_per_mtok": 2,
                        },
                    ]
                },
            )
        assert request.url.path == "/v1/models"
        assert request.headers["authorization"] == "Bearer test-value"
        ids = ["art", "partial", "missing", "text", "art"]
        return httpx.Response(200, json={"data": [{"id": i} for i in ids]})

    rows = await fetch_catalog(ORIGIN, KEY, transport=httpx.MockTransport(handle))
    assert [row.id for row in rows] == ["art", "partial", "missing", "text"]
    assert rows[0].rates == BaseRates(text_input=5, image_input=8, output=30)
    assert rows[1].rates is rows[2].rates is None
    assert rows[3].rates == BaseRates(text_input=1, output=2)


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [302, 401, 429, 503])
async def test_private_error_is_redacted(status: int) -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/public/models":
            return httpx.Response(200, json={"data": []})
        assert request.url.host == "provider.invalid"
        return httpx.Response(
            status, text="test-value", headers={"location": "https://other.invalid"}
        )

    with pytest.raises(CatalogError, match=f"^Catalog HTTP {status}$"):
        await fetch_catalog(ORIGIN, KEY, transport=httpx.MockTransport(handle))


@pytest.mark.asyncio
async def test_invalid_public_prices_stop_before_auth() -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        assert "authorization" not in request.headers
        return httpx.Response(
            200, json={"data": [{"id": "bad", "output_price_usd_per_mtok": -1}]}
        )

    with pytest.raises(CatalogError):
        await fetch_catalog(ORIGIN, KEY, transport=httpx.MockTransport(handle))
