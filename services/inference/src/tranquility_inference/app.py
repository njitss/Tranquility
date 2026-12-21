from __future__ import annotations

import asyncio
import base64
import binascii
import contextlib
import json
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect, status
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import ValidationError

from tranquility_inference import __version__
from tranquility_inference.auth import require_bearer_token, verify_websocket_token
from tranquility_inference.config import WorkerConfig
from tranquility_inference.core.lifecycle import ModelCacheInUseError, ModelLifecycleManager
from tranquility_inference.core.model_cache import DownloadCancelledError
from tranquility_inference.core.playback_queue import StreamingPlaybackQueue, UnknownSessionError
from tranquility_inference.core.registry import ProviderNotFoundError, ProviderRegistry
from tranquility_inference.providers.apple_tts import AppleTTSProvider
from tranquility_inference.providers.kokoro_tts import KokoroTTSProvider
from tranquility_inference.providers.mock_stt import MockSTTProvider
from tranquility_inference.providers.mock_tts import MockTTSProvider
from tranquility_inference.providers.qwen3_tts import QWEN3_SUPPORTED_LANGUAGES, Qwen3TTSProvider
from tranquility_inference.providers.qwen3_tts_base import Qwen3TTSBaseProvider
from tranquility_inference.providers.qwen3_voice_design import Qwen3VoiceDesignPreviewer
from tranquility_inference.schemas import (
    CancelModelDownloadRequest,
    CancelModelDownloadResponse,
    DeleteModelCacheRequest,
    DeleteModelCacheResponse,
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
    TTSStreamAck,
    UnloadModelRequest,
    VoiceDesignPreviewRequest,
    VoiceDesignPreviewResponse,
)


async def _handle_client_message(
    playback_queue: StreamingPlaybackQueue, message: dict[str, Any]
) -> None:
    text = message.get("text")
    if not text:
        return
    try:
        payload = json.loads(text)
    except json.JSONDecodeError:
        return
    if not isinstance(payload, dict) or payload.get("type") != "ack":
        return
    try:
        ack = TTSStreamAck.model_validate(payload)
    except ValidationError:
        return
    await playback_queue.acknowledge(ack.session_id, ack.sentence_index)


def create_default_registry(config: WorkerConfig) -> ProviderRegistry:
    """Create the default provider registry from explicit worker configuration."""
    registry = ProviderRegistry()
    if config.mock_mode:
        registry.register_stt(MockSTTProvider())
        registry.register_tts(MockTTSProvider())
        return registry
    registry.register_tts(KokoroTTSProvider())
    registry.register_tts(Qwen3TTSProvider())
    registry.register_tts(Qwen3TTSBaseProvider())
    registry.register_tts(AppleTTSProvider())
    return registry


