from __future__ import annotations

import asyncio
import base64
import io
import struct
import threading
import wave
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
from tranquility_inference.providers.mock_stt import MockSTTProvider
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.providers.qwen3_voice_design import (
    QWEN3_VOICE_DESIGN_MODEL_ID,
    QWEN3_VOICE_DESIGN_PROVIDER_ID,
    Qwen3VoiceDesignPreviewer,
    pcm_f32le_to_wav_bytes,
)


@dataclass
class _FakeResult:
    audio: list[float]
    sample_rate: int = 24000


class _FakeVoiceDesignModel:
    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    def generate_voice_design(
        self,
        *,
        text: str,
        instruct: str,
        language: str = "auto",
        temperature: float | None = None,
    ) -> Any:
        self.calls.append(
            {
                "text": text,
                "instruct": instruct,
                "language": language,
                "temperature": temperature,
            }
        )
        # Emit 12000 samples (0.5 s at 24 kHz).
        yield _FakeResult(audio=[0.25, -0.25] * 6000, sample_rate=24000)


def _decode_wav_info(audio_base64: str) -> tuple[bytes, int, int, int, int]:
    raw = base64.b64decode(audio_base64, validate=True)
    with wave.open(io.BytesIO(raw), "rb") as wav:
        return (
            raw,
            wav.getnchannels(),
            wav.getsampwidth(),
            wav.getframerate(),
            wav.getnframes(),
        )


@pytest.mark.asyncio
async def test_voice_design_preview_mock_mode_returns_deterministic_24khz_wav() -> None:
    token = "vd-mock-token"
    app = create_app(WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=True))
    headers = {"Authorization": f"Bearer {token}"}

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            health = await client.get("/health", headers=headers)
            assert health.status_code == 200
            assert health.json()["voice_design_model_installed"] is False

            unauth = await client.post(
                "/v1/tts/voice-design/preview",
                json={"text": "Hello.", "instruct": "Warm voice."},
            )
            assert unauth.status_code == 401

            bad_lang = await client.post(
                "/v1/tts/voice-design/preview",
                headers=headers,
                json={"text": "Hallo.", "instruct": "Warm.", "language": "nl"},
            )
            assert bad_lang.status_code == 422
            assert bad_lang.json()["code"] == "unsupported_language"

            blank_instruct = await client.post(
                "/v1/tts/voice-design/preview",
                headers=headers,
                json={"text": "Hello.", "instruct": "   ", "language": "en"},
            )
            assert blank_instruct.status_code == 422

            res1 = await client.post(
                "/v1/tts/voice-design/preview",
                headers=headers,
                json={
                    "text": "The mist rose slowly above the quiet harbor.",
                    "instruct": "Warm, measured baritone narrator.",
                    "language": "en",
                },
            )
            res2 = await client.post(
                "/v1/tts/voice-design/preview",
                headers=headers,
                json={
                    "text": "The mist rose slowly above the quiet harbor.",
                    "instruct": "Warm, measured baritone narrator.",
                    "language": "en",
                },
            )
            assert res1.status_code == 200
            body1 = res1.json()
            assert body1 == res2.json()
            assert body1["sample_rate"] == 24000
            assert body1["channels"] == 1
            assert 3.0 <= body1["duration_sec"] <= 30.0

            raw, channels, sampwidth, rate, nframes = _decode_wav_info(body1["audio_base64"])
            assert raw[:4] == b"RIFF"
            assert raw[8:12] == b"WAVE"
            assert channels == 1
            assert sampwidth == 2
            assert rate == 24000
            assert nframes / rate == pytest.approx(body1["duration_sec"], abs=1e-3)


