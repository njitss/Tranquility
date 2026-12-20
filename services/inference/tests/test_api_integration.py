from __future__ import annotations

import base64
import json

import httpx
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from tranquility_inference.app import create_app
from tranquility_inference.config import WorkerConfig
from tranquility_inference.core.playback_queue import StreamingPlaybackQueue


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


def test_tts_speak_rejects_invalid_pronunciation_overlay() -> None:
    token = "overlay-validation-token"
    app = create_app(_make_config(token))
    headers = {"Authorization": f"Bearer {token}"}

    with TestClient(app) as client:
        for overlay in [
            {"phrase": "Siobhan.", "respelling": "Shiv-awn"},
            {"phrase": "Siobhan", "respelling": "Shiv-4wn"},
            {"phrase": "Siobhan", "respelling": "<phoneme>shiv</phoneme>"},
            {"phrase": "x" * 101, "respelling": "Shiv-awn"},
            {"phrase": "Siobhan", "respelling": "a" * 121},
        ]:
            response = client.post(
                "/v1/tts/speak",
                headers=headers,
                json={
                    "text": "Siobhan reads.",
                    "pronunciation_overlay": overlay,
                },
            )
            assert response.status_code == 422


def test_tts_speak_rejects_mismatched_display_text_sentence_count() -> None:
    token = "display-text-mismatch-token"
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
                "config": {},
            },
        )
        assert load.status_code == 200
        response = client.post(
            "/v1/tts/speak",
            headers=headers,
            json={
                "text": "Shiv-awn reads. Oneiric follows.",
                "display_text": "Siobhan reads.",
            },
        )
        assert response.status_code == 422


def test_websocket_streams_json_sentence_metadata_then_f32le_audio() -> None:
    token = "ws-frames-token"
    app = create_app(_make_config(token))
    headers = {"Authorization": f"Bearer {token}"}

    with TestClient(app) as client:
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

        with client.websocket_connect("/v1/tts/stream", headers=headers) as ws:
            speak_res = client.post(
                "/v1/tts/speak",
                headers=headers,
                json={
                    "text": "Hello Tranquility. Ready for speech.",
                    "voice_id": "alba-en",
                },
            )
            session_id = speak_res.json()["session_id"]

            metadata_for_sentence = 0
            audio_frames = 0
            seen_types: list[str] = []
            while True:
                message = ws.receive()
                if message.get("bytes") is not None:
                    audio_frames += 1
                    continue
                payload = json.loads(message["text"])
                if payload["session_id"] != session_id:
                    continue
                seen_types.append(payload["type"])
                if payload["type"] == "sentence":
                    metadata_for_sentence += 1
                    assert payload["sample_format"] == "f32le"
                    assert payload["channels"] == 1
                    assert payload["sample_rate"] == 24000
                    assert payload["byte_length"] > 0
                    audio = ws.receive()
                    assert audio.get("bytes") is not None
                    assert len(audio["bytes"]) == payload["byte_length"]
                    assert len(audio["bytes"]) % 4 == 0
                    audio_frames += 1
                    ws.send_json(
                        {
                            "type": "ack",
                            "session_id": session_id,
                            "sentence_index": payload["sentence_index"],
                        }
                    )
                if payload["type"] in ("completed", "cancelled", "error"):
                    break

            assert seen_types[0] == "started"
            assert metadata_for_sentence == 2
            assert audio_frames == 2
            assert seen_types[-1] == "completed"


def test_websocket_audio_false_streams_json_only() -> None:
    token = "ws-no-audio-token"
    app = create_app(_make_config(token))
    headers = {"Authorization": f"Bearer {token}"}

    with TestClient(app) as client:
        client.post(
            "/v1/models/load",
            headers=headers,
            json={
                "kind": "tts",
                "provider_id": "mock-tts",
                "model_id": "mock-tts-qwen-warm",
                "config": {},
            },
        )

        with client.websocket_connect("/v1/tts/stream?audio=false", headers=headers) as ws:
            speak_res = client.post(
                "/v1/tts/speak",
                headers=headers,
                json={"text": "No audio please. Just events."},
            )
            session_id = speak_res.json()["session_id"]

            sentences: list[dict] = []
            while True:
                message = ws.receive()
                assert message.get("bytes") is None, "audio=false must not send binary frames"
                payload = json.loads(message["text"])
                if payload["session_id"] != session_id:
                    continue
                if payload["type"] == "sentence":
                    sentences.append(payload)
                    ws.send_json(
                        {
                            "type": "ack",
                            "session_id": session_id,
                            "sentence_index": payload["sentence_index"],
                        }
                    )
                if payload["type"] in ("completed", "cancelled", "error"):
                    break

            assert [s["text"] for s in sentences] == ["No audio please.", "Just events."]


