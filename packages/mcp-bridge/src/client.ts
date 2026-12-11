import {
  HealthResponseSchema,
  type TTSSpeakRequest,
  TTSSpeakResponseSchema,
  type TTSStreamEvent,
  TTSStreamEventSchema,
} from "@tranquility/shared";
import WebSocket from "ws";

export interface SpeechResult {
  sessionId: string;
  status: "completed" | "cancelled" | "error";
  sentenceCount: number;
  errorMessage?: string;
}

export interface SpeechServicePort {
  speak(request: TTSSpeakRequest): Promise<SpeechResult>;
  speakStreaming(
    segments: string[],
    options?: Omit<TTSSpeakRequest, "text">,
  ): Promise<SpeechResult[]>;
}

export interface WebSocketLike {
  on(event: "open", listener: () => void): unknown;
  on(event: "message", listener: (data: { toString(): string }) => void): unknown;
  on(event: "error", listener: (err: unknown) => void): unknown;
  on(event: "close", listener: () => void): unknown;
  send(data: string): void;
  close(): void;
}

export interface WorkerClientConfig {
  baseUrl: string;
  token: string;
  defaultProviderId?: string;
  defaultModelId?: string;
  fetchFn?: typeof fetch;
  createWebSocket?: (url: string, options: { headers: Record<string, string> }) => WebSocketLike;
}

export class TranquilityWorkerSpeechClient implements SpeechServicePort {
  private readonly baseUrl: string;
  private readonly wsBaseUrl: string;
  private readonly token: string;
  private readonly defaultProviderId: string;
  private readonly defaultModelId: string;
  private readonly fetchFn: typeof fetch;
  private readonly createWebSocket: (
    url: string,
    options: { headers: Record<string, string> },
  ) => WebSocketLike;

  constructor(config: WorkerClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.wsBaseUrl = this.baseUrl.replace(/^http/, "ws");
    this.token = config.token;
    this.defaultProviderId = config.defaultProviderId ?? "mock-tts";
    this.defaultModelId = config.defaultModelId ?? "mock-tts-qwen-warm";
    this.fetchFn = config.fetchFn ?? fetch;
    this.createWebSocket =
      config.createWebSocket ?? ((url, options) => new WebSocket(url, options));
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
      const detail = await response.text();
      throw new Error(`Worker HTTP ${response.status} on ${path}: ${detail}`);
    }
    return response.json();
  }

  private async ensureTtsReady(): Promise<void> {
    const health = HealthResponseSchema.parse(await this.requestJson("/health"));
    if (health.active_tts.state === "ready") {
      return;
    }
    await this.requestJson("/v1/models/load", {
      method: "POST",
      body: JSON.stringify({
        kind: "tts",
        provider_id: this.defaultProviderId,
        model_id: this.defaultModelId,
        config: {},
      }),
    });
  }

  async speak(request: TTSSpeakRequest): Promise<SpeechResult> {
    await this.ensureTtsReady();

    return new Promise<SpeechResult>((resolve, reject) => {
      const ws = this.createWebSocket(`${this.wsBaseUrl}/v1/tts/stream?audio=false`, {
        headers: {
          Authorization: `Bearer ${this.token}`,
        },
      });

      let targetSessionId: string | null = null;
      let sentenceCount = 0;
      let settled = false;
      const bufferedEvents: TTSStreamEvent[] = [];

      const finish = (result: SpeechResult): void => {
        if (settled) {
          return;
        }
        settled = true;
        ws.close();
        resolve(result);
      };

      const fail = (err: Error): void => {
        if (settled) {
          return;
        }
        settled = true;
        ws.close();
        reject(err);
      };

      const handleEvent = (event: TTSStreamEvent): void => {
        if (event.session_id !== targetSessionId) {
          return;
        }
        if (event.type === "sentence") {
          ws.send(
            JSON.stringify({
              type: "ack",
              session_id: event.session_id,
              sentence_index: event.sentence_index,
            }),
          );
        } else if (event.type === "completed") {
          finish({
            sessionId: targetSessionId,
            status: "completed",
            sentenceCount,
          });
        } else if (event.type === "cancelled") {
          finish({
            sessionId: targetSessionId,
            status: "cancelled",
            sentenceCount,
          });
        } else if (event.type === "error") {
          finish({
            sessionId: targetSessionId,
            status: "error",
            sentenceCount,
            errorMessage: event.message,
          });
        }
      };

      ws.on("error", (err) => {
        fail(err instanceof Error ? err : new Error(String(err)));
      });

      ws.on("message", (raw) => {
        try {
          const event = TTSStreamEventSchema.parse(JSON.parse(raw.toString()));
          if (targetSessionId === null) {
            bufferedEvents.push(event);
            return;
          }
          handleEvent(event);
        } catch (err) {
          fail(err instanceof Error ? err : new Error(String(err)));
        }
      });

      ws.on("open", () => {
        this.requestJson("/v1/tts/speak", {
          method: "POST",
          body: JSON.stringify(request),
        })
          .then((rawRes) => {
            const speakRes = TTSSpeakResponseSchema.parse(rawRes);
            targetSessionId = speakRes.session_id;
            sentenceCount = speakRes.sentence_count;
            for (const queued of bufferedEvents) {
              handleEvent(queued);
            }
          })
          .catch((err) => {
            fail(err instanceof Error ? err : new Error(String(err)));
          });
      });

      ws.on("close", () => {
        if (!settled) {
          fail(new Error("WebSocket closed before speech session completed."));
        }
      });
    });
  }

  async speakStreaming(
    segments: string[],
    options?: Omit<TTSSpeakRequest, "text">,
  ): Promise<SpeechResult[]> {
    const results: SpeechResult[] = [];
    for (const segment of segments) {
      const trimmed = segment.trim();
      if (!trimmed) {
        continue;
      }
      results.push(await this.speak({ ...options, text: trimmed }));
    }
    return results;
  }
}