@pytest.mark.asyncio
async def test_health_reports_voice_design_model_installation_status() -> None:
    token = "vd-health-token"
    installed = {"value": False}
    previewer = Qwen3VoiceDesignPreviewer(
        cache_probe=lambda _model_id: installed["value"],
    )
    app = create_app(
        WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=False),
        registry=ProviderRegistry(),
        voice_design=previewer,
    )
    headers = {"Authorization": f"Bearer {token}"}

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            before = await client.get("/health", headers=headers)
            assert before.status_code == 200
            assert before.json()["voice_design_model_installed"] is False

            installed["value"] = True
            after = await client.get("/health", headers=headers)
            assert after.status_code == 200
            assert after.json()["voice_design_model_installed"] is True


@pytest.mark.asyncio
async def test_voice_design_preview_live_lazy_download_progress_cancel_and_synthesize(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("TRANQUILITY_MODELS_DIR", str(tmp_path))
    token = "vd-live-token"
    cached_models: set[str] = set()
    download_gate = threading.Event()
    download_started = threading.Event()
    cancel_mode = {"cancel": True}

    def fake_download(
        repo_id: str,
        cache_dir: Path,
        on_progress: Any,
        cancel_event: threading.Event,
    ) -> Path:
        on_progress(200, 1000)
        download_started.set()
        if cancel_mode["cancel"]:
            cancel_event.wait(timeout=5.0)
            if cancel_event.is_set():
                raise DownloadCancelledError("aborted")
        else:
            download_gate.wait(timeout=5.0)
        on_progress(1000, 1000)
        cached_models.add(repo_id)
        return cache_dir / repo_id

    registry = ProviderRegistry()
    registry.register_stt(MockSTTProvider())
    registry.register_tts(MockTTSProvider())
    lifecycle = ModelLifecycleManager(registry, download_fn=fake_download)
    fake_model = _FakeVoiceDesignModel()
    vd_synth = Qwen3VoiceDesignPreviewer(
        model_loader=lambda _mid: fake_model,
        runtime_probe=lambda: (True, None),
        cache_probe=lambda mid: mid in cached_models,
    )
    app = create_app(
        WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=False),
        registry=registry,
        lifecycle=lifecycle,
        voice_design=vd_synth,
    )
    headers = {"Authorization": f"Bearer {token}"}

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            # 1. Start uncached preview -> triggers download; cancelling aborts cleanly with 409.
            preview_task = asyncio.create_task(
                client.post(
                    "/v1/tts/voice-design/preview",
                    headers=headers,
                    json={
                        "text": "Good evening.",
                        "instruct": "Crisp alto voice.",
                        "language": "en",
                    },
                )
            )
            assert await asyncio.to_thread(download_started.wait, 2.0)

            cancel_res = await client.post(
                "/v1/models/download/cancel",
                headers=headers,
                json={
                    "provider_id": QWEN3_VOICE_DESIGN_PROVIDER_ID,
                    "model_id": QWEN3_VOICE_DESIGN_MODEL_ID,
                },
            )
            assert cancel_res.status_code == 200
            assert cancel_res.json()["cancelled"] is True

            cancelled_preview = await preview_task
            assert cancelled_preview.status_code == 409

            # 2. Retry download -> completes and synthesizes 24 kHz mono RIFF WAV.
            cancel_mode["cancel"] = False
            download_started.clear()
            download_gate.set()

            events_queue = lifecycle.subscribe_events()
            try:
                ok_res = await client.post(
                    "/v1/tts/voice-design/preview",
                    headers=headers,
                    json={
                        "text": "Good evening.",
                        "instruct": "Crisp alto voice.",
                        "language": "en",
                        "expressiveness": 0.5,
                    },
                )
            finally:
                drained: list[dict[str, Any]] = []
                while not events_queue.empty():
                    ev = events_queue.get_nowait()
                    if ev is not None:
                        drained.append(ev.model_dump(mode="json"))
                lifecycle.unsubscribe_events(events_queue)

            assert ok_res.status_code == 200
            ok_body = ok_res.json()
            assert ok_body["sample_rate"] == 24000
            assert ok_body["channels"] == 1
            assert ok_body["duration_sec"] == pytest.approx(0.5)
            _, ch, sw, rate, nframes = _decode_wav_info(ok_body["audio_base64"])
            assert (ch, sw, rate, nframes) == (1, 2, 24000, 12000)

            assert fake_model.calls == [
                {
                    "text": "Good evening.",
                    "instruct": "Crisp alto voice.",
                    "language": "English",
                    "temperature": pytest.approx(0.55),
                }
            ]
            assert any(
                e["type"] == "model_download_progress"
                and e["provider_id"] == QWEN3_VOICE_DESIGN_PROVIDER_ID
                and e["model_id"] == QWEN3_VOICE_DESIGN_MODEL_ID
                and e["state"] == "downloading"
                and e["downloaded_bytes"] == 200
                for e in drained
            )
            assert any(
                e["type"] == "model_download_progress"
                and e["model_id"] == QWEN3_VOICE_DESIGN_MODEL_ID
                and e["state"] == "ready"
                for e in drained
            )


