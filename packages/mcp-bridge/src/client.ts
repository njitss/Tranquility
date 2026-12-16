import {
  HealthResponseSchema,
  type ModelLifecycleState,
  ModelStateResponseSchema,
  ProvidersResponseSchema,
  type TTSControlResponse,
  TTSControlResponseSchema,
  type TTSSpeakRequest,
  TTSSpeakResponseSchema,
  type TTSStreamEvent,
  TTSStreamEventSchema,
  type VoiceDescriptor,
} from "@tranquility/shared";
import WebSocket from "ws";
import {
  type DiscoverWorkerOptions,
  discoverWorker,
  parseLoopbackUrl,
  validateBearerToken,
} from "./discovery.js";

const DEFAULT_HTTP_TIMEOUT_MS = 10_000;
const DEFAULT_WS_TIMEOUT_MS = 30_000;

export interface SpeechResult {
  sessionId: string;
  status: "queued" | "started" | "completed" | "cancelled" | "error";
  sentenceCount: number;
  errorMessage?: string;
}

export interface SpeakOptions {
  wait?: boolean;
}

export interface SpeakStreamingRequest {
  text: string;
  session_id?: string;
  voice_id?: string;
  speed?: number;
  language?: string;
  instruct?: string;
}

export interface ControlSpeechRequest {
  action: "pause" | "resume" | "cancel" | "skip_next";
  session_id?: string;
}

export interface SpeechEngineVoicesSummary {
  id: string;
  name: string;
  active_model_id: string | null;
  state: ModelLifecycleState;
  supported_languages: string[];
  voices: VoiceDescriptor[];
}

export interface ListVoicesResult {
  active_engine_id: string | null;
  active_engine_name: string | null;
  loaded_model_id: string | null;
  model_state: ModelLifecycleState;
  engines: SpeechEngineVoicesSummary[];
  voices: VoiceDescriptor[];
  supported_languages: string[];
}

export interface SpeechServicePort {
  speak(request: TTSSpeakRequest, options?: SpeakOptions): Promise<SpeechResult>;
  speakStreaming(request: SpeakStreamingRequest): Promise<SpeechResult>;
  control(request: ControlSpeechRequest): Promise<TTSControlResponse>;
  listVoices(options?: { engine_id?: string }): Promise<ListVoicesResult>;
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
  httpTimeoutMs?: number;
  wsTimeoutMs?: number;
  fetchFn?: typeof fetch;
  createWebSocket?: (url: string, options: { headers: Record<string, string> }) => WebSocketLike;
}

type TerminalStreamEvent = Extract<TTSStreamEvent, { type: "completed" | "cancelled" | "error" }>;

function isTerminalStreamEvent(event: TTSStreamEvent): event is TerminalStreamEvent {
  return event.type === "completed" || event.type === "cancelled" || event.type === "error";
}

export class TranquilityWorkerSpeechClient implements SpeechServicePort {
  private readonly baseUrl: string;
  private readonly wsBaseUrl: string;
  private readonly token: string;
  private readonly defaultProviderId: string;
  private readonly defaultModelId: string;
  private readonly httpTimeoutMs: number;
  private readonly wsTimeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly createWebSocket: (
    url: string,
    options: { headers: Record<string, string> },
  ) => WebSocketLike;
  private inFlightLoad: Promise<void> | null = null;

  constructor(config: WorkerClientConfig) {
    const parsed = parseLoopbackUrl(config.baseUrl);
    this.baseUrl = parsed.baseUrl;
    this.wsBaseUrl = parsed.wsBaseUrl;
    this.token = validateBearerToken(config.token);
    this.defaultProviderId = config.defaultProviderId ?? "mock-tts";
    this.defaultModelId = config.defaultModelId ?? "mock-tts-qwen-warm";
    this.httpTimeoutMs = config.httpTimeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
    this.wsTimeoutMs = config.wsTimeoutMs ?? DEFAULT_WS_TIMEOUT_MS;
    this.fetchFn = config.fetchFn ?? fetch;
    this.createWebSocket =
      config.createWebSocket ?? ((url, options) => new WebSocket(url, options));
  }

