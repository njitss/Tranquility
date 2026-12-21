from __future__ import annotations

import asyncio
import importlib.util
import struct
import sys
import threading
from dataclasses import dataclass
from types import SimpleNamespace
from typing import Any

import pytest

from tranquility_inference.providers import _mlx_common
from tranquility_inference.providers._mlx_common import probe_mlx_runtime
from tranquility_inference.providers.kokoro_tts import (
    KOKORO_DEFAULT_MODEL_ID,
    KOKORO_SAMPLE_RATE,
    KokoroTTSProvider,
)


@dataclass
class _FakeGenerationResult:
    audio: list[float]
    sample_rate: int = KOKORO_SAMPLE_RATE


class _FakeKokoroModel:
    def __init__(
        self,
        *,
        chunks_per_call: int = 2,
        gate: threading.Event | None = None,
        entered: threading.Event | None = None,
    ) -> None:
        self.calls: list[dict[str, Any]] = []
        self._chunks_per_call = chunks_per_call
        self._gate = gate
        self._entered = entered

    def generate(
        self,
        *,
        text: str,
        voice: str,
        speed: float,
        lang_code: str,
    ) -> Any:
        self.calls.append({"text": text, "voice": voice, "speed": speed, "lang_code": lang_code})
        if self._entered is not None:
            self._entered.set()
        for idx in range(self._chunks_per_call):
            if idx > 0 and self._gate is not None:
                self._gate.wait(timeout=5.0)
            yield _FakeGenerationResult(
                audio=[0.1 * (idx + 1), -0.1 * (idx + 1), 0.25, -0.25],
                sample_rate=KOKORO_SAMPLE_RATE,
            )


def test_kokoro_descriptor_exposes_54_voices_iso_languages_and_native_speed() -> None:
    provider = KokoroTTSProvider(runtime_probe=lambda: (True, None))
    desc = provider.descriptor()

    assert desc.id == "kokoro-tts"
    assert desc.kind == "tts"
    assert desc.capabilities.native_speed is True
    assert desc.capabilities.streaming_output is True
    assert desc.capabilities.offline is True
    assert len(desc.voices) == 54
    assert len({v.id for v in desc.voices}) == 54
    assert desc.supported_languages == ["en", "es", "fr", "hi", "it", "ja", "pt", "zh"]
    assert all(len(code) == 2 and code.islower() for code in desc.supported_languages)
    assert "nl" not in desc.supported_languages
    assert "de" not in desc.supported_languages
    assert desc.models[0].id == KOKORO_DEFAULT_MODEL_ID
    assert desc.models[0].hardware.compatible is True


