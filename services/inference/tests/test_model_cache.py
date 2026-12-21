from __future__ import annotations

import sys
import threading
import types
from pathlib import Path
from typing import Any

import pytest

from tranquility_inference.core.model_cache import (
    DownloadCancelledError,
    default_snapshot_download,
    delete_hf_model_cache,
    hf_model_cache_size_bytes,
    is_hf_model_cached,
)


def test_cache_lookup_rejects_invalid_repo_ids_and_deletes_only_existing_cache(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("TRANQUILITY_MODELS_DIR", str(tmp_path))

    assert is_hf_model_cached("../escape") is False
    assert delete_hf_model_cache("org/not-downloaded") == (False, 0)

    repo_dir = tmp_path / "models--org--model"
    snapshots = repo_dir / "snapshots" / "rev1"
    snapshots.mkdir(parents=True)
    (snapshots / "weights.bin").write_bytes(b"12345678")
    assert is_hf_model_cached("org/model") is True
    assert hf_model_cache_size_bytes("org/model") == 8

    deleted, freed = delete_hf_model_cache("org/model")
    assert deleted is True
    assert freed == 8
    assert not repo_dir.exists()


def test_cache_size_skips_files_whose_stat_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("TRANQUILITY_MODELS_DIR", str(tmp_path))
    repo_dir = tmp_path / "models--org--model"
    blobs = repo_dir / "blobs"
    snapshots = repo_dir / "snapshots" / "rev1"
    blobs.mkdir(parents=True)
    snapshots.mkdir(parents=True)
    (blobs / "good.bin").write_bytes(b"1234")
    (blobs / "unreadable.bin").write_bytes(b"x" * 100)
    (snapshots / "weights.bin").write_text("ok", encoding="utf-8")

    original_stat = Path.stat

    def flaky_stat(self: Path, *args: Any, **kwargs: Any) -> Any:
        if self.name == "unreadable.bin" and kwargs.get("follow_symlinks", True):
            raise OSError("permission denied")
        return original_stat(self, *args, **kwargs)

    monkeypatch.setattr(Path, "stat", flaky_stat)

    assert hf_model_cache_size_bytes("org/model") == 6


def test_default_snapshot_download_rejects_already_cancelled_and_cancel_after_return(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    cancel_event = threading.Event()
    cancel_event.set()
    with pytest.raises(DownloadCancelledError, match="Download cancelled"):
        default_snapshot_download(
            "org/model",
            tmp_path,
            lambda _downloaded, _total: None,
            cancel_event,
        )

    cancel_event.clear()

    def snapshot_download(*, repo_id: str, cache_dir: str, tqdm_class: type[Any]) -> str:
        assert tqdm_class is not None
        cancel_event.set()
        return str(Path(cache_dir) / repo_id)

    fake_hub = types.ModuleType("huggingface_hub")
    fake_hub.snapshot_download = snapshot_download  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "huggingface_hub", fake_hub)
    with pytest.raises(DownloadCancelledError, match="Download cancelled"):
        default_snapshot_download(
            "org/model",
            tmp_path,
            lambda _downloaded, _total: None,
            cancel_event,
        )


def test_default_snapshot_download_falls_back_to_builtin_progress_bar_without_tqdm(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    progress_calls: list[tuple[int, int | None]] = []

    def snapshot_download(*, repo_id: str, cache_dir: str, tqdm_class: type[Any]) -> str:
        lock = tqdm_class.get_lock()
        assert isinstance(lock, type(threading.RLock()))
        replacement = threading.RLock()
        tqdm_class.set_lock(replacement)
        assert tqdm_class.get_lock() is replacement

        with tqdm_class(total=2, unit="it") as file_bar:
            file_bar.set_description("Fetching")
            file_bar.set_description_str("Fetching files")
            file_bar.set_postfix(rate="1MB/s")
            file_bar.set_postfix_str("1MB/s")
            file_bar.refresh()
            file_bar.update(1)

        with tqdm_class(total=1000, unit="B", initial=100) as byte_bar:
            assert byte_bar.n == 100
            byte_bar.update(None)
            byte_bar.update(250)
        return str(Path(cache_dir) / repo_id)

    fake_hub = types.ModuleType("huggingface_hub")
    fake_hub.snapshot_download = snapshot_download  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "huggingface_hub", fake_hub)
    monkeypatch.setitem(sys.modules, "huggingface_hub.utils", None)
    monkeypatch.setitem(sys.modules, "tqdm", None)
    monkeypatch.setitem(sys.modules, "tqdm.auto", None)

    cancel_event = threading.Event()
    result = default_snapshot_download(
        "org/model",
        tmp_path,
        lambda downloaded, total: progress_calls.append((downloaded, total)),
        cancel_event,
    )
    assert result.endswith("org/model")
    assert progress_calls == [(100, 1000), (350, 1000)]
