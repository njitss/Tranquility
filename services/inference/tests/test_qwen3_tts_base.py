from __future__ import annotations

import json
import struct
import threading
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest

from tranquility_inference.providers._mlx_common import voice_seed
from tranquility_inference.providers.qwen3_tts_base import (
    QWEN3_BASE_MODEL_0_6B,
    QWEN3_BASE_MODEL_1_7B,
    QWEN3_SAMPLE_RATE,
    Qwen3TTSBaseProvider,
)


@dataclass
class _FakeResult:
    audio: list[float]
    sample_rate: int = QWEN3_SAMPLE_RATE
    is_final_chunk: bool = True


class _FakeBaseModel:
    def __init__(self, *, chunks_per_call: int = 1, gate: threading.Event | None = None) -> None:
        self.calls: list[dict[str, Any]] = []
        self._chunks_per_call = chunks_per_call
        self._gate = gate

    def generate(self, **kwargs: Any) -> Any:
        # Mirror mlx-audio Base invariant: preset voice and instruct must never be passed.
        if kwargs.get("voice") is not None or kwargs.get("instruct") is not None:
            raise ValueError("Base models do not accept preset voice or instruct")
        self.calls.append(dict(kwargs))
        for idx in range(self._chunks_per_call):
            if idx > 0 and self._gate is not None:
                self._gate.wait(timeout=5.0)
            yield _FakeResult(
                audio=[0.1 * (idx + 1), -0.1 * (idx + 1), 0.25, -0.25],
                sample_rate=QWEN3_SAMPLE_RATE,
                is_final_chunk=idx == self._chunks_per_call - 1,
            )


