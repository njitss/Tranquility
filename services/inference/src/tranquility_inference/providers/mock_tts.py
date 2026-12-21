from __future__ import annotations

import asyncio
import math
import struct
from collections.abc import AsyncIterator
from typing import Any

from tranquility_inference.core.voice_store import VoiceStore
from tranquility_inference.providers._mlx_common import voice_seed
from tranquility_inference.providers.base import AudioChunk, TTSProvider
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

SAMPLE_RATE = 24000
MAX_SYNTHESIZED_TEXTS = 64

_BUILTIN_VOICES: tuple[VoiceDescriptor, ...] = (
    VoiceDescriptor(id="alba-en", name="Alba (English)", language="en", gender="female"),
    VoiceDescriptor(id="stijn-nl", name="Stijn (Dutch)", language="nl", gender="male"),
    VoiceDescriptor(id="serena-en", name="Serena (English)", language="en", gender="female"),
)


def _synthesize_sine_pcm(freq_hz: float, duration_ms: int, sample_rate: int = SAMPLE_RATE) -> bytes:
    """Generate deterministic mono f32le audio frames without external deps."""
    total_samples = max(1, round(sample_rate * (duration_ms / 1000.0)))
    frames = bytearray(total_samples * 4)
    amplitude = 0.25
    for idx in range(total_samples):
        sample = amplitude * math.sin(2.0 * math.pi * freq_hz * (idx / sample_rate))
        struct.pack_into("<f", frames, idx * 4, sample)
    return bytes(frames)


class MockTTSProvider(TTSProvider):
    """Deterministic TTS provider emitting synthetic PCM chunks and word timings."""

    PROVIDER_ID = "mock-tts"

    def __init__(self, *, voice_store: VoiceStore | None = None) -> None:
        self._state: ModelLifecycleState = "unloaded"
        self._active_model_id: str | None = None
        self._pending_model_id: str | None = None
        self._error_message: str | None = None
        self._config: dict[str, Any] = {}
        self._cancel_generation = 0
        self._voice_store = voice_store or VoiceStore()
        self.synthesized_texts: list[str] = []

    def _voice_catalog(
        self,
    ) -> tuple[list[VoiceDescriptor], list[VoiceDescriptor], list[str]]:
        custom_records = self._voice_store.list_voices()
        builtin_ids = {v.id for v in _BUILTIN_VOICES}
        custom_descriptors = [c.to_descriptor() for c in custom_records if c.id not in builtin_ids]
        all_voices = [*_BUILTIN_VOICES, *custom_descriptors]
        light_voices = [*_BUILTIN_VOICES[:2], *custom_descriptors]
        langs = ["en", "nl"]
        for custom in custom_records:
            iso = custom.language.strip().lower().split("-")[0]
            if len(iso) == 2 and iso.isalpha() and iso not in langs:
                langs.append(iso)
        return all_voices, light_voices, langs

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

    def _build_models(
        self,
        all_voices: list[VoiceDescriptor],
        light_voices: list[VoiceDescriptor],
        supported_languages: list[str],
    ) -> list[ModelDescriptor]:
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
                supported_languages=supported_languages,
                voices=all_voices,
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
                supported_languages=supported_languages,
                voices=light_voices,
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

    def list_models(self) -> list[ModelDescriptor]:
        all_voices, light_voices, supported_languages = self._voice_catalog()
        return self._build_models(all_voices, light_voices, supported_languages)

    def descriptor(self) -> ProviderDescriptor:
        all_voices, light_voices, supported_languages = self._voice_catalog()
        return ProviderDescriptor(
            id=self.PROVIDER_ID,
            name="Mock TTS",
            kind="tts",
            version="0.1.0",
            description="Deterministic mock text-to-speech engine emitting synthetic PCM.",
            capabilities=ProviderCapabilities(
                streaming_input=False,
                streaming_output=True,
                native_speed=True,
                voice_cloning=False,
                offline=True,
                native_pitch=True,
                expressiveness=True,
            ),
            supported_languages=supported_languages,
            voices=all_voices,
            settings_schema=self._settings_schema(),
            models=self._build_models(all_voices, light_voices, supported_languages),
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

    async def synthesize_stream(
        self,
        text: str,
        voice_id: str | None = None,
        params: dict[str, Any] | None = None,
    ) -> AsyncIterator[AudioChunk]:
        if self._state != "ready" or not self._active_model_id:
            raise RuntimeError("MockTTSProvider has no loaded model.")

        generation = self._cancel_generation
        merged = {**self._config, **(params or {})}
        fail_on_text = str(merged.get("fail_on_text", ""))
        if fail_on_text and fail_on_text in text:
            raise RuntimeError(f"Simulated TTS synthesis failure for '{fail_on_text}'")

        if len(self.synthesized_texts) < MAX_SYNTHESIZED_TEXTS:
            self.synthesized_texts.append(text)
        chunk_words = max(1, int(merged.get("streaming_chunk_words", 3)))
        latency_ms = int(merged.get("simulated_latency_ms", 0))
        if voice_id == "stijn-nl":
            freq_hz = 330.0
        elif voice_id and self._voice_store.get_voice(voice_id) is not None:
            freq_hz = 220.0 + (voice_seed(voice_id) % 300)
        else:
            freq_hz = 440.0

        words = text.split()
        if not words:
            yield AudioChunk(
                pcm_bytes=_synthesize_sine_pcm(freq_hz, duration_ms=10),
                sample_rate=SAMPLE_RATE,
                is_final_chunk=True,
            )
            return

        for idx in range(0, len(words), chunk_words):
            if self._cancel_generation != generation:
                return
            if latency_ms > 0:
                await asyncio.sleep(latency_ms / 1000.0)
                if self._cancel_generation != generation:
                    return

            yield AudioChunk(
                pcm_bytes=_synthesize_sine_pcm(freq_hz, duration_ms=15),
                sample_rate=SAMPLE_RATE,
                is_final_chunk=idx + chunk_words >= len(words),
            )

    async def cancel(self) -> None:
        self._cancel_generation += 1
