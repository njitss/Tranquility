"""Local Custom Voice bundle loader reading TRANQUILITY_VOICES_DIR."""

from __future__ import annotations

import json
import os
import wave
from dataclasses import dataclass
from pathlib import Path

from tranquility_inference.schemas import VoiceDescriptor


def resolve_voices_dir() -> Path | None:
    """Return the configured Custom Voices directory, or None if unset."""
    raw = os.environ.get("TRANQUILITY_VOICES_DIR", "").strip()
    return Path(raw) if raw else None


def _is_safe_voice_id(voice_id: str) -> bool:
    return (
        bool(voice_id)
        and voice_id != "."
        and "\x00" not in voice_id
        and "/" not in voice_id
        and "\\" not in voice_id
        and ".." not in voice_id
    )


@dataclass(frozen=True)
class CustomVoiceRecord:
    """Validated Custom Voice bundle loaded from <voices_dir>/<id>/."""

    id: str
    name: str
    language: str
    reference_wav_path: Path
    ref_text: str | None = None
    source: str = "cloned"
    description: str | None = None

    def to_descriptor(self) -> VoiceDescriptor:
        return VoiceDescriptor(id=self.id, name=self.name, language=self.language, gender=None)


def _load_voice_dir(root: Path, entry_dir: Path) -> CustomVoiceRecord | None:
    try:
        if not entry_dir.is_dir():
            return None
        resolved_dir = entry_dir.resolve()
        if resolved_dir.parent != root:
            return None
        meta_path = resolved_dir / "voice.json"
        wav_path = resolved_dir / "reference.wav"
        if not meta_path.is_file() or not wav_path.is_file():
            return None
        if meta_path.resolve().parent != resolved_dir or wav_path.resolve().parent != resolved_dir:
            return None
    except (OSError, ValueError):
        return None

    try:
        if wav_path.stat().st_size <= 0:
            return None
        with wave.open(str(wav_path), "rb") as wav:
            if wav.getnchannels() < 1 or wav.getframerate() <= 0 or wav.getnframes() <= 0:
                return None
        payload = json.loads(meta_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError, wave.Error, EOFError):
        return None

    if not isinstance(payload, dict):
        return None

    voice_id = payload.get("id")
    name = payload.get("name")
    language = payload.get("language")
    if not (
        isinstance(voice_id, str)
        and isinstance(name, str)
        and isinstance(language, str)
        and _is_safe_voice_id(voice_id)
        and voice_id == entry_dir.name
        and name.strip()
        and language.strip()
    ):
        return None

    raw_ref_text = payload.get("refText")
    ref_text = (
        raw_ref_text.strip() if isinstance(raw_ref_text, str) and raw_ref_text.strip() else None
    )
    raw_source = payload.get("source")
    source = raw_source if isinstance(raw_source, str) and raw_source else "cloned"
    raw_desc = payload.get("description")
    description = raw_desc.strip() if isinstance(raw_desc, str) and raw_desc.strip() else None

    return CustomVoiceRecord(
        id=voice_id,
        name=name.strip(),
        language=language.strip(),
        reference_wav_path=wav_path,
        ref_text=ref_text,
        source=source,
        description=description,
    )


class VoiceStore:
    """Dynamically reads Custom Voice bundles from TRANQUILITY_VOICES_DIR."""

    def __init__(self, voices_dir: Path | None = None) -> None:
        self._explicit_dir = voices_dir

    def _root_dir(self) -> Path | None:
        root = self._explicit_dir if self._explicit_dir is not None else resolve_voices_dir()
        if root is None or not root.is_dir():
            return None
        try:
            return root.resolve()
        except OSError:
            return None

    def list_voices(self) -> list[CustomVoiceRecord]:
        root = self._root_dir()
        if root is None:
            return []
        records: list[CustomVoiceRecord] = []
        try:
            entries = sorted(root.iterdir(), key=lambda p: p.name)
        except OSError:
            return []
        for entry in entries:
            record = _load_voice_dir(root, entry)
            if record is not None:
                records.append(record)
        return records

    def get_voice(self, voice_id: str) -> CustomVoiceRecord | None:
        if not _is_safe_voice_id(voice_id):
            return None
        root = self._root_dir()
        if root is None:
            return None
        return _load_voice_dir(root, root / voice_id)
