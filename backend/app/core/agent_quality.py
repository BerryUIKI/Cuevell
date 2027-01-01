"""Inspect approved local tools without accepting new actions or destinations."""

import json
import re

from pydantic import BaseModel, ConfigDict, Field

from app.core.agent_planner import Line, Mode, Proposal, ToolCall, local_completion


class Review(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    findings: list[Line] = Field(max_length=12)
    replacement: Proposal | None = None


def shot_count(goal: str) -> int | None:
    match = re.search(r"(?<!\d)(\d{1,3})\s*(?:shots?\b|frames?\b|panels?\b|个?镜头|格分镜)", goal, re.I)
    return int(match[1]) if match else None


def inspect(goal: str, ratio: str, calls: list[ToolCall]) -> Review:
    findings: list[str] = []
    revised: list[ToolCall] = []
    for call in calls:
        items = list(dict.fromkeys(call.items))
        if items != call.items:
            findings.append(f"Duplicate entries in {call.tool}.")
        if any(re.search(r"\b(?:TODO|TBD)\b|\[insert .+?\]", item, re.I) for item in items):
            findings.append(f"Unresolved placeholder in {call.tool}.")
        if call.tool == "prompt" and ratio not in items[0]:
            findings.append(f"Prompt needs the selected {ratio} framing.")
            if len(items[0]) < 1170:
                items[0] += f" Compose for {ratio}."
        if call.tool == "checklist" and len(items) < 2:
            findings.append("Checklist needs a second distinct check.")
            items.append(f"Verify composition at {ratio}.")
        if call.tool == "shot_list":
            count = shot_count(goal)
            target = count if count is not None else max(len(items), 2)
            if len(items) != target:
                findings.append(f"Expected {target} shots, found {len(items)}.")
                if 1 <= target <= 8:
                    if target < len(items):
                        items = items[:target - 1] + [items[-1]] if target > 1 else items[:1]
                    for direction in (
                        "Cut to a reverse angle to reveal the surroundings.",
                        "Track the subject from the side.",
                        "Frame the subject from above to show spatial relationships.",
                        "Hold a close-up on texture and material.",
                        "Pull back to reveal the wider setting.",
                        "Show the scene from the subject’s point of view.",
                        "Return to the opening composition with a changed focus.",
                    ):
                        if len(items) < target and direction not in items:
                            items.insert(max(1, len(items) - 1), direction)
        revised.append(ToolCall(tool=call.tool, items=items))
    replacement = Proposal(calls=revised) if revised != calls else None
    return Review(findings=findings, replacement=replacement)


async def evaluate(mode: Mode, goal: str, ratio: str, calls: list[ToolCall]) -> Review:
    checks = inspect(goal, ratio, calls)
    if mode != "llama":
        return checks
    # Only the original planning inputs and generated tool arguments are in scope.
    payload = {
        "messages": [
            {"role": "system", "content": (
                "Critique creative outputs against the goal for relevance, continuity and completeness. "
                "Return JSON with findings (short strings) and replacement (null or an object with "
                "the complete calls array). Correct specific defects only. Preserve tool names, order "
                "and language. A prompt has one item. Other tools have 1 to 8. "
                'If adequate, return {"findings":[],"replacement":null}.'
            )},
            {"role": "user", "content": json.dumps({
                "goal": goal, "ratio": ratio, "checks": checks.findings,
                "calls": [c.model_dump() for c in calls],
            })},
        ],
        "temperature": 0,
        "max_tokens": 1800,
        "response_format": {"type": "json_object"},
    }
    result = Review.model_validate_json(await local_completion(payload))
    candidate = result.replacement
    if candidate and [c.tool for c in candidate.calls] != [c.tool for c in calls]:
        raise ValueError("Changed tool scope")
    if not result.findings:
        return checks
    result.findings = (checks.findings + result.findings)[:12]
    return result
