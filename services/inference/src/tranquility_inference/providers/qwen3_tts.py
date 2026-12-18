"""Qwen3-TTS CustomVoice Speech Engine powered by mlx-audio on Apple Silicon."""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from typing import Any, Literal

from tranquility_inference.providers._mlx_common import (
    MLX_DEFAULT_SAMPLE_RATE,
    MLX_STREAMING_INTERVAL,
    _MLXTTSProviderBase,
    default_mlx_seed,
    expressiveness_property,
    expressiveness_to_temperature,
    stream_sync_results,
    voice_seed,
)
from tranquility_inference.providers.base import AudioChunk
from tranquility_inference.schemas import (
    ConfigJsonSchema,
    HardwareCompatibility,
    JsonSchemaProperty,
    ModelDescriptor,
    ProviderCapabilities,
    ProviderDescriptor,
    VoiceDescriptor,
)

QWEN3_SAMPLE_RATE = MLX_DEFAULT_SAMPLE_RATE
QWEN3_MODEL_0_6B = "mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit"
QWEN3_MODEL_1_7B = "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit"
QWEN3_DEFAULT_VOICE_ID = "Ryan"

_QWEN3_LANGUAGE_MAP: dict[str, str] = {
    "de": "German",
    "en": "English",
    "es": "Spanish",
    "fr": "French",
    "it": "Italian",
    "ja": "Japanese",
    "ko": "Korean",
    "pt": "Portuguese",
    "ru": "Russian",
    "zh": "Chinese",
}

QWEN3_SUPPORTED_LANGUAGES: list[str] = list(_QWEN3_LANGUAGE_MAP.keys())

_QWEN3_VOICE_SPECS: tuple[tuple[str, str, str, Literal["female", "male"]], ...] = (
    ("Ryan", "Ryan (English)", "en", "male"),
    ("Aiden", "Aiden (English)", "en", "male"),
    ("Vivian", "Vivian (Chinese)", "zh", "female"),
    ("Serena", "Serena (Chinese)", "zh", "female"),
    ("Uncle_Fu", "Uncle Fu (Chinese)", "zh", "male"),
    ("Dylan", "Dylan (Beijing Chinese)", "zh", "male"),
    ("Eric", "Eric (Sichuan Chinese)", "zh", "male"),
    ("Ono_Anna", "Ono Anna (Japanese)", "ja", "female"),
    ("Sohee", "Sohee (Korean)", "ko", "female"),
)

QWEN3_VOICES: tuple[VoiceDescriptor, ...] = tuple(
    VoiceDescriptor(id=vid, name=name, language=lang, gender=gender)
    for vid, name, lang, gender in _QWEN3_VOICE_SPECS
)
_QWEN3_VOICE_IDS: frozenset[str] = frozenset(v.id for v in QWEN3_VOICES)


def _instruct_schema() -> ConfigJsonSchema:
    return ConfigJsonSchema(
        properties={
            "instruct": JsonSchemaProperty(
                type="string",
                title="Style Instruction",
                description="Optional tone or pacing guidance.",
                default="",
            )
        },
        required=[],
        additionalProperties=False,
    )


def _resolve_qwen3_language(language: str | None) -> str:
    if language is None:
        return "Auto"
    normalized = language.strip().lower().split("-")[0]
    if normalized not in _QWEN3_LANGUAGE_MAP:
        raise ValueError(
            f"Unsupported language '{language}' for Qwen3-TTS CustomVoice. "
            f"Supported: {', '.join(QWEN3_SUPPORTED_LANGUAGES)}."
        )
    return _QWEN3_LANGUAGE_MAP[normalized]


