from __future__ import annotations

import asyncio

import pytest

from tranquility_inference.providers.mock_tts import MockTTSProvider


@pytest.mark.asyncio
async def test_cancel_generation_only_stops_streams_started_before_it() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm")
    params = {"simulated_latency_ms": 20, "streaming_chunk_words": 1}

    stale = tts.synthesize_stream("one two three four", params=params)
    await stale.__anext__()
    await tts.cancel()

    fresh = tts.synthesize_stream("brand new sentence", params=params)
    await fresh.__anext__()

    with pytest.raises(StopAsyncIteration):
        await stale.__anext__()

    chunks = [chunk async for chunk in fresh]
    assert len(chunks) >= 1


@pytest.mark.asyncio
async def test_unload_during_transcribe_does_not_null_the_model_mid_call() -> None:
    tts = MockTTSProvider()
    await tts.load_model("mock-tts-qwen-warm", config={"simulated_latency_ms": 50})

    async def drain() -> None:
        async for _ in tts.synthesize_stream("slow words here", params={}):
            pass

    task = asyncio.create_task(drain())
    await asyncio.sleep(0.01)
    await tts.unload()
    await task
    assert tts.status().state == "unloaded"
