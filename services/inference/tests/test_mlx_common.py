from __future__ import annotations

import importlib.util
import struct
import sys
import types
from dataclasses import dataclass
from types import SimpleNamespace
from typing import Any

import pytest

from tranquility_inference.core.playback_queue import StreamingPlaybackQueue
from tranquility_inference.providers import _mlx_common
from tranquility_inference.providers._mlx_common import (
    audio_to_f32le_bytes,
    default_mlx_model_loader,
    default_mlx_seed,
    expressiveness_property,
    expressiveness_to_temperature,
    probe_mlx_runtime,
    release_mlx_resources,
    stream_sync_results,
)
from tranquility_inference.providers.kokoro_tts import KOKORO_DEFAULT_MODEL_ID, KokoroTTSProvider
from tranquility_inference.providers.qwen3_tts import QWEN3_MODEL_0_6B, Qwen3TTSProvider
from tranquility_inference.schemas import TTSSpeakRequest


def test_expressiveness_coerces_booleans_and_invalid_strings_to_default() -> None:
    default_temperature = expressiveness_to_temperature(None)
    assert default_temperature == pytest.approx(0.43)
    assert expressiveness_to_temperature(True) == pytest.approx(default_temperature)
    assert expressiveness_to_temperature(False) == pytest.approx(default_temperature)
    assert expressiveness_to_temperature("not-a-number") == pytest.approx(default_temperature)
    assert expressiveness_to_temperature("0.5") == pytest.approx(0.55)
    assert expressiveness_property().default == pytest.approx(0.35)


