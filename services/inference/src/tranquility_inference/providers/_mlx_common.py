"""Shared helpers for MLX-backed local Speech Engines (Kokoro-82M, Qwen3-TTS)."""

from __future__ import annotations

import asyncio
import importlib.util
import os
import platform
import shutil
import struct
import sys
from collections.abc import AsyncIterator, Callable, Iterable, Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from tranquility_inference.providers.base import AudioChunk

MLX_DEFAULT_SAMPLE_RATE = 24000
_DONE = object()


def is_apple_silicon() -> bool:
    return sys.platform == "darwin" and platform.machine() == "arm64"


def probe_mlx_runtime(*, require_espeak: bool = False) -> tuple[bool, str | None]:
    """Check whether the host can execute mlx-audio models locally."""
    if not is_apple_silicon():
        return False, "Requires Apple Silicon (macOS arm64) for MLX inference."
    if importlib.util.find_spec("mlx_audio") is None:
        return False, "mlx-audio is not installed (install with the 'mlx' extra)."
    if require_espeak:
        if importlib.util.find_spec("misaki") is None:
            return False, "misaki is not installed (install with the 'mlx' extra)."
        if shutil.which("espeak-ng") is None:
            return False, "espeak-ng is not installed (run `brew install espeak-ng`)."
    return True, None


def is_hf_model_cached(repo_id: str) -> bool:
    """Check whether a Hugging Face model repo has a local snapshot without network I/O."""
    cache_root = os.environ.get("TRANQUILITY_MODELS_DIR") or os.environ.get("HF_HUB_CACHE")
    if not cache_root:
        hf_home = os.environ.get("HF_HOME")
        cache_root = (
            str(Path(hf_home) / "hub")
            if hf_home
            else str(Path.home() / ".cache" / "huggingface" / "hub")
        )
    repo_dir = Path(cache_root) / f"models--{repo_id.replace('/', '--')}" / "snapshots"
    return repo_dir.is_dir() and any(repo_dir.iterdir())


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
    executor: ThreadPoolExecutor,
    gen_factory: Callable[[], Iterator[Any]],
    is_cancelled: Callable[[], bool],
    default_sample_rate: int = MLX_DEFAULT_SAMPLE_RATE,
) -> AsyncIterator[AudioChunk]:
    """Run a synchronous MLX generation iterator on a worker thread and stream AudioChunks."""
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[AudioChunk | BaseException | object] = asyncio.Queue(maxsize=4)

    def _put(item: AudioChunk | BaseException | object) -> None:
        future = asyncio.run_coroutine_threadsafe(queue.put(item), loop)
        future.result()

    def _worker() -> None:
        try:
            for result in gen_factory():
                if is_cancelled():
                    return
                pcm_bytes = audio_to_f32le_bytes(result.audio)
                if not pcm_bytes:
                    continue
                sample_rate = int(getattr(result, "sample_rate", default_sample_rate))
                _put(AudioChunk(pcm_bytes=pcm_bytes, sample_rate=sample_rate))
        except BaseException as exc:  # noqa: BLE001
            _put(exc)
        finally:
            _put(_DONE)

    worker_future = loop.run_in_executor(executor, _worker)
    try:
        while True:
            item = await queue.get()
            if item is _DONE:
                break
            if isinstance(item, BaseException):
                raise item
            if is_cancelled():
                break
            assert isinstance(item, AudioChunk)
            yield item
    finally:
        # Drain until worker finishes so the single-worker Metal executor stays clean.
        while not worker_future.done():
            try:
                item = queue.get_nowait()
                if item is _DONE:
                    break
            except asyncio.QueueEmpty:
                await asyncio.sleep(0.005)
        await asyncio.wrap_future(worker_future)
