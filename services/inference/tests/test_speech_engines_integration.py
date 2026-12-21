from __future__ import annotations

import json
import sys
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from tranquility_inference.app import create_app, create_default_registry
from tranquility_inference.config import WorkerConfig
from tranquility_inference.core.registry import ProviderRegistry
from tranquility_inference.providers.apple_tts import (
    APPLE_DEFAULT_MODEL_ID,
    APPLE_DEFAULT_SAMPLE_RATE,
    AppleTTSProvider,
)
from tranquility_inference.providers.kokoro_tts import (
    KOKORO_DEFAULT_MODEL_ID,
    KOKORO_SAMPLE_RATE,
    KokoroTTSProvider,
)
from tranquility_inference.providers.mock_stt import MockSTTProvider
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.providers.qwen3_tts import (
    QWEN3_MODEL_1_7B,
    QWEN3_SAMPLE_RATE,
    Qwen3TTSProvider,
)
from tranquility_inference.providers.qwen3_tts_base import (
    QWEN3_BASE_MODEL_1_7B,
    Qwen3TTSBaseProvider,
)

FAKE_AVSPEECH_SCRIPT = """\
import json, struct, sys

def frame(tag, payload):
    sys.stdout.buffer.write(struct.pack(">BI", tag, len(payload)) + payload)
    sys.stdout.buffer.flush()

if sys.argv[1] == "voices":
    sys.stdout.write(json.dumps([
        {
            "id": "com.apple.voice.super-compact.nl-NL.Xander",
            "name": "Xander",
            "language": "nl-NL",
            "quality": "default",
            "gender": "male",
        },
        {
            "id": "com.apple.voice.enhanced.en-US.Samantha",
            "name": "Samantha (Enhanced)",
            "language": "en-US",
            "quality": "enhanced",
            "gender": "female",
        },
    ]))
    sys.stdout.flush()
    sys.exit(0)

if sys.argv[1] == "synthesize":
    _ = sys.stdin.read()
    frame(0x01, json.dumps({"sample_rate": 22050, "channels": 1, "encoding": "f32le"}).encode())
    frame(0x02, struct.pack("<8f", 0.1, -0.1, 0.2, -0.2, 0.3, -0.3, 0.4, -0.4))
    frame(0x04, b"")
    sys.exit(0)
"""


@dataclass
class _FakeResult:
    audio: list[float]
    sample_rate: int
    is_final_chunk: bool = True


class _FakeMLXModel:
    def __init__(self, sample_rate: int = 24000) -> None:
        self._sample_rate = sample_rate

    def generate(self, **_kwargs: Any) -> Any:
        yield _FakeResult(audio=[0.1, -0.1, 0.2, -0.2], sample_rate=self._sample_rate)

    def generate_custom_voice(self, **_kwargs: Any) -> Any:
        yield _FakeResult(audio=[0.2, -0.2, 0.3, -0.3], sample_rate=self._sample_rate)


