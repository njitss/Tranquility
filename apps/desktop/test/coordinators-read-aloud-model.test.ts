import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanupControllerHarnessDirs,
  createControllerHarness,
} from "./helpers/coordinators-fixtures.js";

afterEach(cleanupControllerHarnessDirs);

describe("Read-Aloud Model speech and streaming", () => {
  it("shows Preparing speech while the selected Model is loading and speaks the latest selection once ready", async () => {
    const { controller, adapters, workerClient } = await createControllerHarness();
    workerClient.ttsState = "loading";

    adapters.selectionCapture.nextSelection = "First selection.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => {
      expect(controller.getState().overlay).toMatchObject({
        phase: "speaking",
        subtitle: "Preparing speech…",
      });
    });
    expect(workerClient.speakCalls).toHaveLength(0);

    adapters.selectionCapture.nextSelection = "Latest selection.";
    adapters.hotkeys.triggerDown("speak_selection");
    await new Promise((resolve) => setTimeout(resolve, 0));
    workerClient.ttsState = "ready";
    workerClient.emitModelEvent({
      type: "model_state",
      kind: "tts",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      state: "ready",
      error_message: null,
    });

    await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(workerClient.speakCalls).toHaveLength(1);
    expect(workerClient.speakCalls[0]?.text).toBe("Latest selection.");
    await vi.waitFor(() => {
      expect(controller.getState().overlay).toMatchObject({
        phase: "speaking",
        subtitle: "Latest selection.",
        errorMessage: null,
      });
    });

    await controller.dispose();
  });

  it("shows the downloading error for a selected Model, queues no stale text, and retries cleanly after ready", async () => {
    const { controller, adapters, workerClient } = await createControllerHarness();
    workerClient.loadModel = async (request) => {
      workerClient.loadCalls.push(request);
      if (request.kind === "tts") {
        workerClient.ttsState = "downloading";
        return {
          kind: "tts",
          provider_id: request.provider_id,
          model_id: request.model_id,
          state: "downloading",
          error_message: null,
        };
      }
      workerClient.sttState = "ready";
      return {
        kind: "stt",
        provider_id: request.provider_id,
        model_id: request.model_id,
        state: "ready",
        error_message: null,
      };
    };

    adapters.selectionCapture.nextSelection = "Stale selection.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => {
      expect(controller.getState().overlay).toMatchObject({
        phase: "error",
        errorMessage: "Read-Aloud Model is downloading. Wait for it to finish in Settings.",
        sessionId: null,
      });
    });
    expect(workerClient.speakCalls).toHaveLength(0);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(workerClient.speakCalls).toHaveLength(0);

    adapters.selectionCapture.nextSelection = "Still downloading.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() =>
      expect(controller.getState().overlay.errorMessage).toBe(
        "Read-Aloud Model is downloading. Wait for it to finish in Settings.",
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(workerClient.speakCalls).toHaveLength(0);
    expect(workerClient.loadCalls.filter((call) => call.kind === "tts")).toHaveLength(1);

    workerClient.ttsState = "ready";
    adapters.selectionCapture.nextSelection = "Ready selection.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(1));
    expect(workerClient.speakCalls[0]?.text).toBe("Ready selection.");

    await controller.dispose();
  });

  it("does not run redundant refreshWorker() calls on speak() or controlSpeech()", async () => {
    const { controller, workerClient } = await createControllerHarness();
    workerClient.ttsState = "ready";
    const providersBefore = workerClient.listProvidersCalls;

    await controller.speak({ text: "Hello." });
    await controller.controlSpeech({ action: "pause" });
    await controller.controlSpeech({ action: "resume" });

    expect(workerClient.listProvidersCalls).toBe(providersBefore);
    await controller.dispose();
  });

  it("tracks live SSE model download progress, refreshes on completion, and forwards Qwen3 instruct on speak", async () => {
    const { controller, workerClient } = await createControllerHarness();
    workerClient.ttsState = "ready";

    const providersBefore = workerClient.listProvidersCalls;
    workerClient.emitModelEvent({
      type: "model_download_progress",
      provider_id: "kokoro-tts",
      model_id: "mlx-community/Kokoro-82M-bf16",
      downloaded_bytes: 512,
      total_bytes: 1024,
      percent: 50,
      state: "downloading",
    });

    expect(
      controller.getState().modelDownloads?.["kokoro-tts:mlx-community/Kokoro-82M-bf16"]?.percent,
    ).toBe(50);

    workerClient.emitModelEvent({
      type: "model_state",
      kind: "tts",
      provider_id: "kokoro-tts",
      model_id: "mlx-community/Kokoro-82M-bf16",
      state: "ready",
      error_message: null,
    });

    await vi.waitFor(() => {
      expect(workerClient.listProvidersCalls).toBeGreaterThan(providersBefore);
    });
    expect(
      controller.getState().modelDownloads?.["kokoro-tts:mlx-community/Kokoro-82M-bf16"],
    ).toBeUndefined();

    await controller.updateSettings({
      tts: {
        providerId: "qwen3-tts",
        modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit",
        expressiveness: 0.75,
        providerConfig: {
          "qwen3-tts": { instruct: "Speak calmly and warmly" },
        },
      },
    });
    await controller.speak({ text: "Hello Qwen." });
    expect(workerClient.speakCalls.at(-1)?.instruct).toBe("Speak calmly and warmly");
    expect(workerClient.speakCalls.at(-1)?.options).toEqual({
      instruct: "Speak calmly and warmly",
      expressiveness: 0.75,
    });

    await controller.dispose();
  });
});
