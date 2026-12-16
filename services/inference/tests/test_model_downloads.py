from __future__ import annotations

import asyncio
import json
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
import pytest

from tranquility_inference.app import create_app
from tranquility_inference.config import WorkerConfig
from tranquility_inference.core.lifecycle import ModelLifecycleManager
from tranquility_inference.core.model_cache import DownloadCancelledError
from tranquility_inference.core.registry import ProviderRegistry
from tranquility_inference.providers.kokoro_tts import KOKORO_DEFAULT_MODEL_ID, KokoroTTSProvider
from tranquility_inference.providers.mock_stt import MockSTTProvider


@dataclass
class _FakeResult:
    audio: list[float]
    sample_rate: int = 24000


class _FakeMLXModel:
    def generate(self, **_kwargs: Any) -> Any:
        yield _FakeResult(audio=[0.1, -0.1])


def _seed_hf_cache(cache_dir: Path, repo_id: str, payload: bytes) -> Path:
    repo_dir = cache_dir / f"models--{repo_id.replace('/', '--')}"
    blobs_dir = repo_dir / "blobs"
    snap_dir = repo_dir / "snapshots" / "rev1"
    blobs_dir.mkdir(parents=True, exist_ok=True)
    snap_dir.mkdir(parents=True, exist_ok=True)
    blob = blobs_dir / "weights.bin"
    blob.write_bytes(payload)
    # Symlink in snapshots/ mirrors Hugging Face Hub layout and must not be double-counted.
    (snap_dir / "weights.bin").symlink_to(blob)
    return repo_dir


@pytest.mark.asyncio
async def test_providers_size_bytes_and_cache_delete_with_409_guard(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("TRANQUILITY_MODELS_DIR", str(tmp_path))
    token = "cache-test-token"
    registry = ProviderRegistry()
    registry.register_stt(MockSTTProvider())
    registry.register_tts(
        KokoroTTSProvider(
            model_loader=lambda _mid: _FakeMLXModel(),
            runtime_probe=lambda: (True, None),
        )
    )
    app = create_app(
        WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=False),
        registry=registry,
    )
    headers = {"Authorization": f"Bearer {token}"}

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            # 1. Uncached: installed=False, size_bytes=None
            res = await client.get("/v1/providers", headers=headers)
            assert res.status_code == 200
            kokoro = res.json()["tts"][0]
            model = kokoro["models"][0]
            assert model["id"] == KOKORO_DEFAULT_MODEL_ID
            assert model["installed"] is False
            assert model["size_bytes"] is None

            # 2. Seed HF cache on disk: installed=True, size_bytes matches exact non-symlink bytes
            repo_dir = _seed_hf_cache(tmp_path, KOKORO_DEFAULT_MODEL_ID, b"x" * 4096)
            res = await client.get("/v1/providers", headers=headers)
            model = res.json()["tts"][0]["models"][0]
            assert model["installed"] is True
            assert model["size_bytes"] == 4096

            # 3. Load cached model -> deleting cache while loaded returns 409 Conflict
            load_res = await client.post(
                "/v1/models/load",
                headers=headers,
                json={
                    "kind": "tts",
                    "provider_id": "kokoro-tts",
                    "model_id": KOKORO_DEFAULT_MODEL_ID,
                    "config": {},
                },
            )
            assert load_res.status_code == 200
            assert load_res.json()["state"] == "ready"

            conflict = await client.post(
                "/v1/models/cache/delete",
                headers=headers,
                json={
                    "provider_id": "kokoro-tts",
                    "model_id": KOKORO_DEFAULT_MODEL_ID,
                },
            )
            assert conflict.status_code == 409
            assert repo_dir.exists()

            # 4. Unload model -> cache delete succeeds and frees disk bytes
            unload_res = await client.post(
                "/v1/models/unload", headers=headers, json={"kind": "tts"}
            )
            assert unload_res.status_code == 200

            delete_res = await client.post(
                "/v1/models/cache/delete",
                headers=headers,
                json={
                    "provider_id": "kokoro-tts",
                    "model_id": KOKORO_DEFAULT_MODEL_ID,
                },
            )
            assert delete_res.status_code == 200
            assert delete_res.json() == {
                "provider_id": "kokoro-tts",
                "model_id": KOKORO_DEFAULT_MODEL_ID,
                "deleted": True,
                "freed_bytes": 4096,
            }
            assert not repo_dir.exists()

            # 5. Providers now report uncached again
            res = await client.get("/v1/providers", headers=headers)
            model = res.json()["tts"][0]["models"][0]
            assert model["installed"] is False
            assert model["size_bytes"] is None


