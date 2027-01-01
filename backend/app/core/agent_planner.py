"""Bounded local creative planning. Suggestions never grant execution authority."""

import json
import re
from typing import Annotated, Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.core.workers import run_blocking
from app.runtime.llama_server.llama_supervisor import llama_server_supervisor as supervisor

Line = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1200)]
Mode = Literal["brief", "offline", "llama"]


class ToolCall(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    tool: Literal["prompt", "shot_list", "checklist"]
    items: list[Line] = Field(min_length=1, max_length=8)

    def document(self) -> str:
        if self.tool == "prompt":
            return "# Image prompt\n\n" + self.items[0]
        if self.tool == "shot_list":
            rows = [f"{i}. {shot}" for i, shot in enumerate(self.items, 1)]
            return "# Shot list\n\n" + "\n".join(rows)
        return "# Review checklist\n\n" + "\n".join("- [ ] " + line for line in self.items)


class Proposal(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    calls: list[ToolCall] = Field(min_length=1, max_length=3)

    @model_validator(mode="after")
    def validate_calls(self) -> "Proposal":
        if len({call.tool for call in self.calls}) != len(self.calls):
            raise ValueError("Duplicate tool")
        if any(call.tool == "prompt" and len(call.items) != 1 for call in self.calls):
            raise ValueError("Expected a single prompt")
        return self


def offline_plan(goal: str, ratio: str, render: bool) -> Proposal:
    """Derive editable creative directions without sending the brief anywhere."""
    subject = goal[:900]
    shots = re.search(r"storyboard|sequence|shot list|carousel|分镜|镜头|组图", goal, re.I)
    poster = re.search(r"poster|cover|banner|海报|封面|横幅", goal, re.I)
    calls: list[ToolCall] = []
    visual = render or poster or shots or re.search(r"prompt|image|photo|提示词|图片|摄影", goal, re.I)
    # Never replace long rendering instructions with a truncated prompt.
    if visual and len(goal) <= 900:
        layout = "clear focal point, open title area" if poster else "layered depth, directional light"
        calls.append(ToolCall(tool="prompt", items=[f"{subject}. {layout}, {ratio} framing."]))
    if shots:
        calls.append(ToolCall(tool="shot_list", items=[
            f"Establish the setting in a wide shot: {subject}",
            "Move closer to the main subject while keeping the direction of light.",
            "Close on the defining detail and leave space for the final message.",
        ]))
    checks = [f"Compare the delivery with the goal: {subject}", f"Check cropping at {ratio}."]
    if poster:
        checks.append("Verify title contrast and margins at thumbnail size.")
    if shots:
        checks.append("Check continuity of the subject and lighting across frames.")
    calls.append(ToolCall(tool="checklist", items=checks))
    return Proposal(calls=calls)


async def propose(mode: Mode, goal: str, ratio: str, render: bool) -> list[ToolCall]:
    if mode == "brief":
        return []
    if mode == "offline":
        return offline_plan(goal, ratio, render).calls
    # Send only the goal and format. Memory is resolved separately at execution.
    payload = {
        "messages": [
            {"role": "system", "content": (
                "Plan a creative task in the user's language. Return JSON only. Choose one to "
                "three distinct tools: prompt (one production-ready image prompt), shot_list "
                "(ordered shots), checklist (specific acceptance checks). Each items array "
                'has 1-8 strings. Example: {"calls":[{"tool":"checklist","items":["Verify title"]}]}'
            )},
            {"role": "user", "content": json.dumps({"goal": goal, "ratio": ratio, "render": render})},
        ],
        "response_format": {"type": "json_object"},
        "temperature": 0.2,
        "max_tokens": 1200,
    }
    return Proposal.model_validate_json(await local_completion(payload)).calls


async def local_completion(payload: dict[str, object]) -> str:
    if not await run_blocking(supervisor.is_running) or not await supervisor.check_health():
        raise ValueError("Managed planner unavailable")
    async with httpx.AsyncClient(trust_env=False, follow_redirects=False, timeout=60) as client:
        response = await client.post(
            f"http://127.0.0.1:{supervisor.port}/v1/chat/completions", json=payload
        )
        response.raise_for_status()
        raw = response.json()["choices"][0]["message"]["content"]
        if not isinstance(raw, str):
            raise ValueError("Invalid local result")
        return raw
