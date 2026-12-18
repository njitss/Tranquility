import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  HealthResponse,
  LoadModelRequest,
  ModelStateResponse,
  ProvidersResponse,
  TTSControlRequest,
  TTSControlResponse,
  TTSSpeakRequest,
  TTSSpeakResponse,
  TTSStreamEvent,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockAdapters } from "../src/main/adapters/mocks.js";
import { AppController } from "../src/main/core/app-controller.js";
import { McpHttpServerController } from "../src/main/core/mcp-http-server.js";
import { AppControllerSpeechAdapter } from "../src/main/core/mcp-speech-adapter.js";
import { SettingsStore } from "../src/main/core/settings-store.js";
import type { InferenceWorkerClientPort } from "../src/main/core/worker-client.js";

class FakeWorkerClient implements InferenceWorkerClientPort {
  public activeProviderId = "mock-tts";
  public activeModelId = "mock-tts-qwen-warm";
  public activeState: "unloaded" | "ready" = "unloaded";
  public loadCalls: Array<{
    kind: "tts";
    provider_id: string;
    model_id: string;
    config: Record<string, unknown>;
  }> = [];
  public speakCalls: TTSSpeakRequest[] = [];
  public controlCalls: TTSControlRequest[] = [];
  public speakHook?: (request: TTSSpeakRequest) => Promise<TTSSpeakResponse>;
  private sessionCounter = 0;
  private readonly streamListeners = new Set<(event: TTSStreamEvent) => void>();

  private providers: ProvidersResponse = {
    stt: [],
    tts: [
      {
        id: "kokoro-tts",
        name: "Kokoro-82M",
        kind: "tts",
        version: "1.0.0",
        description: "Local Speech Engine",
        capabilities: {
          streaming_input: false,
          streaming_output: true,
          native_speed: true,
          voice_cloning: false,
          offline: true,
          native_pitch: false,
          expressiveness: false,
        },
        supported_languages: ["en"],
        voices: [{ id: "af_heart", name: "Heart", language: "en", gender: "female" }],
        settings_schema: {
          type: "object",
          properties: {},
          required: [],
          additionalProperties: false,
        },
        models: [
          {
            id: "mlx-community/Kokoro-82M-bf16",
            name: "Kokoro-82M",
            provider_id: "kokoro-tts",
            kind: "tts",
            installed: true,
            state: "ready",
            supported_languages: ["en"],
            voices: [{ id: "af_heart", name: "Heart", language: "en", gender: "female" }],
            hardware: {
              cpu: false,
              cuda: false,
              mps: true,
              estimated_ram_mb: 800,
              compatible: true,
              reason: null,
            },
            settings_schema: {
              type: "object",
              properties: {},
              required: [],
              additionalProperties: false,
            },
          },
        ],
        active_model_id: "mlx-community/Kokoro-82M-bf16",
        state: "ready",
        error_message: null,
      },
    ],
  };

  async health(): Promise<HealthResponse> {
    return {
      status: "ok",
      version: "0.1.0",
      pid: 1,
      mock_mode: false,
      active_stt: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
      active_tts: {
        provider_id: this.activeState === "ready" ? this.activeProviderId : null,
        model_id: this.activeState === "ready" ? this.activeModelId : null,
        state: this.activeState,
        error_message: null,
      },
      playback_state: "idle",
    };
  }

  async listProviders(): Promise<ProvidersResponse> {
    return structuredClone(this.providers);
  }

  async loadModel(request: LoadModelRequest): Promise<ModelStateResponse> {
    this.loadCalls.push({
      kind: "tts",
      provider_id: request.provider_id,
      model_id: request.model_id,
      config: request.config,
    });
    this.activeProviderId = request.provider_id;
    this.activeModelId = request.model_id;
    this.activeState = "ready";
    return {
      kind: "tts",
      provider_id: request.provider_id,
      model_id: request.model_id,
      state: "ready",
      error_message: null,
    };
  }

  async unloadModel(): Promise<ModelStateResponse> {
    this.activeState = "unloaded";
    return {
      kind: "tts",
      provider_id: null,
      model_id: null,
      state: "unloaded",
      error_message: null,
    };
  }

  async transcribe(): Promise<never> {
    throw new Error("not implemented");
  }

  async speak(request: TTSSpeakRequest): Promise<TTSSpeakResponse> {
    this.speakCalls.push(request);
    if (this.speakHook) {
      return this.speakHook(request);
    }
    if (request.policy === "append" && request.session_id) {
      return {
        session_id: request.session_id,
        sentence_count: 2,
        status: "started",
      };
    }
    this.sessionCounter += 1;
    return {
      session_id: `sess-${this.sessionCounter}`,
      sentence_count: 2,
      status: "started",
    };
  }

