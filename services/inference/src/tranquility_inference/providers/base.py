"""Provider interfaces for STT and TTS engines."""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any

from tranquility_inference.schemas import (
    ActiveSlotStatus,
    ModelDescriptor,
    ProviderDescriptor,
    STTTranscribeResponse,
)


@dataclass(frozen=True)
class WordTiming:
    """Single word boundary emitted during TTS synthesis."""

    word_index: int
    word: str
    char_start: int
    char_end: int


@dataclass(frozen=True)
class AudioChunk:
    """Synthesized PCM chunk plus optional word boundary metadata."""

    pcm_bytes: bytes
    sample_rate: int
    words: list[WordTiming] = field(default_factory=list)


class STTProvider(ABC):
    """Abstract base class for pluggable speech-to-text providers."""

    @abstractmethod
    def descriptor(self) -> ProviderDescriptor:
        """Return provider metadata, capabilities, and config schema."""

    @abstractmethod
    def list_models(self) -> list[ModelDescriptor]:
        """Return available model descriptors for this provider."""

    @abstractmethod
    async def load_model(self, model_id: str, config: dict[str, Any] | None = None) -> None:
        """Load the given model into memory with provider-specific configuration."""

    @abstractmethod
    async def unload(self) -> None:
        """Release the currently loaded model and free resources."""

    @abstractmethod
    def status(self) -> ActiveSlotStatus:
        """Return the current lifecycle status of this provider."""

    @abstractmethod
    async def transcribe_audio(
        self, audio_bytes: bytes, options: dict[str, Any] | None = None
    ) -> STTTranscribeResponse:
        """Transcribe an audio buffer to text."""

    async def transcribe_stream(
        self, chunks: AsyncIterator[bytes], options: dict[str, Any] | None = None
    ) -> STTTranscribeResponse:
        """Optional streaming transcription; defaults to buffering chunks."""
        collected = bytearray()
        async for chunk in chunks:
            collected.extend(chunk)
        return await self.transcribe_audio(bytes(collected), options=options)

    @abstractmethod
    async def cancel(self) -> None:
        """Cancel an in-flight transcription if supported."""


class TTSProvider(ABC):
    """Abstract base class for pluggable text-to-speech providers."""

    @abstractmethod
    def descriptor(self) -> ProviderDescriptor:
        """Return provider metadata, capabilities, voices, and config schema."""

    @abstractmethod
    def list_models(self) -> list[ModelDescriptor]:
        """Return available model descriptors for this provider."""

    @abstractmethod
    async def load_model(self, model_id: str, config: dict[str, Any] | None = None) -> None:
        """Load the given model into memory with provider-specific configuration."""

    @abstractmethod
    async def unload(self) -> None:
        """Release the currently loaded model and free resources."""

    @abstractmethod
    def status(self) -> ActiveSlotStatus:
        """Return the current lifecycle status of this provider."""

    @abstractmethod
    def synthesize_stream(
        self,
        text: str,
        voice_id: str | None = None,
        params: dict[str, Any] | None = None,
    ) -> AsyncIterator[AudioChunk]:
        """Yield streaming audio chunks for a single text unit."""

    @abstractmethod
    async def cancel(self) -> None:
        """Cancel any in-flight synthesis."""
