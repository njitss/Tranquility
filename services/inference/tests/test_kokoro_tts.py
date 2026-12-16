from __future__ import annotations

import struct
from dataclasses import dataclass
from typing import Any

import pytest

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
    def __init__(self, *, chunks_per_call: int = 2, delay_s: float = 0.0) -> None:
        self.calls: list[dict[str, Any]] = []
        self._chunks_per_call = chunks_per_call
        self._delay_s = delay_s

    def generate(
        self,
        *,
        text: str,
        voice: str,
        speed: float,
        lang_code: str,
    ) -> Any:
        import time

        self.calls.append({"text": text, "voice": voice, "speed": speed, "lang_code": lang_code})
        for idx in range(self._chunks_per_call):
            if self._delay_s > 0:
                time.sleep(self._delay_s)
            yield _FakeGenerationResult(
                audio=[0.1 * (idx + 1), -0.1 * (idx + 1), 0.25, -0.25],
                sample_rate=KOKORO_SAMPLE_RATE,
            )


def test_kokoro_descriptor_exposes_54_voices_9_languages_and_native_speed() -> None:
    provider = KokoroTTSProvider(runtime_probe=lambda: (True, None))
    desc = provider.descriptor()

    assert desc.id == "kokoro-tts"
    assert desc.kind == "tts"
    assert desc.capabilities.native_speed is True
    assert desc.capabilities.streaming_output is True
    assert desc.capabilities.offline is True
    assert len(desc.voices) == 54
    assert len({v.id for v in desc.voices}) == 54
    assert len(desc.supported_languages) == 9
    assert {"en", "en-GB", "es", "fr", "hi", "it", "ja", "pt", "zh"} == set(
        desc.supported_languages
    )
    assert "nl" not in desc.supported_languages
    assert "de" not in desc.supported_languages
    assert desc.models[0].id == KOKORO_DEFAULT_MODEL_ID
    assert desc.models[0].hardware.compatible is True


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

    # Cancellation halts in-flight stream
    slow_model = _FakeKokoroModel(chunks_per_call=10, delay_s=0.03)
    slow_provider = KokoroTTSProvider(
        model_loader=lambda _mid: slow_model, runtime_probe=lambda: (True, None)
    )
    await slow_provider.load_model(KOKORO_DEFAULT_MODEL_ID)

    received = 0
    async for _chunk in slow_provider.synthesize_stream("Long sentence."):
        received += 1
        if received == 1:
            await slow_provider.cancel()
    assert received < 10

    await provider.unload()
    assert provider.status().state == "unloaded"
