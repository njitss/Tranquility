from __future__ import annotations

import asyncio
from typing import Any

from tranquility_inference.core.registry import ProviderRegistry
from tranquility_inference.providers.base import STTProvider, TTSProvider
from tranquility_inference.schemas import ActiveSlotStatus, ModelStateResponse, ProviderKind


class ModelLifecycleManager:
    """Manages lazy loading and clean hot-swapping of active STT and TTS models."""

    def __init__(self, registry: ProviderRegistry) -> None:
        self._registry = registry
        self._locks: dict[ProviderKind, asyncio.Lock] = {
            "stt": asyncio.Lock(),
            "tts": asyncio.Lock(),
        }
        self._active_provider_ids: dict[ProviderKind, str | None] = {
            "stt": None,
            "tts": None,
        }
        self._last_errors: dict[ProviderKind, str | None] = {
            "stt": None,
            "tts": None,
        }

    def get_active_stt(self) -> STTProvider | None:
        pid = self._active_provider_ids["stt"]
        if pid is None:
            return None
        provider = self._registry.get_stt(pid)
        return provider if provider.status().state == "ready" else None

    def get_active_tts(self) -> TTSProvider | None:
        pid = self._active_provider_ids["tts"]
        if pid is None:
            return None
        provider = self._registry.get_tts(pid)
        return provider if provider.status().state == "ready" else None

    def slot_status(self, kind: ProviderKind) -> ActiveSlotStatus:
        pid = self._active_provider_ids[kind]
        if pid is None:
            err = self._last_errors[kind]
            return ActiveSlotStatus(
                provider_id=None,
                model_id=None,
                state="error" if err else "unloaded",
                error_message=err,
            )
        provider = self._registry.get(kind, pid)
        return provider.status()

    async def load_model(
        self,
        kind: ProviderKind,
        provider_id: str,
        model_id: str,
        config: dict[str, Any] | None = None,
    ) -> ModelStateResponse:
        async with self._locks[kind]:
            target_provider = self._registry.get(kind, provider_id)
            current_pid = self._active_provider_ids[kind]

            if current_pid is not None and current_pid != provider_id:
                current_provider = self._registry.get(kind, current_pid)
                self._active_provider_ids[kind] = None
                await current_provider.unload()

            if current_pid == provider_id:
                await target_provider.unload()

            self._last_errors[kind] = None
            self._active_provider_ids[kind] = provider_id
            try:
                await target_provider.load_model(model_id, config=config or {})
            except Exception as exc:
                self._active_provider_ids[kind] = None
                self._last_errors[kind] = str(exc)
                return ModelStateResponse(
                    kind=kind,
                    provider_id=provider_id,
                    model_id=None,
                    state="error",
                    error_message=str(exc),
                )

            self._active_provider_ids[kind] = provider_id
            slot = target_provider.status()
            return ModelStateResponse(
                kind=kind,
                provider_id=slot.provider_id,
                model_id=slot.model_id,
                state=slot.state,
                error_message=slot.error_message,
            )

    async def unload_model(self, kind: ProviderKind) -> ModelStateResponse:
        async with self._locks[kind]:
            current_pid = self._active_provider_ids[kind]
            if current_pid is not None:
                provider = self._registry.get(kind, current_pid)
                await provider.unload()
                self._active_provider_ids[kind] = None
            self._last_errors[kind] = None
            return ModelStateResponse(
                kind=kind,
                provider_id=None,
                model_id=None,
                state="unloaded",
                error_message=None,
            )

    async def unload_all(self) -> None:
        await self.unload_model("stt")
        await self.unload_model("tts")
