from __future__ import annotations

import asyncio
import struct
import sys
from pathlib import Path

import pytest

from tranquility_inference.providers.apple_tts import (
    APPLE_DEFAULT_MODEL_ID,
    APPLE_DEFAULT_SAMPLE_RATE,
    AppleTTSProvider,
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
    text = sys.stdin.read()
    meta = json.dumps(
        {"sample_rate": 22050, "channels": 1, "encoding": "f32le"}
    ).encode("utf-8")
    write_frame(0x01, meta)
    if "SLOW" in text:
        for _ in range(50):
            pcm = struct.pack("<4f", 0.25, -0.25, 0.5, -0.5)
            write_frame(0x02, pcm)
            time.sleep(0.05)
    else:
        pcm1 = struct.pack("<4f", 0.1, -0.1, 0.2, -0.2)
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
        (0.1, -0.1, 0.2, -0.2), abs=1e-6
    )

    # Unsupported language rejected at provider boundary
    with pytest.raises(ValueError, match="Unsupported language"):
        async for _ in provider.synthesize_stream("Bonjour.", params={"language": "fr"}):
            pass

    await provider.unload()
    assert provider.status().state == "unloaded"


@pytest.mark.asyncio
async def test_apple_tts_cancellation_terminates_subprocess_immediately(tmp_path: Path) -> None:
    provider = AppleTTSProvider(helper_command=_write_fake_helper(tmp_path), platform="darwin")
    await provider.load_model(APPLE_DEFAULT_MODEL_ID)

    received = 0
    started = asyncio.get_running_loop().time()
    async for _chunk in provider.synthesize_stream(
        "SLOW utterance that should be cancelled immediately.",
        voice_id="com.apple.voice.enhanced.en-US.Samantha",
    ):
        received += 1
        if received == 1:
            await provider.cancel()
    elapsed = asyncio.get_running_loop().time() - started

    assert received == 1
    assert elapsed < 1.0


def test_apple_tts_reports_incompatible_on_non_macos() -> None:
    provider = AppleTTSProvider(helper_command=None, platform="linux")
    desc = provider.descriptor()
    assert desc.models[0].hardware.compatible is False
    assert "macOS" in (desc.models[0].hardware.reason or "")
