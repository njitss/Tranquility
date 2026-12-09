from __future__ import annotations

import base64

import httpx
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from tranquility_inference.app import create_app
from tranquility_inference.config import WorkerConfig


def _make_config(token: str = "test-secret-token") -> WorkerConfig:
    return WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=True)


def test_config_rejects_non_loopback_and_empty_token() -> None:
    with pytest.raises(ValueError, match="non-loopback"):
        WorkerConfig(host="0.0.0.0", port=8765, auth_token="abc")
    with pytest.raises(ValueError, match="non-empty auth_token"):
        WorkerConfig(host="127.0.0.1", port=8765, auth_token="")


@pytest.mark.asyncio
async def test_http_auth_and_lifecycle_and_stt_tts_endpoints() -> None:
    token = "integration-token-123"
    app = create_app(_make_config(token))
    headers = {"Authorization": f"Bearer {token}"}

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            # Unauthorized rejected
            unauth = await client.get("/health")
            assert unauth.status_code == 401

            wrong = await client.get("/health", headers={"Authorization": "Bearer wrong"})
            assert wrong.status_code == 401

            # Health OK
            health = await client.get("/health", headers=headers)
            assert health.status_code == 200
            health_json = health.json()
            assert health_json["status"] == "ok"
            assert health_json["mock_mode"] is True
            assert health_json["active_stt"]["state"] == "unloaded"

            # Providers listing
            providers = await client.get("/v1/providers", headers=headers)
            assert providers.status_code == 200
            providers_json = providers.json()
            assert providers_json["stt"][0]["id"] == "mock-stt"
            assert providers_json["tts"][0]["id"] == "mock-tts"

            # Transcribe fails before load
            audio_b64 = base64.b64encode(b"\x00\x01" * 64).decode("ascii")
            conflict = await client.post(
                "/v1/stt/transcribe",
                headers=headers,
                json={"audio_base64": audio_b64, "sample_rate": 16000, "language": "en"},
            )
            assert conflict.status_code == 409

            # Load STT and transcribe
            load_stt = await client.post(
                "/v1/models/load",
                headers=headers,
                json={
                    "kind": "stt",
                    "provider_id": "mock-stt",
                    "model_id": "mock-stt-base",
                    "config": {"mock_transcript": "Dictation active."},
                },
            )
            assert load_stt.status_code == 200
            assert load_stt.json()["state"] == "ready"

            stt_res = await client.post(
                "/v1/stt/transcribe",
                headers=headers,
                json={"audio_base64": audio_b64, "sample_rate": 16000, "language": "en"},
            )
            assert stt_res.status_code == 200
            assert stt_res.json()["text"] == "Dictation active."

            # Unload STT
            unload_stt = await client.post(
                "/v1/models/unload",
                headers=headers,
                json={"kind": "stt"},
            )
            assert unload_stt.status_code == 200
            assert unload_stt.json()["state"] == "unloaded"


def test_websocket_auth_and_streaming_tts_lifecycle() -> None:
    token = "ws-token-456"
    app = create_app(_make_config(token))
    headers = {"Authorization": f"Bearer {token}"}

    with TestClient(app) as client:
        # Reject unauthorized WS connection
        with pytest.raises(WebSocketDisconnect) as exc_info:
            with client.websocket_connect("/v1/tts/stream?token=invalid"):
                pass
        assert exc_info.value.code == 1008

        # Load TTS model
        load_res = client.post(
            "/v1/models/load",
            headers=headers,
            json={
                "kind": "tts",
                "provider_id": "mock-tts",
                "model_id": "mock-tts-qwen-warm",
                "config": {},
            },
        )
        assert load_res.status_code == 200

        with client.websocket_connect(f"/v1/tts/stream?token={token}") as ws:
            speak_res = client.post(
                "/v1/tts/speak",
                headers=headers,
                json={
                    "text": "Hello Tranquility. Ready for speech.",
                    "voice_id": "alba-en",
                },
            )
            assert speak_res.status_code == 200
            session_id = speak_res.json()["session_id"]

            seen_types: list[str] = []
            while True:
                msg = ws.receive_json()
                if msg["session_id"] != session_id:
                    continue
                seen_types.append(msg["type"])
                if msg["type"] in ("completed", "cancelled", "error"):
                    break

            assert seen_types[0] == "started"
            assert "word" in seen_types
            assert seen_types.count("sentence") == 2
            assert seen_types[-1] == "completed"