  async controlSpeech(request: TTSControlRequest): Promise<TTSControlResponse> {
    this.controlCalls.push(request);
    const statusMap = {
      pause: "paused",
      resume: "speaking",
      cancel: "cancelled",
      skip_next: "speaking",
      seek_sentence: "speaking",
    } as const;
    return {
      session_id: request.session_id ?? "sess-active",
      status: statusMap[request.action],
      sentence_index: request.sentence_index ?? 0,
    };
  }

  subscribeToTtsStream(listener: (event: TTSStreamEvent) => void): () => void {
    this.streamListeners.add(listener);
    return () => {
      this.streamListeners.delete(listener);
    };
  }

  emitStreamEvent(event: TTSStreamEvent): void {
    for (const listener of this.streamListeners) {
      listener(event);
    }
  }

  close(): void {
    this.streamListeners.clear();
  }
}

describe("AppControllerSpeechAdapter", () => {
  const dirs: string[] = [];

  const createHarness = async () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-mcp-speech-"));
    dirs.push(dir);
    const settingsStore = new SettingsStore({ storageDir: dir });
    const workerClient = new FakeWorkerClient();
    const controller = new AppController({
      settingsStore,
      workerClient,
      adapters: createMockAdapters(),
    });
    await controller.initialize();
    const adapter = new AppControllerSpeechAdapter(controller, { waitTimeoutMs: 100 });
    return { controller, settingsStore, workerClient, adapter };
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("honors selected Speech Engine/Model/Voice/settings defaults and maps speak/streaming/control/list_voices results", async () => {
    const { controller, workerClient, adapter } = await createHarness();
    await controller.updateSettings({
      tts: {
        providerId: "kokoro-tts",
        modelId: "mlx-community/Kokoro-82M-bf16",
        voiceId: "af_heart",
        speed: 1.25,
        pitch: 1.1,
        volume: 0.8,
        sentencePauseMs: 300,
        expressiveness: 0.6,
        providerConfig: {
          "kokoro-tts": { instruct: "Warm and measured" },
        },
      },
    });

    const spoken = await adapter.speak(
      { text: "Hello from MCP.", policy: "interrupt" },
      { wait: false },
    );
    expect(spoken).toEqual({
      sessionId: "sess-1",
      status: "started",
      sentenceCount: 2,
    });
    expect(workerClient.loadCalls).toEqual([
      {
        kind: "tts",
        provider_id: "kokoro-tts",
        model_id: "mlx-community/Kokoro-82M-bf16",
        config: {
          instruct: "Warm and measured",
          expressiveness: 0.6,
        },
      },
    ]);
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Hello from MCP.",
      policy: "interrupt",
      voice_id: "af_heart",
      speed: 1.25,
      pitch: 1.1,
      volume: 0.8,
      sentence_pause_ms: 300,
      instruct: "Warm and measured",
      options: {
        instruct: "Warm and measured",
        expressiveness: 0.6,
      },
    });

    const started = await adapter.speakStreaming({ text: "First chunk." });
    expect(started.sessionId).toBe("sess-2");
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "First chunk.",
      policy: "interrupt",
      voice_id: "af_heart",
    });
    expect(workerClient.speakCalls.at(-1)?.session_id).toBeUndefined();

    const appended = await adapter.speakStreaming({
      text: "Second chunk.",
      session_id: "sess-1",
      voice_id: "af_heart",
      speed: 0.9,
      language: "en",
      instruct: "Soft",
    });
    expect(appended).toMatchObject({ sessionId: "sess-1", status: "started" });
    expect(workerClient.speakCalls.at(-1)).toMatchObject({
      text: "Second chunk.",
      policy: "append",
      session_id: "sess-1",
      voice_id: "af_heart",
      speed: 0.9,
      language: "en",
      instruct: "Soft",
    });

    const controlled = await adapter.control({ action: "pause", session_id: "sess-1" });
    expect(controlled).toEqual({
      session_id: "sess-1",
      status: "paused",
      sentence_index: 0,
    });
    expect(workerClient.controlCalls.at(-1)).toEqual({
      action: "pause",
      session_id: "sess-1",
    });

    const voices = await adapter.listVoices();
    expect(voices).toMatchObject({
      active_engine_id: "kokoro-tts",
      active_engine_name: "Kokoro-82M",
      loaded_model_id: "mlx-community/Kokoro-82M-bf16",
      model_state: "ready",
      supported_languages: ["en"],
    });
    expect(voices.voices.map((voice) => voice.id)).toEqual(["af_heart"]);

    const filtered = await adapter.listVoices({ engine_id: "kokoro-tts" });
    expect(filtered.engines).toHaveLength(1);
    await expect(adapter.listVoices({ engine_id: "missing-engine" })).rejects.toThrow(
      /Unknown Speech Engine "missing-engine"/,
    );

    await controller.dispose();
  });

  it("returns wait: true terminal status for completed, cancelled, and error sessions including early events", async () => {
    const { controller, workerClient, adapter } = await createHarness();
    await controller.updateSettings({
      tts: { providerId: "mock-tts", modelId: "mock-tts-qwen-warm" },
    });
    workerClient.activeState = "ready";

    workerClient.speakHook = async () => {
      workerClient.emitStreamEvent({
        type: "started",
        session_id: "sess-early",
        total_sentences: 3,
        timestamp_ms: 1,
      });
      workerClient.emitStreamEvent({
        type: "completed",
        session_id: "sess-early",
        total_sentences: 3,
        timestamp_ms: 2,
      });
      return { session_id: "sess-early", sentence_count: 1, status: "started" };
    };
    await expect(
      adapter.speak({ text: "Early done.", policy: "interrupt" }, { wait: true }),
    ).resolves.toEqual({
      sessionId: "sess-early",
      status: "completed",
      sentenceCount: 3,
    });

    workerClient.speakHook = async () => {
      setTimeout(() => {
        workerClient.emitStreamEvent({
          type: "cancelled",
          session_id: "sess-cancel",
          sentence_index: 1,
          timestamp_ms: 3,
        });
      }, 5);
      return { session_id: "sess-cancel", sentence_count: 2, status: "started" };
    };
    await expect(
      adapter.speak({ text: "Cancel me.", policy: "interrupt" }, { wait: true }),
    ).resolves.toEqual({
      sessionId: "sess-cancel",
      status: "cancelled",
      sentenceCount: 2,
    });

    workerClient.speakHook = async () => {
      setTimeout(() => {
        workerClient.emitStreamEvent({
          type: "error",
          session_id: "sess-err",
          message: "Voice failed",
          recoverable: false,
          timestamp_ms: 4,
        });
      }, 5);
      return { session_id: "sess-err", sentence_count: 1, status: "started" };
    };
    await expect(
      adapter.speak({ text: "Fail me.", policy: "interrupt" }, { wait: true }),
    ).resolves.toEqual({
      sessionId: "sess-err",
      status: "error",
      sentenceCount: 1,
      errorMessage: "Voice failed",
    });

    workerClient.speakHook = async () => ({
      session_id: "sess-timeout",
      sentence_count: 1,
      status: "started",
    });
    await expect(
      adapter.speak({ text: "Never ends.", policy: "interrupt" }, { wait: true }),
    ).rejects.toThrow(/Timed out waiting for speech session sess-timeout/);

    // The timed-out session is still owned by MCP, so disabling must cancel it.
    expect(controller.getActiveSpeechSessionId()).toBe("sess-timeout");
    await adapter.cancelOwnedSessions();
    expect(workerClient.controlCalls).toContainEqual({
      action: "cancel",
      session_id: "sess-timeout",
    });

    await controller.dispose();
  });

  it("cancels pending MCP speak and speak_streaming sessions that resolve after disable", async () => {
    const { controller, workerClient, adapter } = await createHarness();
    await controller.updateSettings({
      tts: { providerId: "mock-tts", modelId: "mock-tts-qwen-warm" },
    });
    workerClient.activeState = "ready";

    const serverDir = mkdtempSync(join(tmpdir(), "tranquility-mcp-speech-server-"));
    dirs.push(serverDir);
    const server = new McpHttpServerController({
      userDataDir: serverDir,
      speechPort: adapter,
      preferredPort: 0,
      closeTimeoutMs: 10,
    });
    await server.setEnabled(true);

    let releaseSpeak!: (response: TTSSpeakResponse) => void;
    let markSpeakStarted!: () => void;
    const speakStarted = new Promise<void>((resolve) => {
      markSpeakStarted = resolve;
    });
    workerClient.speakHook = () => {
      markSpeakStarted();
      return new Promise<TTSSpeakResponse>((resolve) => {
        releaseSpeak = resolve;
      });
    };
    const pendingSpeak = adapter.speak({ text: "Late speech.", policy: "interrupt" });
    await speakStarted;
    await server.setEnabled(false);
    expect(workerClient.controlCalls).toHaveLength(0);
    releaseSpeak({ session_id: "sess-late", sentence_count: 1, status: "started" });
    await pendingSpeak;
    expect(workerClient.controlCalls).toContainEqual({
      action: "cancel",
      session_id: "sess-late",
    });

    await server.setEnabled(true);
    let releaseStreaming!: (response: TTSSpeakResponse) => void;
    let markStreamingStarted!: () => void;
    const streamingStarted = new Promise<void>((resolve) => {
      markStreamingStarted = resolve;
    });
    workerClient.controlCalls.length = 0;
    workerClient.speakHook = () => {
      markStreamingStarted();
      return new Promise<TTSSpeakResponse>((resolve) => {
        releaseStreaming = resolve;
      });
    };
    const pendingStreaming = adapter.speakStreaming({ text: "Late streaming chunk." });
    await streamingStarted;
    await server.setEnabled(false);
    releaseStreaming({ session_id: "sess-stream-late", sentence_count: 1, status: "started" });
    await pendingStreaming;
    expect(workerClient.controlCalls).toContainEqual({
      action: "cancel",
      session_id: "sess-stream-late",
    });

    await server.setEnabled(true);
    workerClient.controlCalls.length = 0;
    workerClient.speakHook = async () => ({
      session_id: "sess-wait-pending",
      sentence_count: 2,
      status: "started",
    });
    const pendingWait = adapter.speak(
      { text: "Waiting speech.", policy: "interrupt" },
      { wait: true },
    );
    await vi.waitFor(() => {
      expect(controller.getActiveSpeechSessionId()).toBe("sess-wait-pending");
    });
    await server.setEnabled(false);
    expect(workerClient.controlCalls).toContainEqual({
      action: "cancel",
      session_id: "sess-wait-pending",
    });
    await expect(pendingWait).rejects.toThrow(
      /Timed out waiting for speech session sess-wait-pending/,
    );

    await controller.dispose();
  });

  it("does not acquire ownership of a foreign session appended through speak_streaming", async () => {
    const { controller, workerClient, adapter } = await createHarness();
    await controller.updateSettings({
      tts: { providerId: "mock-tts", modelId: "mock-tts-qwen-warm" },
    });
    workerClient.activeState = "ready";

    const reading = await controller.speak({ text: "Reading Room speech." }, "book-1");
    expect(controller.getActiveSpeechSessionId()).toBe(reading.session_id);

    const appended = await adapter.speakStreaming({
      text: "Appended chunk.",
      session_id: reading.session_id,
    });
    expect(appended.sessionId).toBe(reading.session_id);

    await adapter.cancelOwnedSessions();
    expect(workerClient.controlCalls).toHaveLength(0);
    expect(controller.getActiveSpeechSessionId()).toBe(reading.session_id);

    await controller.dispose();
  });

  it("cancels only MCP-owned active sessions on disable and never cancels Reading Room playback", async () => {
    const { controller, workerClient, adapter } = await createHarness();
    await controller.updateSettings({
      tts: { providerId: "mock-tts", modelId: "mock-tts-qwen-warm" },
    });
    workerClient.activeState = "ready";

    const mcpResponse = await adapter.speak(
      { text: "MCP speech.", policy: "interrupt" },
      { wait: false },
    );
    expect(controller.getActiveSpeechSessionId()).toBe(mcpResponse.sessionId);
    await adapter.cancelOwnedSessions();
    expect(workerClient.controlCalls).toContainEqual({
      action: "cancel",
      session_id: mcpResponse.sessionId,
    });
    expect(workerClient.controlCalls).toHaveLength(1);

    // Start an MCP session, then Reading Room interrupts it; disabling must not cancel Reading Room.
    await adapter.speak({ text: "MCP speech 2.", policy: "interrupt" }, { wait: false });
    const reading = await controller.speak({ text: "Book speech." }, "book-1");
    expect(controller.getActiveSpeechSessionId()).toBe(reading.session_id);
    workerClient.controlCalls.length = 0;
    await adapter.cancelOwnedSessions();
    expect(workerClient.controlCalls).toHaveLength(0);
    expect(controller.getActiveSpeechSessionId()).toBe(reading.session_id);

    // With no Reading Room interruption, disabling cancels the active MCP session by exact id.
    const latest = await adapter.speak(
      { text: "MCP speech 3.", policy: "interrupt" },
      { wait: false },
    );
    expect(controller.getActiveSpeechSessionId()).toBe(latest.sessionId);
    await adapter.cancelOwnedSessions();
    expect(workerClient.controlCalls).toEqual([{ action: "cancel", session_id: latest.sessionId }]);

    await controller.dispose();
  });
});
