"""Qwen3-TTS VoiceDesign audition previewer (24 kHz mono RIFF WAV)."""

from __future__ import annotations

import array
import asyncio
import io
import wave
from collections.abc import Callable
from typing import Any

from tranquility_inference.core.lifecycle import ModelLifecycleManager
from tranquility_inference.core.model_cache import is_hf_model_cached
from tranquility_inference.providers._mlx_common import (
    _MLX_EXECUTOR,
    MLX_DEFAULT_SAMPLE_RATE,
    default_mlx_model_loader,
    default_mlx_seed,
    expressiveness_to_temperature,
    probe_mlx_runtime,
    release_mlx_resources,
    stream_sync_results,
    voice_seed,
)
from tranquility_inference.providers.mock_tts import _synthesize_sine_pcm
from tranquility_inference.providers.qwen3_tts import (
    QWEN3_SAMPLE_RATE,
    _resolve_qwen3_language,
)

QWEN3_VOICE_DESIGN_PROVIDER_ID = "qwen3-tts-voice-design"
QWEN3_VOICE_DESIGN_MODEL_ID = "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit"


def _resample_linear(samples: list[float], src_rate: int, dst_rate: int) -> list[float]:
    if src_rate == dst_rate or len(samples) <= 1:
        return samples
    out_len = max(1, int(round(len(samples) * dst_rate / src_rate)))
    if out_len == 1:
        return [samples[0]]
    scale = (len(samples) - 1) / (out_len - 1)
    out: list[float] = []
    for i in range(out_len):
        pos = i * scale
        lo = int(pos)
        hi = min(lo + 1, len(samples) - 1)
        frac = pos - lo
        out.append(samples[lo] * (1.0 - frac) + samples[hi] * frac)
    return out


def pcm_f32le_to_wav_bytes(
    pcm_bytes: bytes,
    *,
    sample_rate: int = MLX_DEFAULT_SAMPLE_RATE,
    target_sample_rate: int = QWEN3_SAMPLE_RATE,
) -> tuple[bytes, float]:
    """Convert mono f32le PCM bytes to 24 kHz 16-bit mono PCM RIFF WAV and return duration_sec."""
    if sample_rate <= 0 or target_sample_rate <= 0:
        raise ValueError("Sample rates must be positive integers.")

    frame_count = len(pcm_bytes) // 4
    if frame_count == 0:
        frames = b""
        duration_sec = 0.0
    else:
        floats = array.array("f")
        floats.frombytes(pcm_bytes[: frame_count * 4])
        samples = _resample_linear(list(floats), sample_rate, target_sample_rate)
        pcm16 = array.array(
            "h",
            (
                max(-32768, min(32767, int(round(max(-1.0, min(1.0, s)) * 32767.0))))
                for s in samples
            ),
        )
        frames = pcm16.tobytes()
        duration_sec = round(len(samples) / float(target_sample_rate), 4)

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(target_sample_rate)
        wav.writeframes(frames)
    return buf.getvalue(), duration_sec


def _synthesize_mock_preview_wav(
    text: str,
    instruct: str,
    language: str | None,
) -> tuple[bytes, float]:
    """Generate deterministic 24 kHz mono RIFF WAV (>= 3 s for CustomVoiceStore bounds)."""
    seed = voice_seed(f"{instruct.strip()}:{language or 'auto'}")
    freq_hz = 220.0 + (seed % 300)
    words = max(1, len(text.split()))
    duration_ms = int(round(max(3.0, min(8.0, words * 0.4)) * 1000))
    pcm = _synthesize_sine_pcm(freq_hz, duration_ms=duration_ms, sample_rate=QWEN3_SAMPLE_RATE)
    return pcm_f32le_to_wav_bytes(pcm, sample_rate=QWEN3_SAMPLE_RATE)


