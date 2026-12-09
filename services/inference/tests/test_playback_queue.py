from __future__ import annotations

import asyncio

import pytest

from tranquility_inference.core.playback_queue import StreamingPlaybackQueue, split_sentences
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.schemas import TTSSpeakRequest, TTSStreamEvent


async def _collect_until(
    queue: asyncio.Queue[TTSStreamEvent | None],
    predicate,
    collected: list[TTSStreamEvent],
) -> None:
    while True:
        event = await asyncio.wait_for(queue.get(), timeout=2.0)
        assert event is not None
        collected.append(event)
        if predicate(event):
            return


def test_split_sentences() -> None:
    assert split_sentences("Hello world. How are you? Great!") == [
        "Hello world.",
        "How are you?",
        "Great!",
    ]
    assert split_sentences("   Single line without punctuation  ") == [
        "Single line without punctuation"
    ]
    assert split_sentences("   ") == []


@pytest.mark.asyncio
async def test_playback_queue_prefetches_pauses_resumes_and_completes() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")

    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
    events: list[TTSStreamEvent] = []

    try:
        speak_res = await playback.enqueue(
            TTSSpeakRequest(
                text="Sentence one. Sentence two. Sentence three.",
                voice_id="alba-en",
                prefetch_sentences=2,
                sentence_pause_ms=0,
            ),
            tts,
        )
        assert speak_res.sentence_count == 3

        # Wait for first sentence event, then pause immediately
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 0,
            events,
        )
        pause_res = await playback.pause(speak_res.session_id)
        assert pause_res.status == "paused"
        await _collect_until(sub.queue, lambda e: e.type == "paused", events)

        # Prefetch for sentences 2 and 3 should have been scheduled while paused
        await asyncio.sleep(0)
        assert len(tts.synthesized_texts) >= 2

        resume_res = await playback.resume(speak_res.session_id)
        assert resume_res.status == "speaking"
        await _collect_until(sub.queue, lambda e: e.type == "completed", events)

        final_status = await playback.wait_for_session(speak_res.session_id)
        assert final_status == "completed"
        sentence_texts = [e.text for e in events if e.type == "sentence"]
        assert sentence_texts == ["Sentence one.", "Sentence two.", "Sentence three."]
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_playback_queue_seek_skip_and_cancel() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-light")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
    events: list[TTSStreamEvent] = []

    try:
        speak_res = await playback.enqueue(
            TTSSpeakRequest(
                text="Alpha. Beta. Gamma. Delta.",
                prefetch_sentences=1,
                sentence_pause_ms=0,
            ),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 0,
            events,
        )
        await playback.pause(speak_res.session_id)
        await _collect_until(sub.queue, lambda e: e.type == "paused", events)

        # Seek directly to sentence index 2 ("Gamma.") then resume
        seek_res = await playback.seek_sentence(2, session_id=speak_res.session_id)
        assert seek_res.sentence_index == 2
        await playback.resume(speak_res.session_id)

        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 2,
            events,
        )
        await playback.cancel(speak_res.session_id)
        await _collect_until(sub.queue, lambda e: e.type == "cancelled", events)

        status = await playback.wait_for_session(speak_res.session_id)
        assert status == "cancelled"
        assert any(e.type == "sentence" and e.text == "Gamma." for e in events)
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_playback_queue_recovers_after_provider_error() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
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
