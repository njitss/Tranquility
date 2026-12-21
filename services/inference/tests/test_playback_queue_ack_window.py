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