class Qwen3TTSProvider(_MLXTTSProviderBase):
    """Local Speech Engine backed by Qwen3-TTS CustomVoice via mlx-audio."""

    PROVIDER_ID = "qwen3-tts"
    DISPLAY_NAME = "Qwen3-TTS CustomVoice"

    def __init__(
        self,
        *,
        model_loader: Callable[[str], Any] | None = None,
        runtime_probe: Callable[[], tuple[bool, str | None]] | None = None,
        cache_probe: Callable[[str], bool] | None = None,
        seed_fn: Callable[[int], None] | None = None,
    ) -> None:
        super().__init__(
            require_espeak=False,
            model_loader=model_loader,
            runtime_probe=runtime_probe,
            cache_probe=cache_probe,
        )
        self._seed_fn = seed_fn or default_mlx_seed

    def list_models(self) -> list[ModelDescriptor]:
        compatible, reason = self._runtime_probe()
        schema = _instruct_schema()
        voices = list(QWEN3_VOICES)
        languages = list(QWEN3_SUPPORTED_LANGUAGES)
        return [
            ModelDescriptor(
                id=QWEN3_MODEL_0_6B,
                name="Qwen3-TTS 0.6B CustomVoice (8-bit)",
                provider_id=self.PROVIDER_ID,
                kind="tts",
                installed=self._cache_probe(QWEN3_MODEL_0_6B),
                size_bytes=self._model_size_bytes(QWEN3_MODEL_0_6B),
                state=self._model_state(QWEN3_MODEL_0_6B),
                supported_languages=languages,
                voices=voices,
                hardware=HardwareCompatibility(
                    cpu=False,
                    cuda=False,
                    mps=True,
                    estimated_ram_mb=3200,
                    compatible=compatible,
                    reason=reason,
                ),
                settings_schema=ConfigJsonSchema(),
            ),
            ModelDescriptor(
                id=QWEN3_MODEL_1_7B,
                name="Qwen3-TTS 1.7B CustomVoice (8-bit)",
                provider_id=self.PROVIDER_ID,
                kind="tts",
                installed=self._cache_probe(QWEN3_MODEL_1_7B),
                size_bytes=self._model_size_bytes(QWEN3_MODEL_1_7B),
                state=self._model_state(QWEN3_MODEL_1_7B),
                supported_languages=languages,
                voices=voices,
                hardware=HardwareCompatibility(
                    cpu=False,
                    cuda=False,
                    mps=True,
                    estimated_ram_mb=5500,
                    compatible=compatible,
                    reason=reason,
                ),
                settings_schema=schema,
            ),
        ]

    def descriptor(self) -> ProviderDescriptor:
        return ProviderDescriptor(
            id=self.PROVIDER_ID,
            name=self.DISPLAY_NAME,
            kind="tts",
            version="1.0.0",
            description=(
                "Expressive multilingual Speech Engine with optional style instructions "
                "via mlx-audio."
            ),
            capabilities=ProviderCapabilities(
                streaming_input=False,
                streaming_output=True,
                native_speed=False,
                voice_cloning=False,
                offline=True,
                native_pitch=False,
                expressiveness=True,
            ),
            supported_languages=list(QWEN3_SUPPORTED_LANGUAGES),
            voices=list(QWEN3_VOICES),
            settings_schema=ConfigJsonSchema(
                properties={"expressiveness": expressiveness_property()},
                required=[],
                additionalProperties=False,
            ),
            models=self.list_models(),
            active_model_id=self._active_model_id,
            state=self._state,
            error_message=self._error_message,
        )

    async def synthesize_stream(
        self,
        text: str,
        voice_id: str | None = None,
        params: dict[str, Any] | None = None,
    ) -> AsyncIterator[AudioChunk]:
        if self._state != "ready" or self._model is None:
            raise RuntimeError("Qwen3TTSProvider has no loaded model.")

        merged = {**self._config, **(params or {})}
        resolved_language = _resolve_qwen3_language(merged.get("language"))
        resolved_voice = (
            voice_id if voice_id and voice_id in _QWEN3_VOICE_IDS else QWEN3_DEFAULT_VOICE_ID
        )
        raw_instruct = merged.get("instruct")
        instruct = (
            str(raw_instruct).strip()
            if isinstance(raw_instruct, str) and raw_instruct.strip()
            else None
        )
        temperature = expressiveness_to_temperature(merged.get("expressiveness"))
        seed = voice_seed(resolved_voice)
        seed_fn = self._seed_fn
        generation = self._cancel_generation
        model = self._model

        def _call() -> Any:
            seed_fn(seed)
            if hasattr(model, "generate_custom_voice"):
                return model.generate_custom_voice(
                    text=text,
                    speaker=resolved_voice,
                    language=resolved_language,
                    instruct=instruct,
                    temperature=temperature,
                    stream=True,
                    streaming_interval=MLX_STREAMING_INTERVAL,
                )
            return model.generate(
                text=text,
                voice=resolved_voice,
                lang_code=resolved_language,
                instruct=instruct,
                temperature=temperature,
                stream=True,
                streaming_interval=MLX_STREAMING_INTERVAL,
            )

        async for chunk in stream_sync_results(
            _call,
            lambda: self._cancel_generation != generation,
            default_sample_rate=QWEN3_SAMPLE_RATE,
            include_final_flag=True,
        ):
            yield chunk
