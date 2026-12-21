from __future__ import annotations

import asyncio

import pytest
from playback_queue_helpers import collect_until as _collect_until

from tranquility_inference.core.playback_queue import (
    StreamingPlaybackQueue,
)
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.schemas import TTSSpeakRequest, TTSStreamEvent


@pytest.mark.asyncio
async def test_interrupt_policy_cancels_active_and_queued_sessions() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe(include_audio=False)
    events: list[TTSStreamEvent] = []

    try:
        first = await playback.enqueue(
            TTSSpeakRequest(
                text="Alpha. Beta. Gamma. Delta. Epsilon.",
                options={"simulated_latency_ms": 30},
            ),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 0,
            events,
        )

        second = await playback.enqueue(
            TTSSpeakRequest(text="Replacement speech."),
            tts,
        )
        assert second.session_id != first.session_id
        assert await playback.wait_for_session(first.session_id) == "cancelled"
        await _collect_until(
            sub.queue,
            lambda e: e.type == "cancelled" and e.session_id == first.session_id,
            events,
        )
        assert playback.active_session_id == second.session_id
        await _collect_until(
            sub.queue,
            lambda e: e.type == "completed" and e.session_id == second.session_id,
            events,
        )
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_cancel_mid_synthesis_emits_cancelled_and_keeps_queue_alive() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(
                text="Slow one. Slow two. Slow three.",
                options={"simulated_latency_ms": 40},
            ),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 0,
            events,
        )
        await playback.cancel(speak.session_id)
        await _collect_until(
            sub.queue,
            lambda e: e.type == "cancelled",
            events,
        )
        assert await playback.wait_for_session(speak.session_id) == "cancelled"

        follow_up = await playback.enqueue(TTSSpeakRequest(text="Still alive."), tts)
        await _collect_until(
            sub.queue,
            lambda e: e.type == "completed" and e.session_id == follow_up.session_id,
            events,
            ack_on=playback,
        )
        assert playback.status == "idle"
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_cancel_while_a_prefetch_task_is_in_flight_resolves_cleanly() -> None:
    started = asyncio.Event()
    release = asyncio.Event()

    class GatedTTSProvider(MockTTSProvider):
        async def synthesize_stream(
            self,
            text: str,
            voice_id: str | None = None,
            params: dict[str, object] | None = None,
        ):
            started.set()
            await release.wait()
            async for chunk in super().synthesize_stream(text, voice_id=voice_id, params=params):
                yield chunk

    tts = GatedTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(text="Alpha. Beta. Gamma."),
            tts,
        )
        await asyncio.wait_for(started.wait(), timeout=2.0)
        await playback.cancel(speak.session_id)
        await _collect_until(sub.queue, lambda e: e.type == "cancelled", events)
        assert await playback.wait_for_session(speak.session_id) == "cancelled"
        assert playback.status == "idle"
    finally:
        release.set()
        await playback.shutdown()