  private async requestJson(path: string, init: RequestInit = {}): Promise<unknown> {
    const timeoutSignal = AbortSignal.timeout(this.httpTimeoutMs);
    const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
    const response = await this.fetchFn(`${this.baseUrl}${path}`, {
      ...init,
      signal,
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
    if (this.inFlightLoad) {
      return this.inFlightLoad;
    }

    const health = HealthResponseSchema.parse(await this.requestJson("/health"));
    const ttsState = health.active_tts.state;
    if (ttsState === "ready") {
      return;
    }
    if (ttsState !== "unloaded") {
      const detail = health.active_tts.error_message ? `: ${health.active_tts.error_message}` : "";
      throw new Error(
        `Read-Aloud Model is currently in state "${ttsState}"${detail}. Wait for it to become ready or check Settings in Tranquility.`,
      );
    }

    // Re-check after awaiting /health in case a concurrent caller started loading.
    if (this.inFlightLoad) {
      return this.inFlightLoad;
    }

    const loadPromise = (async () => {
      const rawRes = await this.requestJson("/v1/models/load", {
        method: "POST",
        body: JSON.stringify({
          kind: "tts",
          provider_id: this.defaultProviderId,
          model_id: this.defaultModelId,
          config: {},
        }),
      });
      const loaded = ModelStateResponseSchema.parse(rawRes);
      if (loaded.state !== "ready") {
        const detail = loaded.error_message ? `: ${loaded.error_message}` : "";
        throw new Error(
          `Read-Aloud Model failed to become ready (state "${loaded.state}"${detail}).`,
        );
      }
    })();

    this.inFlightLoad = loadPromise;
    try {
      await loadPromise;
    } finally {
      if (this.inFlightLoad === loadPromise) {
        this.inFlightLoad = null;
      }
    }
  }

  async speak(request: TTSSpeakRequest, options: SpeakOptions = {}): Promise<SpeechResult> {
    await this.ensureTtsReady();

    const payload: TTSSpeakRequest = {
      ...request,
      policy: request.policy ?? "interrupt",
    };

    if (!options.wait) {
      const speakRes = TTSSpeakResponseSchema.parse(
        await this.requestJson("/v1/tts/speak", {
          method: "POST",
          body: JSON.stringify(payload),
        }),
      );
      return {
        sessionId: speakRes.session_id,
        status: speakRes.status,
        sentenceCount: speakRes.sentence_count,
      };
    }

    return this.speakAndWait(payload);
  }

  private speakAndWait(request: TTSSpeakRequest): Promise<SpeechResult> {
    return new Promise<SpeechResult>((resolve, reject) => {
      const ws = this.createWebSocket(`${this.wsBaseUrl}/v1/tts/stream?audio=false`, {
        headers: {
          Authorization: `Bearer ${this.token}`,
        },
      });

      let targetSessionId: string | null = null;
      let sentenceCount = 0;
      let settled = false;
      const bufferedTerminalEvents: TerminalStreamEvent[] = [];
      let inactivityTimer: ReturnType<typeof setTimeout> | null = null;

      const clearTimer = (): void => {
        if (inactivityTimer !== null) {
          clearTimeout(inactivityTimer);
          inactivityTimer = null;
        }
      };

      const finish = (result: SpeechResult): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimer();
        ws.close();
        resolve(result);
      };

      const fail = (err: Error): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimer();
        ws.close();
        reject(err);
      };

      const resetTimer = (): void => {
        clearTimer();
        inactivityTimer = setTimeout(() => {
          fail(new Error(`Timed out waiting for TTS stream after ${this.wsTimeoutMs}ms.`));
        }, this.wsTimeoutMs);
      };

      const handleEvent = (event: TTSStreamEvent): void => {
        if (event.session_id !== targetSessionId) {
          return;
        }
        resetTimer();
        if (event.type === "completed") {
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

      resetTimer();

      ws.on("error", (err) => {
        fail(err instanceof Error ? err : new Error(String(err)));
      });

      ws.on("message", (raw) => {
        try {
          const event = TTSStreamEventSchema.parse(JSON.parse(raw.toString()));
          if (targetSessionId === null) {
            if (isTerminalStreamEvent(event)) {
              bufferedTerminalEvents.push(event);
            }
            return;
          }
          handleEvent(event);
        } catch (err) {
          fail(err instanceof Error ? err : new Error(String(err)));
        }
      });

      ws.on("open", () => {
        resetTimer();
        this.requestJson("/v1/tts/speak", {
          method: "POST",
          body: JSON.stringify(request),
        })
          .then((rawRes) => {
            const speakRes = TTSSpeakResponseSchema.parse(rawRes);
            targetSessionId = speakRes.session_id;
            sentenceCount = speakRes.sentence_count;
            const queued = bufferedTerminalEvents.splice(0);
            for (const event of queued) {
              handleEvent(event);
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

  async speakStreaming(request: SpeakStreamingRequest): Promise<SpeechResult> {
    await this.ensureTtsReady();

    const policy = request.session_id ? "append" : "interrupt";
    const payload: TTSSpeakRequest = {
      text: request.text,
      policy,
      ...(request.session_id ? { session_id: request.session_id } : {}),
      ...(request.voice_id ? { voice_id: request.voice_id } : {}),
      ...(request.speed !== undefined ? { speed: request.speed } : {}),
      ...(request.language ? { language: request.language } : {}),
      ...(request.instruct ? { instruct: request.instruct } : {}),
    };

    const speakRes = TTSSpeakResponseSchema.parse(
      await this.requestJson("/v1/tts/speak", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    );

    return {
      sessionId: speakRes.session_id,
      status: speakRes.status,
      sentenceCount: speakRes.sentence_count,
    };
  }

  async control(request: ControlSpeechRequest): Promise<TTSControlResponse> {
    const rawRes = await this.requestJson("/v1/tts/control", {
      method: "POST",
      body: JSON.stringify({
        action: request.action,
        ...(request.session_id ? { session_id: request.session_id } : {}),
      }),
    });
    return TTSControlResponseSchema.parse(rawRes);
  }

  async listVoices(options: { engine_id?: string } = {}): Promise<ListVoicesResult> {
    const [rawHealth, rawProviders] = await Promise.all([
      this.requestJson("/health"),
      this.requestJson("/v1/providers"),
    ]);
    const health = HealthResponseSchema.parse(rawHealth);
    const providers = ProvidersResponseSchema.parse(rawProviders);

    const allEngines: SpeechEngineVoicesSummary[] = providers.tts.map((provider) => {
      const activeModel = provider.models.find((m) => m.id === provider.active_model_id);
      const voices = provider.voices.length > 0 ? provider.voices : (activeModel?.voices ?? []);
      return {
        id: provider.id,
        name: provider.name,
        active_model_id: provider.active_model_id,
        state: provider.state,
        supported_languages: provider.supported_languages,
        voices,
      };
    });

    const activeEngine =
      allEngines.find((engine) => engine.id === health.active_tts.provider_id) ?? null;

    if (options.engine_id) {
      const requested = allEngines.find((engine) => engine.id === options.engine_id);
      if (!requested) {
        const available = allEngines.map((engine) => engine.id).join(", ") || "none";
        throw new Error(
          `Unknown Speech Engine "${options.engine_id}". Available Speech Engines: ${available}.`,
        );
      }
      return {
        active_engine_id: health.active_tts.provider_id,
        active_engine_name: activeEngine?.name ?? null,
        loaded_model_id: health.active_tts.model_id,
        model_state: health.active_tts.state,
        engines: [requested],
        voices: requested.voices,
        supported_languages: requested.supported_languages,
      };
    }

    return {
      active_engine_id: health.active_tts.provider_id,
      active_engine_name: activeEngine?.name ?? null,
      loaded_model_id: health.active_tts.model_id,
      model_state: health.active_tts.state,
      engines: allEngines,
      voices: activeEngine?.voices ?? [],
      supported_languages: activeEngine?.supported_languages ?? [],
    };
  }
}

export interface DiscoveringSpeechClientOptions extends DiscoverWorkerOptions {
  httpTimeoutMs?: number;
  wsTimeoutMs?: number;
  defaultProviderId?: string;
  defaultModelId?: string;
}

export class DiscoveringSpeechClient implements SpeechServicePort {
  private cachedKey: string | null = null;
  private cachedClient: TranquilityWorkerSpeechClient | null = null;

  constructor(private readonly options: DiscoveringSpeechClientOptions = {}) {}

  private async resolveClient(): Promise<TranquilityWorkerSpeechClient> {
    const discovered = await discoverWorker(this.options);
    const key = `${discovered.baseUrl}|${discovered.token}`;
    if (this.cachedClient && this.cachedKey === key) {
      return this.cachedClient;
    }
    this.cachedKey = key;
    this.cachedClient = new TranquilityWorkerSpeechClient({
      baseUrl: discovered.baseUrl,
      token: discovered.token,
      httpTimeoutMs: this.options.httpTimeoutMs,
      wsTimeoutMs: this.options.wsTimeoutMs,
      defaultProviderId: this.options.defaultProviderId,
      defaultModelId: this.options.defaultModelId,
      fetchFn: this.options.fetchFn,
    });
    return this.cachedClient;
  }

  async speak(request: TTSSpeakRequest, options?: SpeakOptions): Promise<SpeechResult> {
    const client = await this.resolveClient();
    return client.speak(request, options);
  }

  async speakStreaming(request: SpeakStreamingRequest): Promise<SpeechResult> {
    const client = await this.resolveClient();
    return client.speakStreaming(request);
  }

  async control(request: ControlSpeechRequest): Promise<TTSControlResponse> {
    const client = await this.resolveClient();
    return client.control(request);
  }

  async listVoices(options?: { engine_id?: string }): Promise<ListVoicesResult> {
    const client = await this.resolveClient();
    return client.listVoices(options);
  }
}
