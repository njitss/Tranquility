from __future__ import annotations

import struct
import time
from dataclasses import dataclass
from typing import Any

import pytest

from tranquility_inference.providers.qwen3_tts import (
    QWEN3_MODEL_0_6B,
    QWEN3_MODEL_1_7B,
    QWEN3_SAMPLE_RATE,
    Qwen3TTSProvider,
)


@dataclass
class _FakeGenerationResult:
    audio: list[float]
    sample_rate: int = QWEN3_SAMPLE_RATE


class _FakeQwen3Model:
    def __init__(self, *, chunks_per_call: int = 2, delay_s: float = 0.0) -> None:
        self.calls: list[dict[str, Any]] = []
        self._chunks_per_call = chunks_per_call
        self._delay_s = delay_s

    def generate_custom_voice(
        self,
        *,
        text: str,
        speaker: str,
        language: str,
        instruct: str | None = None,
    ) -> Any:
        self.calls.append(
            {
                "text": text,
                "speaker": speaker,
                "language": language,
                "instruct": instruct,
            }
        )
        for idx in range(self._chunks_per_call):
            if self._delay_s > 0:
                time.sleep(self._delay_s)
            yield _FakeGenerationResult(
                audio=[0.2 * (idx + 1), -0.2 * (idx + 1), 0.5, -0.5],
                sample_rate=QWEN3_SAMPLE_RATE,
            )


def test_qwen3_descriptor_exposes_9_voices_10_languages_models_and_instruct() -> None:
    provider = Qwen3TTSProvider(runtime_probe=lambda: (True, None))
    desc = provider.descriptor()

    assert desc.id == "qwen3-tts"
    assert desc.kind == "tts"
    assert desc.capabilities.native_speed is False
    assert desc.capabilities.streaming_output is True
    assert desc.capabilities.offline is True
    assert len(desc.voices) == 9
    assert {v.id for v in desc.voices} == {
        "Ryan",
        "Aiden",
        "Vivian",
        "Serena",
        "Uncle_Fu",
        "Dylan",
        "Eric",
        "Ono_Anna",
        "Sohee",
    }
    assert len(desc.supported_languages) == 10
    assert set(desc.supported_languages) == {
        "de",
        "en",
        "es",
        "fr",
        "it",
        "ja",
        "ko",
        "pt",
        "ru",
        "zh",
    }
    assert "nl" not in desc.supported_languages
    assert "hi" not in desc.supported_languages
    assert "instruct" in desc.settings_schema.properties
    assert [m.id for m in desc.models] == [QWEN3_MODEL_0_6B, QWEN3_MODEL_1_7B]


@pytest.mark.asyncio
async def test_qwen3_load_synthesize_with_instruct_and_cancel() -> None:
    fake_model = _FakeQwen3Model(chunks_per_call=2)
    provider = Qwen3TTSProvider(
        model_loader=lambda _mid: fake_model, runtime_probe=lambda: (True, None)
    )
    await provider.load_model(QWEN3_MODEL_1_7B, config={"instruct": "Default calm tone."})

    chunks = []
    async for chunk in provider.synthesize_stream(
        "Guten Tag.",
        voice_id="Serena",
        params={"language": "de", "instruct": "Warm, literary pacing."},
    ):
        chunks.append(chunk)

    assert len(chunks) == 2
    assert all(c.sample_rate == 24000 for c in chunks)
    assert struct.unpack("<4f", chunks[0].pcm_bytes) == pytest.approx(
        (0.2, -0.2, 0.5, -0.5), abs=1e-6
    )
    assert fake_model.calls == [
        {
            "text": "Guten Tag.",
            "speaker": "Serena",
            "language": "German",
            "instruct": "Warm, literary pacing.",
        }
    ]

    # Unsupported language rejected at provider boundary
    with pytest.raises(ValueError, match="Unsupported language"):
        async for _ in provider.synthesize_stream("Hallo.", params={"language": "nl"}):
            pass

    # Cancellation halts stream early
    slow_model = _FakeQwen3Model(chunks_per_call=10, delay_s=0.03)
    slow_provider = Qwen3TTSProvider(
        model_loader=lambda _mid: slow_model, runtime_probe=lambda: (True, None)
    )
    await slow_provider.load_model(QWEN3_MODEL_0_6B)

    received = 0
    async for _chunk in slow_provider.synthesize_stream("Slow sentence."):
        received += 1
        if received == 1:
            await slow_provider.cancel()
    assert received < 10

    await provider.unload()
    assert provider.status().state == "unloaded"
