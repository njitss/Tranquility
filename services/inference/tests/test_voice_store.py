from __future__ import annotations

import json
import wave
from pathlib import Path

import pytest

from tranquility_inference.core.voice_store import VoiceStore


def _write_wav(path: Path, *, num_frames: int = 2400) -> None:
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(24000)
        wav.writeframes(b"\x00\x00" * num_frames)


def _create_voice_bundle(
    root: Path,
    voice_id: str,
    *,
    name: str = "Warm Narrator",
    language: str = "en",
    source: str = "designed",
    ref_text: str | None = "Hello world.",
    write_wav: bool = True,
) -> Path:
    voice_dir = root / voice_id
    voice_dir.mkdir(parents=True, exist_ok=True)
    payload: dict[str, object] = {
        "id": voice_id,
        "name": name,
        "language": language,
        "source": source,
        "orbPalette": "sage",
        "orbSeed": 3.5,
        "durationSec": 4.2,
        "createdAt": "2026-12-17T00:00:00Z",
        "updatedAt": "2026-12-17T00:00:00Z",
    }
    if ref_text is not None:
        payload["refText"] = ref_text
    (voice_dir / "voice.json").write_text(json.dumps(payload), encoding="utf-8")
    if write_wav:
        _write_wav(voice_dir / "reference.wav")
    return voice_dir


