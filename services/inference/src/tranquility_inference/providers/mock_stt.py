from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from typing import Any

from tranquility_inference.providers.base import STTProvider
from tranquility_inference.schemas import (
    ActiveSlotStatus,
    ConfigJsonSchema,
    HardwareCompatibility,
    JsonSchemaProperty,
    ModelDescriptor,
    ModelLifecycleState,
    ProviderCapabilities,
    ProviderDescriptor,
    STTTranscribeResponse,
)


class MockSTTProvider(STTProvider):
    """Deterministic STT provider for development, CI, and contract verification."""

    PROVIDER_ID = "mock-stt"

    def __init__(self) -> None:
        self._state: ModelLifecycleState = "unloaded"
        self._active_model_id: str | None = None
        self._pending_model_id: str | None = None
        self._error_message: str | None = None
        self._config: dict[str, Any] = {}
        self._cancel_generation = 0

    def _settings_schema(self) -> ConfigJsonSchema:
        return ConfigJsonSchema(
            properties={
                "temperature": JsonSchemaProperty(
                    type="number",
                    title="Temperature",
                    description="Sampling temperature for decoding.",
                    default=0.0,
                    minimum=0.0,
                    maximum=1.0,
                    step=0.1,
                ),
                "beam_size": JsonSchemaProperty(
                    type="integer",
                    title="Beam Size",
                    description="Beam search width.",
                    default=5,
                    minimum=1,
                    maximum=10,
                    step=1,
                ),
                "vad_filter": JsonSchemaProperty(
                    type="boolean",
                    title="VAD Filter",
                    description="Filter out non-speech segments before decoding.",
                    default=True,
                ),
                "mock_transcript": JsonSchemaProperty(
                    type="string",
                    title="Mock Transcript Override",
                    description="Deterministic transcript returned by MockSTTProvider.",
                    default="Hello from Tranquility.",
                ),
            },
            required=[],
            additionalProperties=False,
        )

    def list_models(self) -> list[ModelDescriptor]:
        empty_schema = ConfigJsonSchema()
        hardware = HardwareCompatibility(
            cpu=True,
            cuda=True,
            mps=True,
            estimated_ram_mb=128,
            compatible=True,
            reason=None,
        )
        return [
            ModelDescriptor(
                id="mock-stt-base",
                name="Mock Whisper Base",
                provider_id=self.PROVIDER_ID,
                kind="stt",
                installed=True,
                state=self._state if self._active_model_id == "mock-stt-base" else "unloaded",
                supported_languages=["auto", "en", "nl"],
                voices=[],
                hardware=hardware,
                settings_schema=empty_schema,
            ),
            ModelDescriptor(
                id="mock-stt-accurate",
                name="Mock Whisper Large v3",
                provider_id=self.PROVIDER_ID,
                kind="stt",
                installed=True,
                state=(self._state if self._active_model_id == "mock-stt-accurate" else "unloaded"),
                supported_languages=["auto", "en", "nl"],
                voices=[],
                hardware=HardwareCompatibility(
                    cpu=True,
                    cuda=True,
                    mps=True,
                    estimated_ram_mb=256,
                    compatible=True,
                    reason=None,
                ),
                settings_schema=empty_schema,
            ),
        ]

    def descriptor(self) -> ProviderDescriptor:
        return ProviderDescriptor(
            id=self.PROVIDER_ID,
            name="Mock STT",
            kind="stt",
            version="0.1.0",
            description="Deterministic mock speech-to-text engine for local dev and tests.",
            capabilities=ProviderCapabilities(
                streaming_input=True,
                streaming_output=False,
                native_speed=False,
                voice_cloning=False,
                offline=True,
            ),
            supported_languages=["auto", "en", "nl"],
            voices=[],
            settings_schema=self._settings_schema(),
            models=self.list_models(),
            active_model_id=self._active_model_id,
            state=self._state,
            error_message=self._error_message,
        )

    async def load_model(self, model_id: str, config: dict[str, Any] | None = None) -> None:
        known_ids = {m.id for m in self.list_models()}
        if model_id not in known_ids:
            self._state = "error"
            self._active_model_id = None
            self._error_message = f"Unknown model '{model_id}' for provider '{self.PROVIDER_ID}'."
            raise ValueError(self._error_message)

        self._state = "loading"
        self._pending_model_id = model_id
        self._error_message = None
        self._config = dict(config or {})
        latency_ms = int(self._config.get("simulated_latency_ms", 0))
        if latency_ms > 0:
            await asyncio.sleep(latency_ms / 1000.0)
        self._active_model_id = model_id
        self._pending_model_id = None
        self._state = "ready"

    async def unload(self) -> None:
        self._cancel_generation += 1
        self._active_model_id = None
        self._pending_model_id = None
        self._config = {}
        self._error_message = None
        self._state = "unloaded"

    def status(self) -> ActiveSlotStatus:
        model_id = self._active_model_id or self._pending_model_id
        return ActiveSlotStatus(
            provider_id=self.PROVIDER_ID if model_id else None,
            model_id=model_id,
            state=self._state,
            error_message=self._error_message,
        )

    async def transcribe_audio(
        self, audio_bytes: bytes, options: dict[str, Any] | None = None
    ) -> STTTranscribeResponse:
        if self._state != "ready" or not self._active_model_id:
            raise RuntimeError("MockSTTProvider has no loaded model.")

        generation = self._cancel_generation
        model_id = self._active_model_id
        merged = {**self._config, **(options or {})}

        if merged.get("fail_next"):
            self._error_message = "Simulated MockSTTProvider transcription error"
            raise RuntimeError(self._error_message)

        latency_ms = int(merged.get("simulated_latency_ms", 0))
        if latency_ms > 0:
            await asyncio.sleep(latency_ms / 1000.0)

        if self._cancel_generation != generation or self._active_model_id != model_id:
            raise asyncio.CancelledError("Transcription cancelled")

        requested_lang = str(merged.get("language", "auto"))
        resolved_lang = "en" if requested_lang == "auto" else requested_lang
        default_text = (
            "Hallo vanuit Tranquility." if resolved_lang == "nl" else "Hello from Tranquility."
        )
        text = str(merged.get("mock_transcript") or default_text)
        duration_ms = float(max(1, len(audio_bytes) // 32))

        return STTTranscribeResponse(
            text=text,
            language=resolved_lang,
            duration_ms=duration_ms,
            provider_id=self.PROVIDER_ID,
            model_id=model_id,
        )

    async def transcribe_stream(
        self, chunks: AsyncIterator[bytes], options: dict[str, Any] | None = None
    ) -> STTTranscribeResponse:
        return await super().transcribe_stream(chunks, options=options)

    async def cancel(self) -> None:
        self._cancel_generation += 1