@pytest.mark.asyncio
async def test_speak_policy_language_and_unknown_append_errors() -> None:
    token = "policy-token"
    queue = StreamingPlaybackQueue()
    app = create_app(_make_config(token), playback_queue=queue)
    headers = {"Authorization": f"Bearer {token}"}

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            await client.post(
                "/v1/models/load",
                headers=headers,
                json={
                    "kind": "tts",
                    "provider_id": "mock-tts",
                    "model_id": "mock-tts-qwen-warm",
                    "config": {},
                },
            )

            unsupported = await client.post(
                "/v1/tts/speak",
                headers=headers,
                json={"text": "Bonjour.", "language": "fr"},
            )
            assert unsupported.status_code == 422
            body = unsupported.json()
            assert body["code"] == "unsupported_language"
            assert body["requested_language"] == "fr"
            assert body["supported_languages"] == ["en", "nl"]
            assert body["suggested_engine"] == "apple-tts"

            first = await client.post(
                "/v1/tts/speak",
                headers=headers,
                json={
                    "text": "First. Second.",
                    "options": {"simulated_latency_ms": 20},
                },
            )
            assert first.status_code == 200
            second = await client.post(
                "/v1/tts/speak",
                headers=headers,
                json={"text": "Replacement."},
            )
            assert second.status_code == 200
            assert await queue.wait_for_session(first.json()["session_id"]) == "cancelled"

            unknown = await client.post(
                "/v1/tts/speak",
                headers=headers,
                json={
                    "text": "Nowhere.",
                    "policy": "append",
                    "session_id": "missing",
                },
            )
            assert unknown.status_code == 404
            assert unknown.json()["code"] == "unknown_session"


def test_websocket_ack_messages_release_the_stream() -> None:
    token = "ws-ack-token"
    app = create_app(_make_config(token))
    headers = {"Authorization": f"Bearer {token}"}

    with TestClient(app) as client:
        client.post(
            "/v1/models/load",
            headers=headers,
            json={
                "kind": "tts",
                "provider_id": "mock-tts",
                "model_id": "mock-tts-qwen-warm",
                "config": {},
            },
        )

        with client.websocket_connect("/v1/tts/stream?audio=false", headers=headers) as ws:
            speak_res = client.post(
                "/v1/tts/speak",
                headers=headers,
                json={"text": "One. Two. Three. Four. Five."},
            )
            session_id = speak_res.json()["session_id"]

            spoken: list[int] = []
            while True:
                payload = json.loads(ws.receive()["text"])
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
                    break

            assert spoken == [0, 1, 2, 3, 4]


def test_websocket_requires_bearer_header_and_rejects_query_token() -> None:
    token = "ws-token-456"
    app = create_app(_make_config(token))

    with TestClient(app) as client:
        with pytest.raises(WebSocketDisconnect) as exc_info:
            with client.websocket_connect(f"/v1/tts/stream?token={token}"):
                pass
        assert exc_info.value.code == 1008

        with pytest.raises(WebSocketDisconnect) as exc_info:
            with client.websocket_connect("/v1/tts/stream"):
                pass
        assert exc_info.value.code == 1008

        with client.websocket_connect(
            "/v1/tts/stream", headers={"Authorization": f"Bearer {token}"}
        ):
            pass


def test_metadata_only_websocket_acks_do_not_advance_audio_backpressure() -> None:
    token = "meta-ack-token"
    app = create_app(_make_config(token))
    headers = {"Authorization": f"Bearer {token}"}

    with TestClient(app) as client:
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

        with (
            client.websocket_connect("/v1/tts/stream?audio=true", headers=headers) as audio_ws,
            client.websocket_connect("/v1/tts/stream?audio=false", headers=headers) as meta_ws,
        ):
            speak_res = client.post(
                "/v1/tts/speak",
                headers=headers,
                json={"text": "One. Two. Three. Four."},
            )
            assert speak_res.status_code == 200
            session_id = speak_res.json()["session_id"]

            # Drain first two sentences from both sockets; only meta_ws sends acks.
            meta_sentences: list[int] = []
            while len(meta_sentences) < 2:
                event = meta_ws.receive_json()
                if event["session_id"] != session_id:
                    continue
                if event["type"] == "sentence":
                    meta_sentences.append(event["sentence_index"])
                    meta_ws.send_json(
                        {
                            "type": "ack",
                            "session_id": session_id,
                            "sentence_index": event["sentence_index"],
                        }
                    )

            audio_sentences: list[int] = []
            while len(audio_sentences) < 2:
                msg = audio_ws.receive()
                if msg.get("bytes") is not None:
                    continue
                event = json.loads(msg["text"])
                if event["session_id"] != session_id:
                    continue
                if event["type"] == "sentence":
                    audio_sentences.append(event["sentence_index"])
                    pcm_msg = audio_ws.receive()
                    assert pcm_msg.get("bytes") is not None

            assert audio_sentences == [0, 1]
            # Trigger a round-trip on the ASGI loop so meta_ws's acks are processed first.
            assert client.get("/health", headers=headers).status_code == 200
            assert app.state.playback_queue._sessions[session_id].ack_cursor == -1
            # Now audio_ws acks sentence 0 so sentence 2 is released and the session can finish.
            audio_ws.send_json({"type": "ack", "session_id": session_id, "sentence_index": 0})
            while True:
                msg = audio_ws.receive()
                if msg.get("bytes") is not None:
                    continue
                event = json.loads(msg["text"])
                if event["session_id"] != session_id:
                    continue
                if event["type"] == "sentence":
                    audio_sentences.append(event["sentence_index"])
                    pcm_msg = audio_ws.receive()
                    assert pcm_msg.get("bytes") is not None
                    audio_ws.send_json(
                        {
                            "type": "ack",
                            "session_id": session_id,
                            "sentence_index": event["sentence_index"],
                        }
                    )
                if event["type"] == "completed":
                    break

            assert audio_sentences == [0, 1, 2, 3]
