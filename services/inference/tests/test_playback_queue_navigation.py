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
