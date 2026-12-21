from __future__ import annotations

import asyncio
import json
import os
import struct
import sys
from pathlib import Path

import pytest

from tranquility_inference.providers.apple_tts import (
    APPLE_DEFAULT_MODEL_ID,
    APPLE_DEFAULT_SAMPLE_RATE,
    AppleTTSProvider,
    _drain_stderr,
)

FAKE_HELPER_SCRIPT = """\
import json
import struct
import sys
import time


def write_frame(tag: int, payload: bytes) -> None:
    sys.stdout.buffer.write(struct.pack(">BI", tag, len(payload)))
    sys.stdout.buffer.write(payload)
    sys.stdout.buffer.flush()


cmd = sys.argv[1]
if cmd == "voices":
    voices = [
        {
            "id": "com.apple.voice.super-compact.nl-NL.Xander",
            "name": "Xander",
            "language": "nl-NL",
            "quality": "default",
            "gender": "male",
        },
        {
            "id": "com.apple.voice.super-compact.nl-BE.Ellen",
            "name": "Ellen",
            "language": "nl-BE",
            "quality": "default",
            "gender": "female",
        },
        {
            "id": "com.apple.voice.enhanced.en-US.Samantha",
            "name": "Samantha (Enhanced)",
            "language": "en-US",
            "quality": "enhanced",
            "gender": "female",
        },
    ]
    sys.stdout.write(json.dumps(voices))
    sys.stdout.flush()
    sys.exit(0)

if cmd == "synthesize":
    voice = ""
    if "--voice" in sys.argv:
        voice = sys.argv[sys.argv.index("--voice") + 1]
    text = sys.stdin.read()
    if "FAIL_LONG" in text:
        sys.stderr.write("x" * 9000 + "TAIL_MARKER\\n")
        sys.stderr.flush()
        sys.exit(7)
    if "FAIL" in text:
        sys.stderr.write("synthetic avspeech failure\\n")
        sys.stderr.flush()
        sys.exit(42)
    if "IGNORE_TERM" in text:
        import signal

        signal.signal(signal.SIGTERM, signal.SIG_IGN)
    meta = json.dumps(
        {"sample_rate": 22050, "channels": 1, "encoding": "f32le", "voice": voice}
    ).encode("utf-8")
    write_frame(0x01, meta)
    if "BLOCK" in text or "IGNORE_TERM" in text:
        write_frame(0x02, struct.pack("<4f", 0.25, -0.25, 0.5, -0.5))
        while True:
            time.sleep(10.0)
    else:
        marker = 0.75 if voice.endswith(".Xander") else 0.1
        pcm1 = struct.pack("<4f", marker, -marker, 0.2, -0.2)
        pcm2 = struct.pack("<4f", 0.3, -0.3, 0.4, -0.4)
        write_frame(0x02, pcm1)
        write_frame(0x02, pcm2)
    write_frame(0x04, b"")
    sys.exit(0)

sys.stderr.write(f"Unknown command: {cmd}\\n")
sys.exit(1)
"""


def _write_fake_helper(tmp_path: Path) -> list[str]:
    script = tmp_path / "fake_avspeech.py"
    script.write_text(FAKE_HELPER_SCRIPT, encoding="utf-8")
    return [sys.executable, str(script)]


