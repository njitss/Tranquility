from __future__ import annotations

import asyncio

import pytest

from tranquility_inference.core.playback_queue import (
    StreamingPlaybackQueue,
)
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.schemas import TTSSpeakRequest


@pytest.mark.asyncio
async def test_slow_subscribers_are_dropped_instead_of_buffering_without_bound() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    slow = playback.subscribe()
    fast = playback.subscribe()
    text = " ".join(f"Sentence number {index}." for index in range(80))
    completed = False

    try:
        speak = await playback.enqueue(TTSSpeakRequest(text=text), tts)
        while not completed:
            frame = await asyncio.wait_for(fast.queue.get(), timeout=5.0)
            assert frame is not None
            if frame.event.type == "sentence":
                await playback.acknowledge(speak.session_id, frame.event.sentence_index)
            completed = frame.event.type in ("completed", "cancelled", "error")

        assert slow.queue.maxsize is not None
        drained = 0
        while True:
            frame = await asyncio.wait_for(slow.queue.get(), timeout=5.0)
            drained += 1
            assert drained <= slow.queue.maxsize + 1
            if frame is None:
                break
    finally:
        await playback.shutdown()
