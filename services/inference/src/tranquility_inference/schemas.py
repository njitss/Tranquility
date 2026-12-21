from __future__ import annotations

import re
import unicodedata
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

ProviderKind = Literal["stt", "tts"]
ModelLifecycleState = Literal["unloaded", "downloading", "loading", "ready", "error"]
PlaybackStatus = Literal["idle", "speaking", "paused", "cancelled", "completed", "error"]
TTSControlAction = Literal["pause", "resume", "cancel", "skip_next", "seek_sentence"]
TTSPolicy = Literal["interrupt", "append"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class JsonSchemaProperty(StrictModel):
    type: Literal["string", "number", "integer", "boolean"]
    title: str
    description: str | None = None
    default: str | int | float | bool | None = None
    enum: list[str | int | float] | None = None
    minimum: float | None = None
    maximum: float | None = None
    step: float | None = None


class ConfigJsonSchema(StrictModel):
    type: Literal["object"] = "object"
    properties: dict[str, JsonSchemaProperty] = Field(default_factory=dict)
    required: list[str] = Field(default_factory=list)
    additionalProperties: bool = False


class VoiceDescriptor(StrictModel):
    id: str
    name: str
    language: str
    gender: Literal["female", "male", "neutral"] | None = None


class HardwareCompatibility(StrictModel):
    cpu: bool
    cuda: bool
    mps: bool
    estimated_ram_mb: int = Field(ge=0)
    compatible: bool
    reason: str | None = None


class ProviderCapabilities(StrictModel):
    streaming_input: bool
    streaming_output: bool
    native_speed: bool
    voice_cloning: bool
    offline: bool
    native_pitch: bool = False
    expressiveness: bool = False


class ModelDescriptor(StrictModel):
    id: str
    name: str
    provider_id: str
    kind: ProviderKind
    installed: bool
    size_bytes: int | None = Field(default=None, ge=0)
    state: ModelLifecycleState
    supported_languages: list[str]
    voices: list[VoiceDescriptor] = Field(default_factory=list)
    hardware: HardwareCompatibility
    settings_schema: ConfigJsonSchema


class ProviderDescriptor(StrictModel):
    id: str
    name: str
    kind: ProviderKind
    version: str
    description: str
    capabilities: ProviderCapabilities
    supported_languages: list[str]
    voices: list[VoiceDescriptor] = Field(default_factory=list)
    settings_schema: ConfigJsonSchema
    models: list[ModelDescriptor]
    active_model_id: str | None
    state: ModelLifecycleState
    error_message: str | None = None


class ProvidersResponse(StrictModel):
    stt: list[ProviderDescriptor]
    tts: list[ProviderDescriptor]


class ActiveSlotStatus(StrictModel):
    provider_id: str | None = None
    model_id: str | None = None
    state: ModelLifecycleState = "unloaded"
    error_message: str | None = None


class HealthResponse(StrictModel):
    status: Literal["ok"] = "ok"
    version: str
    pid: int = Field(gt=0)
    mock_mode: bool
    voice_design_model_installed: bool = False
    active_stt: ActiveSlotStatus
    active_tts: ActiveSlotStatus
    playback_state: PlaybackStatus


class LoadModelRequest(StrictModel):
    kind: ProviderKind
    provider_id: str = Field(min_length=1)
    model_id: str = Field(min_length=1)
    config: dict[str, Any] = Field(default_factory=dict)


class UnloadModelRequest(StrictModel):
    kind: ProviderKind


class ModelStateResponse(StrictModel):
    kind: ProviderKind
    provider_id: str | None
    model_id: str | None
    state: ModelLifecycleState
    error_message: str | None = None


class CancelModelDownloadRequest(StrictModel):
    provider_id: str = Field(min_length=1)
    model_id: str = Field(min_length=1)


class CancelModelDownloadResponse(StrictModel):
    provider_id: str = Field(min_length=1)
    model_id: str = Field(min_length=1)
    cancelled: bool


class DeleteModelCacheRequest(StrictModel):
    provider_id: str = Field(min_length=1)
    model_id: str = Field(min_length=1)


class DeleteModelCacheResponse(StrictModel):
    provider_id: str = Field(min_length=1)
    model_id: str = Field(min_length=1)
    deleted: bool
    freed_bytes: int = Field(ge=0)


class ModelStateEvent(StrictModel):
    type: Literal["model_state"] = "model_state"
    kind: ProviderKind
    provider_id: str | None = None
    model_id: str | None = None
    state: ModelLifecycleState
    error_message: str | None = None


class ModelDownloadProgressEvent(StrictModel):
    type: Literal["model_download_progress"] = "model_download_progress"
    provider_id: str = Field(min_length=1)
    model_id: str = Field(min_length=1)
    downloaded_bytes: int = Field(ge=0)
    total_bytes: int | None = Field(default=None, ge=0)
    percent: float = Field(ge=0.0, le=100.0)
    state: ModelLifecycleState


ModelEvent = Annotated[
    ModelStateEvent | ModelDownloadProgressEvent,
    Field(discriminator="type"),
]


class STTTranscribeRequest(StrictModel):
    audio_base64: str = Field(min_length=1)
    sample_rate: int = Field(default=16000, gt=0)
    language: str = Field(default="auto", min_length=1)
    options: dict[str, Any] = Field(default_factory=dict)


class STTTranscribeResponse(StrictModel):
    text: str
    language: str
    duration_ms: float = Field(ge=0)
    provider_id: str
    model_id: str


_PRONUNCIATION_APOSTROPHES = frozenset("'’‘")
_PRONUNCIATION_HYPHENS = frozenset("-‐‑")
_PRONUNCIATION_RESPELLING_EXTRA = frozenset(" '’-")
_MAX_PRONUNCIATION_PHRASE_CODE_POINTS = 100
_MAX_PRONUNCIATION_RESPELLING_CODE_POINTS = 120


def _is_pronunciation_word_core(ch: str) -> bool:
    return unicodedata.category(ch)[0] in {"L", "M", "N"}


def _is_pronunciation_letter(ch: str) -> bool:
    return unicodedata.category(ch).startswith("L")


def _validate_pronunciation_phrase(value: Any) -> str:
    if not isinstance(value, str):
        raise ValueError("Enter a word or phrase.")
    normalized = re.sub(r"\s+", " ", unicodedata.normalize("NFC", value).strip())
    if not normalized:
        raise ValueError("Enter a word or phrase.")
    if len(normalized) > _MAX_PRONUNCIATION_PHRASE_CODE_POINTS:
        raise ValueError("Phrase must be 100 characters or fewer.")
    for token in normalized.split(" "):
        for index, ch in enumerate(token):
            if _is_pronunciation_word_core(ch):
                continue
            if ch in _PRONUNCIATION_APOSTROPHES or ch in _PRONUNCIATION_HYPHENS:
                if (
                    index == 0
                    or index == len(token) - 1
                    or not _is_pronunciation_word_core(token[index - 1])
                    or not _is_pronunciation_word_core(token[index + 1])
                ):
                    raise ValueError(
                        "Use whole words or phrases with letters, numbers, spaces, "
                        "apostrophes, or hyphens."
                    )
                continue
            raise ValueError(
                "Use whole words or phrases with letters, numbers, spaces, apostrophes, or hyphens."
            )
    return normalized


def _validate_pronunciation_respelling(value: Any) -> str:
    if not isinstance(value, str):
        raise ValueError("Enter a phonetic respelling.")
    normalized = unicodedata.normalize("NFC", value).strip()
    if not normalized:
        raise ValueError("Enter a phonetic respelling.")
    if len(normalized) > _MAX_PRONUNCIATION_RESPELLING_CODE_POINTS:
        raise ValueError("Respelling must be 120 characters or fewer.")
    has_letter = False
    for ch in normalized:
        if _is_pronunciation_letter(ch):
            has_letter = True
            continue
        if unicodedata.category(ch).startswith("M") or ch in _PRONUNCIATION_RESPELLING_EXTRA:
            continue
        raise ValueError("Use only letters, spaces, hyphens, and apostrophes.")
    if not has_letter:
        raise ValueError("Use only letters, spaces, hyphens, and apostrophes.")
    return normalized


class PronunciationOverlay(StrictModel):
    phrase: str
    respelling: str

    @field_validator("phrase", mode="before")
    @classmethod
    def _validate_phrase(cls, value: Any) -> str:
        return _validate_pronunciation_phrase(value)

    @field_validator("respelling", mode="before")
    @classmethod
    def _validate_respelling(cls, value: Any) -> str:
        return _validate_pronunciation_respelling(value)


class TTSSpeakRequest(StrictModel):
    text: str = Field(min_length=1)
    display_text: str | None = Field(default=None, min_length=1)
    pronunciation_overlay: PronunciationOverlay | None = None
    voice_id: str | None = Field(default=None, min_length=1)
    speed: float | None = Field(default=None, ge=0.25, le=4.0)
    pitch: float | None = Field(default=None, ge=0.5, le=2.0)
    volume: float | None = Field(default=None, ge=0.0, le=1.5)
    sentence_pause_ms: int | None = Field(default=None, ge=0, le=5000)
    policy: TTSPolicy = "interrupt"
    session_id: str | None = Field(default=None, min_length=1)
    language: str | None = Field(default=None, pattern=r"^[a-z]{2}$")
    instruct: str | None = Field(default=None, min_length=1)
    options: dict[str, Any] | None = None

    @model_validator(mode="after")
    def _append_requires_session(self) -> TTSSpeakRequest:
        if self.policy == "append" and self.session_id is None:
            raise ValueError("session_id is required when policy is 'append'")
        return self


class TTSSpeakResponse(StrictModel):
    session_id: str = Field(min_length=1)
    sentence_count: int = Field(ge=0)
    status: Literal["queued", "started"]


class VoiceDesignPreviewRequest(StrictModel):
    text: str = Field(min_length=1)
    instruct: str = Field(min_length=1)
    language: str | None = Field(default=None, pattern=r"^[a-z]{2}$")
    expressiveness: float | None = Field(default=None, ge=0.0, le=1.0)


class VoiceDesignPreviewResponse(StrictModel):
    audio_base64: str = Field(min_length=1)
    sample_rate: int = 24000
    channels: Literal[1] = 1
    duration_sec: float = Field(ge=0.0)


class TTSControlRequest(StrictModel):
    session_id: str | None = Field(default=None, min_length=1)
    action: TTSControlAction
    sentence_index: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def _seek_requires_index(self) -> TTSControlRequest:
        if self.action == "seek_sentence" and self.sentence_index is None:
            raise ValueError("sentence_index is required for 'seek_sentence'")
        return self


class TTSControlResponse(StrictModel):
    session_id: str | None
    status: PlaybackStatus
    sentence_index: int = Field(ge=0)


class TTSStreamAck(StrictModel):
    type: Literal["ack"] = "ack"
    session_id: str = Field(min_length=1)
    sentence_index: int = Field(ge=0)


class TTSStartedEvent(StrictModel):
    type: Literal["started"] = "started"
    session_id: str
    total_sentences: int = Field(ge=0)
    timestamp_ms: int = Field(ge=0)


class TTSSentenceEvent(StrictModel):
    type: Literal["sentence"] = "sentence"
    session_id: str
    sentence_index: int = Field(ge=0)
    total_sentences: int = Field(gt=0)
    text: str
    spoken_text: str | None = None
    sample_rate: int = Field(gt=0)
    channels: Literal[1] = 1
    sample_format: Literal["f32le"] = "f32le"
    byte_length: int = Field(ge=0)
    timestamp_ms: int = Field(ge=0)
    chunk_index: int = Field(default=0, ge=0)
    is_final_chunk: bool = True


class TTSPausedEvent(StrictModel):
    type: Literal["paused"] = "paused"
    session_id: str
    sentence_index: int = Field(ge=0)
    timestamp_ms: int = Field(ge=0)


class TTSResumedEvent(StrictModel):
    type: Literal["resumed"] = "resumed"
    session_id: str
    sentence_index: int = Field(ge=0)
    timestamp_ms: int = Field(ge=0)


class TTSCompletedEvent(StrictModel):
    type: Literal["completed"] = "completed"
    session_id: str
    total_sentences: int = Field(ge=0)
    timestamp_ms: int = Field(ge=0)


class TTSCancelledEvent(StrictModel):
    type: Literal["cancelled"] = "cancelled"
    session_id: str
    sentence_index: int = Field(ge=0)
    timestamp_ms: int = Field(ge=0)


class TTSErrorEvent(StrictModel):
    type: Literal["error"] = "error"
    session_id: str
    message: str
    recoverable: bool
    timestamp_ms: int = Field(ge=0)


TTSStreamEvent = Annotated[
    TTSStartedEvent
    | TTSSentenceEvent
    | TTSPausedEvent
    | TTSResumedEvent
    | TTSCompletedEvent
    | TTSCancelledEvent
    | TTSErrorEvent,
    Field(discriminator="type"),
]