@pytest.mark.asyncio
async def test_apple_tts_enumerates_voices_including_dutch_and_streams_22050_f32le(
    tmp_path: Path,
) -> None:
    provider = AppleTTSProvider(helper_command=_write_fake_helper(tmp_path), platform="darwin")
    await provider.refresh_voices()
    desc = provider.descriptor()

    assert desc.id == "apple-tts"
    assert desc.kind == "tts"
    assert desc.capabilities.native_speed is True
    assert desc.capabilities.streaming_output is True
    assert desc.capabilities.offline is True
    assert desc.supported_languages == ["en", "nl"]
    assert any(v.id.endswith(".Xander") and v.language == "nl-NL" for v in desc.voices)
    assert any(v.id.endswith(".Ellen") and v.language == "nl-BE" for v in desc.voices)

    await provider.load_model(APPLE_DEFAULT_MODEL_ID)
    assert provider.status().state == "ready"

    chunks = []
    async for chunk in provider.synthesize_stream(
        "Goedemorgen.",
        voice_id="com.apple.voice.super-compact.nl-NL.Xander",
        params={"speed": 1.1, "language": "nl"},
    ):
        chunks.append(chunk)

    assert len(chunks) == 2
    assert all(c.sample_rate == APPLE_DEFAULT_SAMPLE_RATE for c in chunks)
    assert struct.unpack("<4f", chunks[0].pcm_bytes) == pytest.approx(
        (0.75, -0.75, 0.2, -0.2), abs=1e-6
    )

    # Mismatched voice_id (English voice with language="nl") falls back to a Dutch voice
    fallback_chunks = []
    async for chunk in provider.synthesize_stream(
        "Hallo.",
        voice_id="com.apple.voice.enhanced.en-US.Samantha",
        params={"language": "nl"},
    ):
        fallback_chunks.append(chunk)
    assert struct.unpack("<4f", fallback_chunks[0].pcm_bytes)[0] == pytest.approx(0.75, abs=1e-6)

    # Unsupported language rejected at provider boundary
    with pytest.raises(ValueError, match="Unsupported language"):
        async for _ in provider.synthesize_stream("Bonjour.", params={"language": "fr"}):
            pass

    await provider.unload()
    assert provider.status().state == "unloaded"


@pytest.mark.asyncio
async def test_apple_tts_cancellation_terminates_blocked_subprocess(tmp_path: Path) -> None:
    provider = AppleTTSProvider(helper_command=_write_fake_helper(tmp_path), platform="darwin")
    await provider.load_model(APPLE_DEFAULT_MODEL_ID)

    received = 0
    async for _chunk in provider.synthesize_stream(
        "BLOCK until terminated by cancel.",
        voice_id="com.apple.voice.enhanced.en-US.Samantha",
    ):
        received += 1
        if received == 1:
            await provider.cancel()

    assert received == 1
    assert not provider._active_procs


@pytest.mark.asyncio
async def test_apple_tts_surfaces_nonzero_exit_and_stderr(tmp_path: Path) -> None:
    provider = AppleTTSProvider(helper_command=_write_fake_helper(tmp_path), platform="darwin")
    await provider.load_model(APPLE_DEFAULT_MODEL_ID)

    with pytest.raises(RuntimeError, match="code 42: synthetic avspeech failure"):
        async for _ in provider.synthesize_stream("FAIL immediately."):
            pass


def test_apple_tts_reports_incompatible_on_non_macos() -> None:
    provider = AppleTTSProvider(helper_command=None, platform="linux")
    desc = provider.descriptor()
    assert desc.models[0].hardware.compatible is False
    assert "macOS" in (desc.models[0].hardware.reason or "")


def _write_executable_helper(path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"#!{sys.executable}\n" + FAKE_HELPER_SCRIPT, encoding="utf-8")
    path.chmod(0o755)
    return path


def _install_fake_swiftc(tmp_path: Path) -> Path:
    bin_dir = tmp_path / "swift-bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    swiftc = bin_dir / "swiftc"
    swiftc.write_text(
        f"#!{sys.executable}\n"
        "import pathlib, sys\n"
        f"HELPER = {FAKE_HELPER_SCRIPT!r}\n"
        "args = sys.argv[1:]\n"
        "source = pathlib.Path(args[1])\n"
        "output = pathlib.Path(args[args.index('-o') + 1])\n"
        "if 'fail' in source.name:\n"
        "    output.write_text('broken')\n"
        "    sys.stderr.write('syntax error\\n')\n"
        "    sys.exit(2)\n"
        "output.write_text(f'#!{sys.executable}\\n' + HELPER)\n"
        "output.chmod(0o755)\n",
        encoding="utf-8",
    )
    swiftc.chmod(0o755)
    return bin_dir


@pytest.mark.asyncio
async def test_apple_tts_rejects_unknown_model_and_unloaded_synthesis(
    tmp_path: Path,
) -> None:
    provider = AppleTTSProvider(helper_command=_write_fake_helper(tmp_path), platform="darwin")

    with pytest.raises(ValueError, match="Unknown model 'other' for provider 'apple-tts'"):
        await provider.load_model("other")
    assert provider.status().state == "error"

    with pytest.raises(RuntimeError, match="AppleTTSProvider has no loaded model"):
        async for _ in provider.synthesize_stream("Not ready."):
            pass


