from __future__ import annotations

import struct
import threading
from dataclasses import dataclass
from typing import Any

import pytest

from tranquility_inference.core.playback_queue import StreamingPlaybackQueue
from tranquility_inference.providers._mlx_common import (
    expressiveness_to_temperature,
    voice_seed,
)
from tranquility_inference.providers.qwen3_tts import (
    QWEN3_MODEL_0_6B,
    QWEN3_MODEL_1_7B,
    QWEN3_SAMPLE_RATE,
    Qwen3TTSProvider,
)
from tranquility_inference.schemas import TTSSpeakRequest


@dataclass
class _FakeGenerationResult:
    audio: list[float]
    sample_rate: int = QWEN3_SAMPLE_RATE
    is_final_chunk: bool = True


class _FakeQwen3Model:
    def __init__(self, *, chunks_per_call: int = 2, gate: threading.Event | None = None) -> None:
        self.calls: list[dict[str, Any]] = []
        self._chunks_per_call = chunks_per_call
        self._gate = gate

    def generate_custom_voice(
        self,
        *,
        text: str,
        speaker: str,
        language: str,
        instruct: str | None = None,
        temperature: float | None = None,
        stream: bool = False,
        streaming_interval: float | None = None,
    ) -> Any:
        self.calls.append(
            {
                "text": text,
                "speaker": speaker,
                "language": language,
                "instruct": instruct,
                "temperature": temperature,
                "stream": stream,
                "streaming_interval": streaming_interval,
            }
        )
        for idx in range(self._chunks_per_call):
            if idx > 0 and self._gate is not None:
                self._gate.wait(timeout=5.0)
            yield _FakeGenerationResult(
                audio=[0.2 * (idx + 1), -0.2 * (idx + 1), 0.5, -0.5],
                sample_rate=QWEN3_SAMPLE_RATE,
                is_final_chunk=idx == self._chunks_per_call - 1,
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
    model_0_6b = next(m for m in desc.models if m.id == QWEN3_MODEL_0_6B)
    model_1_7b = next(m for m in desc.models if m.id == QWEN3_MODEL_1_7B)
    assert "instruct" not in model_0_6b.settings_schema.properties
    assert "instruct" in model_1_7b.settings_schema.properties
    assert (
        model_1_7b.settings_schema.properties["instruct"].description
        == "Optional tone or pacing guidance."
    )
    assert [m.id for m in desc.models] == [QWEN3_MODEL_0_6B, QWEN3_MODEL_1_7B]
    assert "expressiveness" in desc.settings_schema.properties
    exp_prop = desc.settings_schema.properties["expressiveness"]
    assert exp_prop.default == 0.35
    assert exp_prop.minimum == 0.0
    assert exp_prop.maximum == 1.0


def test_expressiveness_to_temperature_and_voice_seed_mapping() -> None:
    assert expressiveness_to_temperature(None) == pytest.approx(0.43)
    assert expressiveness_to_temperature(0.0) == pytest.approx(0.15)
    assert expressiveness_to_temperature(0.35) == pytest.approx(0.43)
    assert expressiveness_to_temperature(1.0) == pytest.approx(0.95)
    assert expressiveness_to_temperature(-0.5) == pytest.approx(0.15)
    assert expressiveness_to_temperature(1.5) == pytest.approx(0.95)
    assert expressiveness_to_temperature(float("nan")) == pytest.approx(0.43)
    assert expressiveness_to_temperature(float("inf")) == pytest.approx(0.43)
    assert expressiveness_to_temperature(float("-inf")) == pytest.approx(0.43)
    assert voice_seed("Ryan") == voice_seed("Ryan")
    assert voice_seed("Ryan") != voice_seed("Serena")


@pytest.mark.asyncio
async def test_qwen3_load_synthesize_with_instruct_and_cancel() -> None:
    fake_model = _FakeQwen3Model(chunks_per_call=2)
    seeds: list[int] = []
    provider = Qwen3TTSProvider(
        model_loader=lambda _mid: fake_model,
        runtime_probe=lambda: (True, None),
        seed_fn=seeds.append,
    )
    await provider.load_model(QWEN3_MODEL_1_7B, config={"instruct": "Default calm tone."})

    chunks = []
    async for chunk in provider.synthesize_stream(
        "Guten Tag.",
        voice_id="Serena",
        params={"language": "de", "instruct": "Warm, literary pacing.", "expressiveness": 0.5},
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
            "temperature": pytest.approx(0.55),
            "stream": True,
            "streaming_interval": 0.5,
        }
    ]
    assert seeds == [voice_seed("Serena")]

    # Unsupported language rejected at provider boundary
    with pytest.raises(ValueError, match="Unsupported language"):
        async for _ in provider.synthesize_stream("Hallo.", params={"language": "nl"}):
            pass

    # Deterministic cancellation via threading.Event gate halts stream after first chunk
    gate = threading.Event()
    gated_model = _FakeQwen3Model(chunks_per_call=10, gate=gate)
    gated_provider = Qwen3TTSProvider(
        model_loader=lambda _mid: gated_model, runtime_probe=lambda: (True, None)
    )
    await gated_provider.load_model(QWEN3_MODEL_0_6B)

    received = 0
    async for _chunk in gated_provider.synthesize_stream("Slow sentence."):
        received += 1
        if received == 1:
            await gated_provider.cancel()
            gate.set()
    assert received == 1

    await provider.unload()
    assert provider.status().state == "unloaded"


@pytest.mark.asyncio
async def test_qwen3_streaming_queue_pins_voice_seed_per_sentence_and_maps_expressiveness() -> None:
    fake_model = _FakeQwen3Model(chunks_per_call=1)
    seeds: list[int] = []
    provider = Qwen3TTSProvider(
        model_loader=lambda _mid: fake_model,
        runtime_probe=lambda: (True, None),
        seed_fn=seeds.append,
    )
    await provider.load_model(QWEN3_MODEL_1_7B)

    queue = StreamingPlaybackQueue()
    queue.start()
    try:
        res = await queue.enqueue(
            TTSSpeakRequest(
                text="First sentence. Second sentence. Third sentence.",
                voice_id="Ryan",
                options={"expressiveness": 0.75},
            ),
            provider,
        )
        assert res.sentence_count == 3
        status = await queue.wait_for_session(res.session_id)
        assert status == "completed"
    finally:
        await queue.shutdown()

    expected_seed = voice_seed("Ryan")
    assert seeds == [expected_seed, expected_seed, expected_seed]
    assert [c["temperature"] for c in fake_model.calls] == [
        pytest.approx(0.75),
        pytest.approx(0.75),
        pytest.approx(0.75),
    ]
