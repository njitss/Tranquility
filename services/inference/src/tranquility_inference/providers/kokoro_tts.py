"""Kokoro-82M Speech Engine powered by mlx-audio on Apple Silicon."""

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
    ModelDescriptor,
    ModelLifecycleState,
    ProviderCapabilities,
    ProviderDescriptor,
    VoiceDescriptor,
)

KOKORO_SAMPLE_RATE = MLX_DEFAULT_SAMPLE_RATE
KOKORO_DEFAULT_MODEL_ID = "mlx-community/Kokoro-82M-bf16"
KOKORO_DEFAULT_VOICE_ID = "af_heart"

# 9 supported languages matching Kokoro-82M's 9 single-letter lang_code packs
# (en covers US English 'a', en-GB covers UK English 'b').
KOKORO_SUPPORTED_LANGUAGES: list[str] = [
    "en",
    "en-GB",
    "es",
    "fr",
    "hi",
    "it",
    "ja",
    "pt",
    "zh",
]

_LANG_TO_KOKORO_CODE: dict[str, str] = {
    "en": "a",
    "en-us": "a",
    "en-gb": "b",
    "es": "e",
    "fr": "f",
    "hi": "h",
    "it": "i",
    "ja": "j",
    "pt": "p",
    "pt-br": "p",
    "zh": "z",
    "zh-cn": "z",
}

_KOKORO_CODE_DEFAULT_VOICE: dict[str, str] = {
    "a": "af_heart",
    "b": "bf_emma",
    "e": "ef_dora",
    "f": "ff_siwis",
    "h": "hf_alpha",
    "i": "if_sara",
    "j": "jf_alpha",
    "p": "pf_dora",
    "z": "zf_xiaobei",
}

# Authentic 54 Kokoro-82M v1.0 voices: (voice_id, display_name, language, gender)
_KOKORO_VOICE_SPECS: tuple[tuple[str, str, str, Literal["female", "male"]], ...] = (
    # American English (a) - 11 female, 9 male
    ("af_heart", "Heart (US English)", "en", "female"),
    ("af_alloy", "Alloy (US English)", "en", "female"),
    ("af_aoede", "Aoede (US English)", "en", "female"),
    ("af_bella", "Bella (US English)", "en", "female"),
    ("af_jessica", "Jessica (US English)", "en", "female"),
    ("af_kore", "Kore (US English)", "en", "female"),
    ("af_nicole", "Nicole (US English)", "en", "female"),
    ("af_nova", "Nova (US English)", "en", "female"),
    ("af_river", "River (US English)", "en", "female"),
    ("af_sarah", "Sarah (US English)", "en", "female"),
    ("af_sky", "Sky (US English)", "en", "female"),
    ("am_adam", "Adam (US English)", "en", "male"),
    ("am_echo", "Echo (US English)", "en", "male"),
    ("am_eric", "Eric (US English)", "en", "male"),
    ("am_fenrir", "Fenrir (US English)", "en", "male"),
    ("am_liam", "Liam (US English)", "en", "male"),
    ("am_michael", "Michael (US English)", "en", "male"),
    ("am_onyx", "Onyx (US English)", "en", "male"),
    ("am_puck", "Puck (US English)", "en", "male"),
    ("am_santa", "Santa (US English)", "en", "male"),
    # British English (b) - 4 female, 4 male
    ("bf_alice", "Alice (UK English)", "en-GB", "female"),
    ("bf_emma", "Emma (UK English)", "en-GB", "female"),
    ("bf_isabella", "Isabella (UK English)", "en-GB", "female"),
    ("bf_lily", "Lily (UK English)", "en-GB", "female"),
    ("bm_daniel", "Daniel (UK English)", "en-GB", "male"),
    ("bm_fable", "Fable (UK English)", "en-GB", "male"),
    ("bm_george", "George (UK English)", "en-GB", "male"),
    ("bm_lewis", "Lewis (UK English)", "en-GB", "male"),
    # Japanese (j) - 4 female, 1 male
    ("jf_alpha", "Alpha (Japanese)", "ja", "female"),
    ("jf_gongitsune", "Gongitsune (Japanese)", "ja", "female"),
    ("jf_nezumi", "Nezumi (Japanese)", "ja", "female"),
    ("jf_tebukuro", "Tebukuro (Japanese)", "ja", "female"),
    ("jm_kumo", "Kumo (Japanese)", "ja", "male"),
    # Mandarin Chinese (z) - 4 female, 4 male
    ("zf_xiaobei", "Xiaobei (Chinese)", "zh", "female"),
    ("zf_xiaoni", "Xiaoni (Chinese)", "zh", "female"),
    ("zf_xiaoxiao", "Xiaoxiao (Chinese)", "zh", "female"),
    ("zf_xiaoyi", "Xiaoyi (Chinese)", "zh", "female"),
    ("zm_yunjian", "Yunjian (Chinese)", "zh", "male"),
    ("zm_yunxi", "Yunxi (Chinese)", "zh", "male"),
    ("zm_yunxia", "Yunxia (Chinese)", "zh", "male"),
    ("zm_yunyang", "Yunyang (Chinese)", "zh", "male"),
    # Spanish (e) - 1 female, 2 male
    ("ef_dora", "Dora (Spanish)", "es", "female"),
    ("em_alex", "Alex (Spanish)", "es", "male"),
    ("em_santa", "Santa (Spanish)", "es", "male"),
    # French (f) - 1 female
    ("ff_siwis", "Siwis (French)", "fr", "female"),
    # Hindi (h) - 2 female, 2 male
    ("hf_alpha", "Alpha (Hindi)", "hi", "female"),
    ("hf_beta", "Beta (Hindi)", "hi", "female"),
    ("hm_omega", "Omega (Hindi)", "hi", "male"),
    ("hm_psi", "Psi (Hindi)", "hi", "male"),
    # Italian (i) - 1 female, 1 male
    ("if_sara", "Sara (Italian)", "it", "female"),
    ("im_nicola", "Nicola (Italian)", "it", "male"),
    # Brazilian Portuguese (p) - 1 female, 2 male
    ("pf_dora", "Dora (Portuguese)", "pt", "female"),
    ("pm_alex", "Alex (Portuguese)", "pt", "male"),
    ("pm_santa", "Santa (Portuguese)", "pt", "male"),
)

