from __future__ import annotations

import asyncio
import contextlib
import os
import re
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from typing import Any

from tranquility_inference.core.text_filter import sanitize_for_speech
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
)

SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+")
MAX_TERMINAL_SESSIONS = 16
SUBSCRIBER_QUEUE_SIZE = 64
PREFETCH_SENTENCES = 4
ACK_WINDOW = 2


class UnknownSessionError(LookupError):
    """Raised when an append request targets a session that does not exist."""


def _now_ms() -> int:
    return int(time.time() * 1000)


def _advance_bracket_depth(text: str, paren_depth: int, bracket_depth: int) -> tuple[int, int]:
    for ch in text:
        if ch == "(":
            paren_depth += 1
        elif ch == ")":
            paren_depth = max(0, paren_depth - 1)
        elif ch == "[":
            bracket_depth += 1
        elif ch == "]":
            bracket_depth = max(0, bracket_depth - 1)
    return paren_depth, bracket_depth


def split_sentences(text: str) -> list[str]:
    """Split text into trimmed, non-empty sentence chunks."""
    normalized = " ".join(text.strip().split())
    if not normalized:
        return []
    parts = [part.strip() for part in SENTENCE_SPLIT_RE.split(normalized) if part.strip()]
    if not parts:
        return [normalized]
    merged: list[str] = []
    paren_depth = 0
    bracket_depth = 0
    for part in parts:
        if paren_depth > 0 or bracket_depth > 0:
            merged[-1] = f"{merged[-1]} {part}"
        else:
            merged.append(part)
        paren_depth, bracket_depth = _advance_bracket_depth(part, paren_depth, bracket_depth)
    return merged


@dataclass(frozen=True)
class StreamFrame:
    """A streamed event plus its optional binary audio payload."""

    event: TTSStreamEvent
    audio: bytes | None = None


@dataclass
class _SentenceStream:
    chunks: asyncio.Queue[tuple[AudioChunk, bool] | BaseException | None] = field(
        default_factory=asyncio.Queue
    )
    task: asyncio.Task[None] | None = None


def _split_display_sentences(spoken: list[str], display_text: str | None) -> list[str]:
    if display_text is None:
        return list(spoken)
    display = split_sentences(display_text)
    if len(display) != len(spoken):
        raise ValueError("Display text sentence count must match spoken text sentence count.")
    return display


@dataclass
class _PlaybackSession:
    session_id: str
    sentences: list[str]
    display_sentences: list[str]
    provider: TTSProvider
    voice_id: str | None
    params: dict[str, Any]
    sentence_pause_ms: int
    completion_future: asyncio.Future[PlaybackStatus]
    ack_cursor: int = -1
    published_cursor: int = -1
    ack_event: asyncio.Event = field(default_factory=asyncio.Event)
    cursor: int = 0
    paused: bool = False
    cancelled: bool = False
    seek_target: int | None = None
    resume_event: asyncio.Event = field(default_factory=asyncio.Event)
    interrupt_event: asyncio.Event = field(default_factory=asyncio.Event)
    prefetch_tasks: dict[int, _SentenceStream] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.resume_event.set()


class _Subscriber:
    def __init__(self, session_id: str | None, *, include_audio: bool = True) -> None:
        self.session_id = session_id
        self.include_audio = include_audio
        self.queue: asyncio.Queue[StreamFrame | None] = asyncio.Queue(maxsize=SUBSCRIBER_QUEUE_SIZE)


