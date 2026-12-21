from __future__ import annotations

import asyncio
import threading
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from tranquility_inference.core import lifecycle as lifecycle_module
from tranquility_inference.core.lifecycle import (
    MODEL_EVENT_QUEUE_SIZE,
    ModelLifecycleManager,
)
from tranquility_inference.core.model_cache import DownloadCancelledError
from tranquility_inference.core.registry import ProviderNotFoundError, ProviderRegistry
from tranquility_inference.providers.mock_stt import MockSTTProvider
from tranquility_inference.providers.mock_tts import MockTTSProvider


class UninstalledMockTTSProvider(MockTTSProvider):
    PROVIDER_ID = "uninstalled-tts"

    def list_models(self) -> list[Any]:
        return [model.model_copy(update={"installed": False}) for model in super().list_models()]


class FailingLoadTTSProvider(MockTTSProvider):
    PROVIDER_ID = "failing-tts"

    async def load_model(self, model_id: str, config: dict[str, Any] | None = None) -> None:
        raise RuntimeError("loader crashed")


@pytest.mark.asyncio
async def test_event_subscriber_evicts_oldest_when_full_and_closes_with_sentinel() -> None:
    lifecycle = ModelLifecycleManager(ProviderRegistry())
    queue = lifecycle.subscribe_events()

    for index in range(MODEL_EVENT_QUEUE_SIZE + 5):
        lifecycle.emit_download_progress(
            "provider",
            "model",
            "downloading",
            downloaded_bytes=index,
            total_bytes=200,
        )

    assert queue.full()
    buffered = [queue.get_nowait() for _ in range(queue.qsize())]
    assert [event.downloaded_bytes for event in buffered] == list(
        range(5, MODEL_EVENT_QUEUE_SIZE + 5)
    )

    for index in range(MODEL_EVENT_QUEUE_SIZE):
        lifecycle.emit_download_progress(
            "provider",
            "model",
            "downloading",
            downloaded_bytes=index,
            total_bytes=200,
        )
    assert queue.full()
    await lifecycle.unload_all()
    assert queue.qsize() == MODEL_EVENT_QUEUE_SIZE
    remaining = [queue.get_nowait() for _ in range(queue.qsize())]
    assert remaining[-1] is None


