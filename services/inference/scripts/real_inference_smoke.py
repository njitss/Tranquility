#!/usr/bin/env python3
"""Manual/nightly real-inference smoke test for the local inference worker.

Starts the worker in non-mock mode, loads an installed real speech engine,
synthesizes one sentence through the streaming WebSocket endpoint, validates the
f32le audio event shape, and transcribes a short buffer when a real installed STT
provider is available. Worker logs and a JSON summary are written to the
artifact directory for CI upload, and failures exit nonzero with a log tail.
"""

from __future__ import annotations

import argparse
import base64
import contextlib
import json
import os
import secrets
import signal
import socket
import subprocess
import sys
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
from websockets.sync.client import connect


@dataclass(frozen=True)
class SelectedModel:
    provider: dict[str, Any]
    model: dict[str, Any]


def select_real_model(
    providers: dict[str, Any],
    kind: str,
    requested_provider: str = "auto",
) -> SelectedModel | None:
    """Return the best installed compatible non-mock model for a provider kind."""
    candidates: list[SelectedModel] = []
    for provider in providers.get(kind, []):
        provider_id = str(provider.get("id", ""))
        if provider_id.startswith("mock-"):
            continue
        if requested_provider != "auto" and provider_id != requested_provider:
            continue
        for model in provider.get("models", []):
            hardware = model.get("hardware") or {}
            if not hardware.get("compatible"):
                continue
            if not model.get("installed"):
                continue
            candidates.append(SelectedModel(provider=provider, model=model))
    if not candidates:
        return None
    if kind == "tts":
        candidates.sort(
            key=lambda candidate: (
                candidate.provider.get("id") != "apple-tts",
                str(candidate.provider.get("id")),
                str(candidate.model.get("id")),
            )
        )
    return candidates[0]


def require_real_model(
    providers: dict[str, Any],
    kind: str,
    requested_provider: str = "auto",
) -> SelectedModel:
    selected = select_real_model(providers, kind, requested_provider)
    if selected is not None:
        return selected
    real_provider_ids = [
        str(provider.get("id"))
        for provider in providers.get(kind, [])
        if not str(provider.get("id", "")).startswith("mock-")
    ]
    if requested_provider != "auto":
        if requested_provider not in real_provider_ids:
            available = ", ".join(real_provider_ids) or "none"
            raise ValueError(
                f"Requested {kind} provider '{requested_provider}' is unavailable; "
                f"registered real providers: {available}."
            )
        raise ValueError(
            f"Requested {kind} provider '{requested_provider}' has no installed compatible model. "
            "Prepare its local model weights or helper before running the smoke."
        )
    available = ", ".join(real_provider_ids) or "none"
    raise ValueError(
        f"No installed compatible real {kind} provider is available "
        f"(registered real providers: {available}). "
        "Prepare a local model/helper before running the smoke."
    )


def _fanout(event: str, message: str) -> None:
    print(f"[real-inference-smoke] {event}: {message}", flush=True)


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _read_tail(path: Path, max_lines: int = 80) -> str:
    if not path.exists():
        return ""
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    return "\n".join(lines[-max_lines:])


