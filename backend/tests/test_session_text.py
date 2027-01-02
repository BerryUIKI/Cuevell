from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.session_text import SessionText, respond


@pytest.mark.asyncio
@pytest.mark.parametrize("intent", ["ask", "enhance"])
async def test_local_text_only(intent: str) -> None:
    with patch("app.api.session_text.local_completion", new_callable=AsyncMock) as model:
        model.return_value = " Soft light "
        request = SessionText.model_validate({"intent": intent, "prompt": "Light?", "context": "Pool"})
        assert await respond(request) == {"text": "Soft light"}
        payload = model.await_args.args[0]
        assert set(payload) == {"messages", "max_tokens"}
        assert payload["messages"][-1]["content"] == "Light?"
        assert "Pool" in payload["messages"][1]["content"]
        model.side_effect = ValueError("offline")
        with pytest.raises(HTTPException) as exc:
            await respond(request)
        assert exc.value.status_code == 503


def test_reject_actions_and_invalid_requests() -> None:
    for fields in ({"prompt": " "}, {"intent": "generate"}, {"tools": ["execute"]}):
        with pytest.raises(ValidationError):
            SessionText.model_validate({"prompt": "Color?", "intent": "ask", **fields})
