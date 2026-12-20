from __future__ import annotations

import asyncio

import httpx
import pytest

from tranquility_inference.app import create_app
from tranquility_inference.config import WorkerConfig
from tranquility_inference.core.playback_queue import StreamingPlaybackQueue
from tranquility_inference.core.registry import ProviderRegistry
from tranquility_inference.providers.base import AudioChunk
from tranquility_inference.providers.mock_stt import MockSTTProvider
from tranquility_inference.providers.mock_tts import MockTTSProvider


class FakeVoiceDesign:
    def __init__(self) -> None:
        self.unload_calls = 0

    async def unload(self) -> None:
        self.unload_calls += 1


class BlockingMockTTSProvider(MockTTSProvider):
    def __init__(self) -> None:
        super().__init__()
        self.synthesis_started = asyncio.Event()

    async def synthesize_stream(
        self,
        text: str,
        voice_id: str | None = None,
        params: dict[str, object] | None = None,
    ):
        self.synthesis_started.set()
        await asyncio.Event().wait()
        yield AudioChunk(pcm_bytes=b"", sample_rate=24000, is_final_chunk=True)


@pytest.mark.asyncio
async def test_lifespan_shutdown_cancels_playback_and_unloads_all_models_error_safely() -> None:
    token = "shutdown-token"
    queue = StreamingPlaybackQueue()
    voice_design = FakeVoiceDesign()
    registry = ProviderRegistry()
    registry.register_stt(MockSTTProvider())
    tts = BlockingMockTTSProvider()
    registry.register_tts(tts)
    app = create_app(
        WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=True),
        registry=registry,
        playback_queue=queue,
        voice_design=voice_design,  # type: ignore[arg-type]
    )
    stt = registry.get_stt("mock-stt")
    unloads: list[str] = []

    async def failing_stt_unload() -> None:
        unloads.append("stt")
        raise RuntimeError("stt unload failed")

    original_tts_unload = tts.unload

    async def spy_tts_unload() -> None:
        unloads.append("tts")
        await original_tts_unload()

    stt.unload = failing_stt_unload  # type: ignore[method-assign]
    tts.unload = spy_tts_unload  # type: ignore[method-assign]
    headers = {"Authorization": f"Bearer {token}"}

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            load_stt = await client.post(
                "/v1/models/load",
                headers=headers,
                json={
                    "kind": "stt",
                    "provider_id": "mock-stt",
                    "model_id": "mock-stt-base",
                    "config": {},
                },
            )
            assert load_stt.status_code == 200
            load_tts = await client.post(
                "/v1/models/load",
                headers=headers,
                json={
                    "kind": "tts",
                    "provider_id": "mock-tts",
                    "model_id": "mock-tts-qwen-warm",
                    "config": {},
                },
            )
            assert load_tts.status_code == 200
            speak = await client.post(
                "/v1/tts/speak",
                headers=headers,
                json={"text": "Long first. Long second."},
            )
            assert speak.status_code == 200
            session_id = speak.json()["session_id"]
            await asyncio.wait_for(tts.synthesis_started.wait(), timeout=1.0)
            assert queue.active_session_id == session_id
            voice_design.unload_calls = 0

    assert unloads == ["stt", "tts"]
    assert voice_design.unload_calls == 1
    assert await queue.wait_for_session(session_id) == "cancelled"
    assert app.state.lifecycle.slot_status("stt").state == "unloaded"
    assert app.state.lifecycle.slot_status("tts").state == "unloaded"
