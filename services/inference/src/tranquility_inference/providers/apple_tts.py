"""Apple System Voices Speech Engine backed by the compiled Swift AVSpeech CLI helper."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import shutil
import struct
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
_MAX_STDERR_BYTES = 8192

_INFERENCE_ROOT = Path(__file__).resolve().parents[3]
_DEFAULT_BINARY_PATH = _INFERENCE_ROOT / "bin" / "tranquility-avspeech"
_DEFAULT_SWIFT_SOURCE = _INFERENCE_ROOT / "native" / "tranquility-avspeech.swift"


def _resolve_default_helper_command(binary_path: Path = _DEFAULT_BINARY_PATH) -> list[str] | None:
    env_bin = os.environ.get("TRANQUILITY_AVSPEECH_BIN")
    if env_bin:
        candidate = Path(env_bin)
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return [str(candidate)]
        return None
    if binary_path.is_file() and os.access(binary_path, os.X_OK):
        return [str(binary_path)]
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


async def _drain_stderr(
    stream: asyncio.StreamReader | None, max_bytes: int = _MAX_STDERR_BYTES
) -> bytes:
    if stream is None:
        return b""
    tail = bytearray()
    while True:
        chunk = await stream.read(4096)
        if not chunk:
            break
        tail.extend(chunk)
        if len(tail) > max_bytes:
            del tail[: len(tail) - max_bytes]
    return bytes(tail)


class AppleTTSProvider(TTSProvider):
    """macOS AVSpeechSynthesizer Speech Engine via an isolated Swift CLI subprocess."""

    PROVIDER_ID = "apple-tts"

    def __init__(
        self,
        *,
        helper_command: list[str] | None = None,
        platform: str | None = None,
        binary_path: Path | None = None,
        swift_source_path: Path | None = None,
    ) -> None:
        self._platform = platform if platform is not None else sys.platform
        self._explicit_helper_command = list(helper_command) if helper_command is not None else None
        self._binary_path = binary_path or _DEFAULT_BINARY_PATH
        self._swift_source_path = swift_source_path or _DEFAULT_SWIFT_SOURCE
        self._state: ModelLifecycleState = "unloaded"
        self._active_model_id: str | None = None
        self._pending_model_id: str | None = None
        self._error_message: str | None = None
        self._config: dict[str, Any] = {}
        self._voices_cache: list[VoiceDescriptor] | None = None
        self._cancel_generation = 0
        self._active_procs: set[asyncio.subprocess.Process] = set()
        self._build_lock = asyncio.Lock()

    def _resolve_helper_command(self) -> list[str] | None:
        if self._explicit_helper_command is not None:
            return list(self._explicit_helper_command)
        return _resolve_default_helper_command(self._binary_path)

    def _can_compile_helper(self) -> bool:
        return (
            self._platform == "darwin"
            and self._explicit_helper_command is None
            and not os.environ.get("TRANQUILITY_AVSPEECH_BIN")
            and self._swift_source_path.is_file()
            and shutil.which("swiftc") is not None
        )

    def _compatibility(self) -> tuple[bool, str | None]:
        if self._platform != "darwin":
            return False, "Apple system voices require macOS."
        if self._resolve_helper_command() is not None or self._can_compile_helper():
            return True, None
        return (
            False,
            "Swift helper 'tranquility-avspeech' is not compiled and swiftc is unavailable "
            "(set TRANQUILITY_AVSPEECH_BIN or compile native/tranquility-avspeech.swift).",
        )

    async def _ensure_helper_command(self) -> list[str]:
        existing = self._resolve_helper_command()
        if existing is not None:
            return existing
        if not self._can_compile_helper():
            _, reason = self._compatibility()
            raise RuntimeError(reason or "Apple speech helper is unavailable.")

        async with self._build_lock:
            existing = self._resolve_helper_command()
            if existing is not None:
                return existing
            self._binary_path.parent.mkdir(parents=True, exist_ok=True)
            tmp_path = self._binary_path.with_suffix(".tmp")
            proc = await asyncio.create_subprocess_exec(
                "swiftc",
                "-O",
                str(self._swift_source_path),
                "-o",
                str(tmp_path),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            try:
                _, stderr = await asyncio.wait_for(proc.communicate(), timeout=60.0)
            finally:
                await _terminate_process(proc)
            if proc.returncode != 0:
                with contextlib.suppress(OSError):
                    tmp_path.unlink(missing_ok=True)
                msg = stderr.decode("utf-8", errors="replace").strip()
                raise RuntimeError(f"Failed to compile tranquility-avspeech: {msg}")
            os.replace(tmp_path, self._binary_path)
            return [str(self._binary_path)]

    async def refresh_voices(self, *, compile_if_missing: bool = False) -> list[VoiceDescriptor]:
        """Asynchronously enumerate installed macOS voices without blocking the event loop."""
        if self._platform != "darwin":
            return []
        cmd = self._resolve_helper_command()
        if cmd is None:
            if not compile_if_missing:
                return list(self._voices_cache or [])
            cmd = await self._ensure_helper_command()

        proc = await asyncio.create_subprocess_exec(
            *cmd,
            "voices",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        try:
            stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=5.0)
        except (TimeoutError, asyncio.CancelledError, OSError):
            await _terminate_process(proc)
            if isinstance(sys.exc_info()[1], asyncio.CancelledError):
                raise
            return list(self._voices_cache or [])
        finally:
            await _terminate_process(proc)

        if proc.returncode == 0:
            self._voices_cache = _parse_voices_json(stdout)
        return list(self._voices_cache or [])

    def _supported_languages(self, voices: list[VoiceDescriptor]) -> list[str]:
        langs = {iso for v in voices if (iso := _iso_language(v.language)) is not None}
        return sorted(langs)

    def _model_state(self) -> ModelLifecycleState:
        if APPLE_DEFAULT_MODEL_ID in (self._active_model_id, self._pending_model_id):
            return self._state
        return "unloaded"

    def list_models(self) -> list[ModelDescriptor]:
        compatible, reason = self._compatibility()
        voices = list(self._voices_cache or [])
        return [
            ModelDescriptor(
                id=APPLE_DEFAULT_MODEL_ID,
                name="Apple System Voices",
                provider_id=self.PROVIDER_ID,
                kind="tts",
                installed=self._resolve_helper_command() is not None,
                state=self._model_state(),
                supported_languages=self._supported_languages(voices),
                voices=voices,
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
        voices = list(self._voices_cache or [])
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
                native_pitch=True,
                expressiveness=False,
            ),
            supported_languages=self._supported_languages(voices),
            voices=voices,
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
            await self.refresh_voices(compile_if_missing=True)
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
        voices = list(self._voices_cache or [])
        if language is not None:
            supported = self._supported_languages(voices)
            normalized = _iso_language(language) or language.strip().lower()
            if normalized not in supported:
                raise ValueError(
                    f"Unsupported language '{language}' for Apple System Voices. "
                    f"Supported: {', '.join(supported)}."
                )
            if voice_id:
                for voice in voices:
                    if voice.id == voice_id and _iso_language(voice.language) == normalized:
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
        helper_command = self._resolve_helper_command()
        if self._state != "ready" or not helper_command:
            raise RuntimeError("AppleTTSProvider has no loaded model.")

        merged = {**self._config, **(params or {})}
        resolved_voice = self._resolve_voice_id(voice_id, merged.get("language"))
        speed = float(merged.get("speed", 1.0))
        pitch = float(merged.get("pitch", 1.0))
        generation = self._cancel_generation

        cmd = [
            *helper_command,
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
        stderr_task = asyncio.create_task(_drain_stderr(proc.stderr))
        sample_rate = APPLE_DEFAULT_SAMPLE_RATE

        try:
            assert proc.stdin is not None
            assert proc.stdout is not None
            with contextlib.suppress(BrokenPipeError, ConnectionResetError):
                proc.stdin.write(text.encode("utf-8"))
                await proc.stdin.drain()
            with contextlib.suppress(BrokenPipeError, ConnectionResetError, OSError):
                proc.stdin.close()

            while True:
                if self._cancel_generation != generation:
                    await _terminate_process(proc)
                    return
                try:
                    header = await proc.stdout.readexactly(5)
                    tag, length = struct.unpack(">BI", header)
                    payload = await proc.stdout.readexactly(length) if length > 0 else b""
                except asyncio.IncompleteReadError:
                    break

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
            stderr_bytes = await stderr_task
            if self._cancel_generation == generation and proc.returncode not in (0, None):
                stderr_text = stderr_bytes.decode("utf-8", errors="replace").strip()
                raise RuntimeError(
                    f"Apple speech helper exited with code {proc.returncode}: {stderr_text}"
                )
        finally:
            self._active_procs.discard(proc)
            await _terminate_process(proc)
            if not stderr_task.done():
                stderr_task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await stderr_task

    async def cancel(self) -> None:
        self._cancel_generation += 1
        procs = list(self._active_procs)
        self._active_procs.clear()
        for proc in procs:
            await _terminate_process(proc)
