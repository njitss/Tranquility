import {
  type HealthResponse,
  HealthResponseSchema,
  type LoadModelRequest,
  type ModelStateResponse,
  ModelStateResponseSchema,
  type ProvidersResponse,
  ProvidersResponseSchema,
  type STTTranscribeRequest,
  type STTTranscribeResponse,
  STTTranscribeResponseSchema,
  type TTSControlRequest,
  type TTSControlResponse,
  TTSControlResponseSchema,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
  TTSSpeakResponseSchema,
  type TTSStreamEvent,
  TTSStreamEventSchema,
  type UnloadModelRequest,
} from "@tranquility/shared";
import WebSocket from "ws";

export interface InferenceWorkerClientPort {
  health(): Promise<HealthResponse>;
  listProviders(): Promise<ProvidersResponse>;
  loadModel(request: LoadModelRequest): Promise<ModelStateResponse>;
  unloadModel(request: UnloadModelRequest): Promise<ModelStateResponse>;
  transcribe(request: STTTranscribeRequest): Promise<STTTranscribeResponse>;
  speak(request: TTSSpeakRequest): Promise<TTSSpeakResponse>;
  controlSpeech(request: TTSControlRequest): Promise<TTSControlResponse>;
  subscribeToTtsStream(listener: (event: TTSStreamEvent) => void): () => void;
  close(): void;
}

export class InferenceWorkerClient implements InferenceWorkerClientPort {
  private readonly baseUrl: string;
  private readonly wsUrl: string;
  private readonly token: string;
  private ws: WebSocket | null = null;
  private readonly streamListeners = new Set<(event: TTSStreamEvent) => void>();
  private closed = false;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.wsUrl = `${this.baseUrl.replace(/^http/, "ws")}/v1/tts/stream?audio=false`;
    this.token = token;
  }

  private async requestJson(path: string, init: RequestInit = {}): Promise<unknown> {
    const response = await fetch(`${this.baseUrl}${path}`, {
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

  private ensureSocket(): void {
    if (this.closed || this.ws !== null) {
      return;
    }

    const socket = new WebSocket(this.wsUrl, {
      headers: {
        Authorization: `Bearer ${this.token}`,
      },
    });
    this.ws = socket;

    socket.on("message", (raw) => {
      let event: TTSStreamEvent;
      try {
        event = TTSStreamEventSchema.parse(JSON.parse(raw.toString()));
      } catch {
        // Ignore binary or malformed stream payload; contract tests enforce schema parity.
        return;
      }
      if (event.type === "sentence") {
        socket.send(
          JSON.stringify({
            type: "ack",
            session_id: event.session_id,
            sentence_index: event.sentence_index,
          }),
        );
      }
      for (const listener of this.streamListeners) {
        listener(event);
      }
    });

    socket.on("close", () => {
      if (this.ws === socket) {
        this.ws = null;
      }
    });

    socket.on("error", () => {
      if (this.ws === socket) {
        this.ws = null;
      }
    });
  }

  subscribeToTtsStream(listener: (event: TTSStreamEvent) => void): () => void {
    this.streamListeners.add(listener);
    this.ensureSocket();
    return () => {
      this.streamListeners.delete(listener);
      if (this.streamListeners.size === 0 && this.ws !== null) {
        this.ws.close();
        this.ws = null;
      }
    };
  }

  close(): void {
    this.closed = true;
    this.streamListeners.clear();
    if (this.ws !== null) {
      this.ws.close();
      this.ws = null;
    }
  }
}
