from __future__ import annotations

import asyncio
import base64
import contextlib
import re
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from tranquility_inference.providers.base import AudioChunk, TTSProvider
from tranquility_inference.schemas import (
    PlaybackStatus,
    TTSCancelledEvent,
    TTSCompletedEvent,
    TTSControlResponse,
    TTSErrorEvent,
    TTSPausedEvent,
    TTSResumedEvent,
    TTSSentenceEvent,
    TTSSpeakRequest,
    TTSSpeakResponse,
    TTSStartedEvent,
    TTSStreamEvent,
    TTSWordEvent,
)

SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+")


def _now_ms() -> int:
    return int(time.time() * 1000)


def split_sentences(text: str) -> list[str]:
    """Split text into trimmed, non-empty sentence chunks."""
    normalized = " ".join(text.strip().split())
    if not normalized:
        return []
    parts = [part.strip() for part in SENTENCE_SPLIT_RE.split(normalized) if part.strip()]
    return parts or [normalized]


@dataclass
class _SynthesizedSentence:
    pcm_bytes: bytes
    sample_rate: int
    chunks: list[AudioChunk]


@dataclass
class _PlaybackSession:
    session_id: str
    sentences: list[str]
    provider: TTSProvider
    voice_id: str | None
    params: dict[str, Any]
    sentence_pause_ms: int
    prefetch_sentences: int
    completion_future: asyncio.Future[PlaybackStatus]
    cursor: int = 0
    paused: bool = False
    cancelled: bool = False
    seek_target: int | None = None
    skip_requested: bool = False
    resume_event: asyncio.Event = field(default_factory=asyncio.Event)
    interrupt_event: asyncio.Event = field(default_factory=asyncio.Event)
    prefetch_tasks: dict[int, asyncio.Task[_SynthesizedSentence]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.resume_event.set()


class _Subscriber:
    def __init__(self, session_id: str | None) -> None:
        self.session_id = session_id
        self.queue: asyncio.Queue[TTSStreamEvent | None] = asyncio.Queue()


class StreamingPlaybackQueue:
    """Ordered, sentence-chunked TTS playback queue with prefetch and lifecycle controls."""

    def __init__(self) -> None:
        self._session_queue: asyncio.Queue[_PlaybackSession | None] = asyncio.Queue()
        self._active_session: _PlaybackSession | None = None
        self._sessions: dict[str, _PlaybackSession] = {}
        self._status: PlaybackStatus = "idle"
        self._subscribers: set[_Subscriber] = set()
        self._runner_task: asyncio.Task[None] | None = None
        self._closed = False

    @property
    def status(self) -> PlaybackStatus:
        return self._status

    @property
    def active_session_id(self) -> str | None:
        return self._active_session.session_id if self._active_session else None

    def start(self) -> None:
        if self._runner_task is None or self._runner_task.done():
            self._closed = False
            self._runner_task = asyncio.create_task(self._run_loop())

    async def shutdown(self) -> None:
        self._closed = True
        if self._active_session is not None:
            await self.cancel(self._active_session.session_id)

        while not self._session_queue.empty():
            queued = self._session_queue.get_nowait()
            if queued is not None and not queued.completion_future.done():
                queued.completion_future.set_result("cancelled")

        await self._session_queue.put(None)
        if self._runner_task is not None:
            with contextlib.suppress(asyncio.CancelledError):
                await self._runner_task
            self._runner_task = None

        for sub in list(self._subscribers):
            await sub.queue.put(None)
        self._subscribers.clear()

    def subscribe(self, session_id: str | None = None) -> _Subscriber:
        sub = _Subscriber(session_id=session_id)
        self._subscribers.add(sub)
        return sub

    def unsubscribe(self, subscriber: _Subscriber) -> None:
        self._subscribers.discard(subscriber)

    async def _publish(self, event: TTSStreamEvent) -> None:
        for sub in list(self._subscribers):
            if sub.session_id is None or sub.session_id == event.session_id:
                await sub.queue.put(event)

    async def enqueue(self, request: TTSSpeakRequest, provider: TTSProvider) -> TTSSpeakResponse:
        if self._closed:
            raise RuntimeError("Playback queue is shut down.")
        self.start()

        sentences = split_sentences(request.text)
        if not sentences:
            raise ValueError("Text to speak produced no sentences.")

        session_id = uuid.uuid4().hex[:12]
        params: dict[str, Any] = dict(request.options or {})
        if request.speed is not None:
            params["speed"] = request.speed
        if request.pitch is not None:
            params["pitch"] = request.pitch
        if request.volume is not None:
            params["volume"] = request.volume

        loop = asyncio.get_running_loop()
        session = _PlaybackSession(
            session_id=session_id,
            sentences=sentences,
            provider=provider,
            voice_id=request.voice_id,
            params=params,
            sentence_pause_ms=(
                request.sentence_pause_ms if request.sentence_pause_ms is not None else 0
            ),
            prefetch_sentences=(
                request.prefetch_sentences if request.prefetch_sentences is not None else 2
            ),
            completion_future=loop.create_future(),
        )
        self._sessions[session_id] = session
        initial_status = "started" if self._active_session is None else "queued"
        await self._session_queue.put(session)

        return TTSSpeakResponse(
            session_id=session_id,
            sentence_count=len(sentences),
            status=initial_status,
        )

    async def wait_for_session(self, session_id: str) -> PlaybackStatus:
        session = self._sessions.get(session_id)
        if session is None:
            raise KeyError(f"Unknown session '{session_id}'.")
        return await session.completion_future

    def _resolve_target_session(self, session_id: str | None) -> _PlaybackSession | None:
        if session_id is not None:
            return self._sessions.get(session_id)
        return self._active_session

    async def pause(self, session_id: str | None = None) -> TTSControlResponse:
        session = self._resolve_target_session(session_id)
        if session is None:
            return TTSControlResponse(session_id=None, status=self._status, sentence_index=0)
        if not session.paused and not session.cancelled:
            session.paused = True
            session.resume_event.clear()
            session.interrupt_event.set()
            self._status = "paused"
            await self._publish(
                TTSPausedEvent(
                    session_id=session.session_id,
                    sentence_index=min(session.cursor, max(0, len(session.sentences) - 1)),
                    timestamp_ms=_now_ms(),
                )
            )
        return TTSControlResponse(
            session_id=session.session_id,
            status="paused",
            sentence_index=session.cursor,
        )

    async def resume(self, session_id: str | None = None) -> TTSControlResponse:
        session = self._resolve_target_session(session_id)
        if session is None:
            return TTSControlResponse(session_id=None, status=self._status, sentence_index=0)
        if session.paused and not session.cancelled:
            session.paused = False
            session.resume_event.set()
            session.interrupt_event.set()
            self._status = "speaking"
            await self._publish(
                TTSResumedEvent(
                    session_id=session.session_id,
                    sentence_index=min(session.cursor, max(0, len(session.sentences) - 1)),
                    timestamp_ms=_now_ms(),
                )
            )
        return TTSControlResponse(
            session_id=session.session_id,
            status="speaking",
            sentence_index=session.cursor,
        )

    async def skip_next(self, session_id: str | None = None) -> TTSControlResponse:
        session = self._resolve_target_session(session_id)
        if session is None:
            return TTSControlResponse(session_id=None, status=self._status, sentence_index=0)
        session.skip_requested = True
        session.interrupt_event.set()
        return TTSControlResponse(
            session_id=session.session_id,
            status=self._status,
            sentence_index=min(session.cursor + 1, max(0, len(session.sentences) - 1)),
        )

    async def seek_sentence(
        self, sentence_index: int, session_id: str | None = None
    ) -> TTSControlResponse:
        session = self._resolve_target_session(session_id)
        if session is None:
            return TTSControlResponse(session_id=None, status=self._status, sentence_index=0)
        clamped = max(0, min(sentence_index, len(session.sentences) - 1))
        session.seek_target = clamped
        session.interrupt_event.set()
        return TTSControlResponse(
            session_id=session.session_id,
            status=self._status,
            sentence_index=clamped,
        )

    async def cancel(self, session_id: str | None = None) -> TTSControlResponse:
        session = self._resolve_target_session(session_id)
        if session is None:
            return TTSControlResponse(session_id=None, status="idle", sentence_index=0)
        session.cancelled = True
        session.paused = False
        session.resume_event.set()
        session.interrupt_event.set()
        await session.provider.cancel()
        for task in session.prefetch_tasks.values():
            if not task.done():
                task.cancel()
        return TTSControlResponse(
            session_id=session.session_id,
            status="cancelled",
            sentence_index=session.cursor,
        )

    async def _synthesize_sentence(
        self, session: _PlaybackSession, index: int
    ) -> _SynthesizedSentence:
        pcm_buffer = bytearray()
        chunks: list[AudioChunk] = []
        sample_rate = 24000
        async for chunk in session.provider.synthesize_stream(
            session.sentences[index],
            voice_id=session.voice_id,
            params=session.params,
        ):
            sample_rate = chunk.sample_rate
            pcm_buffer.extend(chunk.pcm_bytes)
            chunks.append(chunk)
        return _SynthesizedSentence(
            pcm_bytes=bytes(pcm_buffer),
            sample_rate=sample_rate,
            chunks=chunks,
        )

    def _schedule_prefetch(self, session: _PlaybackSession, start_index: int) -> None:
        end_index = min(
            len(session.sentences),
            start_index + 1 + session.prefetch_sentences,
        )
        for idx in range(start_index, end_index):
            if idx not in session.prefetch_tasks and not session.cancelled:
                session.prefetch_tasks[idx] = asyncio.create_task(
                    self._synthesize_sentence(session, idx)
                )

    async def _cancel_prefetch_tasks(self, session: _PlaybackSession) -> None:
        for task in session.prefetch_tasks.values():
            if not task.done():
                task.cancel()
        for task in session.prefetch_tasks.values():
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task
        session.prefetch_tasks.clear()

    async def _wait_gate(self, session: _PlaybackSession) -> None:
        while session.paused and not session.cancelled:
            if session.seek_target is not None or session.skip_requested:
                return
            session.interrupt_event.clear()
            resume_task = asyncio.create_task(session.resume_event.wait())
            interrupt_task = asyncio.create_task(session.interrupt_event.wait())
            done, pending = await asyncio.wait(
                {resume_task, interrupt_task},
                return_when=asyncio.FIRST_COMPLETED,
            )
            for p in pending:
                p.cancel()
            for d in done:
                with contextlib.suppress(asyncio.CancelledError):
                    await d

    async def _interruptible_pause(self, session: _PlaybackSession, pause_ms: int) -> None:
        if pause_ms <= 0:
            return
        session.interrupt_event.clear()
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(session.interrupt_event.wait(), timeout=pause_ms / 1000.0)

    async def _process_session(self, session: _PlaybackSession) -> None:
        self._active_session = session
        self._status = "speaking"
        total = len(session.sentences)

        await self._publish(
            TTSStartedEvent(
                session_id=session.session_id,
                total_sentences=total,
                timestamp_ms=_now_ms(),
            )
        )
        self._schedule_prefetch(session, 0)

        try:
            while session.cursor < total:
                await self._wait_gate(session)

                if session.cancelled:
                    await self._cancel_prefetch_tasks(session)
                    await self._publish(
                        TTSCancelledEvent(
                            session_id=session.session_id,
                            sentence_index=session.cursor,
                            timestamp_ms=_now_ms(),
                        )
                    )
                    if not session.completion_future.done():
                        session.completion_future.set_result("cancelled")
                    return

                if session.seek_target is not None:
                    session.cursor = session.seek_target
                    session.seek_target = None
                    session.interrupt_event.clear()
                    self._schedule_prefetch(session, session.cursor)
                    if session.paused:
                        continue

                if session.skip_requested:
                    session.skip_requested = False
                    session.interrupt_event.clear()
                    session.cursor += 1
                    self._schedule_prefetch(session, session.cursor)
                    continue

                idx = session.cursor
                self._schedule_prefetch(session, idx)
                synthesized = await session.prefetch_tasks[idx]

                if session.cancelled:
                    continue

                if session.seek_target is not None or session.skip_requested:
                    continue

                for chunk in synthesized.chunks:
                    for word in chunk.words:
                        await self._publish(
                            TTSWordEvent(
                                session_id=session.session_id,
                                sentence_index=idx,
                                word_index=word.word_index,
                                word=word.word,
                                char_start=word.char_start,
                                char_end=word.char_end,
                                timestamp_ms=_now_ms(),
                            )
                        )

                encoded_audio = (
                    base64.b64encode(synthesized.pcm_bytes).decode("ascii")
                    if synthesized.pcm_bytes
                    else None
                )
                await self._publish(
                    TTSSentenceEvent(
                        session_id=session.session_id,
                        sentence_index=idx,
                        total_sentences=total,
                        text=session.sentences[idx],
                        audio_base64=encoded_audio,
                        sample_rate=synthesized.sample_rate,
                        timestamp_ms=_now_ms(),
                    )
                )

                session.cursor = idx + 1
                if session.cursor < total:
                    self._schedule_prefetch(session, session.cursor)
                    await self._interruptible_pause(session, session.sentence_pause_ms)

                await asyncio.sleep(0)

            await self._publish(
                TTSCompletedEvent(
                    session_id=session.session_id,
                    total_sentences=total,
                    timestamp_ms=_now_ms(),
                )
            )
            if not session.completion_future.done():
                session.completion_future.set_result("completed")
        except Exception as exc:
            await self._cancel_prefetch_tasks(session)
            await self._publish(
                TTSErrorEvent(
                    session_id=session.session_id,
                    message=str(exc),
                    recoverable=True,
                    timestamp_ms=_now_ms(),
                )
            )
            if not session.completion_future.done():
                session.completion_future.set_result("error")
        finally:
            self._active_session = None
            self._status = "idle"

    async def _run_loop(self) -> None:
        while True:
            session = await self._session_queue.get()
            if session is None:
                break
            await self._process_session(session)