def _write_custom_voice(
    voices_dir: Path,
    voice_id: str,
    *,
    name: str,
    language: str,
    ref_text: str | None,
) -> Path:
    """Write a worker-facing projected Custom Voice bundle like the desktop projection."""
    voice_dir = voices_dir / voice_id
    voice_dir.mkdir(parents=True, exist_ok=True)
    designed = bool(ref_text)
    meta: dict[str, Any] = {
        "id": voice_id,
        "name": name,
        "language": language,
        "source": "designed" if designed else "cloned",
        "description": "Projected Custom Voice",
        "orbPalette": "sage",
        "orbSeed": 4.2,
        "durationSec": 4.0,
        "createdAt": "2026-12-17T10:00:00.000Z",
        "updatedAt": "2026-12-17T10:00:00.000Z",
        "createdWith": (
            {
                "providerId": "qwen3-tts-voice-design",
                "modelId": "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
            }
            if designed
            else None
        ),
        "playbackEngine": "qwen3-tts-base",
    }
    if ref_text is not None:
        meta["refText"] = ref_text
    (voice_dir / "voice.json").write_text(json.dumps(meta), encoding="utf-8")
    wav_path = voice_dir / "reference.wav"
    with wave.open(str(wav_path), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(24000)
        wav.writeframes(b"\x00\x00" * 2400)
    return wav_path


def test_qwen3_base_descriptor_exposes_models_capabilities_and_dynamic_voices(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    voices_dir = tmp_path / "voices"
    voices_dir.mkdir()
    monkeypatch.setenv("TRANQUILITY_VOICES_DIR", str(voices_dir))

    provider = Qwen3TTSBaseProvider(runtime_probe=lambda: (True, None))
    desc = provider.descriptor()

    assert desc.id == "qwen3-tts-base"
    assert desc.kind == "tts"
    assert desc.capabilities.native_speed is False
    assert desc.capabilities.streaming_output is True
    assert desc.capabilities.voice_cloning is True
    assert desc.capabilities.offline is True
    assert [m.id for m in desc.models] == [QWEN3_BASE_MODEL_1_7B, QWEN3_BASE_MODEL_0_6B]
    assert "expressiveness" in desc.settings_schema.properties
    assert desc.settings_schema.properties["expressiveness"].default == 0.35
    assert desc.voices == []

    # Adding and deleting Custom Voices reflects dynamically on descriptor() and list_models().
    _write_custom_voice(voices_dir, "custom-1", name="Clara", language="en", ref_text="Hello.")
    desc_after_add = provider.descriptor()
    assert [(v.id, v.name, v.language) for v in desc_after_add.voices] == [
        ("custom-1", "Clara", "en")
    ]
    assert desc_after_add.models[0].voices == desc_after_add.voices

    (voices_dir / "custom-1" / "reference.wav").unlink()
    assert provider.descriptor().voices == []


@pytest.mark.asyncio
async def test_qwen3_base_synthesizes_projected_custom_voice_bundle(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    voices_dir = tmp_path / "voices"
    voices_dir.mkdir()
    monkeypatch.setenv("TRANQUILITY_VOICES_DIR", str(voices_dir))
    wav_path = _write_custom_voice(
        voices_dir,
        "projected-voice",
        name="Projected Narrator",
        language="en",
        ref_text="A projected worker bundle.",
    )

    fake_model = _FakeBaseModel(chunks_per_call=1)
    seeds: list[int] = []
    provider = Qwen3TTSBaseProvider(
        model_loader=lambda _mid: fake_model,
        runtime_probe=lambda: (True, None),
        seed_fn=seeds.append,
    )
    await provider.load_model(QWEN3_BASE_MODEL_1_7B)

    chunks = [
        chunk
        async for chunk in provider.synthesize_stream(
            "Projected sentence.",
            voice_id="projected-voice",
            params={"language": "en", "expressiveness": 0.35},
        )
    ]

    assert len(chunks) == 1
    assert chunks[0].sample_rate == 24000
    assert struct.unpack("<4f", chunks[0].pcm_bytes) == pytest.approx(
        (0.1, -0.1, 0.25, -0.25), abs=1e-6
    )
    assert fake_model.calls[0]["ref_audio"] == str(wav_path)
    assert fake_model.calls[0]["ref_text"] == "A projected worker bundle."
    assert seeds == [voice_seed("projected-voice")]


@pytest.mark.asyncio
async def test_qwen3_base_icl_vs_xvector_seed_consistency_and_cancel(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    voices_dir = tmp_path / "voices"
    voices_dir.mkdir()
    monkeypatch.setenv("TRANQUILITY_VOICES_DIR", str(voices_dir))

    wav_icl = _write_custom_voice(
        voices_dir,
        "icl-voice",
        name="Storyteller",
        language="en",
        ref_text="Once upon a time.",
    )
    wav_xvec = _write_custom_voice(
        voices_dir,
        "xvec-voice",
        name="No Transcript",
        language="de",
        ref_text=None,
    )

    fake_model = _FakeBaseModel(chunks_per_call=1)
    seeds: list[int] = []
    provider = Qwen3TTSBaseProvider(
        model_loader=lambda _mid: fake_model,
        runtime_probe=lambda: (True, None),
        seed_fn=seeds.append,
    )
    await provider.load_model(QWEN3_BASE_MODEL_1_7B, config={"instruct": "ignored"})

    # 1. ICL mode across two sentences uses non-empty ref_text and identical per-voice seed.
    for sentence in ("Sentence one.", "Sentence two."):
        chunks = [
            c
            async for c in provider.synthesize_stream(
                sentence,
                voice_id="icl-voice",
                params={"language": "en", "expressiveness": 0.0, "instruct": "should-ignore"},
            )
        ]
        assert len(chunks) == 1
        assert chunks[0].sample_rate == 24000
        assert struct.unpack("<4f", chunks[0].pcm_bytes) == pytest.approx(
            (0.1, -0.1, 0.25, -0.25), abs=1e-6
        )

    # 2. Cloned voice without transcript falls back to ref_text=None (ECAPA-TDNN x-vector).
    _ = [
        c
        async for c in provider.synthesize_stream(
            "Guten Abend.",
            voice_id="xvec-voice",
            params={"language": "de", "expressiveness": 1.0},
        )
    ]

    assert len(fake_model.calls) == 3
    assert fake_model.calls[0]["ref_audio"] == str(wav_icl)
    assert fake_model.calls[0]["ref_text"] == "Once upon a time."
    assert fake_model.calls[0]["lang_code"] == "English"
    assert fake_model.calls[0]["temperature"] == pytest.approx(0.15)
    assert fake_model.calls[0]["stream"] is True
    assert fake_model.calls[0]["streaming_interval"] == pytest.approx(0.5)
    assert "voice" not in fake_model.calls[0]
    assert "instruct" not in fake_model.calls[0]

    assert fake_model.calls[2]["ref_audio"] == str(wav_xvec)
    assert fake_model.calls[2]["ref_text"] is None
    assert fake_model.calls[2]["lang_code"] == "German"
    assert fake_model.calls[2]["temperature"] == pytest.approx(0.95)

    assert seeds == [voice_seed("icl-voice"), voice_seed("icl-voice"), voice_seed("xvec-voice")]

    # Unknown voice and unsupported language rejected cleanly.
    with pytest.raises(ValueError, match="Unknown Custom Voice"):
        async for _ in provider.synthesize_stream("Hi", voice_id="does-not-exist"):
            pass
    with pytest.raises(ValueError, match="Unsupported language"):
        async for _ in provider.synthesize_stream(
            "Hallo", voice_id="icl-voice", params={"language": "nl"}
        ):
            pass

    # Cancellation halts multi-chunk stream after first chunk.
    gate = threading.Event()
    gated_model = _FakeBaseModel(chunks_per_call=5, gate=gate)
    gated_provider = Qwen3TTSBaseProvider(
        model_loader=lambda _mid: gated_model,
        runtime_probe=lambda: (True, None),
    )
    await gated_provider.load_model(QWEN3_BASE_MODEL_0_6B)
    received = 0
    async for _ in gated_provider.synthesize_stream("Slow text.", voice_id="icl-voice"):
        received += 1
        if received == 1:
            await gated_provider.cancel()
            gate.set()
    assert received == 1


@pytest.mark.asyncio
async def test_qwen3_base_guards_unloaded_state_and_defaults_to_first_custom_voice(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    voices_dir = tmp_path / "voices"
    voices_dir.mkdir()
    monkeypatch.setenv("TRANQUILITY_VOICES_DIR", str(voices_dir))

    provider = Qwen3TTSBaseProvider(
        model_loader=lambda _mid: _FakeBaseModel(),
        runtime_probe=lambda: (True, None),
        seed_fn=lambda _seed: None,
    )
    with pytest.raises(RuntimeError, match="Qwen3TTSBaseProvider has no loaded model"):
        async for _ in provider.synthesize_stream("Before load."):
            pass

    fake_model = _FakeBaseModel(chunks_per_call=1)
    loaded = Qwen3TTSBaseProvider(
        model_loader=lambda _mid: fake_model,
        runtime_probe=lambda: (True, None),
        seed_fn=lambda _seed: None,
    )
    await loaded.load_model(QWEN3_BASE_MODEL_0_6B)
    with pytest.raises(ValueError, match="No Custom Voices are available"):
        async for _ in loaded.synthesize_stream("No voices yet.", voice_id=None):
            pass

    wav_path = _write_custom_voice(
        voices_dir,
        "first-voice",
        name="First Voice",
        language="en",
        ref_text="Hello there.",
    )
    chunks = [
        chunk
        async for chunk in loaded.synthesize_stream(
            "Default custom voice.",
            voice_id=None,
            params={"language": "en"},
        )
    ]
    assert len(chunks) == 1
    assert fake_model.calls[-1]["ref_audio"] == str(wav_path)
    assert fake_model.calls[-1]["ref_text"] == "Hello there."