@pytest.mark.asyncio
async def test_non_blocking_load_streams_sse_progress_and_transitions_to_ready(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("TRANQUILITY_MODELS_DIR", str(tmp_path))
    token = "sse-load-token"
    download_gate = threading.Event()

    def fake_download(
        repo_id: str,
        cache_dir: Path,
        on_progress: Any,
        cancel_event: threading.Event,
    ) -> Path:
        on_progress(250, 1000)
        download_gate.wait(timeout=5.0)
        if cancel_event.is_set():
            raise DownloadCancelledError("cancelled")
        on_progress(1000, 1000)
        return _seed_hf_cache(cache_dir, repo_id, b"w" * 1000)

    registry = ProviderRegistry()
    registry.register_stt(MockSTTProvider())
    registry.register_tts(
        KokoroTTSProvider(
            model_loader=lambda _mid: _FakeMLXModel(),
            runtime_probe=lambda: (True, None),
        )
    )
    lifecycle = ModelLifecycleManager(registry, download_fn=fake_download)
    app = create_app(
        WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=False),
        registry=registry,
        lifecycle=lifecycle,
    )
    headers = {"Authorization": f"Bearer {token}"}

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            # SSE requires Bearer auth
            unauth = await client.get("/v1/models/events")
            assert unauth.status_code == 401

            received_events: list[dict[str, Any]] = []
            sse_connected = asyncio.Event()
            ready_seen = asyncio.Event()
            disconnect_sse = asyncio.Event()

            async def consume_sse() -> None:
                # Invoke ASGI directly so SSE chunks stream incrementally.
                scope = {
                    "type": "http",
                    "asgi": {"version": "3.0"},
                    "http_version": "1.1",
                    "method": "GET",
                    "scheme": "http",
                    "path": "/v1/models/events",
                    "raw_path": b"/v1/models/events",
                    "query_string": b"",
                    "headers": [(b"authorization", f"Bearer {token}".encode())],
                    "client": ("127.0.0.1", 0),
                    "server": ("127.0.0.1", 8765),
                }
                buffer = ""

                async def receive() -> dict[str, Any]:
                    await disconnect_sse.wait()
                    return {"type": "http.disconnect"}

                async def send(message: dict[str, Any]) -> None:
                    nonlocal buffer
                    if message["type"] == "http.response.start":
                        assert message["status"] == 200
                        return
                    if message["type"] == "http.response.body":
                        chunk = message.get("body", b"").decode("utf-8")
                        buffer += chunk
                        while "\n" in buffer:
                            line, buffer = buffer.split("\n", 1)
                            if line.startswith(": connected"):
                                sse_connected.set()
                            elif line.startswith("data: "):
                                event = json.loads(line[len("data: ") :])
                                received_events.append(event)
                                if (
                                    event.get("type") == "model_state"
                                    and event.get("state") == "ready"
                                ):
                                    ready_seen.set()
                                    disconnect_sse.set()

                await app(scope, receive, send)

            sse_task = asyncio.create_task(consume_sse())
            await asyncio.wait_for(sse_connected.wait(), timeout=2.0)

            # POST /v1/models/load returns immediately with state="downloading"
            load_res = await client.post(
                "/v1/models/load",
                headers=headers,
                json={
                    "kind": "tts",
                    "provider_id": "kokoro-tts",
                    "model_id": KOKORO_DEFAULT_MODEL_ID,
                    "config": {},
                },
            )
            assert load_res.status_code == 200
            assert load_res.json()["state"] == "downloading"

            # Release download and wait for SSE ready event
            download_gate.set()
            await asyncio.wait_for(ready_seen.wait(), timeout=5.0)
            sse_task.cancel()
            try:
                await sse_task
            except asyncio.CancelledError:
                pass

            progress_events = [e for e in received_events if e["type"] == "model_download_progress"]
            state_events = [e for e in received_events if e["type"] == "model_state"]

            assert any(
                e["provider_id"] == "kokoro-tts"
                and e["model_id"] == KOKORO_DEFAULT_MODEL_ID
                and e["downloaded_bytes"] == 250
                and e["total_bytes"] == 1000
                and e["percent"] == 25.0
                and e["state"] == "downloading"
                for e in progress_events
            )
            assert [e["state"] for e in state_events] == ["downloading", "loading", "ready"]

            # Providers now report cached size and ready state
            providers_res = await client.get("/v1/providers", headers=headers)
            model = providers_res.json()["tts"][0]["models"][0]
            assert model["installed"] is True
            assert model["size_bytes"] == 1000
            assert model["state"] == "ready"


@pytest.mark.asyncio
async def test_cancel_in_flight_download_aborts_cleanly(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("TRANQUILITY_MODELS_DIR", str(tmp_path))
    token = "cancel-download-token"
    started = threading.Event()

    def slow_download(
        repo_id: str,
        cache_dir: Path,
        on_progress: Any,
        cancel_event: threading.Event,
    ) -> Path:
        on_progress(100, 1000)
        started.set()
        cancel_event.wait(timeout=5.0)
        if cancel_event.is_set():
            raise DownloadCancelledError("aborted")
        return _seed_hf_cache(cache_dir, repo_id, b"w" * 1000)

    registry = ProviderRegistry()
    registry.register_stt(MockSTTProvider())
    registry.register_tts(
        KokoroTTSProvider(
            model_loader=lambda _mid: _FakeMLXModel(),
            runtime_probe=lambda: (True, None),
        )
    )
    lifecycle = ModelLifecycleManager(registry, download_fn=slow_download)
    app = create_app(
        WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=False),
        registry=registry,
        lifecycle=lifecycle,
    )
    headers = {"Authorization": f"Bearer {token}"}

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            load_res = await client.post(
                "/v1/models/load",
                headers=headers,
                json={
                    "kind": "tts",
                    "provider_id": "kokoro-tts",
                    "model_id": KOKORO_DEFAULT_MODEL_ID,
                    "config": {},
                },
            )
            assert load_res.status_code == 200
            assert load_res.json()["state"] == "downloading"
            assert await asyncio.to_thread(started.wait, 2.0)

            cancel_res = await client.post(
                "/v1/models/download/cancel",
                headers=headers,
                json={
                    "provider_id": "kokoro-tts",
                    "model_id": KOKORO_DEFAULT_MODEL_ID,
                },
            )
            assert cancel_res.status_code == 200
            assert cancel_res.json() == {
                "provider_id": "kokoro-tts",
                "model_id": KOKORO_DEFAULT_MODEL_ID,
                "cancelled": True,
            }

            health = await client.get("/health", headers=headers)
            assert health.json()["active_tts"]["state"] == "unloaded"
