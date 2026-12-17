"""Qwen3-TTS Base Custom Voice Speech Engine powered by mlx-audio on Apple Silicon."""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from typing import Any

from tranquility_inference.core.voice_store import CustomVoiceRecord, VoiceStore
from tranquility_inference.providers._mlx_common import (
    _MLXTTSProviderBase,
    default_mlx_seed,
    expressiveness_property,
    expressiveness_to_temperature,
    stream_sync_results,
    voice_seed,
)
from tranquility_inference.providers.base import AudioChunk
from tranquility_inference.providers.qwen3_tts import (
    QWEN3_SAMPLE_RATE,
    QWEN3_SUPPORTED_LANGUAGES,
    _resolve_qwen3_language,
)
from tranquility_inference.schemas import (
    ConfigJsonSchema,
    HardwareCompatibility,
    ModelDescriptor,
    ProviderCapabilities,
    ProviderDescriptor,
)

QWEN3_BASE_MODEL_1_7B = "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit"
QWEN3_BASE_MODEL_0_6B = "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit"


class Qwen3TTSBaseProvider(_MLXTTSProviderBase):
    """Local Custom Voice Speech Engine backed by Qwen3-TTS Base via mlx-audio."""

    PROVIDER_ID = "qwen3-tts-base"
    DISPLAY_NAME = "Qwen3-TTS Custom Voice"

    def __init__(
        self,
        *,
        voice_store: VoiceStore | None = None,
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
        self._voice_store = voice_store or VoiceStore()
        self._seed_fn = seed_fn or default_mlx_seed

    def _custom_voices(self) -> list[CustomVoiceRecord]:
        return self._voice_store.list_voices()

    def _resolve_custom_voice(self, voice_id: str | None) -> CustomVoiceRecord:
        if voice_id is not None:
            record = self._voice_store.get_voice(voice_id)
            if record is None:
                raise ValueError(f"Unknown Custom Voice '{voice_id}'.")
            return record
        voices = self._custom_voices()
        if not voices:
            raise ValueError("No Custom Voices are available in TRANQUILITY_VOICES_DIR.")
        return voices[0]

    def list_models(self) -> list[ModelDescriptor]:
        compatible, reason = self._runtime_probe()
        voices = [v.to_descriptor() for v in self._custom_voices()]
        languages = list(QWEN3_SUPPORTED_LANGUAGES)
        empty_schema = ConfigJsonSchema()
        return [
            ModelDescriptor(
                id=QWEN3_BASE_MODEL_1_7B,
                name="Qwen3-TTS 1.7B Base (8-bit)",
                provider_id=self.PROVIDER_ID,
                kind="tts",
                installed=self._cache_probe(QWEN3_BASE_MODEL_1_7B),
                size_bytes=self._model_size_bytes(QWEN3_BASE_MODEL_1_7B),
                state=self._model_state(QWEN3_BASE_MODEL_1_7B),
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
                settings_schema=empty_schema,
            ),
            ModelDescriptor(
                id=QWEN3_BASE_MODEL_0_6B,
                name="Qwen3-TTS 0.6B Base (8-bit)",
                provider_id=self.PROVIDER_ID,
                kind="tts",
                installed=self._cache_probe(QWEN3_BASE_MODEL_0_6B),
                size_bytes=self._model_size_bytes(QWEN3_BASE_MODEL_0_6B),
                state=self._model_state(QWEN3_BASE_MODEL_0_6B),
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
                settings_schema=empty_schema,
            ),
        ]

    def descriptor(self) -> ProviderDescriptor:
        models = self.list_models()
        voices = models[0].voices if models else []
        return ProviderDescriptor(
            id=self.PROVIDER_ID,
            name=self.DISPLAY_NAME,
            kind="tts",
            version="1.0.0",
            description=(
                "Custom Voice Speech Engine powered by Qwen3-TTS Base reference cloning "
                "via mlx-audio."
            ),
            capabilities=ProviderCapabilities(
                streaming_input=False,
                streaming_output=True,
                native_speed=False,
                voice_cloning=True,
                offline=True,
            ),
            supported_languages=list(QWEN3_SUPPORTED_LANGUAGES),
            voices=voices,
            settings_schema=ConfigJsonSchema(
                properties={"expressiveness": expressiveness_property()},
                required=[],
                additionalProperties=False,
            ),
            models=models,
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
            raise RuntimeError("Qwen3TTSBaseProvider has no loaded model.")

        custom_voice = self._resolve_custom_voice(voice_id)
        merged = {**self._config, **(params or {})}
        resolved_language = _resolve_qwen3_language(merged.get("language"))
        temperature = expressiveness_to_temperature(merged.get("expressiveness"))
        ref_audio = str(custom_voice.reference_wav_path)
        ref_text = custom_voice.ref_text
        seed = voice_seed(custom_voice.id)
        seed_fn = self._seed_fn
        generation = self._cancel_generation
        model = self._model

        def _call() -> Any:
            seed_fn(seed)
            # Base models reject preset voice/instruct; only pass ref_audio and optional ref_text.
            return model.generate(
                text=text,
                lang_code=resolved_language,
                ref_audio=ref_audio,
                ref_text=ref_text,
                temperature=temperature,
            )

        async for chunk in stream_sync_results(
            _call,
            lambda: self._cancel_generation != generation,
            default_sample_rate=QWEN3_SAMPLE_RATE,
        ):
            yield chunk