def _seed_custom_voice(tmp_path: Path, voice_id: str = "custom-narrator") -> Path:
    voices_dir = tmp_path / "voices"
    voice_dir = voices_dir / voice_id
    voice_dir.mkdir(parents=True, exist_ok=True)
    (voice_dir / "voice.json").write_text(
        json.dumps(
            {
                "id": voice_id,
                "name": "Custom Narrator",
                "language": "en",
                "source": "designed",
                "refText": "Preview sentence.",
            }
        ),
        encoding="utf-8",
    )
    with wave.open(str(voice_dir / "reference.wav"), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(24000)
        wav.writeframes(b"\x00\x00" * 2400)
    return voices_dir


def _build_test_registry(tmp_path: Path) -> ProviderRegistry:
    helper = tmp_path / "fake_avspeech.py"
    helper.write_text(FAKE_AVSPEECH_SCRIPT, encoding="utf-8")

    registry = ProviderRegistry()
    registry.register_stt(MockSTTProvider())
    registry.register_tts(
        KokoroTTSProvider(
            model_loader=lambda _mid: _FakeMLXModel(KOKORO_SAMPLE_RATE),
            runtime_probe=lambda: (True, None),
            cache_probe=lambda _mid: True,
        )
    )
    registry.register_tts(
        Qwen3TTSProvider(
            model_loader=lambda _mid: _FakeMLXModel(QWEN3_SAMPLE_RATE),
            runtime_probe=lambda: (True, None),
            cache_probe=lambda _mid: True,
        )
    )
    registry.register_tts(
        Qwen3TTSBaseProvider(
            model_loader=lambda _mid: _FakeMLXModel(QWEN3_SAMPLE_RATE),
            runtime_probe=lambda: (True, None),
            cache_probe=lambda _mid: True,
        )
    )
    registry.register_tts(
        AppleTTSProvider(
            helper_command=[sys.executable, str(helper)],
            platform="darwin",
        )
    )
    registry.register_tts(MockTTSProvider())
    return registry


def test_default_registry_registers_kokoro_first_in_live_mode_and_mock_in_mock_mode(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    live_cfg = WorkerConfig(host="127.0.0.1", port=8765, auth_token="live-token", mock_mode=False)
    live_registry = create_default_registry(live_cfg)
    assert [p.id for p in live_registry.list_tts()] == [
        "kokoro-tts",
        "qwen3-tts",
        "qwen3-tts-base",
        "apple-tts",
    ]
    assert live_registry.list_stt() == []

    mock_cfg = WorkerConfig(host="127.0.0.1", port=8765, auth_token="mock-token", mock_mode=True)
    mock_registry = create_default_registry(mock_cfg)
    assert [p.id for p in mock_registry.list_tts()] == ["mock-tts"]
    assert [p.id for p in mock_registry.list_stt()] == ["mock-stt"]

    monkeypatch.delenv("TRANQUILITY_MOCK_MODE", raising=False)
    monkeypatch.setenv("TRANQUILITY_INFERENCE_MOCK", "1")
    monkeypatch.setenv("TRANQUILITY_WORKER_TOKEN", "env-token")
    env_cfg = WorkerConfig.from_env()
    assert env_cfg.mock_mode is True


@pytest.mark.asyncio
async def test_fastapi_provider_discovery_and_language_validation_across_all_three_engines(
    tmp_path: Path,
) -> None:
    token = "engines-token"
    cfg = WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=False)
    app = create_app(cfg, registry=_build_test_registry(tmp_path))
    headers = {"Authorization": f"Bearer {token}"}

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            providers_res = await client.get("/v1/providers", headers=headers)
            assert providers_res.status_code == 200
            tts_providers = {p["id"]: p for p in providers_res.json()["tts"]}
            assert list(tts_providers.keys())[:4] == [
                "kokoro-tts",
                "qwen3-tts",
                "qwen3-tts-base",
                "apple-tts",
            ]
            assert tts_providers["qwen3-tts-base"]["capabilities"]["voice_cloning"] is True
            assert tts_providers["qwen3-tts-base"]["capabilities"]["native_pitch"] is False
            assert tts_providers["qwen3-tts-base"]["capabilities"]["expressiveness"] is True
            assert len(tts_providers["kokoro-tts"]["voices"]) == 54
            assert tts_providers["kokoro-tts"]["capabilities"]["native_speed"] is True
            assert tts_providers["kokoro-tts"]["capabilities"]["native_pitch"] is False
            assert tts_providers["kokoro-tts"]["capabilities"]["expressiveness"] is False
            assert len(tts_providers["qwen3-tts"]["voices"]) == 9
            assert tts_providers["qwen3-tts"]["capabilities"]["native_speed"] is False
            assert tts_providers["qwen3-tts"]["capabilities"]["native_pitch"] is False
            assert tts_providers["qwen3-tts"]["capabilities"]["expressiveness"] is True
            assert tts_providers["apple-tts"]["capabilities"]["native_speed"] is True
            assert tts_providers["apple-tts"]["capabilities"]["native_pitch"] is True
            assert tts_providers["apple-tts"]["capabilities"]["expressiveness"] is False
            assert tts_providers["mock-tts"]["capabilities"]["native_pitch"] is True
            assert tts_providers["mock-tts"]["capabilities"]["expressiveness"] is True
            assert "nl" in tts_providers["apple-tts"]["supported_languages"]

            # 1. Kokoro rejects Dutch ('nl') with 422 unsupported_language -> apple-tts
            res = await client.post(
                "/v1/models/load",
                headers=headers,
                json={
                    "kind": "tts",
                    "provider_id": "kokoro-tts",
                    "model_id": KOKORO_DEFAULT_MODEL_ID,
                },
            )
            assert res.status_code == 200
            bad = await client.post(
                "/v1/tts/speak",
                headers=headers,
                json={"text": "Hallo wereld.", "language": "nl"},
            )
            assert bad.status_code == 422
            assert bad.json()["code"] == "unsupported_language"
            assert bad.json()["suggested_engine"] == "apple-tts"
            assert "en" in bad.json()["supported_languages"]

            # 2. Qwen3-TTS rejects Hindi ('hi') with 422 unsupported_language -> apple-tts
            res = await client.post(
                "/v1/models/load",
                headers=headers,
                json={"kind": "tts", "provider_id": "qwen3-tts", "model_id": QWEN3_MODEL_1_7B},
            )
            assert res.status_code == 200
            bad = await client.post(
                "/v1/tts/speak",
                headers=headers,
                json={"text": "Namaste.", "language": "hi"},
            )
            assert bad.status_code == 422
            assert bad.json()["code"] == "unsupported_language"
            assert bad.json()["suggested_engine"] == "apple-tts"
            assert "de" in bad.json()["supported_languages"]

            # 3. Apple TTS rejects French ('fr') when not installed, accepts Dutch ('nl')
            res = await client.post(
                "/v1/models/load",
                headers=headers,
                json={
                    "kind": "tts",
                    "provider_id": "apple-tts",
                    "model_id": APPLE_DEFAULT_MODEL_ID,
                },
            )
            assert res.status_code == 200
            bad = await client.post(
                "/v1/tts/speak",
                headers=headers,
                json={"text": "Bonjour.", "language": "fr"},
            )
            assert bad.status_code == 422
            assert bad.json()["code"] == "unsupported_language"
            assert bad.json()["suggested_engine"] == "apple-tts"
            assert bad.json()["supported_languages"] == ["en", "nl"]


@pytest.mark.parametrize(
    ("provider_id", "model_id", "speak_payload", "expected_rate"),
    [
        (
            "kokoro-tts",
            KOKORO_DEFAULT_MODEL_ID,
            {"text": "Hello Kokoro.", "voice_id": "af_heart", "language": "en"},
            KOKORO_SAMPLE_RATE,
        ),
        (
            "qwen3-tts",
            QWEN3_MODEL_1_7B,
            {
                "text": "Guten Tag.",
                "voice_id": "Ryan",
                "language": "de",
                "instruct": "Calm literary voice.",
            },
            QWEN3_SAMPLE_RATE,
        ),
        (
            "qwen3-tts-base",
            QWEN3_BASE_MODEL_1_7B,
            {
                "text": "Welcome home.",
                "voice_id": "custom-narrator",
                "language": "en",
            },
            QWEN3_SAMPLE_RATE,
        ),
        (
            "apple-tts",
            APPLE_DEFAULT_MODEL_ID,
            {
                "text": "Goedemorgen.",
                "voice_id": "com.apple.voice.super-compact.nl-NL.Xander",
                "language": "nl",
            },
            APPLE_DEFAULT_SAMPLE_RATE,
        ),
    ],
)
def test_fastapi_websocket_streams_native_f32le_pcm_for_each_engine(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    provider_id: str,
    model_id: str,
    speak_payload: dict[str, Any],
    expected_rate: int,
) -> None:
    voices_dir = _seed_custom_voice(tmp_path)
    monkeypatch.setenv("TRANQUILITY_VOICES_DIR", str(voices_dir))
    token = f"ws-{provider_id}"
    cfg = WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=False)
    app = create_app(cfg, registry=_build_test_registry(tmp_path))
    headers = {"Authorization": f"Bearer {token}"}

    with TestClient(app) as client:
        load_res = client.post(
            "/v1/models/load",
            headers=headers,
            json={"kind": "tts", "provider_id": provider_id, "model_id": model_id},
        )
        assert load_res.status_code == 200

        with client.websocket_connect("/v1/tts/stream", headers=headers) as ws:
            speak_res = client.post("/v1/tts/speak", headers=headers, json=speak_payload)
            assert speak_res.status_code == 200
            session_id = speak_res.json()["session_id"]

            sentence_count = 0
            while True:
                msg = ws.receive()
                if msg.get("bytes") is not None:
                    continue
                payload = json.loads(msg["text"])
                if payload["session_id"] != session_id:
                    continue
                if payload["type"] == "sentence":
                    sentence_count += 1
                    assert payload["sample_format"] == "f32le"
                    assert payload["channels"] == 1
                    assert payload["sample_rate"] == expected_rate
                    assert payload["byte_length"] > 0
                    audio = ws.receive()
                    assert audio.get("bytes") is not None
                    assert len(audio["bytes"]) == payload["byte_length"]
                    assert len(audio["bytes"]) % 4 == 0
                    ws.send_json(
                        {
                            "type": "ack",
                            "session_id": session_id,
                            "sentence_index": payload["sentence_index"],
                        }
                    )
                if payload["type"] in ("completed", "cancelled", "error"):
                    assert payload["type"] == "completed"
                    break
            assert sentence_count == 1


