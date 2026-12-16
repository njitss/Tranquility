"""Apple System Voices Speech Engine backed by the compiled Swift AVSpeech CLI helper."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import struct
import subprocess
import sys
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any, Literal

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

APPLE_DEFAULT_MODEL_ID = "apple-system-voices"
APPLE_DEFAULT_SAMPLE_RATE = 22050

_TAG_META = 0x01
_TAG_PCM = 0x02
_TAG_DONE = 0x04

_DEFAULT_BINARY_PATH = Path(__file__).resolve().parents[3] / "bin" / "tranquility-avspeech"


def _resolve_default_helper_command() -> list[str] | None:
    env_bin = os.environ.get("TRANQUILITY_AVSPEECH_BIN")
    if env_bin:
        candidate = Path(env_bin)
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return [str(candidate)]
        return None
    if _DEFAULT_BINARY_PATH.is_file() and os.access(_DEFAULT_BINARY_PATH, os.X_OK):
        return [str(_DEFAULT_BINARY_PATH)]
    return None


def _iso_language(bcp47: str) -> str | None:
    prefix = bcp47.strip().lower().split("-")[0].split("_")[0]
    if len(prefix) == 2 and prefix.isalpha():
        return prefix
    return None


def _parse_voices_json(raw: bytes) -> list[VoiceDescriptor]:
    try:
        entries = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return []
    if not isinstance(entries, list):
        return []

    voices: list[VoiceDescriptor] = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        vid = entry.get("id")
        name = entry.get("name")
        language = entry.get("language")
        if not (isinstance(vid, str) and isinstance(name, str) and isinstance(language, str)):
            continue
        raw_gender = entry.get("gender")
        gender: Literal["female", "male", "neutral"] | None = (
            raw_gender if raw_gender in ("female", "male", "neutral") else None
        )
        voices.append(VoiceDescriptor(id=vid, name=name, language=language, gender=gender))
    return voices


async def _terminate_process(proc: asyncio.subprocess.Process) -> None:
    if proc.returncode is not None:
        return
    with contextlib.suppress(ProcessLookupError):
        proc.terminate()
    try:
        await asyncio.wait_for(proc.wait(), timeout=0.5)
    except TimeoutError:
        with contextlib.suppress(ProcessLookupError):
            proc.kill()
        with contextlib.suppress(Exception):
            await proc.wait()


class AppleTTSProvider(TTSProvider):
    """macOS AVSpeechSynthesizer Speech Engine via an isolated Swift CLI subprocess."""

    PROVIDER_ID = "apple-tts"

    def __init__(
        self,
        *,
        helper_command: list[str] | None = None,
        platform: str | None = None,
    ) -> None:
        self._platform = platform if platform is not None else sys.platform
        self._helper_command = (
            list(helper_command)
            if helper_command is not None
            else _resolve_default_helper_command()
        )
        self._state: ModelLifecycleState = "unloaded"
        self._active_model_id: str | None = None
        self._pending_model_id: str | None = None
        self._error_message: str | None = None
        self._config: dict[str, Any] = {}
        self._voices_cache: list[VoiceDescriptor] | None = None
        self._cancel_generation = 0
        self._active_procs: set[asyncio.subprocess.Process] = set()

    def _compatibility(self) -> tuple[bool, str | None]:
        if self._platform != "darwin":
            return False, "Apple system voices require macOS."
        if not self._helper_command:
            return (
                False,
                "Swift helper 'tranquility-avspeech' is not compiled or not found "
                "(set TRANQUILITY_AVSPEECH_BIN or compile native/tranquility-avspeech.swift).",
            )
        return True, None

    def _ensure_voices(self) -> list[VoiceDescriptor]:
        if self._voices_cache is not None:
            return self._voices_cache
        compatible, _ = self._compatibility()
        if not compatible or not self._helper_command:
            self._voices_cache = []
            return self._voices_cache
        try:
            completed = subprocess.run(
                [*self._helper_command, "voices"],
                capture_output=True,
                check=True,
                timeout=3.0,
            )
            self._voices_cache = _parse_voices_json(completed.stdout)
        except (OSError, subprocess.SubprocessError):
            self._voices_cache = []
        return self._voices_cache

    async def _refresh_voices_async(self) -> list[VoiceDescriptor]:
        compatible, _ = self._compatibility()
        if not compatible or not self._helper_command:
            self._voices_cache = []
            return self._voices_cache
        proc = await asyncio.create_subprocess_exec(
            *self._helper_command,
            "voices",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=5.0)
        if proc.returncode == 0:
            self._voices_cache = _parse_voices_json(stdout)
        else:
            self._voices_cache = []
        return self._voices_cache

    def _supported_languages(self, voices: list[VoiceDescriptor]) -> list[str]:
        langs = {iso for v in voices if (iso := _iso_language(v.language)) is not None}
        return sorted(langs)

    def list_models(self) -> list[ModelDescriptor]:
        compatible, reason = self._compatibility()
        voices = self._ensure_voices()
        return [
            ModelDescriptor(
                id=APPLE_DEFAULT_MODEL_ID,
                name="Apple System Voices",
                provider_id=self.PROVIDER_ID,
                kind="tts",
                installed=compatible,
                state=(
                    self._state if self._active_model_id == APPLE_DEFAULT_MODEL_ID else "unloaded"
                ),
                supported_languages=self._supported_languages(voices),
                voices=list(voices),
                hardware=HardwareCompatibility(
                    cpu=True,
                    cuda=False,
                    mps=False,
                    estimated_ram_mb=64,
                    compatible=compatible,
                    reason=reason,
                ),
                settings_schema=ConfigJsonSchema(),
            )
        ]

    def descriptor(self) -> ProviderDescriptor:
        voices = self._ensure_voices()
        return ProviderDescriptor(
            id=self.PROVIDER_ID,
            name="Apple System Voices",
            kind="tts",
            version="1.0.0",
            description=(
                "Native macOS AVSpeechSynthesizer voices including Dutch and Enhanced/Premium."
            ),
            capabilities=ProviderCapabilities(
                streaming_input=False,
                streaming_output=True,
                native_speed=True,
                voice_cloning=False,
                offline=True,
            ),
            supported_languages=self._supported_languages(voices),
            voices=list(voices),
            settings_schema=ConfigJsonSchema(),
            models=self.list_models(),
            active_model_id=self._active_model_id,
            state=self._state,
            error_message=self._error_message,
        )

    async def load_model(self, model_id: str, config: dict[str, Any] | None = None) -> None:
        if model_id != APPLE_DEFAULT_MODEL_ID:
            self._state = "error"
            self._active_model_id = None
            self._error_message = f"Unknown model '{model_id}' for provider '{self.PROVIDER_ID}'."
            raise ValueError(self._error_message)

        compatible, reason = self._compatibility()
        if not compatible:
            self._state = "error"
            self._active_model_id = None
            self._error_message = reason or "Apple system voices are unavailable on this host."
            raise RuntimeError(self._error_message)

        self._state = "loading"
        self._pending_model_id = model_id
        self._error_message = None
        self._config = dict(config or {})
        try:
            await self._refresh_voices_async()
        except Exception as exc:
            self._state = "error"
            self._active_model_id = None
            self._pending_model_id = None
            self._error_message = str(exc)
            raise
        self._active_model_id = model_id
        self._pending_model_id = None
        self._state = "ready"

    async def unload(self) -> None:
        await self.cancel()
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

    def _resolve_voice_id(self, voice_id: str | None, language: str | None) -> str | None:
        voices = self._ensure_voices()
        if language is not None:
            supported = self._supported_languages(voices)
            normalized = _iso_language(language) or language.strip().lower()
            if normalized not in supported:
                raise ValueError(
                    f"Unsupported language '{language}' for Apple System Voices. "
                    f"Supported: {', '.join(supported)}."
                )
            if voice_id and any(v.id == voice_id for v in voices):
                return voice_id
            for voice in voices:
                if _iso_language(voice.language) == normalized:
                    return voice.id
        return voice_id

    async def synthesize_stream(
        self,
        text: str,
        voice_id: str | None = None,
        params: dict[str, Any] | None = None,
    ) -> AsyncIterator[AudioChunk]:
        if self._state != "ready" or not self._helper_command:
            raise RuntimeError("AppleTTSProvider has no loaded model.")

        merged = {**self._config, **(params or {})}
        resolved_voice = self._resolve_voice_id(voice_id, merged.get("language"))
        speed = float(merged.get("speed", 1.0))
        pitch = float(merged.get("pitch", 1.0))
        generation = self._cancel_generation

        cmd = [
            *self._helper_command,
            "synthesize",
            "--rate",
            f"{speed:.3f}",
            "--pitch",
            f"{pitch:.3f}",
        ]
        if resolved_voice:
            cmd.extend(["--voice", resolved_voice])

        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        self._active_procs.add(proc)
        sample_rate = APPLE_DEFAULT_SAMPLE_RATE

        try:
            assert proc.stdin is not None
            assert proc.stdout is not None
            proc.stdin.write(text.encode("utf-8"))
            await proc.stdin.drain()
            proc.stdin.close()

            while True:
                if self._cancel_generation != generation:
                    await _terminate_process(proc)
                    return
                try:
                    header = await proc.stdout.readexactly(5)
                except asyncio.IncompleteReadError:
                    break
                tag, length = struct.unpack(">BI", header)
                payload = await proc.stdout.readexactly(length) if length > 0 else b""

                if self._cancel_generation != generation:
                    await _terminate_process(proc)
                    return

                if tag == _TAG_META:
                    meta = json.loads(payload.decode("utf-8"))
                    sample_rate = int(meta.get("sample_rate", APPLE_DEFAULT_SAMPLE_RATE))
                elif tag == _TAG_PCM:
                    if payload:
                        yield AudioChunk(pcm_bytes=payload, sample_rate=sample_rate)
                elif tag == _TAG_DONE:
                    break

            await proc.wait()
            if self._cancel_generation == generation and proc.returncode not in (0, None):
                stderr_text = ""
                if proc.stderr is not None:
                    stderr_text = (
                        (await proc.stderr.read()).decode("utf-8", errors="replace").strip()
                    )
                raise RuntimeError(
                    f"Apple speech helper exited with code {proc.returncode}: {stderr_text}"
                )
        finally:
            self._active_procs.discard(proc)
            await _terminate_process(proc)

    async def cancel(self) -> None:
        self._cancel_generation += 1
        procs = list(self._active_procs)
        self._active_procs.clear()
        for proc in procs:
            await _terminate_process(proc)