@pytest.mark.asyncio
async def test_voice_design_preview_task_cancel_sets_cancel_event_and_propagates_cancelled_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("TRANQUILITY_MODELS_DIR", str(tmp_path))
    download_started = threading.Event()
    captured_cancel_events: list[threading.Event] = []

    def fake_download(
        repo_id: str,
        cache_dir: Path,
        _on_progress: Any,
        cancel_event: threading.Event,
    ) -> Path:
        captured_cancel_events.append(cancel_event)
        download_started.set()
        cancel_event.wait(timeout=5.0)
        if cancel_event.is_set():
            raise DownloadCancelledError("aborted")
        return cache_dir / repo_id

    registry = ProviderRegistry()
    lifecycle = ModelLifecycleManager(registry, download_fn=fake_download)
    vd_previewer = Qwen3VoiceDesignPreviewer(
        model_loader=lambda _mid: _FakeVoiceDesignModel(),
        runtime_probe=lambda: (True, None),
        cache_probe=lambda _mid: False,
    )

    preview_task = asyncio.create_task(
        vd_previewer.generate_preview(
            text="Good evening.",
            instruct="Crisp alto voice.",
            language="en",
            expressiveness=0.5,
            mock_mode=False,
            lifecycle=lifecycle,
        )
    )
    assert await asyncio.to_thread(download_started.wait, 2.0)

    preview_task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await preview_task

    assert len(captured_cancel_events) == 1
    assert captured_cancel_events[0].is_set()


@pytest.mark.asyncio
async def test_app_shutdown_cancels_inflight_voice_design_download(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("TRANQUILITY_MODELS_DIR", str(tmp_path))
    token = "vd-shutdown-token"
    download_started = threading.Event()
    captured_cancel_events: list[threading.Event] = []

    def fake_download(
        repo_id: str,
        cache_dir: Path,
        _on_progress: Any,
        cancel_event: threading.Event,
    ) -> Path:
        captured_cancel_events.append(cancel_event)
        download_started.set()
        cancel_event.wait(timeout=5.0)
        if cancel_event.is_set():
            raise DownloadCancelledError("aborted")
        return cache_dir / repo_id

    registry = ProviderRegistry()
    registry.register_stt(MockSTTProvider())
    registry.register_tts(MockTTSProvider())
    lifecycle = ModelLifecycleManager(registry, download_fn=fake_download)
    vd_previewer = Qwen3VoiceDesignPreviewer(
        model_loader=lambda _mid: _FakeVoiceDesignModel(),
        runtime_probe=lambda: (True, None),
        cache_probe=lambda _mid: False,
    )
    app = create_app(
        WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=False),
        registry=registry,
        lifecycle=lifecycle,
        voice_design=vd_previewer,
    )
    headers = {"Authorization": f"Bearer {token}"}

    lifespan = app.router.lifespan_context(app)
    await lifespan.__aenter__()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
        preview_task = asyncio.create_task(
            client.post(
                "/v1/tts/voice-design/preview",
                headers=headers,
                json={
                    "text": "Good evening.",
                    "instruct": "Crisp alto voice.",
                    "language": "en",
                },
            )
        )
        assert await asyncio.to_thread(download_started.wait, 2.0)

        # Shutdown must cancel the in-flight VoiceDesign download promptly rather than hanging 5 s.
        await asyncio.wait_for(lifespan.__aexit__(None, None, None), timeout=1.5)
        res = await asyncio.wait_for(preview_task, timeout=1.5)

    assert len(captured_cancel_events) == 1
    assert captured_cancel_events[0].is_set()
    assert res.status_code == 409


