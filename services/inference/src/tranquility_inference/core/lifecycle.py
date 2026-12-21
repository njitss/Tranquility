from __future__ import annotations

import asyncio
import contextlib
import threading
import time
from dataclasses import dataclass, field
from typing import Any

from tranquility_inference.core.model_cache import (
    DownloadCancelledError,
    DownloadFn,
    default_snapshot_download,
    delete_hf_model_cache,
    resolve_models_cache_dir,
)
from tranquility_inference.core.registry import ProviderNotFoundError, ProviderRegistry
from tranquility_inference.providers.base import STTProvider, TTSProvider
from tranquility_inference.schemas import (
    ActiveSlotStatus,
    CancelModelDownloadResponse,
    DeleteModelCacheResponse,
    ModelDownloadProgressEvent,
    ModelEvent,
    ModelLifecycleState,
    ModelStateEvent,
    ModelStateResponse,
    ProviderKind,
    ProvidersResponse,
)

MODEL_EVENT_QUEUE_SIZE = 128
PROGRESS_EMIT_INTERVAL_S = 0.1


class ModelCacheInUseError(RuntimeError):
    """Raised when attempting to delete cache for a currently loaded or active model."""


@dataclass
class _DownloadJob:
    kind: ProviderKind
    provider_id: str
    model_id: str
    cancel_event: threading.Event = field(default_factory=threading.Event)
    state: ModelLifecycleState = "downloading"
    downloaded_bytes: int = 0
    total_bytes: int | None = None
    task: asyncio.Task[None] | None = None


def _calc_percent(downloaded_bytes: int, total_bytes: int | None) -> float:
    if total_bytes is None or total_bytes <= 0:
        return 0.0
    return min(100.0, round((downloaded_bytes / total_bytes) * 100.0, 2))


