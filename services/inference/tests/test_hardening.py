from __future__ import annotations

import asyncio
import base64
from typing import Any

import httpx
import pytest

from tranquility_inference.app import create_app
from tranquility_inference.config import WorkerConfig
from tranquility_inference.core.lifecycle import ModelLifecycleManager
from tranquility_inference.core.playback_queue import StreamingPlaybackQueue
from tranquility_inference.core.registry import ProviderRegistry
from tranquility_inference.providers.mock_stt import MockSTTProvider
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.schemas import STTTranscribeResponse


def _make_config(token: str = "hardening-token") -> WorkerConfig:
    return WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=True)


class RecordingSTTProvider(MockSTTProvider):
    PROVIDER_ID = "recording-stt"

    def __init__(self) -> None:
        super().__init__()
        self.captured_options: list[dict[str, Any]] = []

    async def transcribe_audio(
        self, audio_bytes: bytes, options: dict[str, Any] | None = None
    ) -> STTTranscribeResponse:
        self.captured_options.append(dict(options or {}))
        return await super().transcribe_audio(audio_bytes, options=options)


class CancelledSTTProvider(MockSTTProvider):
    PROVIDER_ID = "cancelled-stt"

    async def transcribe_audio(
        self, audio_bytes: bytes, options: dict[str, Any] | None = None
    ) -> STTTranscribeResponse:
        raise asyncio.CancelledError("Transcription cancelled")


@pytest.mark.asyncio
async def test_lifecycle_reports_loading_while_the_model_loads() -> None:
    registry = ProviderRegistry()
    provider = MockTTSProvider()
    registry.register_tts(provider)
    lifecycle = ModelLifecycleManager(registry)

    load_task = asyncio.create_task(
        lifecycle.load_model(
            "tts",
            "mock-tts",
            "mock-tts-light",
            config={"simulated_latency_ms": 50},
        )
    )
    await asyncio.sleep(0.01)
    loading = lifecycle.slot_status("tts")
    assert loading.state == "loading"
    assert loading.provider_id == "mock-tts"

    result = await load_task
    assert result.state == "ready"


@pytest.mark.asyncio
async def test_unload_tts_cancels_active_playback() -> None:
    token = "unload-token"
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
            speak = await client.post(
                "/v1/tts/speak",
                headers=headers,
                json={
                    "text": "Long first. Long second.",
                    "options": {"simulated_latency_ms": 40},
                },
            )
            session_id = speak.json()["session_id"]

            unload = await client.post(
                "/v1/models/unload",
                headers=headers,
                json={"kind": "tts"},
            )
            assert unload.status_code == 200
            assert await queue.wait_for_session(session_id) == "cancelled"


@pytest.mark.asyncio
async def test_stt_transcribe_passes_sample_rate_and_maps_errors() -> None:
    token = "stt-token"
    registry = ProviderRegistry()
    recording = RecordingSTTProvider()
    cancelling = CancelledSTTProvider()
    registry.register_stt(recording)
    registry.register_stt(cancelling)
    app = create_app(_make_config(token), registry=registry)
    headers = {"Authorization": f"Bearer {token}"}
    audio = base64.b64encode(b"\x00\x01" * 32).decode("ascii")

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            await client.post(
                "/v1/models/load",
                headers=headers,
                json={
                    "kind": "stt",
                    "provider_id": "recording-stt",
                    "model_id": "mock-stt-base",
                    "config": {},
                },
            )

            ok = await client.post(
                "/v1/stt/transcribe",
                headers=headers,
                json={"audio_base64": audio, "sample_rate": 48000, "language": "en"},
            )
            assert ok.status_code == 200
            assert recording.captured_options[-1]["sample_rate"] == 48000

            invalid = await client.post(
                "/v1/stt/transcribe",
                headers=headers,
                json={"audio_base64": "not*base64", "sample_rate": 16000},
            )
            assert invalid.status_code == 400

            await client.post(
                "/v1/models/unload",
                headers=headers,
                json={"kind": "stt"},
            )
            await client.post(
                "/v1/models/load",
                headers=headers,
                json={
                    "kind": "stt",
                    "provider_id": "cancelled-stt",
                    "model_id": "mock-stt-base",
                    "config": {},
                },
            )
            cancelled = await client.post(
                "/v1/stt/transcribe",
                headers=headers,
                json={"audio_base64": audio, "sample_rate": 16000},
            )
            assert cancelled.status_code == 409
