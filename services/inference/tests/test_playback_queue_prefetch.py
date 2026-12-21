from __future__ import annotations

import asyncio
import struct

import pytest
from playback_queue_helpers import collect_until as _collect_until

from tranquility_inference.core.playback_queue import (
    StreamFrame,
    StreamingPlaybackQueue,
)
from tranquility_inference.providers.base import AudioChunk
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.schemas import TTSSpeakRequest, TTSStreamEvent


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
