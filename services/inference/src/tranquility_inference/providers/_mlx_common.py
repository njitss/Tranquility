"""Shared helpers and base class for MLX-backed local Speech Engines."""

from __future__ import annotations

import asyncio
import contextlib
import gc
import hashlib
import importlib.util
import math
import os
import platform
import shutil
import struct
import sys
import threading
from collections.abc import AsyncIterator, Callable, Iterable, Iterator
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from tranquility_inference.core.model_cache import (
    hf_model_cache_size_bytes,
    is_hf_model_cached,
)
from tranquility_inference.providers.base import AudioChunk, TTSProvider
from tranquility_inference.schemas import ActiveSlotStatus, JsonSchemaProperty, ModelLifecycleState

MLX_DEFAULT_SAMPLE_RATE = 24000
MLX_STREAMING_INTERVAL = 0.5
DEFAULT_EXPRESSIVENESS = 0.35
_MIN_TEMPERATURE = 0.15
_MAX_TEMPERATURE = 0.95
_DONE = object()

# Single shared Metal worker serializes MLX load/inference across Kokoro and Qwen3.
_MLX_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="mlx-tts")


def release_mlx_resources() -> None:
    """Release Python references and MLX Metal caches after unloading a model."""
    gc.collect()
    mx = sys.modules.get("mlx.core")
    clear_cache = getattr(mx, "clear_cache", None)
    if callable(clear_cache):
        with contextlib.suppress(Exception):
            clear_cache()


def expressiveness_to_temperature(expressiveness: Any = None) -> float:
    """Map expressiveness (0.0-1.0, default 0.35) to Qwen3 sampling temperature (0.15-0.95)."""
    if expressiveness is None or isinstance(expressiveness, bool):
        value = DEFAULT_EXPRESSIVENESS
    else:
        try:
            value = float(expressiveness)
        except (TypeError, ValueError):
            value = DEFAULT_EXPRESSIVENESS
    if not math.isfinite(value):
        value = DEFAULT_EXPRESSIVENESS
    clamped = max(0.0, min(1.0, value))
    return round(_MIN_TEMPERATURE + clamped * (_MAX_TEMPERATURE - _MIN_TEMPERATURE), 4)


def voice_seed(voice_id: str) -> int:
    """Derive a process-stable 31-bit PRNG seed from a voice ID."""
    digest = hashlib.sha256(voice_id.encode("utf-8")).digest()
    return int.from_bytes(digest[:4], "big") & 0x7FFFFFFF


def default_mlx_seed(seed: int) -> None:
    """Pin MLX's PRNG seed when mlx.core is loaded in this process."""
    mx = sys.modules.get("mlx.core")
    if mx is not None:
        mx.random.seed(seed)


def expressiveness_property() -> JsonSchemaProperty:
    """Shared JSON Schema property for Qwen3 expressiveness control."""
    return JsonSchemaProperty(
        type="number",
        title="Expressiveness",
        description="Sampling expressiveness from steady (0.0) to expressive (1.0).",
        default=DEFAULT_EXPRESSIVENESS,
        minimum=0.0,
        maximum=1.0,
        step=0.05,
    )


def is_apple_silicon() -> bool:
    return sys.platform == "darwin" and platform.machine() == "arm64"


def _espeak_runtime_available() -> bool:
    if shutil.which("espeak-ng") is not None:
        return True
    if importlib.util.find_spec("espeakng_loader") is None:
        return False
    try:
        loader = importlib.import_module("espeakng_loader")
        library_path = loader.get_library_path()
    except Exception:
        return False
    return isinstance(library_path, str) and os.path.isfile(library_path)


def probe_mlx_runtime(*, require_espeak: bool = False) -> tuple[bool, str | None]:
    """Check whether the host can execute mlx-audio models locally."""
    if not is_apple_silicon():
        return False, "Requires Apple Silicon (macOS arm64) for MLX inference."
    if importlib.util.find_spec("mlx_audio") is None:
        return False, "mlx-audio is not installed (install with the 'mlx' extra)."
    if require_espeak:
        if importlib.util.find_spec("misaki") is None:
            return False, "misaki is not installed (install with the 'mlx' extra)."
        if not _espeak_runtime_available():
            return (
                False,
                "espeak-ng is not installed "
                "(run `brew install espeak-ng` or bundle espeakng_loader).",
            )
    return True, None


def default_mlx_model_loader(model_id: str) -> Any:
    """Load an mlx-audio TTS model, respecting TRANQUILITY_MODELS_DIR if set."""
    models_dir = os.environ.get("TRANQUILITY_MODELS_DIR")
    if models_dir:
        os.environ.setdefault("HF_HUB_CACHE", models_dir)
    from mlx_audio.tts.utils import load_model  # type: ignore[import-not-found]

    return load_model(model_id)


def audio_to_f32le_bytes(audio: Any) -> bytes:
    """Convert an MLX array, NumPy array, or float sequence into mono f32le PCM bytes."""
    if isinstance(audio, (bytes, bytearray)):
        return bytes(audio)
    if isinstance(audio, memoryview):
        return audio.tobytes()

    try:
        import numpy as np  # type: ignore[import-not-found]

        arr = np.asarray(audio, dtype="<f4").reshape(-1)
        return arr.tobytes()
    except ImportError:
        pass

    values: Iterable[float]
    if hasattr(audio, "tolist"):
        raw = audio.tolist()
        values = _flatten_floats(raw)
    else:
        values = _flatten_floats(audio)
    flat = list(values)
    if not flat:
        return b""
    return struct.pack(f"<{len(flat)}f", *flat)


