from __future__ import annotations

import asyncio
import math
import re
import struct
from collections.abc import AsyncIterator
from typing import Any

from tranquility_inference.providers.base import AudioChunk, TTSProvider, WordTiming
from tranquility_inference.schemas import (
    ActiveSlotStatus,
    ConfigJsonSchema,
    HardwareCompatibility,
    JsonSchemaProperty,
    ModelDescriptor,
    ModelLifecycleState,
    ProviderCapabilities,
    ProviderDescriptor,
    VoiceDescriptor,
)

WORD_PATTERN = re.compile(r"\S+")


def _synthesize_sine_pcm(freq_hz: float, duration_ms: int, sample_rate: int = 24000) -> bytes:
    """Generate deterministic 16-bit mono PCM audio frames without external deps."""
    total_samples = max(1, int(sample_rate * (duration_ms / 1000.0)))
    frames = bytearray(total_samples * 2)
    amplitude = 6000
    for idx in range(total_samples):
        sample = int(amplitude * math.sin(2.0 * math.pi * freq_hz * (idx / sample_rate)))
        struct.pack_into("<h", frames, idx * 2, sample)
    return bytes(frames)


class MockTTSProvider(TTSProvider):
    """Deterministic TTS provider emitting synthetic PCM chunks and word timings."""

    PROVIDER_ID = "mock-tts"

    def __init__(self) -> None:
        self._state: ModelLifecycleState = "unloaded"
        self._active_model_id: str | None = None
        self._error_message: str | None = None
        self._config: dict[str, Any] = {}
        self._cancel_event = asyncio.Event()
        self.synthesized_texts: list[str] = []

    def _voices(self) -> list[VoiceDescriptor]:
        return [
            VoiceDescriptor(id="alba-en", name="Alba (English)", language="en", gender="female"),
            VoiceDescriptor(id="stijn-nl", name="Stijn (Dutch)", language="nl", gender="male"),
            VoiceDescriptor(
                id="serena-en", name="Serena (English)", language="en", gender="female"
            ),
        ]

    def _settings_schema(self) -> ConfigJsonSchema:
        return ConfigJsonSchema(
            properties={
                "expressiveness": JsonSchemaProperty(
                    type="number",
                    title="Expressiveness",
                    description="Prosody expressiveness multiplier.",
                    default=0.5,
                    minimum=0.0,
                    maximum=1.0,
                    step=0.1,
                ),
                "streaming_chunk_words": JsonSchemaProperty(
                    type="integer",
                    title="Words Per Chunk",
                    description="Number of words emitted per synthesized audio chunk.",
                    default=3,
                    minimum=1,
                    maximum=10,
                    step=1,
                ),
            },
            required=[],
            additionalProperties=False,
        )

    def list_models(self) -> list[ModelDescriptor]:
        voices = self._voices()
        empty_schema = ConfigJsonSchema()
        return [
            ModelDescriptor(
                id="mock-tts-qwen-warm",
                name="Mock Qwen TTS (Warm)",
                provider_id=self.PROVIDER_ID,
                kind="tts",
                installed=True,
                state=(
                    self._state if self._active_model_id == "mock-tts-qwen-warm" else "unloaded"
                ),
                supported_languages=["en", "nl"],
                voices=voices,
                hardware=HardwareCompatibility(
                    cpu=True,
                    cuda=True,
                    mps=True,
                    estimated_ram_mb=512,
                    compatible=True,
                    reason=None,
                ),
                settings_schema=empty_schema,
            ),
            ModelDescriptor(
                id="mock-tts-light",
                name="Mock Piper Light",
                provider_id=self.PROVIDER_ID,
                kind="tts",
                installed=True,
                state=self._state if self._active_model_id == "mock-tts-light" else "unloaded",
                supported_languages=["en", "nl"],
                voices=voices[:2],
                hardware=HardwareCompatibility(
                    cpu=True,
                    cuda=False,
                    mps=True,
                    estimated_ram_mb=96,
                    compatible=True,
                    reason=None,
                ),
                settings_schema=empty_schema,
            ),
        ]

    def descriptor(self) -> ProviderDescriptor:
        return ProviderDescriptor(
            id=self.PROVIDER_ID,
            name="Mock TTS",
            kind="tts",
            version="0.1.0",
            description="Deterministic mock text-to-speech engine emitting synthetic PCM.",
            capabilities=ProviderCapabilities(
                streaming_input=False,
                streaming_output=True,
                word_timestamps=True,
                voice_cloning=False,
                offline=True,
            ),
            supported_languages=["en", "nl"],
            voices=self._voices(),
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
        self._error_message = None
        self._config = dict(config or {})
        latency_ms = int(self._config.get("simulated_latency_ms", 0))
        if latency_ms > 0:
            await asyncio.sleep(latency_ms / 1000.0)
        self._active_model_id = model_id
        self._state = "ready"

    async def unload(self) -> None:
        self._cancel_event.set()
        self._active_model_id = None
        self._config = {}
        self._error_message = None
        self._state = "unloaded"

    def status(self) -> ActiveSlotStatus:
        return ActiveSlotStatus(
            provider_id=self.PROVIDER_ID if self._active_model_id else None,
            model_id=self._active_model_id,
            state=self._state,
            error_message=self._error_message,
        )

    async def synthesize_stream(
        self,
        text: str,
        voice_id: str | None = None,
        params: dict[str, Any] | None = None,
    ) -> AsyncIterator[AudioChunk]:
        if self._state != "ready" or not self._active_model_id:
            raise RuntimeError("MockTTSProvider has no loaded model.")

        self._cancel_event.clear()
        merged = {**self._config, **(params or {})}
        fail_on_text = str(merged.get("fail_on_text", ""))
        if fail_on_text and fail_on_text in text:
            raise RuntimeError(f"Simulated TTS synthesis failure for '{fail_on_text}'")

        self.synthesized_texts.append(text)
        matches = list(WORD_PATTERN.finditer(text))
        chunk_words = max(1, int(merged.get("streaming_chunk_words", 3)))
        latency_ms = int(merged.get("simulated_latency_ms", 0))
        freq_hz = 330.0 if voice_id == "stijn-nl" else 440.0

        if not matches:
            yield AudioChunk(
                pcm_bytes=_synthesize_sine_pcm(freq_hz, duration_ms=10),
                sample_rate=24000,
                words=[],
            )
            return

        for start_idx in range(0, len(matches), chunk_words):
            if self._cancel_event.is_set():
                return
            if latency_ms > 0:
                await asyncio.sleep(latency_ms / 1000.0)
                if self._cancel_event.is_set():
                    return

            batch = matches[start_idx : start_idx + chunk_words]
            words = [
                WordTiming(
                    word_index=start_idx + offset,
                    word=m.group(0),
                    char_start=m.start(),
                    char_end=m.end(),
                )
                for offset, m in enumerate(batch)
            ]
            yield AudioChunk(
                pcm_bytes=_synthesize_sine_pcm(freq_hz, duration_ms=15),
                sample_rate=24000,
                words=words,
            )

    async def cancel(self) -> None:
        self._cancel_event.set()
