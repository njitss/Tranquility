from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path
from types import ModuleType, SimpleNamespace
from typing import Any

import pytest


def _load_script() -> ModuleType:
    script = Path(__file__).resolve().parents[1] / "scripts" / "real_inference_smoke.py"
    spec = importlib.util.spec_from_file_location("real_inference_smoke", script)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def _providers() -> dict[str, Any]:
    return {
        "tts": [
            {
                "id": "mock-tts",
                "models": [
                    {
                        "id": "mock-model",
                        "installed": True,
                        "hardware": {"compatible": True},
                    }
                ],
            },
            {
                "id": "kokoro-tts",
                "models": [
                    {
                        "id": "uninstalled-model",
                        "installed": False,
                        "hardware": {"compatible": True},
                    }
                ],
            },
            {
                "id": "apple-tts",
                "models": [
                    {
                        "id": "apple-system-voices",
                        "installed": True,
                        "hardware": {"compatible": True},
                    }
                ],
            },
        ],
        "stt": [
            {
                "id": "mock-stt",
                "models": [
                    {
                        "id": "mock-stt-base",
                        "installed": True,
                        "hardware": {"compatible": True},
                    }
                ],
            }
        ],
    }


def test_select_real_model_prefers_installed_apple_tts_and_skips_mocks() -> None:
    module = _load_script()
    selected = module.select_real_model(_providers(), "tts", "auto")
    assert selected is not None
    assert selected.provider["id"] == "apple-tts"
    assert selected.model["id"] == "apple-system-voices"


def test_select_real_model_honors_explicit_provider_and_reports_missing() -> None:
    module = _load_script()
    selected = module.select_real_model(_providers(), "tts", "kokoro-tts")
    assert selected is None
    with pytest.raises(ValueError, match="kokoro-tts"):
        module.require_real_model(_providers(), "tts", "kokoro-tts")
    with pytest.raises(ValueError, match="missing-provider"):
        module.require_real_model(_providers(), "tts", "missing-provider")


def test_select_real_model_returns_none_for_stt_when_only_mock_is_registered() -> None:
    module = _load_script()
    assert module.select_real_model(_providers(), "stt", "auto") is None
    assert module.select_real_model(_providers(), "stt", "mock-stt") is None


class _FakeResponse:
    def __init__(self, status_code: int = 200, payload: dict[str, Any] | None = None) -> None:
        self.status_code = status_code
        self._payload = payload or {}
        self.text = ""

    def json(self) -> dict[str, Any]:
        return self._payload


class _FakeClient:
    def __init__(self, response: _FakeResponse) -> None:
        self.response = response
        self.posts: list[tuple[str, dict[str, Any] | None]] = []

    def post(
        self, path: str, *, json: dict[str, Any] | None = None, timeout: float | None = None
    ) -> _FakeResponse:
        del timeout
        self.posts.append((path, json))
        return self.response


class _FakeWebSocket:
    def __init__(self, messages: list[str | bytes]) -> None:
        self.messages = messages
        self.sent: list[dict[str, Any]] = []

    def recv(self, timeout: float | None = None) -> str | bytes:
        del timeout
        if not self.messages:
            raise TimeoutError("no more messages")
        return self.messages.pop(0)

    def send(self, message: str) -> None:
        self.sent.append(json.loads(message))

    def __enter__(self) -> _FakeWebSocket:
        return self

    def __exit__(self, *args: object) -> bool:
        return False


def _stream_event(event_type: str, **fields: Any) -> str:
    return json.dumps({"session_id": "sess", "type": event_type, **fields})


def _sentence_event(*, byte_length: int, final: bool, chunk_index: int = 0) -> str:
    return _stream_event(
        "sentence",
        sentence_index=0,
        total_sentences=1,
        text="Hi.",
        sample_format="f32le",
        channels=1,
        sample_rate=24000,
        byte_length=byte_length,
        chunk_index=chunk_index,
        is_final_chunk=final,
    )


def test_run_synthesis_smoke_acks_multi_chunk_stream_and_allows_zero_length_final_frame(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module = _load_script()
    ws = _FakeWebSocket(
        [
            _stream_event("started", total_sentences=1, timestamp_ms=0),
            _sentence_event(byte_length=8, final=False, chunk_index=0),
            b"\x01\x02\x03\x04" * 2,
            _sentence_event(byte_length=0, final=True, chunk_index=1),
            b"",
            _stream_event("completed", total_sentences=1, timestamp_ms=2),
        ]
    )
    monkeypatch.setattr(module, "connect", lambda *args, **kwargs: ws)
    client = _FakeClient(
        _FakeResponse(payload={"session_id": "sess", "sentence_count": 1, "status": "queued"})
    )

    summary = module.run_synthesis_smoke(client, 8765, "token", 5.0, "Hi.", "en")

    assert summary["audio_frames"] == 2
    assert summary["total_audio_bytes"] == 8
    assert summary["sample_rates"] == [24000]
    assert ws.sent == [{"type": "ack", "session_id": "sess", "sentence_index": 0}]
    assert client.posts[0] == (
        "/v1/tts/speak",
        {"text": "Hi.", "sentence_pause_ms": 0, "language": "en"},
    )


def test_run_synthesis_smoke_rejects_mismatched_audio_frame_length(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module = _load_script()
    ws = _FakeWebSocket(
        [
            _stream_event("started", total_sentences=1, timestamp_ms=0),
            _sentence_event(byte_length=4, final=True),
            b"\x00\x00",
        ]
    )
    monkeypatch.setattr(module, "connect", lambda *args, **kwargs: ws)
    client = _FakeClient(
        _FakeResponse(payload={"session_id": "sess", "sentence_count": 1, "status": "queued"})
    )

    with pytest.raises(RuntimeError, match="length mismatch"):
        module.run_synthesis_smoke(client, 8765, "token", 5.0, "Hi.", None)


def test_main_failure_writes_artifacts_and_returns_nonzero(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    module = _load_script()

    class FakeProc:
        pid = 12345
        returncode = 1

        def poll(self) -> int:
            return self.returncode

    def fake_popen(*args: object, **kwargs: object) -> FakeProc:
        del args, kwargs
        return FakeProc()

    def fail_health(*args: object, **kwargs: object) -> dict[str, Any]:
        del args, kwargs
        raise RuntimeError("worker unhealthy")

    monkeypatch.setattr(
        module, "subprocess", SimpleNamespace(Popen=fake_popen, STDOUT=-2, TimeoutExpired=Exception)
    )
    monkeypatch.setattr(module, "_wait_for_health", fail_health)

    code = module.main(["--artifact-dir", str(tmp_path)])

    assert code == 1
    result = json.loads((tmp_path / "result.json").read_text(encoding="utf-8"))
    assert result["ok"] is False
    assert "worker unhealthy" in result["error"]
    assert (tmp_path / "worker.log").exists()
