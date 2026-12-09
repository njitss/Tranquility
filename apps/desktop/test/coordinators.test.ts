import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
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
  TTSStreamEvent,
  UnloadModelRequest,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockAdapters } from "../src/main/adapters/mocks.js";
import { AppController } from "../src/main/core/app-controller.js";
import { SettingsStore } from "../src/main/core/settings-store.js";
import type { InferenceWorkerClientPort } from "../src/main/core/worker-client.js";

class FakeWorkerClient implements InferenceWorkerClientPort {
  public sttState: "unloaded" | "ready" = "unloaded";
  public ttsState: "unloaded" | "ready" = "unloaded";
  public loadCalls: LoadModelRequest[] = [];
  public speakCalls: TTSSpeakRequest[] = [];
  public controlCalls: TTSControlRequest[] = [];
  public failTranscribe = false;
  private streamListeners = new Set<(event: TTSStreamEvent) => void>();

  async health(): Promise<HealthResponse> {
    return {
      status: "ok",
      version: "0.1.0",
      pid: 4242,
      mock_mode: true,
      active_stt: {
        provider_id: this.sttState === "ready" ? "mock-stt" : null,
        model_id: this.sttState === "ready" ? "mock-stt-base" : null,
        state: this.sttState,
        error_message: null,
      },
      active_tts: {
        provider_id: this.ttsState === "ready" ? "mock-tts" : null,
        model_id: this.ttsState === "ready" ? "mock-tts-qwen-warm" : null,
        state: this.ttsState,
        error_message: null,
      },
      playback_state: "idle",
    };
  }

  async listProviders(): Promise<ProvidersResponse> {
    return { stt: [], tts: [] };
  }

  async loadModel(request: LoadModelRequest): Promise<ModelStateResponse> {
    this.loadCalls.push(request);
    if (request.kind === "stt") {
      this.sttState = "ready";
    } else {
      this.ttsState = "ready";
    }
    return {
      kind: request.kind,
      provider_id: request.provider_id,
      model_id: request.model_id,
      state: "ready",
      error_message: null,
    };
  }

  async unloadModel(request: UnloadModelRequest): Promise<ModelStateResponse> {
    if (request.kind === "stt") {
      this.sttState = "unloaded";
    } else {
      this.ttsState = "unloaded";
    }
    return {
      kind: request.kind,
      provider_id: null,
      model_id: null,
      state: "unloaded",
      error_message: null,
    };
  }

  async transcribe(_request: STTTranscribeRequest): Promise<STTTranscribeResponse> {
    if (this.failTranscribe) {
      throw new Error("Simulated STT error");
    }
    return {
      text: "Injected dictation transcript",
      language: "en",
      duration_ms: 20,
      provider_id: "mock-stt",
      model_id: "mock-stt-base",
    };
  }

  async speak(request: TTSSpeakRequest): Promise<TTSSpeakResponse> {
    this.speakCalls.push(request);
    return {
      session_id: "sess-1",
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
      session_id: request.session_id ?? "sess-1",
      status: statusMap[request.action],
      sentence_index: request.sentence_index ?? 0,
    };
  }

  subscribeToTtsStream(listener: (event: TTSStreamEvent) => void): () => void {
    this.streamListeners.add(listener);
    return () => this.streamListeners.delete(listener);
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

describe("AppController & Coordinators", () => {
  const dirs: string[] = [];

  const createHarness = async () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-coord-"));
    dirs.push(dir);
    const settingsStore = new SettingsStore({ storageDir: dir });
    const workerClient = new FakeWorkerClient();
    const adapters = createMockAdapters();
    const overlayVisibilitySpy = vi.fn();
    const themeChangeSpy = vi.fn();

    const controller = new AppController({
      settingsStore,
      workerClient,
      adapters,
      onOverlayVisibilityChange: overlayVisibilitySpy,
      onThemeChange: themeChangeSpy,
    });
    await controller.initialize();
    return {
      controller,
      settingsStore,
      workerClient,
      adapters,
      overlayVisibilitySpy,
      themeChangeSpy,
    };
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("handles hold-to-talk and toggle dictation with lazy STT loading", async () => {
    const { controller, adapters, workerClient } = await createHarness();
    const phases: string[] = [];
    controller.onStateChanged((st) => phases.push(st.overlay.phase));

    // Hold mode: down starts recording, up transcribes & injects
    await controller.dictation.beginRecording();
    expect(controller.getState().overlay.phase).toBe("recording");
    const transcript = await controller.dictation.finishRecordingAndTranscribe();
    expect(transcript).toBe("Injected dictation transcript");
    expect(adapters.textInjector.injectedTexts).toEqual(["Injected dictation transcript"]);
    expect(workerClient.loadCalls.some((c) => c.kind === "stt")).toBe(true);
    expect(phases).toContain("transcribing");
    expect(controller.getState().overlay.phase).toBe("idle");

    // Toggle mode via hotkey adapter
    await controller.updateSettings({ stt: { activationMode: "toggle" } });
    adapters.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => {
      expect(controller.getState().overlay.phase).toBe("recording");
    });
    adapters.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => {
      expect(adapters.textInjector.injectedTexts).toHaveLength(2);
    });

    // Error transition
    workerClient.failTranscribe = true;
    await controller.dictation.beginRecording();
    await expect(controller.dictation.finishRecordingAndTranscribe()).rejects.toThrow(
      "Simulated STT error",
    );
    expect(controller.getState().overlay.phase).toBe("error");

    await controller.dispose();
  });

  it("tracks selection TTS playback stream events, pause/resume, and cancel", async () => {
    const { controller, workerClient } = await createHarness();

    const speakRes = await controller.tts.speakSelection();
    expect(speakRes?.session_id).toBe("sess-1");
    expect(workerClient.loadCalls.some((c) => c.kind === "tts")).toBe(true);
    expect(controller.getState().overlay.phase).toBe("speaking");

    workerClient.emitStreamEvent({
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 0,
      total_sentences: 2,
      text: "First sentence.",
      timestamp_ms: 1000,
    });
    expect(controller.getState().overlay.subtitle).toBe("First sentence.");

    await controller.controlSpeech({ action: "pause" });
    expect(controller.getState().overlay.phase).toBe("paused");

    await controller.controlSpeech({ action: "resume" });
    expect(controller.getState().overlay.phase).toBe("speaking");

    workerClient.emitStreamEvent({
      type: "completed",
      session_id: "sess-1",
      total_sentences: 2,
      timestamp_ms: 1020,
    });
    expect(controller.getState().overlay.phase).toBe("idle");
    expect(controller.getState().overlay.subtitle).toBeNull();

    await controller.dispose();
  });

  it("syncs autostart, overlay visibility, and theme when general settings change", async () => {
    const { controller, adapters, overlayVisibilitySpy, themeChangeSpy } = await createHarness();
    await controller.updateSettings({
      general: { launchAtLogin: true, showOverlay: false, theme: "dark" },
    });
    expect(await adapters.autostart.isEnabled()).toBe(true);
    expect(overlayVisibilitySpy).toHaveBeenCalledWith(false);
    expect(themeChangeSpy).toHaveBeenCalledWith("dark");
    await controller.dispose();
  });
});
