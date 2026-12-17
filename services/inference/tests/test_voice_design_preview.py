from __future__ import annotations

import asyncio
import base64
import io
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
    Qwen3VoiceDesignSynthesizer,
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
    vd_synth = Qwen3VoiceDesignSynthesizer(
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
