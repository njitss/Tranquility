from __future__ import annotations

import json
from pathlib import Path

from pydantic import TypeAdapter

from tranquility_inference.schemas import (
    CancelModelDownloadRequest,
    CancelModelDownloadResponse,
    DeleteModelCacheRequest,
    DeleteModelCacheResponse,
    HealthResponse,
    LoadModelRequest,
    ModelEvent,
    ModelStateResponse,
    ProvidersResponse,
    STTTranscribeRequest,
    STTTranscribeResponse,
    TTSControlRequest,
    TTSControlResponse,
    TTSSpeakRequest,
    TTSSpeakResponse,
    TTSStreamAck,
    TTSStreamEvent,
    UnloadModelRequest,
)

FIXTURES_DIR = Path(__file__).resolve().parents[3] / "packages" / "shared" / "fixtures"


def _load_fixture(name: str) -> object:
    return json.loads((FIXTURES_DIR / name).read_text(encoding="utf-8"))


def test_health_fixture_parity() -> None:
    raw = _load_fixture("health.json")
    parsed = HealthResponse.model_validate(raw)
    assert parsed.model_dump(mode="json") == raw


def test_providers_fixture_parity() -> None:
    raw = _load_fixture("providers.json")
    parsed = ProvidersResponse.model_validate(raw)
    dumped = parsed.model_dump(mode="json")
    # Re-validate roundtrip
    ProvidersResponse.model_validate(dumped)
    assert len(parsed.stt) == 1
    assert len(parsed.tts) == 1


def test_model_lifecycle_fixture_parity() -> None:
    raw = _load_fixture("model-lifecycle.json")
    assert isinstance(raw, dict)
    LoadModelRequest.model_validate(raw["load_request"])
    UnloadModelRequest.model_validate(raw["unload_request"])
    state = ModelStateResponse.model_validate(raw["state_response"])
    assert state.model_dump(mode="json") == raw["state_response"]
    cancel_req = CancelModelDownloadRequest.model_validate(raw["cancel_download_request"])
    cancel_res = CancelModelDownloadResponse.model_validate(raw["cancel_download_response"])
    assert cancel_req.model_dump(mode="json") == raw["cancel_download_request"]
    assert cancel_res.model_dump(mode="json") == raw["cancel_download_response"]
    delete_req = DeleteModelCacheRequest.model_validate(raw["delete_cache_request"])
    delete_res = DeleteModelCacheResponse.model_validate(raw["delete_cache_response"])
    assert delete_req.model_dump(mode="json") == raw["delete_cache_request"]
    assert delete_res.model_dump(mode="json") == raw["delete_cache_response"]


def test_model_events_fixture_parity() -> None:
    raw = _load_fixture("model-events.json")
    adapter = TypeAdapter(list[ModelEvent])
    events = adapter.validate_python(raw)
    assert [e.type for e in events] == ["model_state", "model_download_progress"]
    assert [e.model_dump(mode="json") for e in events] == raw


def test_stt_transcribe_fixture_parity() -> None:
    raw = _load_fixture("stt-transcribe.json")
    assert isinstance(raw, dict)
    req = STTTranscribeRequest.model_validate(raw["request"])
    res = STTTranscribeResponse.model_validate(raw["response"])
    assert req.model_dump(mode="json") == raw["request"]
    assert res.model_dump(mode="json") == raw["response"]


def test_tts_speak_and_control_fixture_parity() -> None:
    raw = _load_fixture("tts-speak-and-control.json")
    assert isinstance(raw, dict)
    speak_req = TTSSpeakRequest.model_validate(raw["speak_request"])
    append_req = TTSSpeakRequest.model_validate(raw["speak_request_append"])
    assert speak_req.policy == "interrupt"
    assert append_req.policy == "append"
    assert append_req.session_id == "sess-001"
    speak_res = TTSSpeakResponse.model_validate(raw["speak_response"])
    TTSControlRequest.model_validate(raw["control_request"])
    ctrl_res = TTSControlResponse.model_validate(raw["control_response"])
    TTSStreamAck.model_validate(raw["ack"])
    assert speak_res.model_dump(mode="json") == raw["speak_response"]
    assert ctrl_res.model_dump(mode="json") == raw["control_response"]


def test_tts_stream_events_fixture_parity() -> None:
    raw = _load_fixture("tts-stream-events.json")
    adapter = TypeAdapter(list[TTSStreamEvent])
    events = adapter.validate_python(raw)
    assert [e.type for e in events] == [
        "started",
        "sentence",
        "paused",
        "resumed",
        "completed",
        "cancelled",
        "error",
    ]


def test_pronunciation_rewrite_fixture_parity() -> None:
    raw = _load_fixture("tts-pronunciation-rewrite.json")
    assert isinstance(raw, dict)
    request = TTSSpeakRequest.model_validate(raw["speak_request"])
    assert request.text == "Shiv-awn reads. Second sentence."
    assert request.display_text == "Siobhan reads. Second sentence."
    preview = TTSSpeakRequest.model_validate(raw["speak_request_preview"])
    assert preview.pronunciation_overlay is not None
    assert preview.pronunciation_overlay.phrase == "Siobhan"
    assert preview.pronunciation_overlay.respelling == "Shiv-awn"
    response = TTSSpeakResponse.model_validate(raw["speak_response"])
    assert response.model_dump(mode="json") == raw["speak_response"]
    event = TypeAdapter(TTSStreamEvent).validate_python(raw["sentence_event"])
    assert event.type == "sentence"
    assert event.text == "Siobhan reads."
    assert event.spoken_text == "Shiv-awn reads."
    assert event.model_dump(mode="json") == raw["sentence_event"]
