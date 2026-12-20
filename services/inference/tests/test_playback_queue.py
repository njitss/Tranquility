from __future__ import annotations

import asyncio
import struct

import pytest

from tranquility_inference.core.playback_queue import (
    StreamFrame,
    StreamingPlaybackQueue,
    UnknownSessionError,
    split_sentences,
)
from tranquility_inference.providers.base import AudioChunk
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.schemas import TTSSpeakRequest, TTSStreamEvent


async def _collect_until(
    queue: asyncio.Queue[StreamFrame | None],
    predicate,
    collected: list[TTSStreamEvent],
    *,
    ack_on: StreamingPlaybackQueue | None = None,
) -> None:
    while True:
        frame = await asyncio.wait_for(queue.get(), timeout=2.0)
        assert frame is not None
        collected.append(frame.event)
        if ack_on is not None and frame.event.type == "sentence":
            await ack_on.acknowledge(frame.event.session_id, frame.event.sentence_index)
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
async def test_sentence_audio_chunks_stream_before_sentence_completes() -> None:
    release = asyncio.Event()

    class ChunkedProvider(MockTTSProvider):
        async def synthesize_stream(
            self,
            text: str,
            voice_id: str | None = None,
            params: dict[str, object] | None = None,
        ):
            yield AudioChunk(
                pcm_bytes=struct.pack("<f", 0.25),
                sample_rate=24000,
                is_final_chunk=False,
            )
            await release.wait()
            yield AudioChunk(
                pcm_bytes=struct.pack("<f", 0.5),
                sample_rate=24000,
                is_final_chunk=True,
            )

    tts = ChunkedProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
    events: list[TTSStreamEvent] = []
    frames: list[StreamFrame] = []

    try:
        speak = await playback.enqueue(TTSSpeakRequest(text="Chunked sentence."), tts)
        while len(events) < 2:
            frame = await asyncio.wait_for(sub.queue.get(), timeout=2.0)
            assert frame is not None
            frames.append(frame)
            events.append(frame.event)

        assert [event.type for event in events] == ["started", "sentence"]
        first = events[1]
        assert first.type == "sentence"
        assert first.chunk_index == 0
        assert first.is_final_chunk is False
        assert frames[1].audio == struct.pack("<f", 0.25)

        with pytest.raises(asyncio.TimeoutError):
            await asyncio.wait_for(sub.queue.get(), timeout=0.05)

        release.set()
        final_frame = await asyncio.wait_for(sub.queue.get(), timeout=2.0)
        assert final_frame is not None
        assert final_frame.event.type == "sentence"
        assert final_frame.event.chunk_index == 1
        assert final_frame.event.is_final_chunk is True
        assert final_frame.audio == struct.pack("<f", 0.5)

        await playback.acknowledge(speak.session_id, 0)
        final_event = await asyncio.wait_for(sub.queue.get(), timeout=2.0)
        assert final_event is not None
        assert final_event.event.type == "completed"
        assert await playback.wait_for_session(speak.session_id) == "completed"
    finally:
        release.set()
        await playback.shutdown()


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
        await _collect_until(sub.queue, lambda e: e.type == "completed", events, ack_on=playback)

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
            ack_on=playback,
        )
        assert [e.sentence_index for e in events if e.type == "sentence"] == [0, 1, 2, 3]
    finally:
        await playback.shutdown()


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
            ack_on=playback,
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
    sub = playback.subscribe(include_audio=False)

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
            ack_on=playback,
        )
        assert playback.status == "idle"
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_controls_on_terminal_sessions_do_not_corrupt_status() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe(include_audio=False)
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


