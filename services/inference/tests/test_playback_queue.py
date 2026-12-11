from __future__ import annotations

import asyncio

import pytest

from tranquility_inference.core.playback_queue import (
    StreamFrame,
    StreamingPlaybackQueue,
    UnknownSessionError,
    split_sentences,
)
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.schemas import TTSSpeakRequest, TTSStreamEvent


async def _collect_until(
    queue: asyncio.Queue[StreamFrame | None],
    predicate,
    collected: list[TTSStreamEvent],
) -> None:
    while True:
        frame = await asyncio.wait_for(queue.get(), timeout=2.0)
        assert frame is not None
        collected.append(frame.event)
        if predicate(frame.event):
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
        await playback.acknowledge(speak_res.session_id, 0)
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
                sentence_pause_ms=0,
            ),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 0,
            events,
        )
        await playback.acknowledge(speak_res.session_id, 0)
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
async def test_ack_window_limits_playback_to_two_sentences_ahead() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(text="One. Two. Three. Four."),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 1,
            events,
        )

        with pytest.raises(asyncio.TimeoutError):
            await asyncio.wait_for(sub.queue.get(), timeout=0.2)

        await playback.acknowledge(speak.session_id, 0)
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 2,
            events,
        )

        await playback.acknowledge(speak.session_id, 2)
        await _collect_until(
            sub.queue,
            lambda e: e.type == "completed",
            events,
        )
        assert [e.sentence_index for e in events if e.type == "sentence"] == [0, 1, 2, 3]
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_interrupt_policy_cancels_active_and_queued_sessions() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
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
async def test_append_policy_extends_the_active_session() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
    events: list[TTSStreamEvent] = []

    try:
        first = await playback.enqueue(
            TTSSpeakRequest(
                text="Alpha. Beta.",
                sentence_pause_ms=40,
            ),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 0,
            events,
        )
        await playback.acknowledge(first.session_id, 0)
        appended = await playback.enqueue(
            TTSSpeakRequest(text="Gamma.", policy="append", session_id=first.session_id),
            tts,
        )
        assert appended.session_id == first.session_id
        assert appended.sentence_count == 3

        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 1,
            events,
        )
        await playback.acknowledge(first.session_id, 1)

        await _collect_until(
            sub.queue,
            lambda e: e.type == "completed" and e.session_id == first.session_id,
            events,
        )
        assert [e.text for e in events if e.type == "sentence"] == [
            "Alpha.",
            "Beta.",
            "Gamma.",
        ]
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_append_to_unknown_session_raises() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()

    try:
        with pytest.raises(UnknownSessionError):
            await playback.enqueue(
                TTSSpeakRequest(
                    text="Nowhere.",
                    policy="append",
                    session_id="missing-session",
                ),
                tts,
            )

        speak = await playback.enqueue(TTSSpeakRequest(text="Done."), tts)
        while True:
            frame = await asyncio.wait_for(sub.queue.get(), timeout=2.0)
            assert frame is not None
            if frame.event.type in ("completed", "cancelled", "error"):
                break
        with pytest.raises(UnknownSessionError):
            await playback.enqueue(
                TTSSpeakRequest(
                    text="Too late.",
                    policy="append",
                    session_id=speak.session_id,
                ),
                tts,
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
        )
        assert playback.status == "idle"
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_controls_on_terminal_sessions_do_not_corrupt_status() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(TTSSpeakRequest(text="Finished."), tts)
        await _collect_until(sub.queue, lambda e: e.type == "completed", events)
        assert playback.status == "idle"

        pause = await playback.pause(speak.session_id)
        assert pause.status == "completed"
        assert playback.status == "idle"

        cancel = await playback.cancel(speak.session_id)
        assert cancel.status == "completed"
        assert playback.status == "idle"
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_terminal_sessions_are_evicted_after_bounded_retention() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()

    async def speak_and_drain(text: str) -> str:
        response = await playback.enqueue(TTSSpeakRequest(text=text), tts)
        while True:
            frame = await asyncio.wait_for(sub.queue.get(), timeout=2.0)
            assert frame is not None
            if frame.event.type == "sentence":
                await playback.acknowledge(response.session_id, frame.event.sentence_index)
            if frame.event.type in ("completed", "cancelled", "error"):
                return response.session_id

    try:
        first_id = await speak_and_drain("First session.")
        for index in range(20):
            await speak_and_drain(f"Session number {index}.")

        with pytest.raises(KeyError):
            await playback.wait_for_session(first_id)
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_cancel_while_a_prefetch_task_is_in_flight_resolves_cleanly() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(
                text="Alpha. Beta. Gamma.",
                options={"simulated_latency_ms": 80},
            ),
            tts,
        )
        await asyncio.sleep(0.03)
        await playback.cancel(speak.session_id)
        await _collect_until(sub.queue, lambda e: e.type == "cancelled", events)
        assert await playback.wait_for_session(speak.session_id) == "cancelled"
        assert playback.status == "idle"
    finally:
        await playback.shutdown()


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