KOKORO_VOICES: tuple[VoiceDescriptor, ...] = tuple(
    VoiceDescriptor(id=vid, name=name, language=lang, gender=gender)
    for vid, name, lang, gender in _KOKORO_VOICE_SPECS
)
_KOKORO_VOICE_IDS: frozenset[str] = frozenset(v.id for v in KOKORO_VOICES)


def _resolve_voice_and_lang_code(voice_id: str | None, language: str | None) -> tuple[str, str]:
    """Resolve Kokoro voice ID and single-letter lang_code, rejecting unsupported languages."""
    if language is not None:
        normalized = language.strip().lower()
        if normalized not in _LANG_TO_KOKORO_CODE:
            raise ValueError(
                f"Unsupported language '{language}' for Kokoro-82M. "
                f"Supported: {', '.join(KOKORO_SUPPORTED_LANGUAGES)}."
            )
        lang_code = _LANG_TO_KOKORO_CODE[normalized]
        # Preserve British English 'b' when caller passes generic 'en' with a UK voice.
        if normalized == "en" and voice_id and voice_id in _KOKORO_VOICE_IDS and voice_id[0] == "b":
            lang_code = "b"
        resolved_voice = (
            voice_id
            if voice_id and voice_id in _KOKORO_VOICE_IDS
            else _KOKORO_CODE_DEFAULT_VOICE[lang_code]
        )
        return resolved_voice, lang_code

    resolved_voice = (
        voice_id if voice_id and voice_id in _KOKORO_VOICE_IDS else KOKORO_DEFAULT_VOICE_ID
    )
    return resolved_voice, resolved_voice[0]


class KokoroTTSProvider(TTSProvider):
    """Default local Speech Engine backed by Kokoro-82M via mlx-audio."""

    PROVIDER_ID = "kokoro-tts"

    def __init__(
        self,
        *,
        model_loader: Callable[[str], Any] | None = None,
        runtime_probe: Callable[[], tuple[bool, str | None]] | None = None,
        cache_probe: Callable[[str], bool] | None = None,
    ) -> None:
        self._model_loader = model_loader or default_mlx_model_loader
        self._runtime_probe = runtime_probe or (lambda: probe_mlx_runtime(require_espeak=True))
        self._cache_probe = cache_probe or is_hf_model_cached
        self._state: ModelLifecycleState = "unloaded"
        self._active_model_id: str | None = None
        self._pending_model_id: str | None = None
        self._error_message: str | None = None
        self._model: Any = None
        self._config: dict[str, Any] = {}
        self._cancel_generation = 0
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="kokoro-mlx")

    def list_models(self) -> list[ModelDescriptor]:
        compatible, reason = self._runtime_probe()
        return [
            ModelDescriptor(
                id=KOKORO_DEFAULT_MODEL_ID,
                name="Kokoro-82M (BF16)",
                provider_id=self.PROVIDER_ID,
                kind="tts",
                installed=self._cache_probe(KOKORO_DEFAULT_MODEL_ID),
                state=(
                    self._state if self._active_model_id == KOKORO_DEFAULT_MODEL_ID else "unloaded"
                ),
                supported_languages=list(KOKORO_SUPPORTED_LANGUAGES),
                voices=list(KOKORO_VOICES),
                hardware=HardwareCompatibility(
                    cpu=False,
                    cuda=False,
                    mps=True,
                    estimated_ram_mb=800,
                    compatible=compatible,
                    reason=reason,
                ),
                settings_schema=ConfigJsonSchema(),
            )
        ]

    def descriptor(self) -> ProviderDescriptor:
        return ProviderDescriptor(
            id=self.PROVIDER_ID,
            name="Kokoro-82M",
            kind="tts",
            version="1.0.0",
            description="Fast local 82M-parameter Speech Engine via mlx-audio on Apple Silicon.",
            capabilities=ProviderCapabilities(
                streaming_input=False,
                streaming_output=True,
                native_speed=True,
                voice_cloning=False,
                offline=True,
            ),
            supported_languages=list(KOKORO_SUPPORTED_LANGUAGES),
            voices=list(KOKORO_VOICES),
            settings_schema=ConfigJsonSchema(),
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
            self._error_message = reason or "Kokoro-82M runtime is unavailable on this host."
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
            raise RuntimeError("KokoroTTSProvider has no loaded model.")

        merged = {**self._config, **(params or {})}
        language = merged.get("language")
        resolved_voice, lang_code = _resolve_voice_and_lang_code(voice_id, language)
        speed = float(merged.get("speed", 1.0))
        generation = self._cancel_generation
        model = self._model

        async for chunk in stream_sync_results(
            self._executor,
            lambda: model.generate(
                text=text,
                voice=resolved_voice,
                speed=speed,
                lang_code=lang_code,
            ),
            lambda: self._cancel_generation != generation,
            default_sample_rate=KOKORO_SAMPLE_RATE,
        ):
            yield chunk

    async def cancel(self) -> None:
        self._cancel_generation += 1
