from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.runtime.llama_server.llama_supervisor import LlamaServerSupervisor


def test_only_matching_projector_is_loaded(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    server = LlamaServerSupervisor(tmp_path)
    server.ensure_directories()
    model = server.models_dir / "vision.gguf"
    projector = server.models_dir / "vision.mmproj.gguf"
    for path in (model, projector, server.models_dir / "mmproj-other.gguf"):
        path.touch()
    assert [m.name for m in server.list_local_models()] == [model.name]
    monkeypatch.setattr(server, "get_binary_path", lambda: tmp_path / "llama-server")
    popen = MagicMock()
    popen.return_value.pid = 123
    popen.return_value.poll.return_value = None
    monkeypatch.setattr("subprocess.Popen", popen)
    monkeypatch.setattr(server.diagnostics, "attach", lambda process: None)
    assert server.start(model.name)["success"]
    assert popen.call_args.args[0][-2:] == ["--mmproj", str(projector)]
    assert server.get_pid() == 123


@pytest.mark.asyncio
async def test_local_critique_requires_vision_and_visible_evidence(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    import json

    import httpx

    from app.core import agent_vision as vision
    from app.storage.asset_store import AssetStore
    from app.storage.db import DatabaseManager

    db = DatabaseManager(tmp_path / "workspace.db")
    store = AssetStore(db, tmp_path)
    monkeypatch.setattr(vision, "asset_store", store)
    fixture = Path(__file__).resolve().parents[2] / "frontend/public/cuevell-icon-32.png"
    asset = await store.save_bytes(fixture.read_bytes(), filename="image.png", media_type="image")
    capable = False
    calls = []
    observation = {"verdict": "match", "evidence": "A white symbol is visible."}
    response = dict(subject=observation, composition=observation, style=observation)

    def respond(req: httpx.Request) -> httpx.Response:
        assert req.url.host == "127.0.0.1" and "authorization" not in req.headers
        if req.url.path == "/props":
            return httpx.Response(200, json={"modalities": {"vision": capable}})
        assert req.url.path == "/v1/chat/completions"
        parts = json.loads(req.content)["messages"][1]["content"]
        assert parts[1]["image_url"]["url"].startswith("data:image/jpeg;base64,")
        calls.append(parts[0]["text"])
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(response)}}]})

    client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: client(transport=httpx.MockTransport(respond), **kwargs))
    monkeypatch.setattr(vision.supervisor, "is_running", lambda: True)
    monkeypatch.setattr(vision.supervisor, "check_health", AsyncMock(return_value=True))

    async def evaluate() -> vision.Critique | None:
        return await vision.critique(asset.id, None, "Logo", "White")

    try:
        assert await evaluate() is None
        assert not calls
        capable = True
        report = await evaluate()
        assert report and report.passed
        observation["verdict"] = "unclear"
        report = await evaluate()
        assert report and not report.passed
        response["action"] = "render"
        assert await evaluate() is None
        store.get_absolute_path(asset).write_bytes(b"broken")
        assert await evaluate() is None
        assert len(calls) == 3
    finally:
        await db.close()
