import {
  DEFAULT_APP_SETTINGS,
  type HealthResponse,
  type ModelStateResponse,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";

import { TTS_MODEL_DOWNLOADING_MESSAGE } from "../src/main/core/tts-coordinator.js";

import {
  createCoordinatorHarness,
  flushPromises,
  makeHealth,
} from "./helpers/tts-coordinator-fixtures.js";

describe("Read-Aloud Model preload and readiness", () => {
  it("shows Preparing speech while the selected Model is loading and speaks only the latest selection once ready", async () => {
    const { coordinator, overlays, workerClient, adapters, emitModelEvent } =
      createCoordinatorHarness();
    vi.mocked(workerClient.health).mockResolvedValue(makeHealth("loading"));

    adapters.selectionCapture.nextSelection = "First selection.";
    const first = coordinator.speakSelection();
    await vi.waitFor(() =>
      expect(overlays.at(-1)).toMatchObject({
        phase: "speaking",
        subtitle: "Preparing speech…",
      }),
    );
    expect(workerClient.speak).not.toHaveBeenCalled();

    adapters.selectionCapture.nextSelection = "Newer selection.";
    const second = coordinator.speakSelection();
    await Promise.resolve();
    await Promise.resolve();
    vi.mocked(workerClient.health).mockResolvedValue(makeHealth("ready"));
    emitModelEvent({
      type: "model_state",
      kind: "tts",
      provider_id: DEFAULT_APP_SETTINGS.tts.providerId,
      model_id: DEFAULT_APP_SETTINGS.tts.modelId,
      state: "ready",
      error_message: null,
    });

    await expect(second).resolves.toMatchObject({ session_id: "sess-1" });
    await expect(first).resolves.toBeNull();
    expect(workerClient.loadModel).not.toHaveBeenCalled();
    expect(workerClient.speak).toHaveBeenCalledTimes(1);
    expect(workerClient.speak).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Newer selection." }),
    );
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      subtitle: "Newer selection.",
    });

    coordinator.dispose();
  });

  it("shares a single in-flight Model load across repeated presses and uses the latest selection", async () => {
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();
    vi.mocked(workerClient.health).mockResolvedValue(makeHealth("unloaded", null, null));
    let resolveLoad!: (response: ModelStateResponse) => void;
    vi.mocked(workerClient.loadModel).mockImplementationOnce(
      () =>
        new Promise<ModelStateResponse>((resolve) => {
          resolveLoad = resolve;
        }),
    );

    adapters.selectionCapture.nextSelection = "Stale selection.";
    const first = coordinator.speakSelection();
    await vi.waitFor(() =>
      expect(overlays.at(-1)).toMatchObject({
        phase: "speaking",
        subtitle: "Preparing speech…",
      }),
    );
    adapters.selectionCapture.nextSelection = "Latest selection.";
    const second = coordinator.speakSelection();
    await vi.waitFor(() => expect(workerClient.loadModel).toHaveBeenCalledTimes(1));

    resolveLoad({
      kind: "tts",
      provider_id: DEFAULT_APP_SETTINGS.tts.providerId,
      model_id: DEFAULT_APP_SETTINGS.tts.modelId,
      state: "ready",
      error_message: null,
    });
    await expect(second).resolves.toMatchObject({ session_id: "sess-1" });
    await expect(first).resolves.toBeNull();
    expect(workerClient.loadModel).toHaveBeenCalledTimes(1);
    expect(workerClient.speak).toHaveBeenCalledTimes(1);
    expect(workerClient.speak).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Latest selection." }),
    );

    coordinator.dispose();
  });

  it("shows the downloading error without queuing stale text and retries once the Model is ready", async () => {
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();
    vi.mocked(workerClient.health).mockResolvedValue(makeHealth("unloaded", null, null));
    vi.mocked(workerClient.loadModel).mockResolvedValueOnce({
      kind: "tts",
      provider_id: DEFAULT_APP_SETTINGS.tts.providerId,
      model_id: DEFAULT_APP_SETTINGS.tts.modelId,
      state: "downloading",
      error_message: null,
    });

    adapters.selectionCapture.nextSelection = "Selection while downloading.";
    await expect(coordinator.speakSelection()).resolves.toBeNull();
    expect(overlays.at(-1)).toMatchObject({
      phase: "error",
      errorMessage: "Read-Aloud Model is downloading. Wait for it to finish in Settings.",
      sessionId: null,
    });
    expect(workerClient.speak).not.toHaveBeenCalled();
    expect(workerClient.loadModel).toHaveBeenCalledTimes(1);

    // While still downloading, retries show the same error without starting another load or speaking.
    vi.mocked(workerClient.health).mockResolvedValue(makeHealth("downloading"));
    adapters.selectionCapture.nextSelection = "Still downloading.";
    await expect(coordinator.speakSelection()).resolves.toBeNull();
    expect(overlays.at(-1)).toMatchObject({
      phase: "error",
      errorMessage: "Read-Aloud Model is downloading. Wait for it to finish in Settings.",
    });
    expect(workerClient.loadModel).toHaveBeenCalledTimes(1);
    expect(workerClient.speak).not.toHaveBeenCalled();

    // Once ready, the stale selection was not queued and a fresh press speaks cleanly.
    vi.mocked(workerClient.health).mockResolvedValue(makeHealth("ready"));
    adapters.selectionCapture.nextSelection = "Ready selection.";
    await expect(coordinator.speakSelection()).resolves.toMatchObject({ session_id: "sess-1" });
    expect(workerClient.speak).toHaveBeenCalledTimes(1);
    expect(workerClient.speak).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Ready selection." }),
    );
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      subtitle: "Ready selection.",
      errorMessage: null,
    });

    coordinator.dispose();
  });

  it("preloads the selected Model with TTS config, shares one in-flight load with speech, and emits no overlay state on its own", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.tts.expressiveness = 0.75;
    settings.tts.providerConfig["mock-tts"] = { instruct: "Calm narration" };
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness(settings);
    vi.mocked(workerClient.health).mockResolvedValue(makeHealth("unloaded", null, null));
    let resolveLoad!: (response: ModelStateResponse) => void;
    vi.mocked(workerClient.loadModel).mockImplementationOnce(
      () =>
        new Promise<ModelStateResponse>((resolve) => {
          resolveLoad = resolve;
        }),
    );

    const preload = coordinator.preloadSelectedModel();
    await vi.waitFor(() => expect(workerClient.loadModel).toHaveBeenCalledTimes(1));
    expect(workerClient.loadModel).toHaveBeenCalledWith({
      kind: "tts",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      config: { instruct: "Calm narration", expressiveness: 0.75 },
    });
    expect(overlays).toHaveLength(0);

    adapters.selectionCapture.nextSelection = "Shared load selection.";
    const speech = coordinator.speakSelection();
    await vi.waitFor(() =>
      expect(overlays.at(-1)).toMatchObject({
        phase: "speaking",
        subtitle: "Preparing speech…",
      }),
    );
    expect(workerClient.loadModel).toHaveBeenCalledTimes(1);
    expect(workerClient.speak).not.toHaveBeenCalled();

    resolveLoad({
      kind: "tts",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      state: "ready",
      error_message: null,
    });
    await preload;
    await expect(speech).resolves.toMatchObject({ session_id: "sess-1" });
    expect(workerClient.loadModel).toHaveBeenCalledTimes(1);
    expect(workerClient.speak).toHaveBeenCalledTimes(1);
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      subtitle: "Shared load selection.",
    });

    coordinator.dispose();
  });

  it("clears a failed background preload promise without showing an Overlay Pill error and retries on later speech", async () => {
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();
    vi.mocked(workerClient.health).mockResolvedValue(makeHealth("unloaded", null, null));
    vi.mocked(workerClient.loadModel).mockRejectedValueOnce(new Error("Model load failed"));

    await expect(coordinator.preloadSelectedModel()).resolves.toBeUndefined();
    expect(workerClient.loadModel).toHaveBeenCalledTimes(1);
    expect(overlays).toHaveLength(0);

    adapters.selectionCapture.nextSelection = "Retry selection.";
    await expect(coordinator.speakSelection()).resolves.toMatchObject({ session_id: "sess-1" });
    expect(workerClient.loadModel).toHaveBeenCalledTimes(2);
    expect(workerClient.speak).toHaveBeenCalledTimes(1);
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      subtitle: "Retry selection.",
    });

    coordinator.dispose();
  });

  it("starts a background download for an uninstalled Model without waiting or emitting an overlay error", async () => {
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();
    vi.mocked(workerClient.health).mockResolvedValue(makeHealth("unloaded", null, null));
    vi.mocked(workerClient.loadModel).mockResolvedValueOnce({
      kind: "tts",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      state: "downloading",
      error_message: null,
    });

    await expect(coordinator.preloadSelectedModel()).resolves.toBeUndefined();
    expect(workerClient.loadModel).toHaveBeenCalledTimes(1);
    expect(overlays).toHaveLength(0);

    vi.mocked(workerClient.health).mockResolvedValue(makeHealth("downloading"));
    adapters.selectionCapture.nextSelection = "While downloading.";
    await expect(coordinator.speakSelection()).resolves.toBeNull();
    expect(overlays.at(-1)).toMatchObject({
      phase: "error",
      errorMessage: TTS_MODEL_DOWNLOADING_MESSAGE,
    });
    expect(workerClient.speak).not.toHaveBeenCalled();

    coordinator.dispose();
  });

  it("does not reload a selected Model that is already ready during preload", async () => {
    const { coordinator, workerClient } = createCoordinatorHarness();

    await expect(coordinator.preloadSelectedModel()).resolves.toBeUndefined();
    expect(workerClient.health).toHaveBeenCalledTimes(1);
    expect(workerClient.loadModel).not.toHaveBeenCalled();

    coordinator.dispose();
  });

  it("reports active_tts error state and model_state error events with worker messages", async () => {
    const { coordinator, overlays, workerClient, adapters, emitModelEvent } =
      createCoordinatorHarness();
    vi.mocked(workerClient.health).mockResolvedValueOnce(
      makeHealth("error", undefined, undefined, "TTS weights failed to load."),
    );

    adapters.selectionCapture.nextSelection = "Selection with broken model.";
    await expect(coordinator.speakSelection()).resolves.toBeNull();
    expect(overlays.at(-1)).toMatchObject({
      phase: "error",
      errorMessage: "TTS weights failed to load.",
      sessionId: null,
    });
    expect(workerClient.speak).not.toHaveBeenCalled();

    vi.mocked(workerClient.health).mockResolvedValue(makeHealth("loading"));
    adapters.selectionCapture.nextSelection = "Selection while model load fails.";
    const pending = coordinator.speakSelection();
    await vi.waitFor(() =>
      expect(overlays.at(-1)).toMatchObject({
        phase: "speaking",
        subtitle: "Preparing speech…",
        sessionId: null,
      }),
    );
    emitModelEvent({
      type: "model_state",
      kind: "tts",
      provider_id: DEFAULT_APP_SETTINGS.tts.providerId,
      model_id: DEFAULT_APP_SETTINGS.tts.modelId,
      state: "error",
      error_message: "TTS model exploded.",
    });
    await expect(pending).resolves.toBeNull();
    expect(overlays.at(-1)).toMatchObject({
      phase: "error",
      errorMessage: "TTS model exploded.",
      sessionId: null,
    });
    expect(workerClient.speak).not.toHaveBeenCalled();

    coordinator.dispose();
  });

  it("invalidates pending Model preparation on cancel so stale selection never speaks", async () => {
    const { coordinator, overlays, workerClient, emitModelEvent } = createCoordinatorHarness();
    vi.mocked(workerClient.health).mockResolvedValue(makeHealth("loading"));

    const pending = coordinator.speakText({ text: "Pending selection.", policy: "interrupt" });
    await vi.waitFor(() =>
      expect(overlays.at(-1)).toMatchObject({
        phase: "speaking",
        subtitle: "Preparing speech…",
        sessionId: null,
      }),
    );

    await coordinator.control({ action: "cancel" });
    await expect(pending).resolves.toEqual({
      session_id: "cancelled",
      sentence_count: 0,
      status: "queued",
    });
    const overlayCount = overlays.length;
    const healthCalls = vi.mocked(workerClient.health).mock.calls.length;
    vi.mocked(workerClient.health).mockResolvedValue(makeHealth("ready"));
    emitModelEvent({
      type: "model_state",
      kind: "tts",
      provider_id: DEFAULT_APP_SETTINGS.tts.providerId,
      model_id: DEFAULT_APP_SETTINGS.tts.modelId,
      state: "ready",
      error_message: null,
    });
    await flushPromises();

    expect(workerClient.speak).not.toHaveBeenCalled();
    expect(vi.mocked(workerClient.health)).toHaveBeenCalledTimes(healthCalls);
    expect(overlays).toHaveLength(overlayCount);
    expect(overlays.at(-1)).toMatchObject({
      phase: "idle",
      sessionId: null,
      errorMessage: null,
    });

    coordinator.dispose();
  });

  it("cancels pending Model preparation on manual Stop with no active session without issuing a worker cancel", async () => {
    const { coordinator, overlays, workerClient, emitModelEvent } = createCoordinatorHarness();
    vi.mocked(workerClient.health).mockResolvedValue(makeHealth("loading"));

    const pending = coordinator.speakText({
      text: "Pending Settings playback.",
      policy: "interrupt",
    });
    await vi.waitFor(() =>
      expect(overlays.at(-1)).toMatchObject({
        phase: "speaking",
        subtitle: "Preparing speech…",
        sessionId: null,
      }),
    );

    // Settings Stop sends the owner-aware stop contract with no expected session while preparing.
    await coordinator.handleReadAloudCommand("stop");
    await expect(pending).resolves.toEqual({
      session_id: "cancelled",
      sentence_count: 0,
      status: "queued",
    });
    expect(workerClient.controlSpeech).not.toHaveBeenCalled();
    expect(overlays.at(-1)).toMatchObject({
      phase: "idle",
      sessionId: null,
      ownerBookId: null,
      errorMessage: null,
    });

    vi.mocked(workerClient.health).mockResolvedValue(makeHealth("ready"));
    emitModelEvent({
      type: "model_state",
      kind: "tts",
      provider_id: DEFAULT_APP_SETTINGS.tts.providerId,
      model_id: DEFAULT_APP_SETTINGS.tts.modelId,
      state: "ready",
      error_message: null,
    });
    await flushPromises();
    expect(workerClient.speak).not.toHaveBeenCalled();

    // Duplicate/no-active Stop remains a true no-op.
    const overlayCount = overlays.length;
    await coordinator.handleReadAloudCommand("stop");
    expect(workerClient.controlSpeech).not.toHaveBeenCalled();
    expect(overlays).toHaveLength(overlayCount);

    coordinator.dispose();
  });

  it("treats payload-free idle Stop as a no-op for background Model preload and pending selection capture", async () => {
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();
    vi.mocked(workerClient.health).mockResolvedValueOnce(makeHealth("unloaded"));
    let resolveLoad!: (response: ModelStateResponse) => void;
    vi.mocked(workerClient.loadModel).mockImplementationOnce(
      () =>
        new Promise<ModelStateResponse>((resolve) => {
          resolveLoad = resolve;
        }),
    );

    const preload = coordinator.preloadSelectedModel();
    await vi.waitFor(() => expect(resolveLoad).toBeDefined());
    const overlayCountBeforeStop = overlays.length;
    await coordinator.handleReadAloudCommand("stop");
    await coordinator.handleReadAloudCommand("stop");
    expect(overlays).toHaveLength(overlayCountBeforeStop);
    expect(vi.mocked(workerClient.health)).toHaveBeenCalledTimes(1);

    resolveLoad({
      kind: "tts",
      provider_id: DEFAULT_APP_SETTINGS.tts.providerId,
      model_id: DEFAULT_APP_SETTINGS.tts.modelId,
      state: "ready",
      error_message: null,
    });
    await expect(preload).resolves.toBeUndefined();
    expect(workerClient.loadModel).toHaveBeenCalledTimes(1);
    expect(overlays).toHaveLength(overlayCountBeforeStop);

    let resolveCapture!: (text: string | null) => void;
    vi.spyOn(adapters.selectionCapture, "captureSelectedText").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCapture = resolve;
        }),
    );
    const selection = coordinator.speakSelection();
    await flushPromises();
    await coordinator.handleReadAloudCommand("stop");
    resolveCapture("Selection captured after idle Stop.");
    await expect(selection).resolves.toMatchObject({ session_id: "sess-1" });
    expect(workerClient.speak).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Selection captured after idle Stop." }),
    );

    coordinator.dispose();
  });

  it("keeps bounded fallback health polling while subscribed to Model events", async () => {
    vi.useFakeTimers();
    const { coordinator, overlays, workerClient, adapters, emitModelEvent } =
      createCoordinatorHarness();
    try {
      vi.mocked(workerClient.health).mockResolvedValue(makeHealth("loading"));
      adapters.selectionCapture.nextSelection = "Waiting selection.";
      const pending = coordinator.speakSelection();
      await flushPromises();
      expect(overlays.at(-1)).toMatchObject({
        phase: "speaking",
        subtitle: "Preparing speech…",
        sessionId: null,
      });
      const healthCalls = vi.mocked(workerClient.health).mock.calls.length;
      await vi.advanceTimersByTimeAsync(2000);
      const polledCalls = vi.mocked(workerClient.health).mock.calls.length - healthCalls;
      expect(polledCalls).toBeGreaterThan(0);
      expect(polledCalls).toBeLessThanOrEqual(5);

      vi.mocked(workerClient.health).mockResolvedValue(makeHealth("ready"));
      emitModelEvent({
        type: "model_state",
        kind: "tts",
        provider_id: DEFAULT_APP_SETTINGS.tts.providerId,
        model_id: DEFAULT_APP_SETTINGS.tts.modelId,
        state: "ready",
        error_message: null,
      });
      await expect(pending).resolves.toMatchObject({ session_id: "sess-1" });
    } finally {
      coordinator.dispose();
      vi.useRealTimers();
    }
  });

  it("recovers when a Model ready event is missed while subscribed to Model events", async () => {
    vi.useFakeTimers();
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();
    try {
      vi.mocked(workerClient.health).mockResolvedValue(makeHealth("loading"));
      adapters.selectionCapture.nextSelection = "Missed event selection.";
      const pending = coordinator.speakSelection();
      await flushPromises();
      expect(overlays.at(-1)).toMatchObject({
        phase: "speaking",
        subtitle: "Preparing speech…",
        sessionId: null,
      });

      vi.mocked(workerClient.health).mockResolvedValue(makeHealth("ready"));
      await vi.advanceTimersByTimeAsync(500);
      await flushPromises();

      expect(workerClient.speak).toHaveBeenCalledTimes(1);
      await expect(pending).resolves.toMatchObject({ session_id: "sess-1" });
    } finally {
      coordinator.dispose();
      vi.useRealTimers();
    }
  });

  it("does not show Preparing for a waiting press before a shared in-flight Model check reaches preparing", async () => {
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();
    let resolveHealth!: (health: HealthResponse) => void;
    vi.mocked(workerClient.health).mockImplementationOnce(
      () =>
        new Promise<HealthResponse>((resolve) => {
          resolveHealth = resolve;
        }),
    );
    let resolveSecondCapture!: (text: string) => void;
    vi.spyOn(adapters.selectionCapture, "captureSelectedText")
      .mockResolvedValueOnce("First selection.")
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveSecondCapture = resolve;
          }),
      );

    const first = coordinator.speakSelection();
    await vi.waitFor(() => expect(workerClient.health).toHaveBeenCalledTimes(1));
    const second = coordinator.speakSelection();
    await vi.waitFor(() => expect(resolveSecondCapture).toBeDefined());
    resolveSecondCapture("Second selection.");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(overlays).toEqual([]);

    resolveHealth(makeHealth("downloading"));
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBeNull();
    expect(overlays.some((overlay) => overlay.subtitle === "Preparing speech…")).toBe(false);
    expect(overlays.at(-1)).toMatchObject({
      phase: "error",
      errorMessage: "Read-Aloud Model is downloading. Wait for it to finish in Settings.",
      sessionId: null,
    });
    expect(workerClient.loadModel).not.toHaveBeenCalled();
    expect(workerClient.speak).not.toHaveBeenCalled();

    coordinator.dispose();
  });
});
