from __future__ import annotations

import asyncio

import pytest
from playback_queue_helpers import collect_until as _collect_until

from tranquility_inference.core.playback_queue import (
    StreamFrame,
    StreamingPlaybackQueue,
)
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.schemas import TTSSpeakRequest, TTSStreamEvent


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