def test_release_and_seed_mlx_runtime_are_noops_without_mlx_and_call_loaded_hooks(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delitem(sys.modules, "mlx.core", raising=False)
    release_mlx_resources()
    default_mlx_seed(7)

    seeds: list[int] = []

    def clear_cache() -> None:
        raise RuntimeError("metal cache unavailable")

    monkeypatch.setitem(
        sys.modules,
        "mlx.core",
        SimpleNamespace(
            clear_cache=clear_cache,
            random=SimpleNamespace(seed=seeds.append),
        ),
    )
    release_mlx_resources()
    default_mlx_seed(123)
    assert seeds == [123]


def test_audio_to_f32le_bytes_preserves_binary_buffers_and_flattens_sequences(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert audio_to_f32le_bytes(b"\x01\x02\x03") == b"\x01\x02\x03"
    assert audio_to_f32le_bytes(bytearray(b"\x04\x05")) == b"\x04\x05"
    assert audio_to_f32le_bytes(memoryview(b"\x06\x07")) == b"\x06\x07"

    pcm = audio_to_f32le_bytes([0.5, -0.25, 1.5])
    assert struct.unpack("<3f", pcm) == pytest.approx((0.5, -0.25, 1.5))
    assert audio_to_f32le_bytes([]) == b""

    # Exercise the pure-Python fallback used when numpy is unavailable.
    monkeypatch.setitem(sys.modules, "numpy", None)
    assert audio_to_f32le_bytes([0.5, -0.25, [[1.5]]]) == struct.pack("<3f", 0.5, -0.25, 1.5)
    nested = SimpleNamespace(tolist=lambda: [[0.25, -0.5], [0.75]])

    class _NestedIterable:
        def __iter__(self) -> Any:
            yield 1
            yield [2, [3.5]]

    assert struct.unpack("<3f", audio_to_f32le_bytes(nested)) == pytest.approx((0.25, -0.5, 0.75))
    assert struct.unpack("<3f", audio_to_f32le_bytes(_NestedIterable())) == pytest.approx(
        (1.0, 2.0, 3.5)
    )


def test_probe_mlx_runtime_reports_platform_and_missing_espeak_dependencies(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    original_find_spec = importlib.util.find_spec

    def find_spec_for_present(name: str, *args: Any, **kwargs: Any) -> Any:
        if name in {"mlx_audio", "misaki", "espeakng_loader"}:
            return SimpleNamespace(name=name)
        return original_find_spec(name, *args, **kwargs)

    monkeypatch.setattr(_mlx_common, "is_apple_silicon", lambda: False)
    assert probe_mlx_runtime() == (
        False,
        "Requires Apple Silicon (macOS arm64) for MLX inference.",
    )

    monkeypatch.setattr(_mlx_common, "is_apple_silicon", lambda: True)
    monkeypatch.setattr(importlib.util, "find_spec", lambda *_args, **_kwargs: None)
    assert probe_mlx_runtime() == (
        False,
        "mlx-audio is not installed (install with the 'mlx' extra).",
    )

    monkeypatch.setattr(
        importlib.util,
        "find_spec",
        lambda name, *a, **k: None if name == "misaki" else find_spec_for_present(name, *a, **k),
    )
    assert probe_mlx_runtime(require_espeak=True) == (
        False,
        "misaki is not installed (install with the 'mlx' extra).",
    )

    monkeypatch.setattr(importlib.util, "find_spec", find_spec_for_present)

    def failing_loader_import(name: str) -> Any:
        if name == "espeakng_loader":
            raise OSError("loader import failed")
        raise AssertionError(f"unexpected import: {name}")

    monkeypatch.setattr(_mlx_common.importlib, "import_module", failing_loader_import)
    monkeypatch.setattr(_mlx_common.shutil, "which", lambda _name: None)
    assert _mlx_common._espeak_runtime_available() is False
    monkeypatch.setattr(_mlx_common.shutil, "which", lambda _name: "/opt/homebrew/bin/espeak-ng")
    assert _mlx_common._espeak_runtime_available() is True


def test_default_mlx_model_loader_honors_models_dir_and_preserves_existing_cache(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    loaded: list[str] = []
    sentinel = object()
    utils = types.ModuleType("mlx_audio.tts.utils")

    def load_model(model_id: str) -> object:
        loaded.append(model_id)
        return sentinel

    utils.load_model = load_model  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "mlx_audio", types.ModuleType("mlx_audio"))
    monkeypatch.setitem(sys.modules, "mlx_audio.tts", types.ModuleType("mlx_audio.tts"))
    monkeypatch.setitem(sys.modules, "mlx_audio.tts.utils", utils)
    monkeypatch.delenv("HF_HUB_CACHE", raising=False)
    monkeypatch.setenv("TRANQUILITY_MODELS_DIR", "/tmp/tranquility-models")

    assert default_mlx_model_loader("org/model") is sentinel
    assert loaded == ["org/model"]
    assert _mlx_common.os.environ["HF_HUB_CACHE"] == "/tmp/tranquility-models"

    monkeypatch.setenv("HF_HUB_CACHE", "/custom/cache")
    assert default_mlx_model_loader("org/other") is sentinel
    assert _mlx_common.os.environ["HF_HUB_CACHE"] == "/custom/cache"


@dataclass
class _FakeResult:
    audio: Any
    sample_rate: int | None = None
    is_final_chunk: Any = True


@pytest.mark.asyncio
async def test_stream_sync_results_skips_empty_audio_uses_default_rate_and_propagates_errors() -> (
    None
):
    def results() -> Any:
        yield SimpleNamespace(audio=b"")
        yield SimpleNamespace(audio=[0.5, -0.5], sample_rate=24000, is_final_chunk=True)

    chunks = [
        chunk
        async for chunk in stream_sync_results(
            results,
            lambda: False,
            include_final_flag=True,
        )
    ]
    assert len(chunks) == 1
    assert chunks[0].sample_rate == 24000
    assert chunks[0].is_final_chunk is True
    assert struct.unpack("<2f", chunks[0].pcm_bytes) == pytest.approx((0.5, -0.5))

    chunks_without_flag = [chunk async for chunk in stream_sync_results(results, lambda: False)]
    assert chunks_without_flag[0].is_final_chunk is None

    def failing_results() -> Any:
        raise RuntimeError("generation failed")
        yield _FakeResult(audio=b"")  # pragma: no cover

    with pytest.raises(RuntimeError, match="generation failed"):
        async for _ in stream_sync_results(failing_results, lambda: False):
            pass

    cancelled_chunks = [chunk async for chunk in stream_sync_results(results, lambda: True)]
    assert cancelled_chunks == []


@pytest.mark.asyncio
async def test_mlx_provider_base_rejects_invalid_load_attempts() -> None:
    provider = KokoroTTSProvider(runtime_probe=lambda: (True, None))

    with pytest.raises(ValueError, match="Unknown model 'missing' for provider 'kokoro-tts'"):
        await provider.load_model("missing")
    status = provider.status()
    assert status.state == "error"
    assert status.model_id is None
    assert "Unknown model 'missing'" in (status.error_message or "")

    incompatible = Qwen3TTSProvider(runtime_probe=lambda: (False, "Host lacks Metal."))
    with pytest.raises(RuntimeError, match="Host lacks Metal."):
        await incompatible.load_model(QWEN3_MODEL_0_6B)
    fell_back = Qwen3TTSProvider(runtime_probe=lambda: (False, None))
    with pytest.raises(RuntimeError, match="Qwen3-TTS CustomVoice runtime is unavailable."):
        await fell_back.load_model(QWEN3_MODEL_0_6B)

    def failing_loader(_model_id: str) -> Any:
        raise RuntimeError("disk full")

    failing = KokoroTTSProvider(
        model_loader=failing_loader,
        runtime_probe=lambda: (True, None),
    )
    with pytest.raises(RuntimeError, match="disk full"):
        await failing.load_model(KOKORO_DEFAULT_MODEL_ID)
    status = failing.status()
    assert status.state == "error"
    assert status.error_message == "disk full"
    assert status.model_id is None
    with pytest.raises(RuntimeError, match="no loaded model"):
        async for _ in failing.synthesize_stream("Hello."):
            pass


@pytest.mark.asyncio
async def test_qwen3_falls_back_to_generate_when_model_lacks_custom_voice_api_and_queues() -> None:
    class _GenerateOnlyModel:
        def __init__(self) -> None:
            self.calls: list[dict[str, Any]] = []

        def generate(self, **kwargs: Any) -> Any:
            self.calls.append(kwargs)
            yield SimpleNamespace(audio=[0.25, -0.25], sample_rate=24000)

    model = _GenerateOnlyModel()
    provider = Qwen3TTSProvider(
        model_loader=lambda _mid: model,
        runtime_probe=lambda: (True, None),
        seed_fn=lambda _seed: None,
    )
    with pytest.raises(RuntimeError, match="Qwen3TTSProvider has no loaded model"):
        async for _ in provider.synthesize_stream("Before load."):
            pass

    await provider.load_model(QWEN3_MODEL_0_6B)
    queue = StreamingPlaybackQueue()
    queue.start()
    try:
        result = await queue.enqueue(
            TTSSpeakRequest(
                text="Fallback generation.",
                voice_id="Serena",
                options={"language": "de", "instruct": "Calm.", "expressiveness": 0.5},
            ),
            provider,
        )
        assert await queue.wait_for_session(result.session_id) == "completed"
    finally:
        await queue.shutdown()

    assert model.calls == [
        {
            "text": "Fallback generation.",
            "voice": "Serena",
            "lang_code": "German",
            "instruct": "Calm.",
            "temperature": pytest.approx(0.55),
            "stream": True,
            "streaming_interval": 0.5,
        }
    ]