@pytest.mark.asyncio
async def test_mock_mode_exposes_and_synthesizes_custom_voices(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    voices_dir = _seed_custom_voice(tmp_path, voice_id="mock-custom-voice")
    monkeypatch.setenv("TRANQUILITY_VOICES_DIR", str(voices_dir))
    token = "mock-custom-token"
    app = create_app(WorkerConfig(host="127.0.0.1", port=8765, auth_token=token, mock_mode=True))
    headers = {"Authorization": f"Bearer {token}"}

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            providers = (await client.get("/v1/providers", headers=headers)).json()["tts"]
            mock_provider = providers[0]
            assert any(v["id"] == "mock-custom-voice" for v in mock_provider["voices"])
            assert any(v["id"] == "mock-custom-voice" for v in mock_provider["models"][0]["voices"])
            light_model = next(m for m in mock_provider["models"] if m["id"] == "mock-tts-light")
            assert [v["id"] for v in light_model["voices"]] == [
                "alba-en",
                "stijn-nl",
                "mock-custom-voice",
            ]

            load_res = await client.post(
                "/v1/models/load",
                headers=headers,
                json={
                    "kind": "tts",
                    "provider_id": "mock-tts",
                    "model_id": "mock-tts-qwen-warm",
                    "config": {},
                },
            )
            assert load_res.status_code == 200

            speak_res = await client.post(
                "/v1/tts/speak",
                headers=headers,
                json={
                    "text": "Mock custom voice check.",
                    "voice_id": "mock-custom-voice",
                    "language": "en",
                },
            )
            assert speak_res.status_code == 200
            status = await app.state.playback_queue.wait_for_session(speak_res.json()["session_id"])
            assert status == "completed"


def test_mock_tts_scans_voice_store_once_per_descriptor_or_list_models() -> None:
    calls = 0
    store = MockTTSProvider()._voice_store
    orig_list_voices = store.list_voices

    def counting_list_voices() -> list[Any]:
        nonlocal calls
        calls += 1
        return orig_list_voices()

    store.list_voices = counting_list_voices  # type: ignore[method-assign]
    provider = MockTTSProvider(voice_store=store)
    provider.descriptor()
    assert calls == 1
    provider.list_models()
    assert calls == 2
