from __future__ import annotations

import asyncio

from tranquility_inference.core.playback_queue import StreamFrame, StreamingPlaybackQueue
from tranquility_inference.schemas import TTSStreamEvent


async def collect_until(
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