class Qwen3VoiceDesignPreviewer:
    """Lazy-downloading VoiceDesign previewer shared by the FastAPI endpoint."""

    def __init__(
        self,
        *,
        model_loader: Callable[[str], Any] | None = None,
        runtime_probe: Callable[[], tuple[bool, str | None]] | None = None,
        cache_probe: Callable[[str], bool] | None = None,
        seed_fn: Callable[[int], None] | None = None,
    ) -> None:
        self._model_loader = model_loader or default_mlx_model_loader
        self._runtime_probe = runtime_probe or (lambda: probe_mlx_runtime(require_espeak=False))
        self._cache_probe = cache_probe or is_hf_model_cached
        self._seed_fn = seed_fn or default_mlx_seed
        self._model: Any = None
        self._lock = asyncio.Lock()

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    @property
    def is_model_installed(self) -> bool:
        return bool(self._cache_probe(QWEN3_VOICE_DESIGN_MODEL_ID))

    async def unload(self) -> None:
        async with self._lock:
            self._model = None
            release_mlx_resources()

    async def _ensure_model(self, lifecycle: ModelLifecycleManager) -> Any:
        if self._model is not None:
            return self._model

        compatible, reason = self._runtime_probe()
        if not compatible:
            raise RuntimeError(reason or "VoiceDesign runtime is unavailable.")

        if not self._cache_probe(QWEN3_VOICE_DESIGN_MODEL_ID):
            await lifecycle.download_weights(
                QWEN3_VOICE_DESIGN_PROVIDER_ID,
                QWEN3_VOICE_DESIGN_MODEL_ID,
                kind="tts",
            )

        lifecycle.emit_download_progress(
            QWEN3_VOICE_DESIGN_PROVIDER_ID,
            QWEN3_VOICE_DESIGN_MODEL_ID,
            "loading",
            percent=100.0,
        )
        try:
            loop = asyncio.get_running_loop()
            self._model = await loop.run_in_executor(
                _MLX_EXECUTOR,
                self._model_loader,
                QWEN3_VOICE_DESIGN_MODEL_ID,
            )
        except Exception:
            lifecycle.emit_download_progress(
                QWEN3_VOICE_DESIGN_PROVIDER_ID,
                QWEN3_VOICE_DESIGN_MODEL_ID,
                "error",
            )
            raise

        lifecycle.emit_download_progress(
            QWEN3_VOICE_DESIGN_PROVIDER_ID,
            QWEN3_VOICE_DESIGN_MODEL_ID,
            "ready",
            percent=100.0,
        )
        return self._model

    async def generate_preview(
        self,
        *,
        text: str,
        instruct: str,
        language: str | None,
        expressiveness: float | None,
        mock_mode: bool,
        lifecycle: ModelLifecycleManager,
    ) -> tuple[bytes, float]:
        resolved_language = _resolve_qwen3_language(language)
        if mock_mode:
            return _synthesize_mock_preview_wav(text, instruct, language)

        async with self._lock:
            model = await self._ensure_model(lifecycle)
            temperature = expressiveness_to_temperature(expressiveness)
            seed = voice_seed(instruct.strip())
            seed_fn = self._seed_fn

            def _call() -> Any:
                seed_fn(seed)
                if hasattr(model, "generate_voice_design"):
                    return model.generate_voice_design(
                        text=text,
                        instruct=instruct,
                        language=resolved_language,
                        temperature=temperature,
                    )
                return model.generate(
                    text=text,
                    instruct=instruct,
                    lang_code=resolved_language,
                    temperature=temperature,
                )

            pcm_buffer = bytearray()
            sample_rate = QWEN3_SAMPLE_RATE
            async for chunk in stream_sync_results(
                _call,
                lambda: False,
                default_sample_rate=QWEN3_SAMPLE_RATE,
            ):
                sample_rate = chunk.sample_rate
                pcm_buffer.extend(chunk.pcm_bytes)

            return pcm_f32le_to_wav_bytes(bytes(pcm_buffer), sample_rate=sample_rate)
