from __future__ import annotations

import pytest

from tranquility_inference.core.lifecycle import ModelLifecycleManager
from tranquility_inference.core.registry import ProviderNotFoundError, ProviderRegistry
from tranquility_inference.providers.mock_stt import MockSTTProvider
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.schemas import (
    ActiveSlotStatus,
    ConfigJsonSchema,
    HardwareCompatibility,
    ModelDescriptor,
    ProviderCapabilities,
    ProviderDescriptor,
)


class SpySTTProvider(MockSTTProvider):
    def __init__(self, provider_id: str) -> None:
        super().__init__()
        self._custom_id = provider_id
        self.unload_calls = 0

    def descriptor(self) -> ProviderDescriptor:
        base = super().descriptor()
        models = [m.model_copy(update={"provider_id": self._custom_id}) for m in base.models]
        return base.model_copy(
            update={"id": self._custom_id, "name": f"Spy {self._custom_id}", "models": models}
        )

    def list_models(self) -> list[ModelDescriptor]:
        return [
            ModelDescriptor(
                id="spy-model",
                name="Spy Model",
                provider_id=self._custom_id,
                kind="stt",
                installed=True,
                state=self._state if self._active_model_id == "spy-model" else "unloaded",
                supported_languages=["en"],
                voices=[],
                hardware=HardwareCompatibility(
                    cpu=True,
                    cuda=False,
                    mps=False,
                    estimated_ram_mb=32,
                    compatible=True,
                ),
                settings_schema=ConfigJsonSchema(),
            )
        ]

    def status(self) -> ActiveSlotStatus:
        base = super().status()
        if base.provider_id is not None:
            return base.model_copy(update={"provider_id": self._custom_id})
        return base

    async def unload(self) -> None:
        self.unload_calls += 1
        await super().unload()


@pytest.mark.asyncio
async def test_registry_discovers_providers_and_rejects_duplicates() -> None:
    registry = ProviderRegistry()
    stt = MockSTTProvider()
    tts = MockTTSProvider()
    registry.register_stt(stt)
    registry.register_tts(tts)

    listing = registry.list_all()
    assert [p.id for p in listing.stt] == ["mock-stt"]
    assert [p.id for p in listing.tts] == ["mock-tts"]

    with pytest.raises(ValueError, match="already registered"):
        registry.register_stt(MockSTTProvider())

    with pytest.raises(ProviderNotFoundError):
        registry.get_stt("missing-stt")


@pytest.mark.asyncio
async def test_lifecycle_boots_unloaded_and_hotswaps_cleanly() -> None:
    registry = ProviderRegistry()
    first = SpySTTProvider("spy-stt-a")
    second = SpySTTProvider("spy-stt-b")
    registry.register_stt(first)
    registry.register_stt(second)

    lifecycle = ModelLifecycleManager(registry)
    assert lifecycle.slot_status("stt").state == "unloaded"
    assert lifecycle.get_active_stt() is None

    loaded_a = await lifecycle.load_model("stt", "spy-stt-a", "spy-model")
    assert loaded_a.state == "ready"
    assert loaded_a.provider_id == "spy-stt-a"
    assert lifecycle.get_active_stt() is first

    loaded_b = await lifecycle.load_model("stt", "spy-stt-b", "spy-model")
    assert loaded_b.state == "ready"
    assert loaded_b.provider_id == "spy-stt-b"
    assert first.unload_calls == 1
    assert first.status().state == "unloaded"
    assert lifecycle.get_active_stt() is second

    unloaded = await lifecycle.unload_model("stt")
    assert unloaded.state == "unloaded"
    assert second.unload_calls == 1
    assert lifecycle.get_active_stt() is None


@pytest.mark.asyncio
async def test_lifecycle_captures_load_errors() -> None:
    registry = ProviderRegistry()
    registry.register_tts(MockTTSProvider())
    lifecycle = ModelLifecycleManager(registry)

    result = await lifecycle.load_model("tts", "mock-tts", "nonexistent-model")
    assert result.state == "error"
    assert result.error_message is not None
    assert "Unknown model" in result.error_message
    assert lifecycle.get_active_tts() is None
    assert lifecycle.slot_status("tts").state == "error"


@pytest.mark.asyncio
async def test_mock_stt_stream_and_cancel() -> None:
    stt = MockSTTProvider()
    await stt.load_model("mock-stt-accurate", {"mock_transcript": "Streamed audio"})

    async def chunks():
        yield b"\x00\x01" * 16
        yield b"\x02\x03" * 16

    res = await stt.transcribe_stream(chunks(), options={"language": "en"})
    assert res.text == "Streamed audio"
    assert res.model_id == "mock-stt-accurate"
    await stt.cancel()
    assert isinstance(stt.descriptor().capabilities, ProviderCapabilities)
