import type {
  ControlSpeechRequest,
  ListVoicesResult,
  SpeakOptions,
  SpeakStreamingRequest,
  SpeechEngineVoicesSummary,
  SpeechResult,
  SpeechServicePort,
} from "@tranquility/mcp-bridge/client";
import type { TTSControlResponse, TTSSpeakRequest, VoiceDescriptor } from "@tranquility/shared";
import type { AppController } from "./app-controller.js";

export interface AppControllerSpeechAdapterOptions {
  waitTimeoutMs?: number;
}

export class AppControllerSpeechAdapter implements SpeechServicePort {
  private readonly waitTimeoutMs: number;
  private readonly ownedSessionIds = new Set<string>();

  constructor(
    private readonly controller: AppController,
    options: AppControllerSpeechAdapterOptions = {},
  ) {
    this.waitTimeoutMs = options.waitTimeoutMs ?? 30_000;
  }

  private recordOwnedSession(sessionId: string): void {
    if (!sessionId || sessionId === "cancelled") {
      return;
    }
    this.ownedSessionIds.add(sessionId);
    if (this.ownedSessionIds.size > 64) {
      const oldest = this.ownedSessionIds.values().next().value;
      if (oldest !== undefined) {
        this.ownedSessionIds.delete(oldest);
      }
    }
  }

  async speak(request: TTSSpeakRequest, options: SpeakOptions = {}): Promise<SpeechResult> {
    if (!options.wait) {
      const response = await this.controller.speak(request);
      this.recordOwnedSession(response.session_id);
      return {
        sessionId: response.session_id,
        status: response.status,
        sentenceCount: response.sentence_count,
      };
    }

    const { response, terminal } = await this.controller.speakAndWait(request, this.waitTimeoutMs);
    this.recordOwnedSession(response.session_id);
    return {
      sessionId: response.session_id,
      status: terminal.status,
      sentenceCount: terminal.sentenceCount,
      ...(terminal.errorMessage !== undefined ? { errorMessage: terminal.errorMessage } : {}),
    };
  }

  async speakStreaming(request: SpeakStreamingRequest): Promise<SpeechResult> {
    const speakRequest: TTSSpeakRequest = {
      text: request.text,
      policy: request.session_id ? "append" : "interrupt",
      ...(request.session_id ? { session_id: request.session_id } : {}),
      ...(request.voice_id !== undefined ? { voice_id: request.voice_id } : {}),
      ...(request.speed !== undefined ? { speed: request.speed } : {}),
      ...(request.language !== undefined ? { language: request.language } : {}),
      ...(request.instruct !== undefined ? { instruct: request.instruct } : {}),
    };
    const response = await this.controller.speak(speakRequest);
    this.recordOwnedSession(response.session_id);
    return {
      sessionId: response.session_id,
      status: response.status,
      sentenceCount: response.sentence_count,
    };
  }

  async control(request: ControlSpeechRequest): Promise<TTSControlResponse> {
    const response = await this.controller.controlSpeech({
      action: request.action,
      ...(request.session_id ? { session_id: request.session_id } : {}),
    });
    if (response.status === "cancelled" || response.status === "idle") {
      if (response.session_id) {
        this.ownedSessionIds.delete(response.session_id);
      }
    }
    return response;
  }

  async listVoices(options: { engine_id?: string } = {}): Promise<ListVoicesResult> {
    const state = await this.controller.refreshWorker();
    const health = state.workerHealth;
    if (!health) {
      throw new Error("Inference worker is unavailable.");
    }

    const allEngines: SpeechEngineVoicesSummary[] = state.providers.tts.map((provider) => {
      const activeModel = provider.models.find((model) => model.id === provider.active_model_id);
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
        voices: requested.voices as VoiceDescriptor[],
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

  async cancelOwnedSessions(): Promise<void> {
    const activeSessionId = this.controller.getActiveSpeechSessionId();
    const ownedActiveSessionId =
      activeSessionId && this.ownedSessionIds.has(activeSessionId) ? activeSessionId : null;
    this.ownedSessionIds.clear();
    if (!ownedActiveSessionId) {
      return;
    }
    try {
      await this.controller.controlSpeech({
        action: "cancel",
        session_id: ownedActiveSessionId,
      });
    } catch {
      // Cancellation is best-effort during server shutdown.
    }
  }
}
