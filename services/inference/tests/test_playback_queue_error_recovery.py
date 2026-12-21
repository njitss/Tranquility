from __future__ import annotations

import pytest
from playback_queue_helpers import collect_until as _collect_until

from tranquility_inference.core.playback_queue import (
    StreamingPlaybackQueue,
)
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.schemas import TTSSpeakRequest, TTSStreamEvent


@pytest.mark.asyncio
async def test_playback_queue_recovers_after_provider_error() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe(include_audio=False)
    events: list[TTSStreamEvent] = []

    try:
        failing = await playback.enqueue(
            TTSSpeakRequest(
                text="This triggers boom error.",
                options={"fail_on_text": "boom"},
            ),
            tts,
        )
        await _collect_until(sub.queue, lambda e: e.type == "error", events)
        assert await playback.wait_for_session(failing.session_id) == "error"
        assert playback.status == "idle"

        healthy = await playback.enqueue(
            TTSSpeakRequest(text="Recovery works."),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "completed" and e.session_id == healthy.session_id,
            events,
        )
        assert await playback.wait_for_session(healthy.session_id) == "completed"
    finally:
        await playback.shutdown()