def _flatten_floats(obj: Any) -> list[float]:
    if isinstance(obj, (int, float)):
        return [float(obj)]
    out: list[float] = []
    for item in obj:
        if isinstance(item, (int, float)):
            out.append(float(item))
        else:
            out.extend(_flatten_floats(item))
    return out


async def stream_sync_results(
    gen_factory: Callable[[], Iterator[Any]],
    is_cancelled: Callable[[], bool],
    default_sample_rate: int = MLX_DEFAULT_SAMPLE_RATE,
    *,
    executor: ThreadPoolExecutor = _MLX_EXECUTOR,
    include_final_flag: bool = False,
) -> AsyncIterator[AudioChunk]:
    """Run a synchronous MLX generation iterator on the shared Metal thread and stream chunks."""
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[AudioChunk | BaseException | object] = asyncio.Queue()
    stop = threading.Event()

    def _enqueue(item: AudioChunk | BaseException | object) -> None:
        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(queue.put_nowait, item)

    def _worker() -> None:
        try:
            if stop.is_set() or is_cancelled():
                return
            for result in gen_factory():
                if stop.is_set() or is_cancelled():
                    return
                pcm_bytes = audio_to_f32le_bytes(result.audio)
                if not pcm_bytes:
                    continue
                sample_rate = int(getattr(result, "sample_rate", default_sample_rate))
                final_flag = getattr(result, "is_final_chunk", None) if include_final_flag else None
                _enqueue(
                    AudioChunk(
                        pcm_bytes=pcm_bytes,
                        sample_rate=sample_rate,
                        is_final_chunk=final_flag if isinstance(final_flag, bool) else None,
                    )
                )
        except BaseException as exc:  # noqa: BLE001
            _enqueue(exc)
        finally:
            _enqueue(_DONE)

    worker_future = loop.run_in_executor(executor, _worker)
    try:
        while True:
            item = await queue.get()
            if item is _DONE:
                break
            if isinstance(item, BaseException):
                raise item
            if stop.is_set() or is_cancelled():
                break
            assert isinstance(item, AudioChunk)
            yield item
    finally:
        stop.set()
        with contextlib.suppress(asyncio.CancelledError):
            await worker_future


class _MLXTTSProviderBase(TTSProvider):
    """Shared lifecycle management for mlx-audio Speech Engines."""

    PROVIDER_ID: str
    DISPLAY_NAME: str

    def __init__(
        self,
        *,
        require_espeak: bool,
        model_loader: Callable[[str], Any] | None = None,
        runtime_probe: Callable[[], tuple[bool, str | None]] | None = None,
        cache_probe: Callable[[str], bool] | None = None,
    ) -> None:
        self._model_loader = model_loader or default_mlx_model_loader
        self._runtime_probe = runtime_probe or (
            lambda: probe_mlx_runtime(require_espeak=require_espeak)
        )
        self._cache_probe = cache_probe or is_hf_model_cached
        self._state: ModelLifecycleState = "unloaded"
        self._active_model_id: str | None = None
        self._pending_model_id: str | None = None
        self._error_message: str | None = None
        self._model: Any = None
        self._config: dict[str, Any] = {}
        self._cancel_generation = 0

    def _model_size_bytes(self, model_id: str) -> int | None:
        return hf_model_cache_size_bytes(model_id) if self._cache_probe(model_id) else None

    def _model_state(self, model_id: str) -> ModelLifecycleState:
        if model_id in (self._active_model_id, self._pending_model_id):
            return self._state
        return "unloaded"

    async def load_model(self, model_id: str, config: dict[str, Any] | None = None) -> None:
        known_ids = {m.id for m in self.list_models()}
        if model_id not in known_ids:
            self._state = "error"
            self._active_model_id = None
            self._error_message = f"Unknown model '{model_id}' for provider '{self.PROVIDER_ID}'."
            raise ValueError(self._error_message)

        compatible, reason = self._runtime_probe()
        if not compatible:
            self._state = "error"
            self._active_model_id = None
            self._error_message = reason or f"{self.DISPLAY_NAME} runtime is unavailable."
            raise RuntimeError(self._error_message)

        self._state = "loading"
        self._pending_model_id = model_id
        self._error_message = None
        self._config = dict(config or {})
        try:
            loop = asyncio.get_running_loop()
            self._model = await loop.run_in_executor(_MLX_EXECUTOR, self._model_loader, model_id)
        except Exception as exc:
            self._state = "error"
            self._active_model_id = None
            self._pending_model_id = None
            self._model = None
            self._error_message = str(exc)
            raise
        self._active_model_id = model_id
        self._pending_model_id = None
        self._state = "ready"

    async def unload(self) -> None:
        self._cancel_generation += 1
        self._model = None
        release_mlx_resources()
        self._active_model_id = None
        self._pending_model_id = None
        self._config = {}
        self._error_message = None
        self._state = "unloaded"

    def status(self) -> ActiveSlotStatus:
        model_id = self._active_model_id or self._pending_model_id
        return ActiveSlotStatus(
            provider_id=self.PROVIDER_ID if model_id else None,
            model_id=model_id,
            state=self._state,
            error_message=self._error_message,
        )

    async def cancel(self) -> None:
        self._cancel_generation += 1