def create_app(
    config: WorkerConfig,
    *,
    registry: ProviderRegistry | None = None,
    lifecycle: ModelLifecycleManager | None = None,
    playback_queue: StreamingPlaybackQueue | None = None,
    voice_design: Qwen3VoiceDesignPreviewer | None = None,
) -> FastAPI:
    resolved_registry = registry or create_default_registry(config)
    resolved_lifecycle = lifecycle or ModelLifecycleManager(resolved_registry)
    resolved_queue = playback_queue or StreamingPlaybackQueue()
    resolved_voice_design = voice_design or Qwen3VoiceDesignPreviewer()

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        resolved_queue.start()
        with contextlib.suppress(ProviderNotFoundError, Exception):
            apple = resolved_registry.get_tts(AppleTTSProvider.PROVIDER_ID)
            if isinstance(apple, AppleTTSProvider):
                await apple.refresh_voices()
        try:
            yield
        finally:
            try:
                with contextlib.suppress(Exception):
                    await resolved_queue.shutdown()
            finally:
                try:
                    await resolved_lifecycle.unload_all()
                finally:
                    with contextlib.suppress(Exception):
                        await resolved_voice_design.unload()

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
            voice_design_model_installed=(
                False if config.mock_mode else resolved_voice_design.is_model_installed
            ),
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
        return resolved_lifecycle.annotate_providers(resolved_registry.list_all())

    @app.get(
        "/v1/models/events",
        dependencies=[Depends(require_bearer_token)],
    )
    async def model_events() -> StreamingResponse:
        async def _stream() -> AsyncIterator[str]:
            queue = resolved_lifecycle.subscribe_events()
            try:
                yield ": connected\n\n"
                while True:
                    try:
                        event = await asyncio.wait_for(queue.get(), timeout=15.0)
                    except TimeoutError:
                        yield ": keepalive\n\n"
                        continue
                    if event is None:
                        break
                    yield f"event: {event.type}\ndata: {event.model_dump_json()}\n\n"
            finally:
                resolved_lifecycle.unsubscribe_events(queue)

        return StreamingResponse(
            _stream(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    @app.post(
        "/v1/models/load",
        response_model=ModelStateResponse,
        dependencies=[Depends(require_bearer_token)],
    )
    async def load_model(payload: LoadModelRequest) -> ModelStateResponse:
        if payload.kind == "tts":
            await resolved_queue.cancel_all()
            await resolved_voice_design.unload()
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
            await resolved_queue.cancel_all()
        result = await resolved_lifecycle.unload_model(payload.kind)
        if payload.kind == "tts":
            await resolved_voice_design.unload()
        return result

    @app.post(
        "/v1/models/download/cancel",
        response_model=CancelModelDownloadResponse,
        dependencies=[Depends(require_bearer_token)],
    )
    async def cancel_model_download(
        payload: CancelModelDownloadRequest,
    ) -> CancelModelDownloadResponse:
        return await resolved_lifecycle.cancel_download(
            provider_id=payload.provider_id,
            model_id=payload.model_id,
        )

    @app.post(
        "/v1/models/cache/delete",
        response_model=DeleteModelCacheResponse,
        dependencies=[Depends(require_bearer_token)],
    )
    async def delete_model_cache(payload: DeleteModelCacheRequest) -> DeleteModelCacheResponse:
        try:
            return await resolved_lifecycle.delete_model_cache(
                provider_id=payload.provider_id,
                model_id=payload.model_id,
            )
        except ProviderNotFoundError as exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=str(exc),
            ) from exc
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=str(exc),
            ) from exc
        except ModelCacheInUseError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=str(exc),
            ) from exc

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
        except (binascii.Error, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid base64 audio payload.",
            ) from exc

        options = {
            **payload.options,
            "language": payload.language,
            "sample_rate": payload.sample_rate,
        }
        try:
            return await provider.transcribe_audio(audio_bytes, options=options)
        except asyncio.CancelledError as exc:
            current = asyncio.current_task()
            if current is not None and current.cancelling():
                raise
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Transcription cancelled.",
            ) from exc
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
    async def tts_speak(payload: TTSSpeakRequest) -> TTSSpeakResponse | JSONResponse:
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
        supported_languages = provider.descriptor().supported_languages
        if payload.language is not None and payload.language not in supported_languages:
            return JSONResponse(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                content={
                    "code": "unsupported_language",
                    "requested_language": payload.language,
                    "supported_languages": supported_languages,
                    "suggested_engine": "apple-tts",
                },
            )
        try:
            return await resolved_queue.enqueue(payload, provider)
        except UnknownSessionError as exc:
            return JSONResponse(
                status_code=status.HTTP_404_NOT_FOUND,
                content={"code": "unknown_session", "message": str(exc)},
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=str(exc),
            ) from exc

    @app.post(
        "/v1/tts/voice-design/preview",
        response_model=VoiceDesignPreviewResponse,
        dependencies=[Depends(require_bearer_token)],
    )
    async def tts_voice_design_preview(
        payload: VoiceDesignPreviewRequest,
    ) -> VoiceDesignPreviewResponse | JSONResponse:
        text = payload.text.strip()
        instruct = payload.instruct.strip()
        if not text:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Preview text cannot be empty.",
            )
        if not instruct:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Voice description cannot be empty.",
            )
        if payload.language is not None and payload.language not in QWEN3_SUPPORTED_LANGUAGES:
            return JSONResponse(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                content={
                    "code": "unsupported_language",
                    "requested_language": payload.language,
                    "supported_languages": list(QWEN3_SUPPORTED_LANGUAGES),
                },
            )
        try:
            if not config.mock_mode and resolved_lifecycle.slot_status("tts").state != "unloaded":
                await resolved_queue.cancel_all()
                await resolved_lifecycle.unload_model("tts")
            wav_bytes, duration_sec = await resolved_voice_design.generate_preview(
                text=text,
                instruct=instruct,
                language=payload.language,
                expressiveness=payload.expressiveness,
                mock_mode=config.mock_mode,
                lifecycle=resolved_lifecycle,
            )
        except DownloadCancelledError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=str(exc),
            ) from exc
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=str(exc),
            ) from exc
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            ) from exc
        return VoiceDesignPreviewResponse(
            audio_base64=base64.b64encode(wav_bytes).decode("ascii"),
            sample_rate=24000,
            channels=1,
            duration_sec=duration_sec,
        )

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
        send_audio = websocket.query_params.get("audio", "true").lower() != "false"
        session_filter = websocket.query_params.get("session_id")
        subscriber = resolved_queue.subscribe(session_id=session_filter, include_audio=send_audio)
        recv_task: asyncio.Task[dict[str, Any]] = asyncio.create_task(websocket.receive())
        try:
            while True:
                queue_task = asyncio.create_task(subscriber.queue.get())
                done, _ = await asyncio.wait(
                    {queue_task, recv_task},
                    return_when=asyncio.FIRST_COMPLETED,
                )

                if queue_task in done:
                    frame = queue_task.result()
                    if frame is None:
                        break
                    await websocket.send_json(frame.event.model_dump(mode="json"))
                    if send_audio and frame.audio is not None:
                        await websocket.send_bytes(frame.audio)
                else:
                    queue_task.cancel()
                    with contextlib.suppress(asyncio.CancelledError):
                        await queue_task

                if recv_task in done:
                    message = recv_task.result()
                    if message.get("type") == "websocket.disconnect":
                        break
                    recv_task = asyncio.create_task(websocket.receive())
                    if send_audio:
                        await _handle_client_message(resolved_queue, message)
        except WebSocketDisconnect:
            pass
        finally:
            recv_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await recv_task
            resolved_queue.unsubscribe(subscriber)

    return app
