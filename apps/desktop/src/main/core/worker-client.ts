import {
  type CancelModelDownloadRequest,
  type CancelModelDownloadResponse,
  CancelModelDownloadResponseSchema,
  type DeleteModelCacheRequest,
  type DeleteModelCacheResponse,
  DeleteModelCacheResponseSchema,
  type HealthResponse,
  HealthResponseSchema,
  type LoadModelRequest,
  type ModelEvent,
  ModelEventSchema,
  type ModelStateResponse,
  ModelStateResponseSchema,
  type ProvidersResponse,
  ProvidersResponseSchema,
  type STTTranscribeRequest,
  type STTTranscribeResponse,
  STTTranscribeResponseSchema,
  type TTSAudioStreamFrame,
  type TTSControlRequest,
  type TTSControlResponse,
  TTSControlResponseSchema,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
  TTSSpeakResponseSchema,
  type TTSStreamAck,
  type TTSStreamEvent,
  TTSStreamEventSchema,
  type UnloadModelRequest,
  type VoiceDesignPreviewRequest,
  type VoiceDesignPreviewResponse,
  VoiceDesignPreviewResponseSchema,
} from "@tranquility/shared";
import WebSocket, { type RawData } from "ws";

export interface InferenceWorkerClientPort {
  health(): Promise<HealthResponse>;
  listProviders(): Promise<ProvidersResponse>;
  loadModel(request: LoadModelRequest): Promise<ModelStateResponse>;
  unloadModel(request: UnloadModelRequest): Promise<ModelStateResponse>;
  cancelModelDownload?(request: CancelModelDownloadRequest): Promise<CancelModelDownloadResponse>;
  deleteModelCache?(request: DeleteModelCacheRequest): Promise<DeleteModelCacheResponse>;
  transcribe(request: STTTranscribeRequest): Promise<STTTranscribeResponse>;
  speak(request: TTSSpeakRequest): Promise<TTSSpeakResponse>;
  controlSpeech(request: TTSControlRequest): Promise<TTSControlResponse>;
  previewVoiceDesign?(request: VoiceDesignPreviewRequest): Promise<VoiceDesignPreviewResponse>;
  subscribeToTtsStream(listener: (event: TTSStreamEvent) => void): () => void;
  subscribeToTtsAudioStream?(listener: (frame: TTSAudioStreamFrame) => void): () => void;
  subscribeToModelEvents?(listener: (event: ModelEvent) => void): () => void;
  sendTtsAck?(ack: TTSStreamAck): void;
  close(): void;
}

export interface InferenceWorkerClientOptions {
  fetchFn?: typeof fetch;
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
}

