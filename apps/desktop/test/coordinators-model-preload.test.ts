import { DEFAULT_APP_SETTINGS, type ModelStateResponse } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanupControllerHarnessDirs,
  createControllerHarness,
} from "./helpers/coordinators-fixtures.js";

import { TTS_MODEL_DOWNLOADING_MESSAGE } from "../src/main/core/tts-coordinator.js";

afterEach(cleanupControllerHarnessDirs);

describe("Read-Aloud Model preload at launch", () => {
  it("starts Read-Aloud Model preload after model-event subscription without blocking initialization when enabled at launch", async () => {
    let resolveLoad!: (response: ModelStateResponse) => void;
    let loadStarted = false;
    let modelEventsSubscribedAtLoad = false;
    const { controller, workerClient, adapters } = await createControllerHarness(undefined, {
      preloadReadAloudModel: true,
      configureWorker: (worker) => {
        worker.loadModel = (request) => {
          worker.loadCalls.push(request);
          loadStarted = true;
          modelEventsSubscribedAtLoad = worker.hasModelEventSubscribers();
          return new Promise<ModelStateResponse>((resolve) => {
            resolveLoad = resolve;
          });
        };
      },
    });

    // initialize() resolved while the Model load promise is still pending.
    await vi.waitFor(() => expect(loadStarted).toBe(true));
    expect(resolveLoad).toBeTypeOf("function");
    expect(modelEventsSubscribedAtLoad).toBe(true);
    expect(workerClient.loadCalls).toEqual([
      {
        kind: "tts",
        provider_id: "mock-tts",
        model_id: "mock-tts-qwen-warm",
        config: { expressiveness: DEFAULT_APP_SETTINGS.tts.expressiveness },
      },
    ]);
    expect(adapters.hotkeys.registeredBindings).toHaveLength(3);
    expect(controller.getState().overlay).toMatchObject({
      phase: "idle",
      errorMessage: null,
    });

    resolveLoad({
      kind: "tts",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      state: "ready",
      error_message: null,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(controller.getState().overlay.errorMessage).toBeNull();

    await controller.dispose();
  });

  it("triggers immediate preload when toggled on while running and toggle-off never unloads or interrupts a loaded or speaking Model", async () => {
    const { controller, workerClient } = await createControllerHarness();
    await controller.updateSettings({
      tts: {
        expressiveness: 0.7,
        providerConfig: { "mock-tts": { instruct: "Warm narration" } },
      },
    });
    expect(workerClient.loadCalls).toHaveLength(0);

    await controller.updateSettings({ general: { preloadReadAloudModel: true } });
    await vi.waitFor(() => expect(workerClient.loadCalls).toHaveLength(1));
    expect(workerClient.loadCalls[0]).toEqual({
      kind: "tts",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      config: { instruct: "Warm narration", expressiveness: 0.7 },
    });
    expect(workerClient.ttsState).toBe("ready");

    await controller.speak({ text: "Keep speaking." });
    expect(controller.getState().overlay).toMatchObject({
      phase: "speaking",
      subtitle: "Keep speaking.",
    });
    const controlCallsBefore = workerClient.controlCalls.length;

    await controller.updateSettings({ general: { preloadReadAloudModel: false } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(workerClient.unloadCalls).toHaveLength(0);
    expect(workerClient.controlCalls).toHaveLength(controlCallsBefore);
    expect(workerClient.ttsState).toBe("ready");
    expect(controller.getState().overlay).toMatchObject({
      phase: "speaking",
      subtitle: "Keep speaking.",
    });

    await controller.dispose();
  });

  it("does not start a preload when toggled on while the selected Model is already ready", async () => {
    const { controller, workerClient } = await createControllerHarness(undefined, {
      configureWorker: (worker) => {
        worker.ttsState = "ready";
      },
    });
    const healthCallsBefore = workerClient.healthCalls;

    await controller.updateSettings({ general: { preloadReadAloudModel: true } });
    await vi.waitFor(() => expect(workerClient.healthCalls).toBeGreaterThan(healthCallsBefore));
    expect(workerClient.loadCalls).toHaveLength(0);

    await controller.dispose();
  });

  it("keeps background preload failures out of the Overlay Pill and retries on later speech", async () => {
    let ttsLoadAttempts = 0;
    const { controller, workerClient, adapters } = await createControllerHarness(undefined, {
      preloadReadAloudModel: true,
      configureWorker: (worker) => {
        worker.loadModel = (request) => {
          worker.loadCalls.push(request);
          if (request.kind === "tts") {
            ttsLoadAttempts += 1;
            if (ttsLoadAttempts === 1) {
              return Promise.reject(new Error("Preload failed"));
            }
            worker.ttsState = "ready";
            return Promise.resolve({
              kind: "tts",
              provider_id: request.provider_id,
              model_id: request.model_id,
              state: "ready",
              error_message: null,
            });
          }
          worker.sttState = "ready";
          return Promise.resolve({
            kind: "stt",
            provider_id: request.provider_id,
            model_id: request.model_id,
            state: "ready",
            error_message: null,
          });
        };
      },
    });

    await vi.waitFor(() => expect(ttsLoadAttempts).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(controller.getState().overlay).toMatchObject({
      phase: "idle",
      errorMessage: null,
    });

    adapters.selectionCapture.nextSelection = "Speech retry.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(1));
    expect(ttsLoadAttempts).toBe(2);
    expect(workerClient.speakCalls[0]?.text).toBe("Speech retry.");
    expect(controller.getState().overlay).toMatchObject({
      phase: "speaking",
      subtitle: "Speech retry.",
    });

    await controller.dispose();
  });

  it("starts a background download for an uninstalled Model during launch preload and shows existing Settings progress without blocking", async () => {
    const { controller, workerClient, adapters } = await createControllerHarness(undefined, {
      preloadReadAloudModel: true,
      configureWorker: (worker) => {
        worker.loadModel = (request) => {
          worker.loadCalls.push(request);
          if (request.kind === "tts") {
            worker.ttsState = "downloading";
            return Promise.resolve({
              kind: "tts",
              provider_id: request.provider_id,
              model_id: request.model_id,
              state: "downloading",
              error_message: null,
            });
          }
          return Promise.resolve({
            kind: "stt",
            provider_id: request.provider_id,
            model_id: request.model_id,
            state: "ready",
            error_message: null,
          });
        };
      },
    });

    await vi.waitFor(() => expect(workerClient.loadCalls).toHaveLength(1));
    expect(controller.getState().overlay).toMatchObject({
      phase: "idle",
      errorMessage: null,
    });

    workerClient.emitModelEvent({
      type: "model_download_progress",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      downloaded_bytes: 128,
      total_bytes: 256,
      percent: 50,
      state: "downloading",
    });
    expect(controller.getState().modelDownloads?.["mock-tts:mock-tts-qwen-warm"]?.percent).toBe(50);

    adapters.selectionCapture.nextSelection = "Not ready yet.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() =>
      expect(controller.getState().overlay).toMatchObject({
        phase: "error",
        errorMessage: TTS_MODEL_DOWNLOADING_MESSAGE,
      }),
    );
    expect(workerClient.loadCalls).toHaveLength(1);

    await controller.dispose();
  });
});