def test_probe_mlx_runtime_accepts_embedded_espeakng_loader_library(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    library_path = tmp_path / "libespeak-ng.dylib"
    library_path.write_bytes(b"fake-dylib")
    original_find_spec = importlib.util.find_spec

    def fake_find_spec(name: str, *args: Any, **kwargs: Any) -> Any:
        if name in {"mlx_audio", "misaki", "espeakng_loader"}:
            return SimpleNamespace(name=name)
        return original_find_spec(name, *args, **kwargs)

    monkeypatch.setattr(_mlx_common, "is_apple_silicon", lambda: True)
    monkeypatch.setattr(importlib.util, "find_spec", fake_find_spec)
    monkeypatch.setattr(_mlx_common.shutil, "which", lambda _name: None)
    monkeypatch.setitem(
        sys.modules,
        "espeakng_loader",
        SimpleNamespace(get_library_path=lambda: str(library_path)),
    )

    assert probe_mlx_runtime(require_espeak=True) == (True, None)

    monkeypatch.setitem(
        sys.modules,
        "espeakng_loader",
        SimpleNamespace(get_library_path=lambda: str(tmp_path / "missing.dylib")),
    )
    ok, reason = probe_mlx_runtime(require_espeak=True)
    assert ok is False
    assert "espeak-ng" in (reason or "")


def test_kokoro_reports_incompatibility_when_runtime_probe_fails() -> None:
    provider = KokoroTTSProvider(
        runtime_probe=lambda: (False, "espeak-ng is not installed (brew install espeak-ng).")
    )
    desc = provider.descriptor()
    assert desc.models[0].hardware.compatible is False
    assert "espeak-ng" in (desc.models[0].hardware.reason or "")


@pytest.mark.asyncio
async def test_kokoro_load_synthesize_f32le_and_cancel() -> None:
    fake_model = _FakeKokoroModel(chunks_per_call=3)
    loaded_ids: list[str] = []

    def loader(model_id: str) -> _FakeKokoroModel:
        loaded_ids.append(model_id)
        return fake_model

    provider = KokoroTTSProvider(model_loader=loader, runtime_probe=lambda: (True, None))
    await provider.load_model(KOKORO_DEFAULT_MODEL_ID)

    assert loaded_ids == [KOKORO_DEFAULT_MODEL_ID]
    assert provider.status().state == "ready"
    assert provider.status().model_id == KOKORO_DEFAULT_MODEL_ID

    chunks = []
    async for chunk in provider.synthesize_stream(
        "Hello world.",
        voice_id="bf_emma",
        params={"speed": 1.25, "language": "en"},
    ):
        chunks.append(chunk)

    assert len(chunks) == 3
    assert all(c.sample_rate == 24000 for c in chunks)
    # 4 float32 samples per chunk -> 16 bytes each
    assert all(len(c.pcm_bytes) == 16 for c in chunks)
    samples = struct.unpack("<4f", chunks[0].pcm_bytes)
    assert samples == pytest.approx((0.1, -0.1, 0.25, -0.25), abs=1e-6)
    assert fake_model.calls == [
        {"text": "Hello world.", "voice": "bf_emma", "speed": 1.25, "lang_code": "b"}
    ]

    # Unsupported language rejected at provider boundary
    with pytest.raises(ValueError, match="Unsupported language"):
        async for _ in provider.synthesize_stream("Hallo.", params={"language": "nl"}):
            pass

    # Deterministic cancellation via threading.Event gate halts stream after first chunk
    gate = threading.Event()
    gated_model = _FakeKokoroModel(chunks_per_call=10, gate=gate)
    gated_provider = KokoroTTSProvider(
        model_loader=lambda _mid: gated_model, runtime_probe=lambda: (True, None)
    )
    await gated_provider.load_model(KOKORO_DEFAULT_MODEL_ID)

    received = 0
    async for _chunk in gated_provider.synthesize_stream("Long sentence."):
        received += 1
        if received == 1:
            await gated_provider.cancel()
            gate.set()
    assert received == 1

    await provider.unload()
    assert provider.status().state == "unloaded"


@pytest.mark.asyncio
async def test_kokoro_queued_synthesis_cancelled_before_running_skips_generate() -> None:
    first_entered = threading.Event()
    first_gate = threading.Event()
    model = _FakeKokoroModel(chunks_per_call=2, gate=first_gate, entered=first_entered)
    provider = KokoroTTSProvider(
        model_loader=lambda _mid: model, runtime_probe=lambda: (True, None)
    )
    await provider.load_model(KOKORO_DEFAULT_MODEL_ID)

    async def _consume(text: str) -> int:
        count = 0
        async for _ in provider.synthesize_stream(text):
            count += 1
        return count

    first_task = asyncio.create_task(_consume("First."))
    await asyncio.to_thread(first_entered.wait, 5.0)

    # Queue second synthesis behind the busy single-worker MLX executor, then cancel both.
    second_task = asyncio.create_task(_consume("Queued second."))
    await asyncio.sleep(0)
    await provider.cancel()
    first_gate.set()

    await first_task
    assert await second_task == 0
    assert [c["text"] for c in model.calls] == ["First."]
