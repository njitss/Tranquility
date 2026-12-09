from __future__ import annotations

import asyncio
import base64
import binascii
import contextlib
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect, status

from tranquility_inference import __version__
from tranquility_inference.auth import require_bearer_token, verify_websocket_token
from tranquility_inference.config import WorkerConfig
from tranquility_inference.core.lifecycle import ModelLifecycleManager
from tranquility_inference.core.playback_queue import StreamingPlaybackQueue
from tranquility_inference.core.registry import ProviderNotFoundError, ProviderRegistry
from tranquility_inference.providers.mock_stt import MockSTTProvider
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.schemas import (
    HealthResponse,
    LoadModelRequest,
    ModelStateResponse,
    ProvidersResponse,
    STTTranscribeRequest,
    STTTranscribeResponse,
    TTSControlRequest,
    TTSControlResponse,
    TTSSpeakRequest,
    TTSSpeakResponse,
    UnloadModelRequest,
)


def create_default_registry(config: WorkerConfig) -> ProviderRegistry:
    """Create the default provider registry from explicit worker configuration."""
    registry = ProviderRegistry()
    # Mock providers are always registered when mock_mode is active (or as Phase 0 defaults
    # until Phase 1/2 real engines such as faster-whisper and Qwen TTS are added).
    _ = config
    registry.register_stt(MockSTTProvider())
    registry.register_tts(MockTTSProvider())
    return registry


def create_app(
    config: WorkerConfig,
    *,
    registry: ProviderRegistry | None = None,
    lifecycle: ModelLifecycleManager | None = None,
    playback_queue: StreamingPlaybackQueue | None = None,
) -> FastAPI:
    resolved_registry = registry or create_default_registry(config)
    resolved_lifecycle = lifecycle or ModelLifecycleManager(resolved_registry)
    resolved_queue = playback_queue or StreamingPlaybackQueue()

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        resolved_queue.start()
        try:
            yield
        finally:
            await resolved_queue.shutdown()
            await resolved_lifecycle.unload_all()

    app = FastAPI(
        title="Tranquility Inference Worker",
        version=__version__,
        lifespan=lifespan,
    )
    app.state.config = config
    app.state.registry = resolved_registry
    app.state.lifecycle = resolved_lifecycle
    app.state.playback_queue = resolved_queue

    @app.get(
        "/health",
        response_model=HealthResponse,
        dependencies=[Depends(require_bearer_token)],
    )
    async def health() -> HealthResponse:
        return HealthResponse(
            status="ok",
            version=__version__,
            pid=os.getpid(),
            mock_mode=config.mock_mode,
            active_stt=resolved_lifecycle.slot_status("stt"),
            active_tts=resolved_lifecycle.slot_status("tts"),
            playback_state=resolved_queue.status,
        )

    @app.get(
        "/v1/providers",
        response_model=ProvidersResponse,
        dependencies=[Depends(require_bearer_token)],
    )
    async def list_providers() -> ProvidersResponse:
        return resolved_registry.list_all()

    @app.post(
        "/v1/models/load",
        response_model=ModelStateResponse,
        dependencies=[Depends(require_bearer_token)],
    )
    async def load_model(payload: LoadModelRequest) -> ModelStateResponse:
        try:
            result = await resolved_lifecycle.load_model(
                kind=payload.kind,
                provider_id=payload.provider_id,
                model_id=payload.model_id,
                config=payload.config,
            )
        except ProviderNotFoundError as exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=str(exc),
            ) from exc
        if result.state == "error":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=result.error_message or "Model failed to load",
            )
        return result

    @app.post(
        "/v1/models/unload",
        response_model=ModelStateResponse,
        dependencies=[Depends(require_bearer_token)],
    )
    async def unload_model(payload: UnloadModelRequest) -> ModelStateResponse:
        if payload.kind == "tts":
            await resolved_queue.cancel()
        return await resolved_lifecycle.unload_model(payload.kind)

    @app.post(
        "/v1/stt/transcribe",
        response_model=STTTranscribeResponse,
        dependencies=[Depends(require_bearer_token)],
    )
    async def stt_transcribe(payload: STTTranscribeRequest) -> STTTranscribeResponse:
        provider = resolved_lifecycle.get_active_stt()
        if provider is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="No STT model is currently loaded.",
            )
        try:
            audio_bytes = base64.b64decode(payload.audio_base64, validate=True)
        except binascii.Error as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid base64 audio payload.",
            ) from exc

        options = {**payload.options, "language": payload.language}
        try:
            return await provider.transcribe_audio(audio_bytes, options=options)
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=str(exc),
            ) from exc

    @app.post(
        "/v1/tts/speak",
        response_model=TTSSpeakResponse,
        dependencies=[Depends(require_bearer_token)],
    )
    async def tts_speak(payload: TTSSpeakRequest) -> TTSSpeakResponse:
        provider = resolved_lifecycle.get_active_tts()
        if provider is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="No TTS model is currently loaded.",
            )
        if not payload.text.strip():
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Text to speak cannot be empty.",
            )
        return await resolved_queue.enqueue(payload, provider)

    @app.post(
        "/v1/tts/control",
        response_model=TTSControlResponse,
        dependencies=[Depends(require_bearer_token)],
    )
    async def tts_control(payload: TTSControlRequest) -> TTSControlResponse:
        if payload.action == "pause":
            return await resolved_queue.pause(payload.session_id)
        if payload.action == "resume":
            return await resolved_queue.resume(payload.session_id)
        if payload.action == "cancel":
            return await resolved_queue.cancel(payload.session_id)
        if payload.action == "skip_next":
            return await resolved_queue.skip_next(payload.session_id)
        if payload.action == "seek_sentence":
            if payload.sentence_index is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="sentence_index is required for seek_sentence.",
                )
            return await resolved_queue.seek_sentence(
                payload.sentence_index, session_id=payload.session_id
            )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported action: {payload.action}",
        )

    @app.websocket("/v1/tts/stream")
    async def tts_stream(websocket: WebSocket) -> None:
        if not await verify_websocket_token(websocket):
            return
        await websocket.accept()
        session_filter = websocket.query_params.get("session_id")
        subscriber = resolved_queue.subscribe(session_id=session_filter)
        try:
            while True:
                queue_task = asyncio.create_task(subscriber.queue.get())
                recv_task = asyncio.create_task(websocket.receive())
                done, pending = await asyncio.wait(
                    {queue_task, recv_task},
                    return_when=asyncio.FIRST_COMPLETED,
                )
                for task in pending:
                    task.cancel()
                    with contextlib.suppress(asyncio.CancelledError):
                        await task

                if recv_task in done:
                    msg = recv_task.result()
                    if msg.get("type") == "websocket.disconnect":
                        break

                if queue_task in done:
                    event = queue_task.result()
                    if event is None:
                        break
                    await websocket.send_json(event.model_dump(mode="json"))
        except WebSocketDisconnect:
            pass
        finally:
            resolved_queue.unsubscribe(subscriber)

    return app