@pytest.mark.asyncio
async def test_tts_load_and_unload_evict_voice_design_model_and_oserror_maps_to_400() -> None:
    token = "vd-ram-token"
    load_count = 0

    def counting_loader(_mid: str) -> _FakeVoiceDesignModel:
        nonlocal load_count
        load_count += 1
        return _FakeVoiceDesignModel()

    registry = ProviderRegistry()
    registry.register_stt(MockSTTProvider())
    registry.register_tts(MockTTSProvider())
    vd_previewer = Qwen3VoiceDesignPreviewer(
        model_loader=counting_loader,
        runtime_probe=lambda: (True, None),
        cache_probe=lambda _mid: True,
    )
    app = create_app(
        WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=False),
        registry=registry,
        voice_design=vd_previewer,
    )
    headers = {"Authorization": f"Bearer {token}"}
    preview_payload = {
        "text": "Good evening.",
        "instruct": "Crisp alto voice.",
        "language": "en",
    }

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            preview_url = "/v1/tts/voice-design/preview"
            assert (
                await client.post(preview_url, headers=headers, json=preview_payload)
            ).status_code == 200
            assert load_count == 1

            # Subsequent preview reuses loaded model; STT load does not evict VoiceDesign.
            assert (
                await client.post(
                    "/v1/models/load",
                    headers=headers,
                    json={"kind": "stt", "provider_id": "mock-stt", "model_id": "mock-stt-base"},
                )
            ).status_code == 200
            assert (
                await client.post(preview_url, headers=headers, json=preview_payload)
            ).status_code == 200
            assert load_count == 1

            # Loading a TTS model unloads VoiceDesign so both 5.5 GB models are never co-resident.
            assert (
                await client.post(
                    "/v1/models/load",
                    headers=headers,
                    json={
                        "kind": "tts",
                        "provider_id": "mock-tts",
                        "model_id": "mock-tts-light",
                    },
                )
            ).status_code == 200
            assert (
                await client.post(preview_url, headers=headers, json=preview_payload)
            ).status_code == 200
            assert load_count == 2

            # Unloading TTS also unloads VoiceDesign.
            assert (
                await client.post("/v1/models/unload", headers=headers, json={"kind": "tts"})
            ).status_code == 200
            assert (
                await client.post(preview_url, headers=headers, json=preview_payload)
            ).status_code == 200
            assert load_count == 3


@pytest.mark.asyncio
async def test_voice_design_preview_maps_oserror_to_400() -> None:
    token = "vd-err-token"

    def failing_loader(_mid: str) -> Any:
        raise OSError("disk read failed")

    registry = ProviderRegistry()
    registry.register_stt(MockSTTProvider())
    registry.register_tts(MockTTSProvider())
    vd_previewer = Qwen3VoiceDesignPreviewer(
        model_loader=failing_loader,
        runtime_probe=lambda: (True, None),
        cache_probe=lambda _mid: True,
    )
    app = create_app(
        WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=False),
        registry=registry,
        voice_design=vd_previewer,
    )
    headers = {"Authorization": f"Bearer {token}"}

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            res = await client.post(
                "/v1/tts/voice-design/preview",
                headers=headers,
                json={"text": "Hello.", "instruct": "Warm.", "language": "en"},
            )
            assert res.status_code == 400
            assert res.json()["detail"] == "disk read failed"


