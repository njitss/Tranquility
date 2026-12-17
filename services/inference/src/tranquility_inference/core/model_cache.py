"""Hugging Face model cache inspection, deletion, and cancellable snapshot downloads."""

from __future__ import annotations

import os
import shutil
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

ProgressCallback = Callable[[int, int | None], None]
DownloadFn = Callable[[str, Path, ProgressCallback, threading.Event], str | Path]


class DownloadCancelledError(RuntimeError):
    """Raised when an in-flight model download is aborted by the user."""


def resolve_models_cache_dir() -> Path:
    """Resolve the local Hugging Face hub cache root, honoring TRANQUILITY_MODELS_DIR."""
    cache_root = os.environ.get("TRANQUILITY_MODELS_DIR") or os.environ.get("HF_HUB_CACHE")
    if not cache_root:
        hf_home = os.environ.get("HF_HOME")
        cache_root = (
            str(Path(hf_home) / "hub")
            if hf_home
            else str(Path.home() / ".cache" / "huggingface" / "hub")
        )
    return Path(cache_root)


def hf_repo_cache_dir(repo_id: str, cache_root: Path | None = None) -> Path:
    """Return the validated cache directory for a Hugging Face repo ID."""
    cleaned = repo_id.strip()
    if not cleaned or ".." in cleaned.split("/") or cleaned.startswith("/"):
        raise ValueError(f"Invalid model repo_id: '{repo_id}'.")
    root = (cache_root or resolve_models_cache_dir()).resolve()
    repo_dir = (root / f"models--{cleaned.replace('/', '--')}").resolve()
    if repo_dir.parent != root:
        raise ValueError(f"Invalid model repo_id path: '{repo_id}'.")
    return repo_dir


def is_hf_model_cached(repo_id: str) -> bool:
    """Return True if the Hugging Face repo has a non-empty local snapshot."""
    try:
        snapshots_dir = hf_repo_cache_dir(repo_id) / "snapshots"
    except ValueError:
        return False
    return snapshots_dir.is_dir() and any(snapshots_dir.iterdir())


def _dir_size_bytes(directory: Path) -> int:
    total = 0
    for root, _dirs, files in os.walk(directory):
        root_path = Path(root)
        for name in files:
            entry = root_path / name
            if entry.is_symlink():
                continue
            try:
                total += entry.stat().st_size
            except OSError:
                continue
    return total


def hf_model_cache_size_bytes(repo_id: str) -> int | None:
    """Return on-disk size in bytes for a cached Hugging Face model, or None if not cached."""
    if not is_hf_model_cached(repo_id):
        return None
    repo_dir = hf_repo_cache_dir(repo_id)
    return _dir_size_bytes(repo_dir)


def delete_hf_model_cache(repo_id: str) -> tuple[bool, int]:
    """Delete cached weights for a Hugging Face model from TRANQUILITY_MODELS_DIR."""
    repo_dir = hf_repo_cache_dir(repo_id)
    if not repo_dir.exists():
        return False, 0
    freed = _dir_size_bytes(repo_dir)
    shutil.rmtree(repo_dir)
    return True, freed


def default_snapshot_download(
    repo_id: str,
    cache_dir: Path,
    on_progress: ProgressCallback,
    cancel_event: threading.Event,
) -> str:
    """Download Hugging Face model weights into cache_dir with progress and cancellation."""
    if cancel_event.is_set():
        raise DownloadCancelledError(f"Download cancelled for '{repo_id}'.")

    cache_dir.mkdir(parents=True, exist_ok=True)
    from huggingface_hub import snapshot_download  # type: ignore[import-not-found]

    try:
        from huggingface_hub.utils import tqdm as base_tqdm  # type: ignore[import-not-found]
    except ImportError:
        try:
            from tqdm.auto import tqdm as base_tqdm  # type: ignore[import-not-found]
        except ImportError:
            base_tqdm = None

    state_lock = threading.Lock()
    totals: dict[int, int] = {}
    downloaded: dict[int, int] = {}
    bar_counter = 0

    class _FallbackTqdm:
        _lock = threading.RLock()

        def __init__(self, *_args: Any, **kwargs: Any) -> None:
            self.total = kwargs.get("total")
            self.n = int(kwargs.get("initial", 0) or 0)
            self.disable = bool(kwargs.get("disable", False))

        @classmethod
        def get_lock(cls) -> threading.RLock:
            return cls._lock

        @classmethod
        def set_lock(cls, lock: threading.RLock) -> None:
            cls._lock = lock

        def update(self, n: int | float | None = 1) -> None:
            self.n += int(n or 0)

        def set_description(self, *_args: Any, **_kwargs: Any) -> None:
            return None

        def set_description_str(self, *_args: Any, **_kwargs: Any) -> None:
            return None

        def set_postfix(self, *_args: Any, **_kwargs: Any) -> None:
            return None

        def set_postfix_str(self, *_args: Any, **_kwargs: Any) -> None:
            return None

        def refresh(self, *_args: Any, **_kwargs: Any) -> None:
            return None

        def close(self) -> None:
            return None

        def __enter__(self) -> _FallbackTqdm:
            return self

        def __exit__(self, *_exc: Any) -> None:
            self.close()

    tqdm_base: type[Any] = base_tqdm if base_tqdm is not None else _FallbackTqdm

    class _CancelableTqdm(tqdm_base):  # type: ignore[misc,valid-type]
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            nonlocal bar_counter
            self._is_byte_bar = kwargs.get("unit") == "B"
            total = kwargs.get("total")
            initial = int(kwargs.get("initial", 0) or 0)
            self._bytes_downloaded = initial
            super().__init__(*args, **{**kwargs, "disable": True})
            with state_lock:
                bar_counter += 1
                self._bar_id = bar_counter
                if self._is_byte_bar:
                    if isinstance(total, (int, float)) and total > 0:
                        totals[self._bar_id] = int(total)
                    downloaded[self._bar_id] = initial

        def update(self, n: int | float | None = 1) -> Any:
            if cancel_event.is_set():
                raise DownloadCancelledError(f"Download cancelled for '{repo_id}'.")
            self._bytes_downloaded += int(n or 0)
            if self._is_byte_bar:
                with state_lock:
                    downloaded[self._bar_id] = self._bytes_downloaded
                    agg_downloaded = sum(downloaded.values())
                    agg_total = sum(totals.values()) if totals else None
                on_progress(agg_downloaded, agg_total)
            return super().update(n)

    result = snapshot_download(
        repo_id=repo_id,
        cache_dir=str(cache_dir),
        tqdm_class=_CancelableTqdm,
    )
    if cancel_event.is_set():
        raise DownloadCancelledError(f"Download cancelled for '{repo_id}'.")
    return str(result)
