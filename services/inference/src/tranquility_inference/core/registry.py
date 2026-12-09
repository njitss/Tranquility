from __future__ import annotations

from tranquility_inference.providers.base import STTProvider, TTSProvider
from tranquility_inference.schemas import ProviderDescriptor, ProviderKind, ProvidersResponse


class ProviderNotFoundError(KeyError):
    """Raised when a requested provider ID is not registered."""


class ProviderRegistry:
    """Central registry for pluggable STT and TTS providers."""

    def __init__(self) -> None:
        self._stt: dict[str, STTProvider] = {}
        self._tts: dict[str, TTSProvider] = {}

    def register_stt(self, provider: STTProvider) -> None:
        desc = provider.descriptor()
        if desc.id in self._stt:
            raise ValueError(f"STT provider '{desc.id}' is already registered.")
        self._stt[desc.id] = provider

    def register_tts(self, provider: TTSProvider) -> None:
        desc = provider.descriptor()
        if desc.id in self._tts:
            raise ValueError(f"TTS provider '{desc.id}' is already registered.")
        self._tts[desc.id] = provider

    def get_stt(self, provider_id: str) -> STTProvider:
        if provider_id not in self._stt:
            raise ProviderNotFoundError(f"Unknown STT provider '{provider_id}'.")
        return self._stt[provider_id]

    def get_tts(self, provider_id: str) -> TTSProvider:
        if provider_id not in self._tts:
            raise ProviderNotFoundError(f"Unknown TTS provider '{provider_id}'.")
        return self._tts[provider_id]

    def get(self, kind: ProviderKind, provider_id: str) -> STTProvider | TTSProvider:
        return self.get_stt(provider_id) if kind == "stt" else self.get_tts(provider_id)

    def list_stt(self) -> list[ProviderDescriptor]:
        return [provider.descriptor() for provider in self._stt.values()]

    def list_tts(self) -> list[ProviderDescriptor]:
        return [provider.descriptor() for provider in self._tts.values()]

    def list_all(self) -> ProvidersResponse:
        return ProvidersResponse(stt=self.list_stt(), tts=self.list_tts())