def test_pcm_f32le_to_wav_bytes_handles_empty_resampling_and_invalid_rates() -> None:
    empty_wav, empty_dur = pcm_f32le_to_wav_bytes(b"")
    assert empty_dur == 0.0
    with wave.open(io.BytesIO(empty_wav), "rb") as wav:
        assert (wav.getnchannels(), wav.getsampwidth(), wav.getframerate(), wav.getnframes()) == (
            1,
            2,
            24000,
            0,
        )

    # 8000 samples at 16 kHz (0.5 s) resamples to 12000 frames at 24 kHz.
    pcm_16k = struct.pack("<8000f", *([0.25, -0.25] * 4000))
    resampled_wav, resampled_dur = pcm_f32le_to_wav_bytes(pcm_16k, sample_rate=16000)
    assert resampled_dur == pytest.approx(0.5)
    with wave.open(io.BytesIO(resampled_wav), "rb") as wav:
        assert (wav.getnchannels(), wav.getsampwidth(), wav.getframerate(), wav.getnframes()) == (
            1,
            2,
            24000,
            12000,
        )

    with pytest.raises(ValueError, match="positive"):
        pcm_f32le_to_wav_bytes(pcm_16k, sample_rate=0)
    with pytest.raises(ValueError, match="positive"):
        pcm_f32le_to_wav_bytes(pcm_16k, sample_rate=16000, target_sample_rate=-1)


@pytest.mark.asyncio
async def test_live_preview_unloads_active_tts_while_mock_mode_preserves_it() -> None:
    token = "vd-mutual-exclusion"
    preview_payload = {
        "text": "In a quiet library, every well-turned phrase settles clearly on the ear.",
        "instruct": "Calm British narrator.",
        "language": "en",
    }
    headers = {"Authorization": f"Bearer {token}"}

    # Live mode: active TTS must unload when VoiceDesign is not yet loaded.
    live_registry = ProviderRegistry()
    live_registry.register_stt(MockSTTProvider())
    live_registry.register_tts(MockTTSProvider())
    live_previewer = Qwen3VoiceDesignPreviewer(
        model_loader=lambda _mid: _FakeVoiceDesignModel(),
        runtime_probe=lambda: (True, None),
        cache_probe=lambda _mid: True,
    )
    live_app = create_app(
        WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=False),
        registry=live_registry,
        voice_design=live_previewer,
    )
    async with live_app.router.lifespan_context(live_app):
        transport = httpx.ASGITransport(app=live_app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            await client.post(
                "/v1/models/load",
                headers=headers,
                json={"kind": "tts", "provider_id": "mock-tts", "model_id": "mock-tts-light"},
            )
            health_before = (await client.get("/health", headers=headers)).json()
            assert health_before["active_tts"]["state"] == "ready"

            res = await client.post(
                "/v1/tts/voice-design/preview", headers=headers, json=preview_payload
            )
            assert res.status_code == 200
            assert live_previewer.is_loaded

            health_after = (await client.get("/health", headers=headers)).json()
            assert health_after["active_tts"]["state"] == "unloaded"

    # Mock mode: active TTS stays loaded cleanly during mock preview.
    mock_registry = ProviderRegistry()
    mock_registry.register_stt(MockSTTProvider())
    mock_registry.register_tts(MockTTSProvider())
    mock_app = create_app(
        WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=True),
        registry=mock_registry,
    )
    async with mock_app.router.lifespan_context(mock_app):
        transport = httpx.ASGITransport(app=mock_app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            await client.post(
                "/v1/models/load",
                headers=headers,
                json={"kind": "tts", "provider_id": "mock-tts", "model_id": "mock-tts-light"},
            )
            res = await client.post(
                "/v1/tts/voice-design/preview", headers=headers, json=preview_payload
            )
            assert res.status_code == 200
            health = (await client.get("/health", headers=headers)).json()
            assert health["active_tts"]["state"] == "ready"
