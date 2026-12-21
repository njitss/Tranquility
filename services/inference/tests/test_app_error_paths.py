from __future__ import annotations

import base64
import json
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from tranquility_inference import app as app_module
from tranquility_inference.app import create_app
from tranquility_inference.config import WorkerConfig
from tranquility_inference.core.registry import ProviderRegistry
from tranquility_inference.providers.mock_stt import MockSTTProvider
from tranquility_inference.providers.mock_tts import MockTTSProvider


class _RejectingVoiceDesign:
    def __init__(self) -> None:
        self.unload_calls = 0

    async def generate_preview(self, **_kwargs: Any) -> tuple[bytes, float]:
        raise ValueError("preview voice invalid")

    async def unload(self) -> None:
        self.unload_calls += 1


def _make_config(token: str = "app-errors-token", *, mock_mode: bool = True) -> WorkerConfig:
    return WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=mock_mode)


@pytest.mark.asyncio
async def test_sse_events_stream_emits_keepalive_and_exits_when_subscriber_closes() -> None:
    app = create_app(_make_config())
    endpoint = next(
        route.endpoint
        for route in app.routes
        if getattr(route, "path", None) == "/v1/models/events"
    )
    calls = 0

    async def fake_wait_for(awaitable: Any, timeout: float) -> Any:
        nonlocal calls
        calls += 1
        if hasattr(awaitable, "close"):
            awaitable.close()
        if calls == 1:
            raise TimeoutError
        return None

    original_asyncio = app_module.asyncio
    app_module.asyncio = type("FakeAsyncio", (), {"wait_for": staticmethod(fake_wait_for)})()
    try:
        response = await endpoint()
        chunks = [chunk async for chunk in response.body_iterator]
    finally:
        app_module.asyncio = original_asyncio

    body = "".join(
        chunk.decode("utf-8") if isinstance(chunk, bytes) else str(chunk) for chunk in chunks
    )
    assert body == ": connected\n\n: keepalive\n\n"
    assert calls == 2


