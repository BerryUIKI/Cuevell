"""Stateless local text inference. No task, memory or billing access."""

from typing import Literal

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from app.core.agent_planner import local_completion


class SessionText(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    intent: Literal["ask", "enhance"]
    prompt: str = Field(min_length=1, max_length=4000)
    context: str = Field(default="", max_length=4000)


async def respond(request: SessionText) -> dict[str, str]:
    instruction = (
        "Give concise creative advice in the user's language. Respond in text only."
        if request.intent == "ask"
        else "Rewrite the request as a precise image prompt. Preserve intent. Return only the prompt."
    )
    messages = [{"role": "system", "content": instruction}]
    if request.context:
        messages.append({"role": "user", "content": "Earlier turns for reference:\n" + request.context})
    messages.append({"role": "user", "content": request.prompt})
    try:
        answer = await local_completion({"messages": messages, "max_tokens": 512})
        if not answer.strip():
            raise ValueError("Empty response")
    except (ValueError, httpx.HTTPError, KeyError, IndexError, TypeError) as error:
        raise HTTPException(status_code=503, detail="Local text model unavailable") from error
    return {"text": answer.strip()}