@pytest.mark.asyncio
async def test_filtered_subscriber_for_another_session_does_not_block_playback() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    playback.subscribe(session_id="someone-else")

    try:
        speak = await playback.enqueue(TTSSpeakRequest(text="One. Two. Three."), tts)
        completed = await asyncio.wait_for(playback.wait_for_session(speak.session_id), timeout=2.0)
        assert completed == "completed"
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_synthesis_prefetches_four_sentences_ahead_of_acks() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
    events: list[TTSStreamEvent] = []

    async def wait_for_synthesized_count(expected: int) -> None:
        for _ in range(100):
            if len(tts.synthesized_texts) >= expected:
                return
            await asyncio.sleep(0.01)
        raise AssertionError(
            f"Expected {expected} synthesized sentences, got {len(tts.synthesized_texts)}"
        )

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(text="One. Two. Three. Four. Five."),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 1,
            events,
        )
        await wait_for_synthesized_count(4)
        assert len(tts.synthesized_texts) == 4
        # Publication remains capped by ACK_WINDOW even while synthesis runs ahead.
        with pytest.raises(asyncio.TimeoutError):
            await asyncio.wait_for(sub.queue.get(), timeout=0.05)

        await playback.acknowledge(speak.session_id, 0)
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 2,
            events,
        )
        await wait_for_synthesized_count(5)
        assert len(tts.synthesized_texts) == 5
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_seek_forward_beyond_the_ack_window_starts_at_the_target() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(
                text="Zero. One. Two. Three. Four. Five. Six. Seven.",
                sentence_pause_ms=0,
            ),
            tts,
        )
        frame = await asyncio.wait_for(sub.queue.get(), timeout=2.0)
        assert frame is not None
        await playback.seek_sentence(7, session_id=speak.session_id)

        while True:
            frame = await asyncio.wait_for(sub.queue.get(), timeout=0.5)
            assert frame is not None
            if frame.event.type == "sentence":
                assert frame.event.sentence_index == 7
                break
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_skip_next_keeps_the_window_aligned_without_acks() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(
                text="Zero. One. Two. Three. Four. Five. Six. Seven.",
                sentence_pause_ms=0,
            ),
            tts,
        )

        async def next_sentence() -> int:
            while True:
                frame = await asyncio.wait_for(sub.queue.get(), timeout=0.5)
                assert frame is not None
                if frame.event.type == "sentence":
                    return frame.event.sentence_index

        seen = [await next_sentence()]
        await playback.skip_next(speak.session_id)
        seen.append(await next_sentence())
        await playback.skip_next(speak.session_id)
        seen.append(await next_sentence())
        seen.append(await next_sentence())

        assert seen == [0, 1, 2, 3]
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_seek_cancels_stale_prefetch_tasks_so_target_starts_first() -> None:
    release = asyncio.Event()

    class SerializedGatedTTS(MockTTSProvider):
        def __init__(self) -> None:
            super().__init__()
            self._lock = asyncio.Lock()
            self.started: list[str] = []

        async def synthesize_stream(
            self,
            text: str,
            voice_id: str | None = None,
            params: dict[str, object] | None = None,
        ):
            async with self._lock:
                self.started.append(text)
                if text in {"Three.", "Four.", "Five."}:
                    await release.wait()
                async for chunk in super().synthesize_stream(
                    text, voice_id=voice_id, params=params
                ):
                    yield chunk

    tts = SerializedGatedTTS()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()

    async def next_sentence_index() -> int:
        while True:
            frame = await asyncio.wait_for(sub.queue.get(), timeout=1.0)
            assert frame is not None
            if frame.event.type == "sentence":
                return frame.event.sentence_index

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(
                text="Zero. One. Two. Three. Four. Five.",
                sentence_pause_ms=0,
            ),
            tts,
        )
        seen: list[int] = [await next_sentence_index()]
        await playback.acknowledge(speak.session_id, 0)
        while seen[-1] != 2:
            seen.append(await next_sentence_index())
        assert seen == [0, 1, 2]

        for _ in range(100):
            if "Three." in tts.started:
                break
            await asyncio.sleep(0.01)
        assert "Three." in tts.started

        # Seeking back to "Two." must cancel the blocked "Three." prefetch instead of
        # queueing target synthesis behind stale work on the serialized executor.
        await playback.seek_sentence(2, session_id=speak.session_id)
        assert await next_sentence_index() == 2
    finally:
        release.set()
        await playback.shutdown()