@pytest.mark.asyncio
async def test_pending_download_is_visible_reused_annotated_and_cancelled_by_unload(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("TRANQUILITY_MODELS_DIR", str(tmp_path))
    started = threading.Event()
    download_calls = 0

    def slow_download(
        repo_id: str,
        cache_dir: Path,
        on_progress: Any,
        cancel_event: threading.Event,
    ) -> Path:
        nonlocal download_calls
        download_calls += 1
        on_progress(100, 1000)
        started.set()
        cancel_event.wait(timeout=5.0)
        on_progress(500, 1000)
        if cancel_event.is_set():
            raise DownloadCancelledError("cancelled")
        return cache_dir / repo_id

    registry = ProviderRegistry()
    registry.register_stt(MockSTTProvider())
    registry.register_tts(UninstalledMockTTSProvider())
    lifecycle = ModelLifecycleManager(registry, download_fn=slow_download)
    events = lifecycle.subscribe_events()

    first = await lifecycle.load_model("tts", "uninstalled-tts", "mock-tts-light")
    assert first.state == "downloading"
    assert await asyncio.to_thread(started.wait, 2.0)

    pending = lifecycle.slot_status("tts")
    assert pending.provider_id == "uninstalled-tts"
    assert pending.model_id == "mock-tts-light"
    assert pending.state == "downloading"

    annotated = lifecycle.annotate_providers(registry.list_all())
    tts_provider = next(provider for provider in annotated.tts if provider.id == "uninstalled-tts")
    assert tts_provider.state == "downloading"
    assert {model.id: model.state for model in tts_provider.models} == {
        "mock-tts-qwen-warm": "unloaded",
        "mock-tts-light": "downloading",
    }
    stt_provider = annotated.stt[0]
    assert stt_provider.state == "unloaded"

    second = await lifecycle.load_model("tts", "uninstalled-tts", "mock-tts-light")
    assert second.state == "downloading"
    assert download_calls == 1

    unloaded = await lifecycle.unload_model("tts")
    assert unloaded.state == "unloaded"
    assert lifecycle.slot_status("tts").state == "unloaded"
    assert not (await lifecycle.cancel_download("uninstalled-tts", "mock-tts-light")).cancelled

    drained = []
    while not events.empty():
        drained.append(events.get_nowait())
    assert any(
        event.type == "model_download_progress" and event.state == "unloaded" for event in drained
    )


@pytest.mark.asyncio
async def test_download_weights_reuses_inflight_job_and_throttles_progress(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    started = threading.Event()
    gate = threading.Event()
    calls = 0

    def gated_download(
        repo_id: str,
        cache_dir: Path,
        on_progress: Any,
        cancel_event: threading.Event,
    ) -> Path:
        nonlocal calls
        calls += 1
        on_progress(100, 1000)
        started.set()
        gate.wait(timeout=5.0)
        return cache_dir / repo_id

    lifecycle = ModelLifecycleManager(ProviderRegistry(), download_fn=gated_download)
    first = asyncio.create_task(lifecycle.download_weights("provider", "model"))
    assert await asyncio.to_thread(started.wait, 2.0)
    second = asyncio.create_task(lifecycle.download_weights("provider", "model"))
    await asyncio.sleep(0.05)
    assert calls == 1
    assert not second.done()
    gate.set()
    await asyncio.wait_for(asyncio.gather(first, second), timeout=2.0)

    remaining = iter([10.0, 10.01, 10.2])

    def throttled_download(
        repo_id: str,
        cache_dir: Path,
        on_progress: Any,
        cancel_event: threading.Event,
    ) -> Path:
        on_progress(100, 1000)
        on_progress(200, 1000)
        on_progress(300, 1000)
        return cache_dir / repo_id

    throttled = ModelLifecycleManager(ProviderRegistry(), download_fn=throttled_download)
    monkeypatch.setattr(
        lifecycle_module,
        "time",
        SimpleNamespace(monotonic=lambda: next(remaining, 20.0)),
    )
    events = throttled.subscribe_events()
    await throttled.download_weights("provider", "model")
    await asyncio.sleep(0)
    buffered = []
    while not events.empty():
        buffered.append(events.get_nowait())
    progress_events = [event for event in buffered if event.type == "model_download_progress"]
    assert [event.downloaded_bytes for event in progress_events] == [0, 100, 300]


@pytest.mark.asyncio
async def test_download_weights_reports_cancellation_after_return_and_download_error() -> None:
    def cancel_during_download(
        repo_id: str,
        cache_dir: Path,
        on_progress: Any,
        cancel_event: threading.Event,
    ) -> Path:
        on_progress(100, 1000)
        cancel_event.set()
        return cache_dir / repo_id

    lifecycle = ModelLifecycleManager(ProviderRegistry(), download_fn=cancel_during_download)
    events = lifecycle.subscribe_events()
    with pytest.raises(DownloadCancelledError, match="Download cancelled for 'model'"):
        await lifecycle.download_weights("provider", "model")
    cancelled_events = []
    while not events.empty():
        cancelled_events.append(events.get_nowait())
    assert any(
        event.type == "model_download_progress" and event.state == "unloaded"
        for event in cancelled_events
    )

    def failing_download(
        repo_id: str,
        cache_dir: Path,
        on_progress: Any,
        cancel_event: threading.Event,
    ) -> Path:
        raise RuntimeError("network down")

    failing = ModelLifecycleManager(ProviderRegistry(), download_fn=failing_download)
    failing_events = failing.subscribe_events()
    with pytest.raises(RuntimeError, match="network down"):
        await failing.download_weights("provider", "model")
    error_events = []
    while not failing_events.empty():
        error_events.append(failing_events.get_nowait())
    assert any(
        event.type == "model_download_progress" and event.state == "error" for event in error_events
    )


@pytest.mark.asyncio
async def test_download_and_load_failure_records_error_then_recovers_on_retry(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("TRANQUILITY_MODELS_DIR", str(tmp_path))
    should_fail = {"value": True}

    def download(
        repo_id: str,
        cache_dir: Path,
        on_progress: Any,
        cancel_event: threading.Event,
    ) -> Path:
        if should_fail["value"]:
            raise RuntimeError("download exploded")
        return cache_dir / repo_id

    registry = ProviderRegistry()
    registry.register_stt(MockSTTProvider())
    registry.register_tts(UninstalledMockTTSProvider())
    lifecycle = ModelLifecycleManager(registry, download_fn=download)
    events = lifecycle.subscribe_events()

    result = await lifecycle.load_model("tts", "uninstalled-tts", "mock-tts-light")
    assert result.state == "downloading"
    for _ in range(200):
        if lifecycle.slot_status("tts").state == "error":
            break
        await asyncio.sleep(0.01)
    status = lifecycle.slot_status("tts")
    assert status.state == "error"
    assert status.error_message == "download exploded"
    assert status.provider_id is None

    failed_events = []
    while not events.empty():
        failed_events.append(events.get_nowait())
    assert any(
        event.type == "model_download_progress" and event.state == "error"
        for event in failed_events
    )
    assert any(
        event.type == "model_state"
        and event.state == "error"
        and event.error_message == "download exploded"
        for event in failed_events
    )

    should_fail["value"] = False
    retry = await lifecycle.load_model("tts", "uninstalled-tts", "mock-tts-light")
    assert retry.state == "downloading"
    for _ in range(200):
        if lifecycle.slot_status("tts").state == "ready":
            break
        await asyncio.sleep(0.01)
    assert lifecycle.slot_status("tts").state == "ready"
    assert lifecycle.get_active_tts() is not None


@pytest.mark.asyncio
async def test_load_installed_model_failure_publishes_error_and_clears_active_slot() -> None:
    registry = ProviderRegistry()
    registry.register_stt(MockSTTProvider())
    registry.register_tts(FailingLoadTTSProvider())
    lifecycle = ModelLifecycleManager(registry)
    events = lifecycle.subscribe_events()

    result = await lifecycle.load_model("tts", "failing-tts", "mock-tts-light")
    assert result.state == "error"
    assert result.error_message == "loader crashed"
    assert lifecycle.get_active_tts() is None
    status = lifecycle.slot_status("tts")
    assert status.state == "error"
    assert status.error_message == "loader crashed"

    published = []
    while not events.empty():
        published.append(events.get_nowait())
    assert any(
        event.type == "model_state"
        and event.state == "error"
        and event.error_message == "loader crashed"
        for event in published
    )


@pytest.mark.asyncio
async def test_delete_model_cache_reports_unknown_provider_and_model() -> None:
    registry = ProviderRegistry()
    registry.register_tts(MockTTSProvider())
    lifecycle = ModelLifecycleManager(registry)

    with pytest.raises(ProviderNotFoundError, match="Unknown provider 'missing'"):
        await lifecycle.delete_model_cache("missing", "mock-tts-light")
    with pytest.raises(ValueError, match="Unknown model 'missing-model' for provider 'mock-tts'"):
        await lifecycle.delete_model_cache("mock-tts", "missing-model")
