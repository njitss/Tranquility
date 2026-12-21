from __future__ import annotations

import asyncio
import struct

import pytest
from playback_queue_helpers import collect_until as _collect_until

from tranquility_inference.core.playback_queue import (
    StreamingPlaybackQueue,
    UnknownSessionError,
    split_sentences,
)
from tranquility_inference.providers.base import AudioChunk
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.schemas import TTSSpeakRequest, TTSStreamEvent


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