def test_voice_store_loads_refreshes_and_validates_bundles(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Unset or missing dir yields empty store cleanly.
    monkeypatch.delenv("TRANQUILITY_VOICES_DIR", raising=False)
    store = VoiceStore()
    assert store.list_voices() == []
    assert store.get_voice("missing") is None

    monkeypatch.setenv("TRANQUILITY_VOICES_DIR", str(tmp_path / "missing"))
    assert store.list_voices() == []

    voices_dir = tmp_path / "voices"
    voices_dir.mkdir()
    monkeypatch.setenv("TRANQUILITY_VOICES_DIR", str(voices_dir))

    # Designed voice with refText and cloned voice without refText (or blank refText -> None).
    _create_voice_bundle(
        voices_dir,
        "voice-a",
        name="Calm Reader",
        language="en",
        source="designed",
        ref_text="  In a hole in the ground.  ",
    )
    _create_voice_bundle(
        voices_dir,
        "voice-b",
        name="Fireside",
        language="de",
        source="cloned",
        ref_text="   ",
    )
    # Invalid / incomplete bundles must be ignored without failing valid ones.
    _create_voice_bundle(voices_dir, "missing-wav", write_wav=False)
    bad_json_dir = voices_dir / "bad-json"
    bad_json_dir.mkdir()
    (bad_json_dir / "voice.json").write_text("{not json", encoding="utf-8")
    _write_wav(bad_json_dir / "reference.wav")

    voices = store.list_voices()
    assert [v.id for v in voices] == ["voice-a", "voice-b"]
    assert voices[0].name == "Calm Reader"
    assert voices[0].ref_text == "In a hole in the ground."
    assert voices[0].reference_wav_path == voices_dir / "voice-a" / "reference.wav"
    assert voices[1].ref_text is None

    # Edits, additions, and deletions are reflected dynamically.
    _create_voice_bundle(
        voices_dir,
        "voice-a",
        name="Calm Reader v2",
        language="en",
        source="designed",
        ref_text=None,
    )
    _create_voice_bundle(
        voices_dir,
        "voice-c",
        name="Studio Voice",
        language="fr",
        source="cloned",
        ref_text="Bonjour.",
    )
    (voices_dir / "voice-b" / "reference.wav").unlink()

    refreshed = store.list_voices()
    assert [v.id for v in refreshed] == ["voice-a", "voice-c"]
    assert refreshed[0].name == "Calm Reader v2"
    assert refreshed[0].ref_text is None
    assert store.get_voice("voice-c") is not None
    assert store.get_voice("../escape") is None
    assert store.get_voice("bad\x00id") is None
    assert store.get_voice(".") is None


def test_voice_store_tolerates_provenance_and_playback_engine_metadata(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    voices_dir = tmp_path / "voices"
    voices_dir.mkdir()
    monkeypatch.setenv("TRANQUILITY_VOICES_DIR", str(voices_dir))
    store = VoiceStore()

    designed_dir = _create_voice_bundle(voices_dir, "designed-rich", source="designed")
    designed_payload = json.loads((designed_dir / "voice.json").read_text(encoding="utf-8"))
    designed_payload["createdWith"] = {
        "providerId": "qwen3-tts-voice-design",
        "modelId": "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
    }
    designed_payload["playbackEngine"] = "qwen3-tts-base"
    (designed_dir / "voice.json").write_text(json.dumps(designed_payload), encoding="utf-8")

    cloned_dir = _create_voice_bundle(
        voices_dir, "cloned-rich", name="Cloned Voice", source="cloned", ref_text=None
    )
    cloned_payload = json.loads((cloned_dir / "voice.json").read_text(encoding="utf-8"))
    cloned_payload["createdWith"] = None
    cloned_payload["playbackEngine"] = "qwen3-tts-base"
    (cloned_dir / "voice.json").write_text(json.dumps(cloned_payload), encoding="utf-8")

    voices = store.list_voices()
    assert [voice.id for voice in voices] == ["cloned-rich", "designed-rich"]
    designed = store.get_voice("designed-rich")
    assert designed is not None
    assert designed.to_descriptor().name == "Warm Narrator"
    cloned = store.get_voice("cloned-rich")
    assert cloned is not None
    assert cloned.reference_wav_path == cloned_dir / "reference.wav"


def test_voice_store_rejects_corrupt_wav_zero_frame_wav_and_symlink_escapes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    voices_dir = tmp_path / "voices"
    voices_dir.mkdir()
    outside_dir = tmp_path / "outside"
    outside_dir.mkdir()
    monkeypatch.setenv("TRANQUILITY_VOICES_DIR", str(voices_dir))
    store = VoiceStore()

    # 1. Corrupt WAV bytes.
    corrupt_dir = _create_voice_bundle(voices_dir, "corrupt-wav", write_wav=False)
    (corrupt_dir / "reference.wav").write_bytes(b"not a valid riff wav")
    assert store.get_voice("corrupt-wav") is None

    # 2. Zero-frame WAV header.
    zero_dir = _create_voice_bundle(voices_dir, "zero-frame-wav", write_wav=False)
    _write_wav(zero_dir / "reference.wav", num_frames=0)
    assert store.get_voice("zero-frame-wav") is None

    # 3. Symlinked voice directory pointing outside voices_dir.
    outside_bundle = _create_voice_bundle(outside_dir, "outside-voice")
    (voices_dir / "outside-voice").symlink_to(outside_bundle, target_is_directory=True)
    assert store.get_voice("outside-voice") is None

    # 4. Symlinked reference.wav / voice.json pointing outside the voice directory.
    outside_wav = outside_dir / "secret.wav"
    _write_wav(outside_wav)
    escaped_wav_dir = _create_voice_bundle(voices_dir, "escaped-wav", write_wav=False)
    (escaped_wav_dir / "reference.wav").symlink_to(outside_wav)
    assert store.get_voice("escaped-wav") is None

    outside_json = outside_dir / "secret.json"
    outside_json.write_text(
        json.dumps({"id": "escaped-json", "name": "Secret", "language": "en"}),
        encoding="utf-8",
    )
    escaped_json_dir = voices_dir / "escaped-json"
    escaped_json_dir.mkdir()
    (escaped_json_dir / "voice.json").symlink_to(outside_json)
    _write_wav(escaped_json_dir / "reference.wav")
    assert store.get_voice("escaped-json") is None

    assert store.list_voices() == []
