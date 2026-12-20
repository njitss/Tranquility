from __future__ import annotations

import asyncio

import pytest

from tranquility_inference.core.playback_queue import StreamFrame, StreamingPlaybackQueue
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.schemas import TTSSpeakRequest, TTSStreamEvent


async def _drain_until_completed(
    queue: asyncio.Queue[StreamFrame | None],
    playback: StreamingPlaybackQueue,
    events: list[TTSStreamEvent],
) -> None:
    while True:
        frame = await asyncio.wait_for(queue.get(), timeout=2.0)
        assert frame is not None
        events.append(frame.event)
        if frame.event.type == "sentence":
            await playback.acknowledge(frame.event.session_id, frame.event.sentence_index)
        if frame.event.type == "completed":
            return


@pytest.mark.asyncio
async def test_worker_synthesizes_rewritten_spoken_text_while_events_carry_display_text() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(
                text="Shiv-awn reads. O-nye'rik follows.",
                display_text="Siobhan reads [1]. Oneiric follows.",
                sentence_pause_ms=0,
            ),
            tts,
        )
        await _drain_until_completed(sub.queue, playback, events)

        assert speak.sentence_count == 2
        assert await playback.wait_for_session(speak.session_id) == "completed"
        sentence_events = [event for event in events if event.type == "sentence"]
        assert [event.text for event in sentence_events] == [
            "Siobhan reads [1].",
            "Oneiric follows.",
        ]
        assert [event.spoken_text for event in sentence_events] == [
            "Shiv-awn reads.",
            "O-nye'rik follows.",
        ]
        assert tts.synthesized_texts == ["Shiv-awn reads.", "O-nye'rik follows."]
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_rejects_mismatched_display_text_count_without_leaking_spoken_text() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()

    try:
        with pytest.raises(ValueError, match="Display text sentence count"):
            await playback.enqueue(
                TTSSpeakRequest(
                    text="Shiv-awn reads. Oneiric follows.",
                    display_text="Siobhan reads.",
                    sentence_pause_ms=0,
                ),
                tts,
            )
        assert playback.status == "idle"
        assert tts.synthesized_texts == []
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_appended_pronunciation_rewrite_keeps_display_text_per_session_sentence() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(
                text="Shiv-awn speaks.",
                display_text="Siobhan speaks.",
                sentence_pause_ms=0,
            ),
            tts,
        )
        first_done = asyncio.Event()

        async def consume() -> None:
            while True:
                frame = await asyncio.wait_for(sub.queue.get(), timeout=2.0)
                assert frame is not None
                events.append(frame.event)
                if frame.event.type == "sentence":
                    await playback.acknowledge(frame.event.session_id, frame.event.sentence_index)
                if frame.event.type == "completed":
                    first_done.set()
                    return

        consumer = asyncio.create_task(consume())
        appended = await playback.enqueue(
            TTSSpeakRequest(
                text="Shiv-awn returns.",
                display_text="Siobhan returns.",
                policy="append",
                session_id=speak.session_id,
                sentence_pause_ms=0,
            ),
            tts,
        )
        assert appended.sentence_count == 2
        await asyncio.wait_for(first_done.wait(), timeout=2.0)
        await consumer
        sentence_events = [event for event in events if event.type == "sentence"]
        assert [event.text for event in sentence_events] == [
            "Siobhan speaks.",
            "Siobhan returns.",
        ]
        assert [event.spoken_text for event in sentence_events] == [
            "Shiv-awn speaks.",
            "Shiv-awn returns.",
        ]
        assert tts.synthesized_texts == ["Shiv-awn speaks.", "Shiv-awn returns."]
    finally:
        await playback.shutdown()
