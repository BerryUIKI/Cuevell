from pathlib import Path
from unittest.mock import MagicMock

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