@pytest.mark.asyncio
async def test_apple_tts_rejects_loading_on_non_macos_and_missing_helper(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    linux = AppleTTSProvider(helper_command=None, platform="linux")
    assert await linux.refresh_voices() == []
    with pytest.raises(RuntimeError, match="macOS"):
        await linux.load_model(APPLE_DEFAULT_MODEL_ID)
    assert linux.status().state == "error"

    monkeypatch.delenv("TRANQUILITY_AVSPEECH_BIN", raising=False)
    unavailable = AppleTTSProvider(
        platform="darwin",
        binary_path=tmp_path / "bin" / "tranquility-avspeech",
        swift_source_path=tmp_path / "missing.swift",
    )
    desc = unavailable.descriptor()
    assert desc.models[0].hardware.compatible is False
    assert "Swift helper 'tranquility-avspeech' is not compiled" in (
        desc.models[0].hardware.reason or ""
    )
    assert await unavailable.refresh_voices() == []
    with pytest.raises(RuntimeError, match="Swift helper 'tranquility-avspeech' is not compiled"):
        await unavailable.refresh_voices(compile_if_missing=True)
    with pytest.raises(RuntimeError, match="Swift helper 'tranquility-avspeech' is not compiled"):
        await unavailable.load_model(APPLE_DEFAULT_MODEL_ID)
    assert unavailable.status().state == "error"


@pytest.mark.asyncio
async def test_apple_tts_resolves_helper_from_path_or_env_and_compiles_when_needed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("TRANQUILITY_AVSPEECH_BIN", raising=False)
    helper = _write_executable_helper(tmp_path / "tranquility-avspeech")
    monkeypatch.delenv("PATH", raising=False)
    monkeypatch.setenv("PATH", "/nonexistent")
    from_path = AppleTTSProvider(
        platform="darwin",
        binary_path=helper,
        swift_source_path=tmp_path / "missing.swift",
    )
    assert from_path.descriptor().models[0].installed is True
    voices = await from_path.refresh_voices()
    assert [voice.language for voice in voices] == ["nl-NL", "nl-BE", "en-US"]

    monkeypatch.setenv("TRANQUILITY_AVSPEECH_BIN", str(tmp_path / "missing-helper"))
    missing_env = AppleTTSProvider(
        platform="darwin",
        binary_path=helper,
        swift_source_path=tmp_path / "missing.swift",
    )
    assert missing_env.descriptor().models[0].installed is False
    assert missing_env.descriptor().models[0].hardware.compatible is False

    monkeypatch.setenv("TRANQUILITY_AVSPEECH_BIN", str(helper))
    from_env = AppleTTSProvider(
        platform="darwin",
        binary_path=tmp_path / "missing-binary",
        swift_source_path=tmp_path / "missing.swift",
    )
    assert from_env.descriptor().models[0].installed is True
    assert (await from_env.refresh_voices())[0].language == "nl-NL"

    monkeypatch.delenv("TRANQUILITY_AVSPEECH_BIN", raising=False)
    source = tmp_path / "tranquility-avspeech.swift"
    source.write_text("// fake swift source", encoding="utf-8")
    bin_dir = _install_fake_swiftc(tmp_path)
    monkeypatch.setenv("PATH", f"{bin_dir}:{os.environ.get('PATH', '')}")
    compiled = AppleTTSProvider(
        platform="darwin",
        binary_path=tmp_path / "build" / "tranquility-avspeech",
        swift_source_path=source,
    )
    assert compiled.descriptor().models[0].hardware.compatible is True
    assert compiled.descriptor().models[0].installed is False
    await compiled.load_model(APPLE_DEFAULT_MODEL_ID)
    assert compiled.status().state == "ready"
    assert compiled.descriptor().models[0].installed is True
    assert compiled.descriptor().supported_languages == ["en", "nl"]


@pytest.mark.asyncio
async def test_apple_tts_surfaces_helper_compile_failure_and_cleans_temp_binary(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("TRANQUILITY_AVSPEECH_BIN", raising=False)
    source = tmp_path / "fail.swift"
    source.write_text("// invalid swift", encoding="utf-8")
    bin_dir = _install_fake_swiftc(tmp_path)
    monkeypatch.setenv("PATH", f"{bin_dir}:{os.environ.get('PATH', '')}")
    binary = tmp_path / "build" / "tranquility-avspeech"
    provider = AppleTTSProvider(
        platform="darwin",
        binary_path=binary,
        swift_source_path=source,
    )

    with pytest.raises(RuntimeError, match="Failed to compile tranquility-avspeech: syntax error"):
        await provider.refresh_voices(compile_if_missing=True)
    assert not binary.with_suffix(".tmp").exists()
    assert not binary.exists()

    with pytest.raises(RuntimeError, match="Failed to compile tranquility-avspeech: syntax error"):
        await provider.load_model(APPLE_DEFAULT_MODEL_ID)
    assert provider.status().state == "error"


@pytest.mark.asyncio
async def test_apple_tts_ignores_malformed_voice_payloads_and_normalizes_genders(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    raw_file = tmp_path / "voices.raw"
    helper = tmp_path / "voices_helper.py"
    helper.write_text(
        "import os, pathlib, sys\n"
        "sys.stdout.buffer.write(pathlib.Path(os.environ['VOICES_RAW_FILE']).read_bytes())\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("VOICES_RAW_FILE", str(raw_file))
    provider = AppleTTSProvider(
        helper_command=[sys.executable, str(helper)],
        platform="darwin",
    )

    for payload in (b"\xff\xfe", b"not json", b'{"voices": []}'):
        raw_file.write_bytes(payload)
        assert await provider.refresh_voices() == []

    raw_file.write_bytes(
        json.dumps(
            [
                1,
                {"id": 2},
                {"id": "robot-voice", "name": "Robot", "language": "nl-NL", "gender": "robot"},
                {"id": "male-voice", "name": "Male", "language": "en-US", "gender": "male"},
            ]
        ).encode("utf-8")
    )
    voices = await provider.refresh_voices()
    assert [(voice.id, voice.gender) for voice in voices] == [
        ("robot-voice", None),
        ("male-voice", "male"),
    ]


@pytest.mark.asyncio
async def test_apple_tts_cancellation_kills_helper_that_ignores_sigterm(tmp_path: Path) -> None:
    provider = AppleTTSProvider(helper_command=_write_fake_helper(tmp_path), platform="darwin")
    await provider.load_model(APPLE_DEFAULT_MODEL_ID)

    received = 0
    async for _chunk in provider.synthesize_stream("IGNORE_TERM until cancelled."):
        received += 1
        if received == 1:
            await provider.cancel()

    assert received == 1
    assert not provider._active_procs


@pytest.mark.asyncio
async def test_apple_tts_refresh_voices_cancellation_terminates_slow_helper(tmp_path: Path) -> None:
    ready = tmp_path / "ready"
    helper = tmp_path / "slow_voices.py"
    helper.write_text(
        f"import pathlib, time\npathlib.Path({str(ready)!r}).write_text('ready')\ntime.sleep(30)\n",
        encoding="utf-8",
    )
    provider = AppleTTSProvider(
        helper_command=[sys.executable, str(helper)],
        platform="darwin",
    )
    task = asyncio.create_task(provider.refresh_voices())
    for _ in range(200):
        if ready.exists():
            break
        await asyncio.sleep(0.01)
    assert ready.exists()
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task


@pytest.mark.asyncio
async def test_apple_tts_truncates_long_stderr_and_drain_handles_absent_stream(
    tmp_path: Path,
) -> None:
    assert await _drain_stderr(None) == b""
    provider = AppleTTSProvider(helper_command=_write_fake_helper(tmp_path), platform="darwin")
    await provider.load_model(APPLE_DEFAULT_MODEL_ID)

    with pytest.raises(RuntimeError) as exc_info:
        async for _ in provider.synthesize_stream("FAIL_LONG message."):
            pass
    message = str(exc_info.value)
    assert "code 7:" in message
    assert message.endswith("TAIL_MARKER")
    stderr_text = message.split(": ", 1)[1]
    assert len(stderr_text.encode("utf-8")) <= 8192