function rawDataToUint8Array(data: RawData): Uint8Array {
  if (Buffer.isBuffer(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (Array.isArray(data)) {
    const merged = Buffer.concat(data);
    return new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength);
  }
  return new Uint8Array(data);
}

interface StreamChannel {
  url: string;
  ws: WebSocket | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  reconnectAttempt: number;
  hasListeners: () => boolean;
  onMessage: (raw: RawData, isBinary: boolean) => void;
  onDisconnect?: () => void;
}

export class InferenceWorkerClient implements InferenceWorkerClientPort {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchFn: typeof fetch;
  private readonly reconnectBaseDelayMs: number;
  private readonly reconnectMaxDelayMs: number;
  private readonly streamListeners = new Set<(event: TTSStreamEvent) => void>();
  private readonly audioStreamListeners = new Set<(frame: TTSAudioStreamFrame) => void>();
  private readonly modelEventListeners = new Set<(event: ModelEvent) => void>();
  private modelEventsAbort: AbortController | null = null;
  private modelEventsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private modelEventsReconnectAttempt = 0;
  private pendingAudioSentence: Extract<TTSStreamEvent, { type: "sentence" }> | null = null;
  private readonly metadataChannel: StreamChannel;
  private readonly audioChannel: StreamChannel;
  private closed = false;

  constructor(baseUrl: string, token: string, options: InferenceWorkerClientOptions = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.token = token;
    this.fetchFn = options.fetchFn ?? fetch;
    this.reconnectBaseDelayMs = options.reconnectBaseDelayMs ?? 200;
    this.reconnectMaxDelayMs = options.reconnectMaxDelayMs ?? 5_000;

    const wsBase = this.baseUrl.replace(/^http/, "ws");
    this.metadataChannel = {
      url: `${wsBase}/v1/tts/stream?audio=false`,
      ws: null,
      reconnectTimer: null,
      reconnectAttempt: 0,
      hasListeners: () => this.streamListeners.size > 0,
      onMessage: (raw, isBinary) => {
        if (isBinary) {
          return;
        }
        let event: TTSStreamEvent;
        try {
          event = TTSStreamEventSchema.parse(JSON.parse(raw.toString()));
        } catch {
          return;
        }
        for (const listener of this.streamListeners) {
          listener(event);
        }
      },
    };

    this.audioChannel = {
      url: `${wsBase}/v1/tts/stream?audio=true`,
      ws: null,
      reconnectTimer: null,
      reconnectAttempt: 0,
      hasListeners: () => this.audioStreamListeners.size > 0,
      onDisconnect: () => {
        this.pendingAudioSentence = null;
      },
      onMessage: (raw, isBinary) => {
        if (isBinary) {
          const sentence = this.pendingAudioSentence;
          this.pendingAudioSentence = null;
          if (!sentence) {
            return;
          }
          const pcmBytes = rawDataToUint8Array(raw);
          for (const listener of this.audioStreamListeners) {
            listener({ event: sentence, pcmBytes });
          }
          return;
        }

        let event: TTSStreamEvent;
        try {
          event = TTSStreamEventSchema.parse(JSON.parse(raw.toString()));
        } catch {
          return;
        }
        if (event.type === "sentence") {
          this.pendingAudioSentence = event;
          return;
        }
        this.pendingAudioSentence = null;
        for (const listener of this.audioStreamListeners) {
          listener({ event });
        }
      },
    };
  }

  private async requestJson(path: string, init: RequestInit = {}): Promise<unknown> {
    const response = await this.fetchFn(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.token}`,
        ...(init.headers ?? {}),
      },
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Worker HTTP ${response.status} on ${path}: ${text}`);
    }
    return response.json();
  }

  async health(): Promise<HealthResponse> {
    return HealthResponseSchema.parse(await this.requestJson("/health"));
  }

  async listProviders(): Promise<ProvidersResponse> {
    return ProvidersResponseSchema.parse(await this.requestJson("/v1/providers"));
  }

  async loadModel(request: LoadModelRequest): Promise<ModelStateResponse> {
    return ModelStateResponseSchema.parse(
      await this.requestJson("/v1/models/load", {
        method: "POST",
        body: JSON.stringify(request),
      }),
    );
  }

  async unloadModel(request: UnloadModelRequest): Promise<ModelStateResponse> {
    return ModelStateResponseSchema.parse(
      await this.requestJson("/v1/models/unload", {
        method: "POST",
        body: JSON.stringify(request),
      }),
    );
  }

  async cancelModelDownload(
    request: CancelModelDownloadRequest,
  ): Promise<CancelModelDownloadResponse> {
    return CancelModelDownloadResponseSchema.parse(
      await this.requestJson("/v1/models/download/cancel", {
        method: "POST",
        body: JSON.stringify(request),
      }),
    );
  }

  async deleteModelCache(request: DeleteModelCacheRequest): Promise<DeleteModelCacheResponse> {
    return DeleteModelCacheResponseSchema.parse(
      await this.requestJson("/v1/models/cache/delete", {
        method: "POST",
        body: JSON.stringify(request),
      }),
    );
  }

  async transcribe(request: STTTranscribeRequest): Promise<STTTranscribeResponse> {
    return STTTranscribeResponseSchema.parse(
      await this.requestJson("/v1/stt/transcribe", {
        method: "POST",
        body: JSON.stringify(request),
      }),
    );
  }

  async speak(request: TTSSpeakRequest): Promise<TTSSpeakResponse> {
    return TTSSpeakResponseSchema.parse(
      await this.requestJson("/v1/tts/speak", {
        method: "POST",
        body: JSON.stringify(request),
      }),
    );
  }

  async controlSpeech(request: TTSControlRequest): Promise<TTSControlResponse> {
    return TTSControlResponseSchema.parse(
      await this.requestJson("/v1/tts/control", {
        method: "POST",
        body: JSON.stringify(request),
      }),
    );
  }

  async previewVoiceDesign(
    request: VoiceDesignPreviewRequest,
  ): Promise<VoiceDesignPreviewResponse> {
    return VoiceDesignPreviewResponseSchema.parse(
      await this.requestJson("/v1/tts/voice-design/preview", {
        method: "POST",
        body: JSON.stringify(request),
      }),
    );
  }

  private clearReconnectTimer(channel: StreamChannel): void {
    if (channel.reconnectTimer !== null) {
      clearTimeout(channel.reconnectTimer);
      channel.reconnectTimer = null;
    }
  }

  private scheduleReconnect(channel: StreamChannel): void {
    if (this.closed || !channel.hasListeners() || channel.reconnectTimer !== null) {
      return;
    }
    const delay = Math.min(
      this.reconnectBaseDelayMs * 2 ** channel.reconnectAttempt,
      this.reconnectMaxDelayMs,
    );
    channel.reconnectAttempt += 1;
    channel.reconnectTimer = setTimeout(() => {
      channel.reconnectTimer = null;
      this.ensureSocket(channel);
    }, delay);
  }

  private ensureSocket(channel: StreamChannel): void {
    if (this.closed || channel.ws !== null || !channel.hasListeners()) {
      return;
    }
    this.clearReconnectTimer(channel);

    const socket = new WebSocket(channel.url, {
      headers: {
        Authorization: `Bearer ${this.token}`,
      },
    });
    channel.ws = socket;

    socket.on("open", () => {
      if (channel.ws === socket) {
        channel.reconnectAttempt = 0;
      }
    });

    socket.on("message", (raw, isBinary) => {
      channel.onMessage(raw, Boolean(isBinary));
    });

    const handleDisconnect = () => {
      if (channel.ws === socket) {
        channel.ws = null;
        channel.onDisconnect?.();
        this.scheduleReconnect(channel);
      }
    };

    socket.on("close", handleDisconnect);
    socket.on("error", handleDisconnect);
  }

  private closeChannel(channel: StreamChannel): void {
    this.clearReconnectTimer(channel);
    channel.reconnectAttempt = 0;
    channel.onDisconnect?.();
    if (channel.ws !== null) {
      const socket = channel.ws;
      channel.ws = null;
      socket.close();
    }
  }

  subscribeToTtsStream(listener: (event: TTSStreamEvent) => void): () => void {
    this.streamListeners.add(listener);
    this.ensureSocket(this.metadataChannel);
    return () => {
      this.streamListeners.delete(listener);
      if (this.streamListeners.size === 0) {
        this.closeChannel(this.metadataChannel);
      }
    };
  }

  subscribeToTtsAudioStream(listener: (frame: TTSAudioStreamFrame) => void): () => void {
    this.audioStreamListeners.add(listener);
    this.ensureSocket(this.audioChannel);
    return () => {
      this.audioStreamListeners.delete(listener);
      if (this.audioStreamListeners.size === 0) {
        this.closeChannel(this.audioChannel);
      }
    };
  }

  sendTtsAck(ack: TTSStreamAck): void {
    const socket = this.audioChannel.ws;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(ack));
    }
  }

  private clearModelEventsReconnectTimer(): void {
    if (this.modelEventsReconnectTimer !== null) {
      clearTimeout(this.modelEventsReconnectTimer);
      this.modelEventsReconnectTimer = null;
    }
  }

  private scheduleModelEventsReconnect(): void {
    if (
      this.closed ||
      this.modelEventListeners.size === 0 ||
      this.modelEventsReconnectTimer !== null
    ) {
      return;
    }
    const delay = Math.min(
      this.reconnectBaseDelayMs * 2 ** this.modelEventsReconnectAttempt,
      this.reconnectMaxDelayMs,
    );
    this.modelEventsReconnectAttempt += 1;
    this.modelEventsReconnectTimer = setTimeout(() => {
      this.modelEventsReconnectTimer = null;
      this.ensureModelEventsStream();
    }, delay);
  }

  private ensureModelEventsStream(): void {
    if (this.closed || this.modelEventsAbort !== null || this.modelEventListeners.size === 0) {
      return;
    }
    this.clearModelEventsReconnectTimer();
    const controller = new AbortController();
    this.modelEventsAbort = controller;

    void (async () => {
      try {
        const response = await this.fetchFn(`${this.baseUrl}/v1/models/events`, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${this.token}`,
            Accept: "text/event-stream",
          },
          signal: controller.signal,
        });
        if (!response.ok || !response.body) {
          throw new Error(`SSE HTTP ${response.status}`);
        }
        this.modelEventsReconnectAttempt = 0;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!this.closed && !controller.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const rawLine of lines) {
            const line = rawLine.trimEnd();
            if (!line.startsWith("data:")) {
              continue;
            }
            const data = line.slice(5).trim();
            if (!data) {
              continue;
            }
            try {
              const event = ModelEventSchema.parse(JSON.parse(data));
              for (const listener of this.modelEventListeners) {
                listener(event);
              }
            } catch {
              // Ignore malformed SSE frames.
            }
          }
        }
      } catch {
        // Reconnect below if listeners are still active.
      } finally {
        if (this.modelEventsAbort === controller) {
          this.modelEventsAbort = null;
          this.scheduleModelEventsReconnect();
        }
      }
    })();
  }

  private closeModelEventsStream(): void {
    this.clearModelEventsReconnectTimer();
    this.modelEventsReconnectAttempt = 0;
    if (this.modelEventsAbort !== null) {
      const controller = this.modelEventsAbort;
      this.modelEventsAbort = null;
      controller.abort();
    }
  }

  subscribeToModelEvents(listener: (event: ModelEvent) => void): () => void {
    this.modelEventListeners.add(listener);
    this.ensureModelEventsStream();
    return () => {
      this.modelEventListeners.delete(listener);
      if (this.modelEventListeners.size === 0) {
        this.closeModelEventsStream();
      }
    };
  }

  close(): void {
    this.closed = true;
    this.streamListeners.clear();
    this.audioStreamListeners.clear();
    this.modelEventListeners.clear();
    this.closeChannel(this.metadataChannel);
    this.closeChannel(this.audioChannel);
    this.closeModelEventsStream();
  }
}