class ModelLifecycleManager:
    """Manages lazy loading, on-demand downloads, SSE events, and hot-swapping of models."""

    def __init__(
        self,
        registry: ProviderRegistry,
        *,
        download_fn: DownloadFn | None = None,
    ) -> None:
        self._registry = registry
        self._download_fn: DownloadFn = download_fn or default_snapshot_download
        self._locks: dict[ProviderKind, asyncio.Lock] = {
            "stt": asyncio.Lock(),
            "tts": asyncio.Lock(),
        }
        self._register_locks: dict[ProviderKind, asyncio.Lock] = {
            "stt": asyncio.Lock(),
            "tts": asyncio.Lock(),
        }
        self._active_provider_ids: dict[ProviderKind, str | None] = {
            "stt": None,
            "tts": None,
        }
        self._last_errors: dict[ProviderKind, str | None] = {
            "stt": None,
            "tts": None,
        }
        self._pending_jobs: dict[ProviderKind, _DownloadJob | None] = {
            "stt": None,
            "tts": None,
        }
        self._active_downloads: dict[tuple[str, str], _DownloadJob] = {}
        self._event_subscribers: set[asyncio.Queue[ModelEvent | None]] = set()

    def subscribe_events(self) -> asyncio.Queue[ModelEvent | None]:
        queue: asyncio.Queue[ModelEvent | None] = asyncio.Queue(maxsize=MODEL_EVENT_QUEUE_SIZE)
        self._event_subscribers.add(queue)
        return queue

    def unsubscribe_events(self, queue: asyncio.Queue[ModelEvent | None]) -> None:
        self._event_subscribers.discard(queue)

    def _publish_event(self, event: ModelEvent) -> None:
        for queue in list(self._event_subscribers):
            if queue.full():
                with contextlib.suppress(asyncio.QueueEmpty):
                    queue.get_nowait()
            with contextlib.suppress(asyncio.QueueFull):
                queue.put_nowait(event)

    def _close_subscribers(self) -> None:
        for queue in list(self._event_subscribers):
            if queue.full():
                with contextlib.suppress(asyncio.QueueEmpty):
                    queue.get_nowait()
            with contextlib.suppress(asyncio.QueueFull):
                queue.put_nowait(None)

    def get_active_stt(self) -> STTProvider | None:
        pid = self._active_provider_ids["stt"]
        if pid is None:
            return None
        provider = self._registry.get_stt(pid)
        return provider if provider.status().state == "ready" else None

    def get_active_tts(self) -> TTSProvider | None:
        pid = self._active_provider_ids["tts"]
        if pid is None:
            return None
        provider = self._registry.get_tts(pid)
        return provider if provider.status().state == "ready" else None

    def slot_status(self, kind: ProviderKind) -> ActiveSlotStatus:
        pending = self._pending_jobs[kind]
        if pending is not None:
            return ActiveSlotStatus(
                provider_id=pending.provider_id,
                model_id=pending.model_id,
                state=pending.state,
                error_message=None,
            )
        pid = self._active_provider_ids[kind]
        if pid is None:
            err = self._last_errors[kind]
            return ActiveSlotStatus(
                provider_id=None,
                model_id=None,
                state="error" if err else "unloaded",
                error_message=err,
            )
        provider = self._registry.get(kind, pid)
        return provider.status()

    def annotate_providers(self, providers: ProvidersResponse) -> ProvidersResponse:
        """Overlay active download state onto listed providers and models."""
        if not self._active_downloads:
            return providers

        def _annotate_list(items: list[Any]) -> list[Any]:
            out = []
            for provider in items:
                provider_state = provider.state
                updated_models = []
                for model in provider.models:
                    job = self._active_downloads.get((provider.id, model.id))
                    if job is not None:
                        updated_models.append(model.model_copy(update={"state": job.state}))
                        provider_state = job.state
                    else:
                        updated_models.append(model)
                out.append(
                    provider.model_copy(update={"models": updated_models, "state": provider_state})
                )
            return out

        return ProvidersResponse(
            stt=_annotate_list(providers.stt),
            tts=_annotate_list(providers.tts),
        )

    async def _cancel_job(self, job: _DownloadJob) -> None:
        job.cancel_event.set()
        if job.task is not None and not job.task.done():
            with contextlib.suppress(asyncio.TimeoutError, asyncio.CancelledError, Exception):
                await asyncio.wait_for(asyncio.shield(job.task), timeout=2.0)

    async def _cancel_pending_for_kind(self, kind: ProviderKind) -> None:
        job = self._pending_jobs[kind]
        if job is not None:
            await self._cancel_job(job)

    async def _load_installed_model(
        self,
        kind: ProviderKind,
        provider_id: str,
        model_id: str,
        config: dict[str, Any],
        *,
        emit_loading: bool = True,
    ) -> ModelStateResponse:
        async with self._locks[kind]:
            target_provider = self._registry.get(kind, provider_id)
            current_pid = self._active_provider_ids[kind]

            if current_pid is not None and current_pid != provider_id:
                current_provider = self._registry.get(kind, current_pid)
                self._active_provider_ids[kind] = None
                await current_provider.unload()

            if current_pid == provider_id:
                await target_provider.unload()

            self._last_errors[kind] = None
            self._active_provider_ids[kind] = provider_id
            if emit_loading:
                self._publish_event(
                    ModelStateEvent(
                        kind=kind,
                        provider_id=provider_id,
                        model_id=model_id,
                        state="loading",
                        error_message=None,
                    )
                )
            try:
                await target_provider.load_model(model_id, config=config)
            except Exception as exc:
                self._active_provider_ids[kind] = None
                self._last_errors[kind] = str(exc)
                self._publish_event(
                    ModelStateEvent(
                        kind=kind,
                        provider_id=provider_id,
                        model_id=None,
                        state="error",
                        error_message=str(exc),
                    )
                )
                return ModelStateResponse(
                    kind=kind,
                    provider_id=provider_id,
                    model_id=None,
                    state="error",
                    error_message=str(exc),
                )

            self._active_provider_ids[kind] = provider_id
            slot = target_provider.status()
            self._publish_event(
                ModelStateEvent(
                    kind=kind,
                    provider_id=slot.provider_id,
                    model_id=slot.model_id,
                    state=slot.state,
                    error_message=slot.error_message,
                )
            )
            return ModelStateResponse(
                kind=kind,
                provider_id=slot.provider_id,
                model_id=slot.model_id,
                state=slot.state,
                error_message=slot.error_message,
            )

    def emit_download_progress(
        self,
        provider_id: str,
        model_id: str,
        state: ModelLifecycleState,
        *,
        downloaded_bytes: int = 0,
        total_bytes: int | None = None,
        percent: float | None = None,
    ) -> None:
        """Publish a model_download_progress SSE event for a provider/model pair."""
        resolved_percent = (
            percent if percent is not None else _calc_percent(downloaded_bytes, total_bytes)
        )
        self._publish_event(
            ModelDownloadProgressEvent(
                provider_id=provider_id,
                model_id=model_id,
                downloaded_bytes=downloaded_bytes,
                total_bytes=total_bytes,
                percent=resolved_percent,
                state=state,
            )
        )

    async def _execute_download(self, job: _DownloadJob) -> None:
        loop = asyncio.get_running_loop()
        last_emit_at = 0.0

        def _on_progress(downloaded_bytes: int, total_bytes: int | None) -> None:
            nonlocal last_emit_at
            if job.cancel_event.is_set():
                return
            job.downloaded_bytes = downloaded_bytes
            job.total_bytes = total_bytes
            now = time.monotonic()
            is_complete = total_bytes is not None and downloaded_bytes >= total_bytes
            if (
                not is_complete
                and last_emit_at > 0.0
                and (now - last_emit_at) < PROGRESS_EMIT_INTERVAL_S
            ):
                return
            last_emit_at = now
            event = ModelDownloadProgressEvent(
                provider_id=job.provider_id,
                model_id=job.model_id,
                downloaded_bytes=downloaded_bytes,
                total_bytes=total_bytes,
                percent=_calc_percent(downloaded_bytes, total_bytes),
                state="downloading",
            )
            with contextlib.suppress(RuntimeError):
                loop.call_soon_threadsafe(self._publish_event, event)

        cache_dir = resolve_models_cache_dir()
        await asyncio.to_thread(
            self._download_fn,
            job.model_id,
            cache_dir,
            _on_progress,
            job.cancel_event,
        )
        if job.cancel_event.is_set():
            raise DownloadCancelledError(f"Download cancelled for '{job.model_id}'.")

    async def download_weights(
        self,
        provider_id: str,
        model_id: str,
        *,
        kind: ProviderKind = "tts",
    ) -> None:
        """Download standalone model weights with inline SSE progress and cancel support."""
        existing = self._active_downloads.get((provider_id, model_id))
        if existing is not None and existing.task is not None and not existing.task.done():
            await existing.task
            return

        job = _DownloadJob(kind=kind, provider_id=provider_id, model_id=model_id)
        self._active_downloads[(provider_id, model_id)] = job
        self.emit_download_progress(provider_id, model_id, "downloading")

        async def _run() -> None:
            try:
                await self._execute_download(job)
            except DownloadCancelledError:
                self.emit_download_progress(
                    provider_id,
                    model_id,
                    "unloaded",
                    downloaded_bytes=job.downloaded_bytes,
                    total_bytes=job.total_bytes,
                )
                raise
            except asyncio.CancelledError:
                job.cancel_event.set()
                self.emit_download_progress(
                    provider_id,
                    model_id,
                    "unloaded",
                    downloaded_bytes=job.downloaded_bytes,
                    total_bytes=job.total_bytes,
                )
                raise
            except Exception:
                self.emit_download_progress(
                    provider_id,
                    model_id,
                    "error",
                    downloaded_bytes=job.downloaded_bytes,
                    total_bytes=job.total_bytes,
                )
                raise
            finally:
                if self._active_downloads.get((provider_id, model_id)) is job:
                    del self._active_downloads[(provider_id, model_id)]

        job.task = asyncio.create_task(_run())
        try:
            await job.task
        except asyncio.CancelledError:
            job.cancel_event.set()
            raise

    async def _run_download_and_load(
        self,
        job: _DownloadJob,
        config: dict[str, Any],
    ) -> None:
        try:
            await self._execute_download(job)

            job.state = "loading"
            self.emit_download_progress(
                job.provider_id,
                job.model_id,
                "loading",
                downloaded_bytes=job.downloaded_bytes,
                total_bytes=job.total_bytes,
                percent=100.0,
            )
            self._publish_event(
                ModelStateEvent(
                    kind=job.kind,
                    provider_id=job.provider_id,
                    model_id=job.model_id,
                    state="loading",
                    error_message=None,
                )
            )
            await self._load_installed_model(
                job.kind,
                job.provider_id,
                job.model_id,
                config,
                emit_loading=False,
            )
        except (DownloadCancelledError, asyncio.CancelledError):
            self.emit_download_progress(
                job.provider_id,
                job.model_id,
                "unloaded",
                downloaded_bytes=job.downloaded_bytes,
                total_bytes=job.total_bytes,
            )
            if self._pending_jobs[job.kind] is job:
                self._publish_event(
                    ModelStateEvent(
                        kind=job.kind,
                        provider_id=None,
                        model_id=None,
                        state="unloaded",
                        error_message=None,
                    )
                )
        except Exception as exc:
            self.emit_download_progress(
                job.provider_id,
                job.model_id,
                "error",
                downloaded_bytes=job.downloaded_bytes,
                total_bytes=job.total_bytes,
            )
            if self._pending_jobs[job.kind] is job:
                self._last_errors[job.kind] = str(exc)
                self._publish_event(
                    ModelStateEvent(
                        kind=job.kind,
                        provider_id=job.provider_id,
                        model_id=None,
                        state="error",
                        error_message=str(exc),
                    )
                )
        finally:
            if self._active_downloads.get((job.provider_id, job.model_id)) is job:
                del self._active_downloads[(job.provider_id, job.model_id)]
            if self._pending_jobs[job.kind] is job:
                self._pending_jobs[job.kind] = None

    async def load_model(
        self,
        kind: ProviderKind,
        provider_id: str,
        model_id: str,
        config: dict[str, Any] | None = None,
    ) -> ModelStateResponse:
        target_provider = self._registry.get(kind, provider_id)
        models = target_provider.list_models()
        model_desc = next((m for m in models if m.id == model_id), None)

        if model_desc is None:
            message = f"Unknown model '{model_id}' for provider '{provider_id}'."
            self._last_errors[kind] = message
            return ModelStateResponse(
                kind=kind,
                provider_id=provider_id,
                model_id=None,
                state="error",
                error_message=message,
            )

        async with self._register_locks[kind]:
            existing = self._active_downloads.get((provider_id, model_id))
            if existing is not None and existing.task is not None and not existing.task.done():
                return ModelStateResponse(
                    kind=kind,
                    provider_id=provider_id,
                    model_id=model_id,
                    state=existing.state,
                    error_message=None,
                )

            if not model_desc.installed:
                await self._cancel_pending_for_kind(kind)
                self._last_errors[kind] = None
                job = _DownloadJob(kind=kind, provider_id=provider_id, model_id=model_id)
                self._active_downloads[(provider_id, model_id)] = job
                self._pending_jobs[kind] = job
                self._publish_event(
                    ModelStateEvent(
                        kind=kind,
                        provider_id=provider_id,
                        model_id=model_id,
                        state="downloading",
                        error_message=None,
                    )
                )
                self._publish_event(
                    ModelDownloadProgressEvent(
                        provider_id=provider_id,
                        model_id=model_id,
                        downloaded_bytes=0,
                        total_bytes=None,
                        percent=0.0,
                        state="downloading",
                    )
                )
                job.task = asyncio.create_task(self._run_download_and_load(job, dict(config or {})))
                return ModelStateResponse(
                    kind=kind,
                    provider_id=provider_id,
                    model_id=model_id,
                    state="downloading",
                    error_message=None,
                )

            await self._cancel_pending_for_kind(kind)

        return await self._load_installed_model(kind, provider_id, model_id, dict(config or {}))

    async def cancel_download(self, provider_id: str, model_id: str) -> CancelModelDownloadResponse:
        job = self._active_downloads.get((provider_id, model_id))
        if job is None or job.state != "downloading" or (job.task is not None and job.task.done()):
            return CancelModelDownloadResponse(
                provider_id=provider_id,
                model_id=model_id,
                cancelled=False,
            )
        await self._cancel_job(job)
        return CancelModelDownloadResponse(
            provider_id=provider_id,
            model_id=model_id,
            cancelled=True,
        )

    async def unload_model(self, kind: ProviderKind) -> ModelStateResponse:
        await self._cancel_pending_for_kind(kind)
        for job in list(self._active_downloads.values()):
            if job.kind == kind:
                await self._cancel_job(job)
        async with self._locks[kind]:
            current_pid = self._active_provider_ids[kind]
            try:
                if current_pid is not None:
                    provider = self._registry.get(kind, current_pid)
                    await provider.unload()
            finally:
                if current_pid is not None:
                    self._active_provider_ids[kind] = None
            self._last_errors[kind] = None
            self._publish_event(
                ModelStateEvent(
                    kind=kind,
                    provider_id=None,
                    model_id=None,
                    state="unloaded",
                    error_message=None,
                )
            )
            return ModelStateResponse(
                kind=kind,
                provider_id=None,
                model_id=None,
                state="unloaded",
                error_message=None,
            )

    async def unload_all(self) -> None:
        try:
            for kind in ("stt", "tts"):
                try:
                    await self.unload_model(kind)
                except Exception:
                    continue
        finally:
            self._close_subscribers()

    def _find_provider_and_kind(
        self, provider_id: str
    ) -> tuple[ProviderKind, STTProvider | TTSProvider]:
        for kind in ("tts", "stt"):
            try:
                return kind, self._registry.get(kind, provider_id)
            except ProviderNotFoundError:
                continue
        raise ProviderNotFoundError(f"Unknown provider '{provider_id}'.")

    async def delete_model_cache(self, provider_id: str, model_id: str) -> DeleteModelCacheResponse:
        kind, provider = self._find_provider_and_kind(provider_id)
        known_ids = {m.id for m in provider.list_models()}
        if model_id not in known_ids:
            raise ValueError(f"Unknown model '{model_id}' for provider '{provider_id}'.")

        async with self._locks[kind]:
            active_pid = self._active_provider_ids[kind]
            active_status = (
                self._registry.get(kind, active_pid).status() if active_pid == provider_id else None
            )
            is_loaded = (
                active_status is not None
                and active_status.model_id == model_id
                and active_status.state in ("ready", "loading", "downloading")
            )
            if is_loaded or (provider_id, model_id) in self._active_downloads:
                state_label = active_status.state if is_loaded and active_status else "downloading"
                raise ModelCacheInUseError(
                    f"Model '{model_id}' is currently {state_label}; "
                    "unload it before deleting cache."
                )

            deleted, freed_bytes = await asyncio.to_thread(delete_hf_model_cache, model_id)
            return DeleteModelCacheResponse(
                provider_id=provider_id,
                model_id=model_id,
                deleted=deleted,
                freed_bytes=freed_bytes,
            )