@pytest.mark.asyncio
async def test_http_routes_map_validation_failures_and_control_actions() -> None:
    token = "app-errors-http-token"
    voice_design = _RejectingVoiceDesign()
    registry = ProviderRegistry()
    registry.register_stt(MockSTTProvider())
    registry.register_tts(MockTTSProvider())
    app = create_app(
        _make_config(token),
        registry=registry,
        voice_design=voice_design,  # type: ignore[arg-type]
    )
    headers = {"Authorization": f"Bearer {token}"}
    audio = base64.b64encode(b"\x00\x01" * 32).decode("ascii")

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            missing_provider = await client.post(
                "/v1/models/load",
                headers=headers,
                json={"kind": "tts", "provider_id": "missing", "model_id": "mock-tts-light"},
            )
            assert missing_provider.status_code == 404
            assert "Unknown TTS provider 'missing'" in missing_provider.json()["detail"]

            unknown_model = await client.post(
                "/v1/models/load",
                headers=headers,
                json={
                    "kind": "tts",
                    "provider_id": "mock-tts",
                    "model_id": "missing-model",
                },
            )
            assert unknown_model.status_code == 400
            assert "Unknown model 'missing-model'" in unknown_model.json()["detail"]

            cache_missing_provider = await client.post(
                "/v1/models/cache/delete",
                headers=headers,
                json={"provider_id": "missing", "model_id": "mock-tts-light"},
            )
            assert cache_missing_provider.status_code == 404
            assert "Unknown provider 'missing'" in cache_missing_provider.json()["detail"]

            cache_unknown_model = await client.post(
                "/v1/models/cache/delete",
                headers=headers,
                json={"provider_id": "mock-tts", "model_id": "missing-model"},
            )
            assert cache_unknown_model.status_code == 404
            assert "Unknown model 'missing-model'" in cache_unknown_model.json()["detail"]

            load_stt = await client.post(
                "/v1/models/load",
                headers=headers,
                json={
                    "kind": "stt",
                    "provider_id": "mock-stt",
                    "model_id": "mock-stt-base",
                    "config": {"fail_next": True},
                },
            )
            assert load_stt.status_code == 200
            failed_transcribe = await client.post(
                "/v1/stt/transcribe",
                headers=headers,
                json={"audio_base64": audio, "sample_rate": 16000},
            )
            assert failed_transcribe.status_code == 500
            assert (
                "Simulated MockSTTProvider transcription error"
                in failed_transcribe.json()["detail"]
            )

            speak_without_model = await client.post(
                "/v1/tts/speak",
                headers=headers,
                json={"text": "No model loaded."},
            )
            assert speak_without_model.status_code == 409
            assert speak_without_model.json()["detail"] == "No TTS model is currently loaded."

            empty_preview_text = await client.post(
                "/v1/tts/voice-design/preview",
                headers=headers,
                json={"text": "   ", "instruct": "Warm voice."},
            )
            assert empty_preview_text.status_code == 422
            assert empty_preview_text.json()["detail"] == "Preview text cannot be empty."

            invalid_preview = await client.post(
                "/v1/tts/voice-design/preview",
                headers=headers,
                json={"text": "Hello.", "instruct": "Warm voice.", "language": "en"},
            )
            assert invalid_preview.status_code == 422
            assert invalid_preview.json()["detail"] == "preview voice invalid"

            load_tts = await client.post(
                "/v1/models/load",
                headers=headers,
                json={
                    "kind": "tts",
                    "provider_id": "mock-tts",
                    "model_id": "mock-tts-light",
                },
            )
            assert load_tts.status_code == 200

            empty_speak = await client.post(
                "/v1/tts/speak",
                headers=headers,
                json={"text": "   "},
            )
            assert empty_speak.status_code == 422
            assert empty_speak.json()["detail"] == "Text to speak cannot be empty."

            for action in ("pause", "resume", "cancel", "skip_next"):
                control = await client.post(
                    "/v1/tts/control",
                    headers=headers,
                    json={"action": action},
                )
                assert control.status_code == 200
                assert control.json()["session_id"] is None
                assert control.json()["sentence_index"] == 0

            seek = await client.post(
                "/v1/tts/control",
                headers=headers,
                json={"action": "seek_sentence", "sentence_index": 0},
            )
            assert seek.status_code == 200
            assert seek.json()["session_id"] is None
            assert seek.json()["sentence_index"] == 0

            missing_seek_index = await client.post(
                "/v1/tts/control",
                headers=headers,
                json={"action": "seek_sentence"},
            )
            assert missing_seek_index.status_code == 422
            unknown_action = await client.post(
                "/v1/tts/control",
                headers=headers,
                json={"action": "rewind"},
            )
            assert unknown_action.status_code == 422

    assert voice_design.unload_calls >= 1


def test_websocket_ignores_malformed_client_messages_and_still_streams() -> None:
    token = "ws-malformed-token"
    app = create_app(_make_config(token))
    headers = {"Authorization": f"Bearer {token}"}

    with TestClient(app) as client:
        load = client.post(
            "/v1/models/load",
            headers=headers,
            json={
                "kind": "tts",
                "provider_id": "mock-tts",
                "model_id": "mock-tts-qwen-warm",
            },
        )
        assert load.status_code == 200

        with client.websocket_connect("/v1/tts/stream", headers=headers) as ws:
            for malformed in ("", "not json", "[]", '{"type": "other"}', '{"type": "ack"}'):
                ws.send_text(malformed)

            speak = client.post(
                "/v1/tts/speak",
                headers=headers,
                json={"text": "First sentence. Second sentence."},
            )
            assert speak.status_code == 200
            session_id = speak.json()["session_id"]

            spoken: list[int] = []
            terminal: str | None = None
            while True:
                message = ws.receive()
                if message.get("bytes") is not None:
                    continue
                payload = json.loads(message["text"])
                if payload["session_id"] != session_id:
                    continue
                if payload["type"] == "sentence":
                    spoken.append(payload["sentence_index"])
                    ws.send_json(
                        {
                            "type": "ack",
                            "session_id": session_id,
                            "sentence_index": payload["sentence_index"],
                        }
                    )
                if payload["type"] in ("completed", "cancelled", "error"):
                    terminal = payload["type"]
                    break

            assert spoken == [0, 1]
            assert terminal == "completed"