@pytest.mark.asyncio
async def test_seeking_backwards_reopens_the_ack_window_from_the_new_position() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(
                text="Zero. One. Two. Three. Four. Five. Six. Seven.",
                sentence_pause_ms=0,
            ),
            tts,
        )

        async def next_sentence() -> int:
            while True:
                frame = await asyncio.wait_for(sub.queue.get(), timeout=2.0)
                assert frame is not None
                if frame.event.type == "sentence":
                    return frame.event.sentence_index

        while True:
            index = await next_sentence()
            await playback.acknowledge(speak.session_id, index)
            if index == 3:
                break

        await playback.seek_sentence(0, session_id=speak.session_id)

        replayed: list[int] = []
        while True:
            index = await next_sentence()
            if index == 0:
                replayed.append(index)
                break

        await playback.acknowledge(speak.session_id, 0)
        for _ in range(2):
            replayed.append(await next_sentence())
        assert replayed == [0, 1, 2]

        with pytest.raises(asyncio.TimeoutError):
            await asyncio.wait_for(sub.queue.get(), timeout=0.2)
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


@pytest.mark.asyncio
async def test_enqueue_forwards_language_and_instruct_to_provider() -> None:
    captured_params: list[dict[str, object]] = []

    class RecordingTTSProvider(MockTTSProvider):
        async def synthesize_stream(
            self,
            text: str,
            voice_id: str | None = None,
            params: dict[str, object] | None = None,
        ):
            captured_params.append(dict(params or {}))
            async for chunk in super().synthesize_stream(text, voice_id=voice_id, params=params):
                yield chunk

    tts = RecordingTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(
                text="Hallo wereld.",
                language="nl",
                instruct="warm and calm",
            ),
            tts,
        )
        assert await playback.wait_for_session(speak.session_id) == "completed"
        assert captured_params
        assert captured_params[0]["language"] == "nl"
        assert captured_params[0]["instruct"] == "warm and calm"
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_seek_sentence_unblocks_stalled_ack_window() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(text="Zero. One. Two. Three."),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 1,
            events,
        )
        # Queue is now stalled at idx=2 waiting for acks; seek back to 0 must not deadlock.
        await playback.seek_sentence(0, session_id=speak.session_id)
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 0,
            events,
        )
        assert events[-1].type == "sentence"
        assert events[-1].sentence_index == 0
        await playback.cancel(speak.session_id)
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_skip_next_while_stalled_at_ack_window_does_not_synthesize_twice() -> None:
    synthesized_texts: list[str] = []

    class CountingTTSProvider(MockTTSProvider):
        async def synthesize_stream(
            self,
            text: str,
            voice_id: str | None = None,
            params: dict[str, object] | None = None,
        ):
            synthesized_texts.append(text)
            async for chunk in super().synthesize_stream(text, voice_id=voice_id, params=params):
                yield chunk

    tts = CountingTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe()
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(text="Zero. One. Two. Three."),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 1,
            events,
        )
        await playback.skip_next(session_id=speak.session_id)
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 2,
            events,
        )
        assert events[-1].type == "sentence"
        assert events[-1].sentence_index == 2
        assert synthesized_texts.count("Two.") == 1
        await playback.cancel(speak.session_id)
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_mid_session_audio_subscriber_does_not_deadlock_ack_window() -> None:
    gate = asyncio.Event()
    reached_three = asyncio.Event()

    class GatedFourthSentenceTTS(MockTTSProvider):
        async def synthesize_stream(
            self,
            text: str,
            voice_id: str | None = None,
            params: dict[str, object] | None = None,
        ):
            if text == "Three.":
                reached_three.set()
                await gate.wait()
            async for chunk in super().synthesize_stream(text, voice_id=voice_id, params=params):
                yield chunk

    tts = GatedFourthSentenceTTS()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(text="Zero. One. Two. Three. Four."),
            tts,
        )
        await asyncio.wait_for(reached_three.wait(), timeout=2.0)
        # Attach an audio subscriber mid-session after 0, 1, 2 were already published.
        sub = playback.subscribe()
        gate.set()

        while True:
            frame = await asyncio.wait_for(sub.queue.get(), timeout=2.0)
            assert frame is not None
            if frame.event.type == "sentence":
                await playback.acknowledge(speak.session_id, frame.event.sentence_index)
            if frame.event.type == "completed":
                break

        assert await playback.wait_for_session(speak.session_id) == "completed"
    finally:
        gate.set()
        await playback.shutdown()