def _write_result(artifact_dir: Path, result: dict[str, Any]) -> Path:
    result_path = artifact_dir / "result.json"
    result_path.write_text(json.dumps(result, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return result_path


def _terminate_worker(proc: subprocess.Popen[bytes] | None, timeout: float = 10.0) -> int | None:
    if proc is None:
        return None
    if proc.poll() is not None:
        return proc.returncode
    with contextlib.suppress(ProcessLookupError):
        if os.name == "posix":
            os.killpg(proc.pid, signal.SIGTERM)
        else:
            proc.terminate()
    try:
        return proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        with contextlib.suppress(ProcessLookupError):
            if os.name == "posix":
                os.killpg(proc.pid, signal.SIGKILL)
            else:
                proc.kill()
        return proc.wait(timeout=timeout)


def _wait_for_health(
    client: httpx.Client,
    proc: subprocess.Popen[bytes],
    worker_log: Path,
    timeout: float,
) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    last_error = "no response"
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            raise RuntimeError(
                f"Worker exited before becoming healthy (code {proc.returncode}). "
                f"Worker log:\n{_read_tail(worker_log)}"
            )
        try:
            response = client.get("/health")
            if response.status_code == 200:
                health = response.json()
                if health.get("status") != "ok":
                    raise RuntimeError(f"Unexpected health status: {health}")
                if health.get("mock_mode") is not False:
                    raise RuntimeError(f"Smoke must run in non-mock mode, got health: {health}")
                return health
            last_error = f"HTTP {response.status_code}: {response.text[:300]}"
        except httpx.HTTPError as exc:
            last_error = str(exc)
        time.sleep(0.2)
    raise TimeoutError(f"Timed out waiting for worker health after {timeout}s: {last_error}")


def _load_model(
    client: httpx.Client,
    kind: str,
    selected: SelectedModel,
    timeout: float,
) -> dict[str, Any]:
    provider_id = str(selected.provider["id"])
    model_id = str(selected.model["id"])
    response = client.post(
        "/v1/models/load",
        json={"kind": kind, "provider_id": provider_id, "model_id": model_id, "config": {}},
        timeout=timeout,
    )
    if response.status_code != 200:
        raise RuntimeError(
            f"Failed to load {kind} model '{model_id}' from '{provider_id}': "
            f"HTTP {response.status_code}: {response.text[:500]}"
        )
    payload = response.json()
    if payload.get("state") != "ready":
        raise RuntimeError(
            f"{kind} model '{model_id}' did not reach ready state: {payload}. "
            "Only installed local models are supported by this smoke; prepare weights/helper first."
        )
    return payload


def _unload_model(client: httpx.Client, kind: str) -> dict[str, Any]:
    response = client.post("/v1/models/unload", json={"kind": kind}, timeout=15.0)
    if response.status_code != 200:
        raise RuntimeError(
            f"Failed to unload {kind} model: HTTP {response.status_code}: {response.text[:500]}"
        )
    return response.json()


def run_synthesis_smoke(
    client: httpx.Client,
    port: int,
    token: str,
    timeout: float,
    text: str,
    language: str | None,
) -> dict[str, Any]:
    speak_payload: dict[str, Any] = {"text": text, "sentence_pause_ms": 0}
    if language is not None:
        speak_payload["language"] = language
    ws_url = f"ws://127.0.0.1:{port}/v1/tts/stream"
    with connect(
        ws_url,
        additional_headers={"Authorization": f"Bearer {token}"},
        open_timeout=timeout,
        close_timeout=5.0,
    ) as ws:
        response = client.post("/v1/tts/speak", json=speak_payload, timeout=timeout)
        if response.status_code != 200:
            raise RuntimeError(
                f"TTS speak failed: HTTP {response.status_code}: {response.text[:500]}"
            )
        speak = response.json()
        session_id = str(speak.get("session_id", ""))
        if not session_id:
            raise RuntimeError(f"TTS speak response is missing session_id: {speak}")
        sentence_count = int(speak.get("sentence_count", 0))
        if sentence_count < 1:
            raise RuntimeError(f"TTS speak response reported no sentences: {speak}")

        deadline = time.monotonic() + timeout
        pending_audio_bytes: int | None = None
        pending_ack_index: int | None = None
        finalized_indices: set[int] = set()
        total_audio_bytes = 0
        audio_frames = 0
        event_types: list[str] = []
        sample_rates: set[int] = set()

        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError(
                    f"Timed out waiting for TTS stream completion after {timeout}s; "
                    f"events={event_types}"
                )
            try:
                message = ws.recv(timeout=remaining)
            except TimeoutError as exc:
                raise TimeoutError(
                    f"Timed out waiting for TTS stream completion after {timeout}s; "
                    f"events={event_types}"
                ) from exc

            if isinstance(message, bytes):
                if pending_audio_bytes is None:
                    raise RuntimeError("Received binary audio before sentence metadata.")
                audio = message
                if len(audio) != pending_audio_bytes:
                    raise RuntimeError(
                        f"Sentence audio length mismatch: expected {pending_audio_bytes}, "
                        f"received {len(audio)}."
                    )
                if len(audio) % 4 != 0:
                    raise RuntimeError(
                        f"Sentence audio must be f32le PCM (4-byte frames), got {len(audio)} bytes."
                    )
                total_audio_bytes += len(audio)
                audio_frames += 1
                pending_audio_bytes = None
                if pending_ack_index is not None:
                    ws.send(
                        json.dumps(
                            {
                                "type": "ack",
                                "session_id": session_id,
                                "sentence_index": pending_ack_index,
                            }
                        )
                    )
                    finalized_indices.add(pending_ack_index)
                    pending_ack_index = None
                continue

            event = json.loads(message)
            if event.get("session_id") != session_id:
                raise RuntimeError(f"Received event for unexpected session: {event}")
            event_type = str(event.get("type", ""))
            event_types.append(event_type)
            if event_type == "sentence":
                if pending_audio_bytes is not None:
                    raise RuntimeError(
                        "Previous sentence audio frame was missing before next event."
                    )
                if event.get("sample_format") != "f32le":
                    raise RuntimeError(f"Sentence event sample_format must be f32le: {event}")
                if event.get("channels") != 1:
                    raise RuntimeError(f"Sentence event must be mono: {event}")
                sample_rate = event.get("sample_rate")
                if not isinstance(sample_rate, int) or sample_rate <= 0:
                    raise RuntimeError(f"Sentence event sample_rate must be positive: {event}")
                byte_length = event.get("byte_length")
                if not isinstance(byte_length, int) or byte_length < 0 or byte_length % 4 != 0:
                    raise RuntimeError(
                        "Sentence event byte_length must be a non-negative f32le byte count: "
                        f"{event}"
                    )
                sentence_index = event.get("sentence_index")
                if not isinstance(sentence_index, int) or sentence_index < 0:
                    raise RuntimeError(f"Sentence event sentence_index is invalid: {event}")
                total_sentences = event.get("total_sentences")
                if not isinstance(total_sentences, int) or total_sentences <= 0:
                    raise RuntimeError(f"Sentence event total_sentences is invalid: {event}")
                pending_audio_bytes = byte_length
                if bool(event.get("is_final_chunk", True)):
                    pending_ack_index = sentence_index
                sample_rates.add(sample_rate)
                continue
            if event_type in {"cancelled", "error"}:
                raise RuntimeError(f"TTS stream ended with {event_type}: {event}")
            if event_type == "completed":
                if pending_audio_bytes is not None:
                    raise RuntimeError("TTS stream completed without final sentence audio frame.")
                break

        if audio_frames < 1 or total_audio_bytes < 4:
            raise RuntimeError(
                f"TTS stream produced no usable audio (frames={audio_frames}, "
                f"bytes={total_audio_bytes}, events={event_types})."
            )
        if len(finalized_indices) != sentence_count:
            raise RuntimeError(
                f"Expected {sentence_count} finalized sentences, got {len(finalized_indices)} "
                f"(events={event_types})."
            )
        return {
            "session_id": session_id,
            "sentence_count": sentence_count,
            "audio_frames": audio_frames,
            "total_audio_bytes": total_audio_bytes,
            "sample_rates": sorted(sample_rates),
            "sample_format": "f32le",
            "channels": 1,
            "event_types": event_types,
        }


def run_transcription_smoke(
    client: httpx.Client,
    selected: SelectedModel,
    timeout: float,
) -> dict[str, Any]:
    _load_model(client, "stt", selected, timeout)
    try:
        # 0.25s of mono 16-bit PCM silence; this smoke only validates response shape.
        pcm16 = b"\x00\x00" * 4000
        response = client.post(
            "/v1/stt/transcribe",
            json={
                "audio_base64": base64.b64encode(pcm16).decode("ascii"),
                "sample_rate": 16000,
                "language": "en",
            },
            timeout=timeout,
        )
        if response.status_code != 200:
            raise RuntimeError(
                f"STT transcribe failed: HTTP {response.status_code}: {response.text[:500]}"
            )
        payload = response.json()
        if not isinstance(payload.get("text"), str):
            raise RuntimeError(f"STT response text must be a string: {payload}")
        if not isinstance(payload.get("language"), str):
            raise RuntimeError(f"STT response language must be a string: {payload}")
        if not isinstance(payload.get("duration_ms"), (int, float)) or payload["duration_ms"] < 0:
            raise RuntimeError(f"STT response duration_ms must be non-negative: {payload}")
        if payload.get("provider_id") != selected.provider["id"]:
            raise RuntimeError(f"STT response provider_id mismatch: {payload}")
        if payload.get("model_id") != selected.model["id"]:
            raise RuntimeError(f"STT response model_id mismatch: {payload}")
        return {
            "provider_id": payload["provider_id"],
            "model_id": payload["model_id"],
            "text_length": len(payload["text"]),
            "language": payload["language"],
            "duration_ms": payload["duration_ms"],
        }
    finally:
        _unload_model(client, "stt")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run Tranquility real-inference smoke validation.")
    parser.add_argument(
        "--artifact-dir",
        type=Path,
        default=Path("artifacts/real-inference-smoke"),
        help="Directory for worker logs and result.json.",
    )
    parser.add_argument(
        "--tts-provider",
        default="auto",
        help="Explicit real TTS provider id, or 'auto' (default prefers Apple TTS when installed).",
    )
    parser.add_argument(
        "--stt-provider",
        default="auto",
        help="Explicit real STT provider id, or 'auto' (skips transcription when none exists).",
    )
    parser.add_argument("--timeout", type=float, default=90.0, help="Per-phase timeout in seconds.")
    parser.add_argument(
        "--text",
        default="Tranquility real inference smoke check.",
        help="Text synthesized by the smoke test.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    artifact_dir = args.artifact_dir.resolve()
    artifact_dir.mkdir(parents=True, exist_ok=True)
    worker_log = artifact_dir / "worker.log"
    result: dict[str, Any] = {
        "ok": False,
        "mode": "real",
        "started_at": datetime.now(UTC).isoformat(),
        "artifact_dir": str(artifact_dir),
        "worker_log": str(worker_log),
        "steps": {},
    }
    proc: subprocess.Popen[bytes] | None = None
    log_handle = worker_log.open("wb")
    try:
        port = _free_port()
        token = secrets.token_urlsafe(32)
        env = os.environ.copy()
        env.update(
            {
                "TRANQUILITY_WORKER_HOST": "127.0.0.1",
                "TRANQUILITY_WORKER_PORT": str(port),
                "TRANQUILITY_WORKER_TOKEN": token,
                "TRANQUILITY_MOCK_MODE": "0",
                "TRANQUILITY_INFERENCE_MOCK": "0",
                "PYTHONUNBUFFERED": "1",
            }
        )
        _fanout("worker", f"starting non-mock inference worker on 127.0.0.1:{port}")
        proc = subprocess.Popen(
            [
                sys.executable,
                "-u",
                "-m",
                "tranquility_inference",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
            ],
            env=env,
            stdout=log_handle,
            stderr=subprocess.STDOUT,
            start_new_session=os.name == "posix",
        )
        with httpx.Client(
            base_url=f"http://127.0.0.1:{port}",
            headers={"Authorization": f"Bearer {token}"},
            timeout=15.0,
        ) as client:
            health = _wait_for_health(client, proc, worker_log, args.timeout)
            result["steps"]["health"] = health
            _fanout("worker", f"healthy (pid={health['pid']}, mock_mode={health['mock_mode']})")

            providers_response = client.get("/v1/providers", timeout=args.timeout)
            if providers_response.status_code != 200:
                raise RuntimeError(
                    f"Provider discovery failed: HTTP {providers_response.status_code}: "
                    f"{providers_response.text[:500]}"
                )
            providers = providers_response.json()
            result["steps"]["providers"] = {
                "tts_ids": [provider.get("id") for provider in providers.get("tts", [])],
                "stt_ids": [provider.get("id") for provider in providers.get("stt", [])],
            }
            _fanout(
                "providers",
                f"tts={result['steps']['providers']['tts_ids']} "
                f"stt={result['steps']['providers']['stt_ids']}",
            )

            selected_tts = require_real_model(providers, "tts", args.tts_provider)
            result["steps"]["tts_provider"] = selected_tts.provider.get("id")
            result["steps"]["tts_model"] = selected_tts.model.get("id")
            _fanout(
                "tts",
                f"loading {selected_tts.provider['id']} / {selected_tts.model['id']}",
            )
            result["steps"]["tts_load"] = _load_model(client, "tts", selected_tts, args.timeout)
            tts_health = client.get("/health", timeout=args.timeout)
            if tts_health.status_code != 200 or tts_health.json()["active_tts"]["state"] != "ready":
                raise RuntimeError(f"TTS slot is not ready after load: {tts_health.text[:500]}")

            supported_languages = selected_tts.provider.get("supported_languages") or []
            language = "en" if "en" in supported_languages else None
            _fanout("tts", f"synthesizing {args.text!r} (language={language})")
            result["steps"]["synthesis"] = run_synthesis_smoke(
                client=client,
                port=port,
                token=token,
                timeout=args.timeout,
                text=args.text,
                language=language,
            )
            _fanout(
                "tts",
                f"received {result['steps']['synthesis']['audio_frames']} audio frames, "
                f"{result['steps']['synthesis']['total_audio_bytes']} bytes",
            )
            result["steps"]["tts_unload"] = _unload_model(client, "tts")

            selected_stt = select_real_model(providers, "stt", args.stt_provider)
            if selected_stt is None:
                if args.stt_provider != "auto":
                    raise ValueError(
                        f"Requested STT provider '{args.stt_provider}' has no installed compatible "
                        "real model."
                    )
                result["steps"]["transcription"] = {
                    "status": "skipped",
                    "reason": (
                        "No installed compatible non-mock STT provider is registered on this "
                        "platform; synthesis still ran against a real speech engine."
                    ),
                }
                _fanout("stt", "transcription skipped (no real installed STT provider)")
            else:
                result["steps"]["stt_provider"] = selected_stt.provider.get("id")
                result["steps"]["stt_model"] = selected_stt.model.get("id")
                _fanout(
                    "stt",
                    f"loading {selected_stt.provider['id']} / {selected_stt.model['id']}",
                )
                result["steps"]["transcription"] = run_transcription_smoke(
                    client, selected_stt, args.timeout
                )
                _fanout("stt", "transcription response shape validated")

        result["ok"] = True
        result["completed_at"] = datetime.now(UTC).isoformat()
        _fanout("done", "real inference smoke passed")
        return 0
    except Exception as exc:
        result["error"] = f"{type(exc).__name__}: {exc}"
        result["completed_at"] = datetime.now(UTC).isoformat()
        _fanout("FAILED", result["error"])
        tail = _read_tail(worker_log)
        if tail:
            print("--- worker.log tail ---", file=sys.stderr)
            print(tail, file=sys.stderr)
        return 1
    finally:
        result["worker_exit_code"] = _terminate_worker(proc)
        with contextlib.suppress(Exception):
            log_handle.close()
        result_path = _write_result(artifact_dir, result)
        _fanout("artifacts", str(result_path))


if __name__ == "__main__":
    raise SystemExit(main())
