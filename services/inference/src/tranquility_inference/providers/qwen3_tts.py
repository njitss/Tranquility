"""Qwen3-TTS CustomVoice Speech Engine powered by mlx-audio on Apple Silicon."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Literal

from tranquility_inference.providers._mlx_common import (
    MLX_DEFAULT_SAMPLE_RATE,
    default_mlx_model_loader,
    is_hf_model_cached,
    probe_mlx_runtime,
    stream_sync_results,
)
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
                description="Optional tone or pacing guidance (best on 1.7B CustomVoice).",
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


class Qwen3TTSProvider(TTSProvider):
    """Local Speech Engine backed by Qwen3-TTS CustomVoice via mlx-audio."""

    PROVIDER_ID = "qwen3-tts"

    def __init__(
        self,
        *,
        model_loader: Callable[[str], Any] | None = None,
        runtime_probe: Callable[[], tuple[bool, str | None]] | None = None,
        cache_probe: Callable[[str], bool] | None = None,
    ) -> None:
        self._model_loader = model_loader or default_mlx_model_loader
        self._runtime_probe = runtime_probe or (lambda: probe_mlx_runtime(require_espeak=False))
        self._cache_probe = cache_probe or is_hf_model_cached
        self._state: ModelLifecycleState = "unloaded"
        self._active_model_id: str | None = None
        self._pending_model_id: str | None = None
        self._error_message: str | None = None
        self._model: Any = None
        self._config: dict[str, Any] = {}
        self._cancel_generation = 0
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="qwen3-mlx")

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
                state=self._state if self._active_model_id == QWEN3_MODEL_0_6B else "unloaded",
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
                state=self._state if self._active_model_id == QWEN3_MODEL_1_7B else "unloaded",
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
            name="Qwen3-TTS CustomVoice",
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
            ),
            supported_languages=list(QWEN3_SUPPORTED_LANGUAGES),
            voices=list(QWEN3_VOICES),
            settings_schema=_instruct_schema(),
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

        compatible, reason = self._runtime_probe()
        if not compatible:
            self._state = "error"
            self._active_model_id = None
            self._error_message = reason or "Qwen3-TTS runtime is unavailable on this host."
            raise RuntimeError(self._error_message)

        self._state = "loading"
        self._pending_model_id = model_id
        self._error_message = None
        self._config = dict(config or {})
        try:
            loop = asyncio.get_running_loop()
            self._model = await loop.run_in_executor(self._executor, self._model_loader, model_id)
        except Exception as exc:
            self._state = "error"
            self._active_model_id = None
            self._pending_model_id = None
            self._model = None
            self._error_message = str(exc)
            raise
        self._active_model_id = model_id
        self._pending_model_id = None
        self._state = "ready"

    async def unload(self) -> None:
        self._cancel_generation += 1
        self._model = None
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
        if self._state != "ready" or self._model is None:
            raise RuntimeError("Qwen3TTSProvider has no loaded model.")

        merged = {**self._config, **(params or {})}
        resolved_language = _resolve_qwen3_language(merged.get("language"))
        speaker = voice_id if voice_id and voice_id in _QWEN3_VOICE_IDS else QWEN3_DEFAULT_VOICE_ID
        raw_instruct = merged.get("instruct")
        instruct = (
            str(raw_instruct).strip()
            if isinstance(raw_instruct, str) and raw_instruct.strip()
            else None
        )
        generation = self._cancel_generation
        model = self._model

        def _call() -> Any:
            if hasattr(model, "generate_custom_voice"):
                return model.generate_custom_voice(
                    text=text,
                    speaker=speaker,
                    language=resolved_language,
                    instruct=instruct,
                )
            return model.generate(
                text=text,
                voice=speaker,
                lang_code=resolved_language,
                instruct=instruct,
            )

        async for chunk in stream_sync_results(
            self._executor,
            _call,
            lambda: self._cancel_generation != generation,
            default_sample_rate=QWEN3_SAMPLE_RATE,
        ):
            yield chunk

    async def cancel(self) -> None:
        self._cancel_generation += 1