@pytest.mark.asyncio
async def test_metadata_only_subscriber_does_not_gate_or_defeat_ack_window() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    observer = playback.subscribe(include_audio=False)

    try:
        # With only a metadata-only subscriber and zero acks, session completes without stalling.
        speak = await playback.enqueue(
            TTSSpeakRequest(text="One. Two. Three. Four."),
            tts,
        )
        assert (
            await asyncio.wait_for(playback.wait_for_session(speak.session_id), timeout=2.0)
            == "completed"
        )
        seen_types: list[str] = []
        while not observer.queue.empty():
            frame = observer.queue.get_nowait()
            if frame is not None:
                seen_types.append(frame.event.type)
        assert "completed" in seen_types
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_session_waits_for_final_ack_so_append_extends_seamlessly() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    audio_sub = playback.subscribe(include_audio=True)
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(text="First sentence.", sentence_pause_ms=0),
            tts,
        )
        await _collect_until(
            audio_sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 0,
            events,
        )

        # While sentence 0 is still playing (not yet acked), session must NOT complete early.
        with pytest.raises(asyncio.TimeoutError):
            await asyncio.wait_for(audio_sub.queue.get(), timeout=0.15)
        assert playback.active_session_id == speak.session_id

        # Appending sentence 1 wakes the session immediately and publishes it ahead of ack(0).
        appended = await playback.enqueue(
            TTSSpeakRequest(
                text="Second sentence.",
                policy="append",
                session_id=speak.session_id,
            ),
            tts,
        )
        assert appended.sentence_count == 2
        await _collect_until(
            audio_sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 1,
            events,
        )

        # Only after the final sentence is acked does the session emit completed.
        await playback.acknowledge(speak.session_id, 0)
        await playback.acknowledge(speak.session_id, 1)
        await _collect_until(
            audio_sub.queue,
            lambda e: e.type == "completed" and e.session_id == speak.session_id,
            events,
        )
        assert await playback.wait_for_session(speak.session_id) == "completed"
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_playback_queue_sanitizes_tts_input_but_preserves_event_text() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe(include_audio=False)
    events: list[TTSStreamEvent] = []

    try:
        en_speak = await playback.enqueue(
            TTSSpeakRequest(text="Grace [1] reached 45% (Jn 3:16)."),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "completed" and e.session_id == en_speak.session_id,
            events,
        )
        nl_speak = await playback.enqueue(
            TTSSpeakRequest(text="Hoofdstuk 12 [1] (Jn 3:16).", language="nl"),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "completed" and e.session_id == nl_speak.session_id,
            events,
        )

        assert tts.synthesized_texts == [
            "Grace reached forty-five percent.",
            "Hoofdstuk 12.",
        ]
        sentence_texts = list(dict.fromkeys(e.text for e in events if e.type == "sentence"))
        assert sentence_texts == [
            "Grace [1] reached 45% (Jn 3:16).",
            "Hoofdstuk 12 [1] (Jn 3:16).",
        ]
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_playback_queue_omits_sentences_that_sanitize_to_empty() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe(include_audio=True)
    frames: list[StreamFrame] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(text="Hello. [12]. * * *"),
            tts,
        )
        assert speak.sentence_count == 1
        while True:
            frame = await asyncio.wait_for(sub.queue.get(), timeout=2.0)
            assert frame is not None
            frames.append(frame)
            if frame.event.type == "sentence":
                await playback.acknowledge(speak.session_id, frame.event.sentence_index)
            if frame.event.type == "completed":
                break

        assert await playback.wait_for_session(speak.session_id) == "completed"
        assert tts.synthesized_texts == ["Hello."]
        sentence_frames = [frame for frame in frames if frame.event.type == "sentence"]
        assert [frame.event.text for frame in sentence_frames] == ["Hello."]
        assert sentence_frames[0].event.byte_length > 0
        assert sentence_frames[0].audio
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_playback_queue_append_with_only_empty_sanitized_text_keeps_reported_slot_count() -> (
    None
):
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe(include_audio=True)
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(text="Alpha. Beta.", sentence_pause_ms=0),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 0,
            events,
        )
        skipped = await playback.enqueue(
            TTSSpeakRequest(
                text="[12]. * * *",
                policy="append",
                session_id=speak.session_id,
            ),
            tts,
        )
        assert skipped.sentence_count == 2
        extended = await playback.enqueue(
            TTSSpeakRequest(text="Gamma.", policy="append", session_id=speak.session_id),
            tts,
        )
        assert extended.sentence_count == 3
        await _collect_until(
            sub.queue,
            lambda e: e.type == "completed" and e.session_id == speak.session_id,
            events,
            ack_on=playback,
        )
        assert tts.synthesized_texts == ["Alpha.", "Beta.", "Gamma."]
        assert [e.text for e in events if e.type == "sentence"] == ["Alpha.", "Beta.", "Gamma."]
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_playback_queue_completes_cleanly_when_interrupt_text_is_all_unspeakable() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()

    try:
        speak = await playback.enqueue(TTSSpeakRequest(text="* * *"), tts)
        assert speak.sentence_count == 0
        assert await playback.wait_for_session(speak.session_id) == "completed"
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_playback_queue_keeps_abbreviated_citations_in_one_sentence_and_strips_them() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe(include_audio=False)
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(
                text=(
                    "Love is patient (1 Cor. 13:4–7). "
                    "See note (p. 42). "
                    "Hold fast (cf. Gen. 1:1; Rom. 8:28)."
                ),
                sentence_pause_ms=0,
            ),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "completed" and e.session_id == speak.session_id,
            events,
        )
        assert speak.sentence_count == 3
        assert tts.synthesized_texts == [
            "Love is patient.",
            "See note.",
            "Hold fast.",
        ]
        assert [e.text for e in events if e.type == "sentence"] == [
            "Love is patient (1 Cor. 13:4–7).",
            "See note (p. 42).",
            "Hold fast (cf. Gen. 1:1; Rom. 8:28).",
        ]
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_skip_next_on_buffered_session_advances_to_1_without_ending_early() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe(include_audio=True)
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(text="Zero. One. Two.", sentence_pause_ms=0),
            tts,
        )
        # Worker buffers 0 and 1 while 0 is playing (ack_cursor == -1)
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 1,
            events,
        )
        assert playback.active_session_id == speak.session_id

        # skip_next from sentence 0 must target 1 (not 2) and must NOT emit completed early
        skip_1 = await playback.skip_next(speak.session_id)
        assert skip_1.sentence_index == 1
        assert skip_1.status == "speaking"

        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 1,
            events,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 2,
            events,
        )
        # Still waiting in drain loop for acks 1 and 2; must NOT have completed yet
        with pytest.raises(asyncio.TimeoutError):
            await asyncio.wait_for(sub.queue.get(), timeout=0.1)
        assert playback.active_session_id == speak.session_id

        # Now sentence 1 finished (ack 1) -> playing sentence 2 while worker is in drain loop.
        # Skipping past the final sentence cancels playback cleanly instead of emitting completed.
        await playback.acknowledge(speak.session_id, 1)
        skip_end = await playback.skip_next(speak.session_id)
        assert skip_end.status == "cancelled"
        await _collect_until(sub.queue, lambda e: e.type == "cancelled", events)
        assert await playback.wait_for_session(speak.session_id) == "cancelled"
        assert not any(e.type == "completed" for e in events)
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_skip_next_from_drain_loop_advances_to_final_sentence_and_completes_on_ack() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe(include_audio=True)
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(text="Zero. One. Two.", sentence_pause_ms=0),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 0,
            events,
        )
        await playback.acknowledge(speak.session_id, 0)
        # Sentence 1 is playing, 2 is buffered and worker is in post-final-sentence drain loop
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 2,
            events,
        )

        skip_2 = await playback.skip_next(speak.session_id)
        assert skip_2.sentence_index == 2
        assert skip_2.status == "speaking"

        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 2,
            events,
        )
        with pytest.raises(asyncio.TimeoutError):
            await asyncio.wait_for(sub.queue.get(), timeout=0.1)

        await playback.acknowledge(speak.session_id, 2)
        await _collect_until(sub.queue, lambda e: e.type == "completed", events)
        assert await playback.wait_for_session(speak.session_id) == "completed"
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_append_during_active_sentence_still_applies_sentence_pause() -> None:
    class BlockingProvider(MockTTSProvider):
        def __init__(self) -> None:
            super().__init__()
            self.release_final_chunk = asyncio.Event()

        async def synthesize_stream(
            self,
            text: str,
            voice_id: str | None = None,
            params: dict[str, object] | None = None,
        ):
            yield AudioChunk(
                pcm_bytes=struct.pack("<f", 0.25),
                sample_rate=24000,
                is_final_chunk=False,
            )
            await self.release_final_chunk.wait()
            yield AudioChunk(
                pcm_bytes=struct.pack("<f", 0.5),
                sample_rate=24000,
                is_final_chunk=True,
            )

    tts = BlockingProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe(include_audio=True)
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(text="Alpha.", sentence_pause_ms=500),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 0 and e.chunk_index == 0,
            events,
        )
        await playback.enqueue(
            TTSSpeakRequest(text="Beta.", policy="append", session_id=speak.session_id),
            tts,
        )
        tts.release_final_chunk.set()
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 0 and e.chunk_index == 1,
            events,
        )
        final_alpha_chunk = events[-1]
        assert final_alpha_chunk.type == "sentence"

        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 1,
            events,
        )
        beta = next(e for e in events if e.type == "sentence" and e.sentence_index == 1)
        assert beta.type == "sentence"
        assert beta.total_sentences == 2
        assert beta.timestamp_ms - final_alpha_chunk.timestamp_ms >= 400
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_mock_hold_sentences_waits_for_explicit_navigation(monkeypatch) -> None:
    monkeypatch.setenv("TRANQUILITY_E2E_HEADLESS", "1")
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe(include_audio=True)
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(
                text="Alpha. Beta. Gamma.",
                sentence_pause_ms=0,
                options={"hold_sentences": True},
            ),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 0,
            events,
        )
        with pytest.raises(asyncio.TimeoutError):
            await asyncio.wait_for(sub.queue.get(), timeout=0.1)

        await playback.enqueue(
            TTSSpeakRequest(text="Delta.", policy="append", session_id=speak.session_id),
            tts,
        )
        with pytest.raises(asyncio.TimeoutError):
            await asyncio.wait_for(sub.queue.get(), timeout=0.1)

        seek = await playback.seek_sentence(1, session_id=speak.session_id)
        assert seek.sentence_index == 1
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 1,
            events,
        )
        with pytest.raises(asyncio.TimeoutError):
            await asyncio.wait_for(sub.queue.get(), timeout=0.1)
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_mock_hold_sentences_requires_headless_e2e_mode(monkeypatch) -> None:
    monkeypatch.delenv("TRANQUILITY_E2E_HEADLESS", raising=False)
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe(include_audio=True)
    events: list[TTSStreamEvent] = []

    try:
        await playback.enqueue(
            TTSSpeakRequest(
                text="Alpha. Beta.",
                sentence_pause_ms=0,
                options={"hold_sentences": True},
            ),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 0,
            events,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 1,
            events,
        )
    finally:
        await playback.shutdown()


@pytest.mark.asyncio
async def test_append_does_not_cut_short_active_sentence_pause() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    playback = StreamingPlaybackQueue()
    sub = playback.subscribe(include_audio=True)
    events: list[TTSStreamEvent] = []

    try:
        speak = await playback.enqueue(
            TTSSpeakRequest(text="Alpha. Beta.", sentence_pause_ms=150),
            tts,
        )
        await _collect_until(
            sub.queue,
            lambda e: e.type == "sentence" and e.sentence_index == 0,
            events,
        )
        await playback.acknowledge(speak.session_id, 0)
        await playback.enqueue(
            TTSSpeakRequest(text="Gamma.", policy="append", session_id=speak.session_id),
            tts,
        )

        # Inter-sentence pause (150ms) must NOT be interrupted immediately by append
        with pytest.raises(asyncio.TimeoutError):
            await asyncio.wait_for(sub.queue.get(), timeout=0.06)

        await _collect_until(
            sub.queue,
            lambda e: e.type == "completed" and e.session_id == speak.session_id,
            events,
            ack_on=playback,
        )
        assert [e.text for e in events if e.type == "sentence"] == ["Alpha.", "Beta.", "Gamma."]
    finally:
        await playback.shutdown()