class StreamingPlaybackQueue:
    """Ordered, sentence-chunked TTS playback queue with prefetch and lifecycle controls."""

    def __init__(self) -> None:
        self._session_queue: asyncio.Queue[_PlaybackSession | None] = asyncio.Queue()
        self._active_session: _PlaybackSession | None = None
        self._sessions: dict[str, _PlaybackSession] = {}
        self._status: PlaybackStatus = "idle"
        self._subscribers: set[_Subscriber] = set()
        self._runner_task: asyncio.Task[None] | None = None
        self._terminal_ids: deque[str] = deque()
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
                self._remember_terminal(queued)

        await self._session_queue.put(None)
        if self._runner_task is not None:
            with contextlib.suppress(asyncio.CancelledError):
                await self._runner_task
            self._runner_task = None

        for sub in list(self._subscribers):
            self._drop_subscriber(sub)
        self._subscribers.clear()

    def subscribe(
        self, session_id: str | None = None, *, include_audio: bool = True
    ) -> _Subscriber:
        sub = _Subscriber(session_id=session_id, include_audio=include_audio)
        self._subscribers.add(sub)
        return sub

    def unsubscribe(self, subscriber: _Subscriber) -> None:
        self._subscribers.discard(subscriber)
        for session in self._sessions.values():
            if not self._has_audience(session):
                session.ack_cursor = max(session.ack_cursor, session.published_cursor)
            session.ack_event.set()

    async def acknowledge(self, session_id: str, sentence_index: int) -> None:
        session = self._sessions.get(session_id)
        if session is None:
            return
        if sentence_index > session.ack_cursor:
            session.ack_cursor = min(sentence_index, max(0, len(session.sentences) - 1))
            session.ack_event.set()

    def _has_audience(self, session: _PlaybackSession) -> bool:
        return any(
            sub.include_audio and (sub.session_id is None or sub.session_id == session.session_id)
            for sub in self._subscribers
        )

    async def _wait_for_ack_window(self, session: _PlaybackSession, index: int) -> None:
        while (
            self._has_audience(session)
            and not session.cancelled
            and session.seek_target is None
            and index - session.ack_cursor > ACK_WINDOW
        ):
            session.ack_event.clear()
            if (
                not self._has_audience(session)
                or session.cancelled
                or session.seek_target is not None
                or index - session.ack_cursor <= ACK_WINDOW
            ):
                break
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(session.ack_event.wait(), timeout=1.0)

    async def _publish(self, event: TTSStreamEvent, audio: bytes | None = None) -> None:
        frame = StreamFrame(event=event, audio=audio)
        for sub in list(self._subscribers):
            if sub.session_id is not None and sub.session_id != event.session_id:
                continue
            try:
                sub.queue.put_nowait(frame)
            except asyncio.QueueFull:
                self._drop_subscriber(sub)

    def _drop_subscriber(self, subscriber: _Subscriber) -> None:
        self._subscribers.discard(subscriber)
        while not subscriber.queue.empty():
            subscriber.queue.get_nowait()
        subscriber.queue.put_nowait(None)

    async def enqueue(self, request: TTSSpeakRequest, provider: TTSProvider) -> TTSSpeakResponse:
        if self._closed:
            raise RuntimeError("Playback queue is shut down.")
        self.start()

        raw_sentences = split_sentences(request.text)
        if not raw_sentences:
            raise ValueError("Text to speak produced no sentences.")
        raw_display_sentences = _split_display_sentences(raw_sentences, request.display_text)

        if request.policy == "append":
            session = self._sessions.get(request.session_id or "")
            if session is None or session.cancelled or session.completion_future.done():
                raise UnknownSessionError(f"Unknown session '{request.session_id}'.")
            language = session.params.get("language")
            added_sentences: list[str] = []
            added_display_sentences: list[str] = []
            for index, sentence in enumerate(raw_sentences):
                if not sanitize_for_speech(sentence, language):
                    continue
                added_sentences.append(sentence)
                added_display_sentences.append(raw_display_sentences[index])
            if not added_sentences:
                status = "started" if session is self._active_session else "queued"
                return TTSSpeakResponse(
                    session_id=session.session_id,
                    sentence_count=len(session.sentences),
                    status=status,
                )
            session.sentences.extend(added_sentences)
            session.display_sentences.extend(added_display_sentences)
            if session is self._active_session:
                self._schedule_prefetch(session, session.cursor)
                session.ack_event.set()
            status = "started" if session is self._active_session else "queued"
            return TTSSpeakResponse(
                session_id=session.session_id,
                sentence_count=len(session.sentences),
                status=status,
            )

        await self.cancel_all()

        sentences: list[str] = []
        display_sentences: list[str] = []
        for index, sentence in enumerate(raw_sentences):
            if not sanitize_for_speech(sentence, request.language):
                continue
            sentences.append(sentence)
            display_sentences.append(raw_display_sentences[index])
        session_id = uuid.uuid4().hex[:12]
        params: dict[str, Any] = dict(request.options or {})
        if request.speed is not None:
            params["speed"] = request.speed
        if request.pitch is not None:
            params["pitch"] = request.pitch
        if request.volume is not None:
            params["volume"] = request.volume
        if request.language is not None:
            params["language"] = request.language
        if request.instruct is not None:
            params["instruct"] = request.instruct

        loop = asyncio.get_running_loop()
        session = _PlaybackSession(
            session_id=session_id,
            sentences=sentences,
            display_sentences=display_sentences,
            provider=provider,
            voice_id=request.voice_id,
            params=params,
            sentence_pause_ms=(
                request.sentence_pause_ms if request.sentence_pause_ms is not None else 0
            ),
            completion_future=loop.create_future(),
        )
        self._sessions[session_id] = session
        initial_status = (
            "started" if self._active_session is None and self._session_queue.empty() else "queued"
        )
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

    def _inactive_response(self, session: _PlaybackSession) -> TTSControlResponse | None:
        if session is self._active_session:
            return None
        terminal = self._terminal_response(session)
        if terminal is not None:
            return terminal
        return TTSControlResponse(
            session_id=session.session_id,
            status=self._status,
            sentence_index=session.cursor,
        )

    @staticmethod
    def _terminal_response(session: _PlaybackSession) -> TTSControlResponse | None:
        if not session.completion_future.done():
            return None
        return TTSControlResponse(
            session_id=session.session_id,
            status=session.completion_future.result(),
            sentence_index=min(session.cursor, max(0, len(session.sentences) - 1)),
        )

    def _remember_terminal(self, session: _PlaybackSession) -> None:
        self._terminal_ids.append(session.session_id)
        while len(self._terminal_ids) > MAX_TERMINAL_SESSIONS:
            evicted = self._terminal_ids.popleft()
            self._sessions.pop(evicted, None)

    async def pause(self, session_id: str | None = None) -> TTSControlResponse:
        session = self._resolve_target_session(session_id)
        if session is None:
            return TTSControlResponse(session_id=None, status=self._status, sentence_index=0)
        inactive = self._inactive_response(session)
        if inactive is not None:
            return inactive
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
        inactive = self._inactive_response(session)
        if inactive is not None:
            return inactive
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
        inactive = self._inactive_response(session)
        if inactive is not None:
            return inactive
        target = (
            session.ack_cursor + 2
            if self._has_audience(session)
            else max(session.cursor, session.published_cursor + 1)
        )
        if target >= len(session.sentences):
            return await self.cancel(session.session_id)
        return await self.seek_sentence(target, session_id=session.session_id)

    async def seek_sentence(
        self, sentence_index: int, session_id: str | None = None
    ) -> TTSControlResponse:
        session = self._resolve_target_session(session_id)
        if session is None:
            return TTSControlResponse(session_id=None, status=self._status, sentence_index=0)
        inactive = self._inactive_response(session)
        if inactive is not None:
            return inactive
        clamped = max(0, min(sentence_index, len(session.sentences) - 1))
        session.ack_cursor = clamped - 1
        session.published_cursor = clamped - 1
        session.ack_event.set()
        session.seek_target = clamped
        session.interrupt_event.set()
        self._prune_prefetch_tasks(session, keep_index=clamped)
        return TTSControlResponse(
            session_id=session.session_id,
            status=self._status,
            sentence_index=clamped,
        )

    async def cancel(self, session_id: str | None = None) -> TTSControlResponse:
        session = self._resolve_target_session(session_id)
        if session is None:
            return TTSControlResponse(session_id=None, status="idle", sentence_index=0)
        terminal = self._terminal_response(session)
        if terminal is not None:
            return terminal
        session.cancelled = True
        session.paused = False
        session.resume_event.set()
        session.interrupt_event.set()
        session.ack_event.set()
        if session is not self._active_session:
            if not session.completion_future.done():
                session.completion_future.set_result("cancelled")
            self._remember_terminal(session)
            return TTSControlResponse(
                session_id=session.session_id,
                status="cancelled",
                sentence_index=session.cursor,
            )
        await session.provider.cancel()
        for stream in session.prefetch_tasks.values():
            self._cancel_stream(stream)
        return TTSControlResponse(
            session_id=session.session_id,
            status="cancelled",
            sentence_index=session.cursor,
        )

    async def cancel_all(self) -> None:
        if self._active_session is not None:
            await self.cancel(self._active_session.session_id)
        while not self._session_queue.empty():
            queued = self._session_queue.get_nowait()
            if queued is None:
                self._session_queue.put_nowait(None)
                break
            if not queued.completion_future.done():
                queued.completion_future.set_result("cancelled")
            self._remember_terminal(queued)

    async def _synthesize_sentence(
        self, session: _PlaybackSession, index: int, stream: _SentenceStream
    ) -> None:
        try:
            spoken_text = sanitize_for_speech(
                session.sentences[index], session.params.get("language")
            )
            if not spoken_text:
                stream.chunks.put_nowait((AudioChunk(pcm_bytes=b"", sample_rate=24000), True))
                return
            pending: AudioChunk | None = None
            emitted_final = False
            async for chunk in session.provider.synthesize_stream(
                spoken_text,
                voice_id=session.voice_id,
                params=session.params,
            ):
                if chunk.is_final_chunk is not None:
                    if pending is not None:
                        stream.chunks.put_nowait((pending, False))
                        pending = None
                    is_final = bool(chunk.is_final_chunk)
                    stream.chunks.put_nowait((chunk, is_final))
                    if is_final:
                        emitted_final = True
                    continue
                if pending is not None:
                    stream.chunks.put_nowait((pending, False))
                pending = chunk
            if pending is not None:
                stream.chunks.put_nowait((pending, True))
                emitted_final = True
            if not emitted_final:
                stream.chunks.put_nowait((AudioChunk(pcm_bytes=b"", sample_rate=24000), True))
        except asyncio.CancelledError:
            raise
        except BaseException as exc:
            stream.chunks.put_nowait(exc)
        finally:
            stream.chunks.put_nowait(None)

    def _schedule_prefetch(self, session: _PlaybackSession, start_index: int) -> None:
        end_index = min(len(session.sentences), start_index + 1 + PREFETCH_SENTENCES)
        if self._has_audience(session):
            end_index = min(end_index, session.ack_cursor + 1 + PREFETCH_SENTENCES)
        for idx in range(start_index, end_index):
            if idx not in session.prefetch_tasks and not session.cancelled:
                stream = _SentenceStream()
                stream.task = asyncio.create_task(self._synthesize_sentence(session, idx, stream))
                session.prefetch_tasks[idx] = stream

    @staticmethod
    def _cancel_stream(stream: _SentenceStream) -> None:
        if stream.task is not None and not stream.task.done():
            stream.task.cancel()
        # Wake any consumer awaiting this stream even if the producer task was cancelled
        # before it had a chance to run its finally block.
        stream.chunks.put_nowait(None)

    def _prune_prefetch_tasks(
        self, session: _PlaybackSession, *, keep_index: int | None = None
    ) -> None:
        for idx, stream in list(session.prefetch_tasks.items()):
            if idx == keep_index:
                continue
            task = stream.task
            if task is not None and task.done():
                if keep_index is not None and idx < keep_index:
                    session.prefetch_tasks.pop(idx, None)
                continue
            session.prefetch_tasks.pop(idx, None)
            self._cancel_stream(stream)

    async def _cancel_prefetch_tasks(self, session: _PlaybackSession) -> None:
        streams = list(session.prefetch_tasks.values())
        for stream in streams:
            self._cancel_stream(stream)
        for stream in streams:
            if stream.task is not None:
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    await stream.task
        session.prefetch_tasks.clear()

    async def _wait_gate(self, session: _PlaybackSession) -> None:
        while session.paused and not session.cancelled:
            if session.seek_target is not None:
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

    @staticmethod
    def _holds_sentences_for_manual_advance(session: _PlaybackSession) -> bool:
        # Headless E2E-only deterministic pacing for the mock Speech Engine; production ignores it.
        return (
            os.environ.get("TRANQUILITY_E2E_HEADLESS") == "1"
            and getattr(session.provider, "PROVIDER_ID", None) == "mock-tts"
            and bool(session.params.get("hold_sentences"))
        )

    async def _wait_for_manual_sentence_advance(self, session: _PlaybackSession) -> None:
        while not session.cancelled and not session.paused and session.seek_target is None:
            session.interrupt_event.clear()
            if session.cancelled or session.paused or session.seek_target is not None:
                break
            await session.interrupt_event.wait()

    async def _process_session(self, session: _PlaybackSession) -> None:
        if session.cancelled:
            if not session.completion_future.done():
                session.completion_future.set_result("cancelled")
            self._remember_terminal(session)
            return

        self._active_session = session
        self._status = "paused" if session.paused else "speaking"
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
            while True:
                if session.cursor >= len(session.sentences):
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
                        session.published_cursor = session.cursor - 1
                        session.seek_target = None
                        session.interrupt_event.clear()
                        self._schedule_prefetch(session, session.cursor)
                        continue
                    if (
                        self._has_audience(session)
                        and session.ack_cursor < len(session.sentences) - 1
                    ):
                        session.ack_event.clear()
                        if (
                            self._has_audience(session)
                            and not session.cancelled
                            and session.seek_target is None
                            and session.cursor >= len(session.sentences)
                            and session.ack_cursor < len(session.sentences) - 1
                        ):
                            with contextlib.suppress(TimeoutError):
                                await asyncio.wait_for(session.ack_event.wait(), timeout=1.0)
                        continue
                    break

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
                    session.published_cursor = session.cursor - 1
                    session.seek_target = None
                    session.interrupt_event.clear()
                    self._schedule_prefetch(session, session.cursor)
                    if session.paused:
                        continue

                idx = session.cursor
                await self._wait_for_ack_window(session, idx)
                if session.cancelled or session.seek_target is not None:
                    continue
                self._schedule_prefetch(session, idx)
                stream = session.prefetch_tasks[idx]
                chunk_index = 0
                try:
                    while True:
                        item = await stream.chunks.get()
                        if item is None:
                            break
                        if isinstance(item, BaseException):
                            if isinstance(item, asyncio.CancelledError):
                                break
                            raise item
                        audio_chunk, is_final = item
                        if session.cancelled or session.seek_target is not None:
                            break
                        spoken_text = sanitize_for_speech(
                            session.sentences[idx], session.params.get("language")
                        )
                        await self._publish(
                            TTSSentenceEvent(
                                session_id=session.session_id,
                                sentence_index=idx,
                                total_sentences=len(session.sentences),
                                text=session.display_sentences[idx],
                                spoken_text=spoken_text,
                                sample_rate=audio_chunk.sample_rate,
                                byte_length=len(audio_chunk.pcm_bytes),
                                timestamp_ms=_now_ms(),
                                chunk_index=chunk_index,
                                is_final_chunk=is_final,
                            ),
                            audio=audio_chunk.pcm_bytes,
                        )
                        chunk_index += 1
                        if is_final:
                            break
                finally:
                    task = stream.task
                    session.prefetch_tasks.pop(idx, None)
                    self._cancel_stream(stream)
                    if task is not None:
                        with contextlib.suppress(asyncio.CancelledError, Exception):
                            await task

                if session.cancelled:
                    continue

                if session.seek_target is not None:
                    continue

                session.cursor = idx + 1
                session.published_cursor = idx
                if not self._has_audience(session):
                    session.ack_cursor = max(session.ack_cursor, idx)
                if session.cursor < len(session.sentences):
                    self._schedule_prefetch(session, session.cursor)
                    if self._holds_sentences_for_manual_advance(session):
                        await self._wait_for_manual_sentence_advance(session)
                    else:
                        await self._interruptible_pause(session, session.sentence_pause_ms)

                await asyncio.sleep(0)

            await self._publish(
                TTSCompletedEvent(
                    session_id=session.session_id,
                    total_sentences=len(session.sentences),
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
            await self._cancel_prefetch_tasks(session)
            self._active_session = None
            self._status = "idle"
            self._remember_terminal(session)

    async def _run_loop(self) -> None:
        while True:
            session = await self._session_queue.get()
            if session is None:
                break
            await self._process_session(session)
