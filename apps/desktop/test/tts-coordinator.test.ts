import {
  type AppSettings,
  DEFAULT_APP_SETTINGS,
  type HealthResponse,
  type ModelEvent,
  type ModelLifecycleState,
  type ModelStateResponse,
  type OverlayViewState,
  type TTSControlRequest,
  type TTSControlResponse,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
  type TTSStreamEvent,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { createMockAdapters } from "../src/main/adapters/mocks.js";
import { SelectionCaptureError } from "../src/main/adapters/platform/darwin.js";
import type { SettingsStore } from "../src/main/core/settings-store.js";
import {
  TRANSIENT_OVERLAY_ERROR_MS,
  TTSQueueCoordinator,
  TTS_MODEL_DOWNLOADING_MESSAGE,
} from "../src/main/core/tts-coordinator.js";
import type { InferenceWorkerClientPort } from "../src/main/core/worker-client.js";

async function flushPromises(): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

function makeHealth(
  ttsState: ModelLifecycleState,
  providerId: string | null = DEFAULT_APP_SETTINGS.tts.providerId,
  modelId: string | null = DEFAULT_APP_SETTINGS.tts.modelId,
  errorMessage: string | null = null,
): HealthResponse {
  return {
    status: "ok",
    version: "0.1.0",
    pid: 1,
    mock_mode: true,
    active_stt: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
    active_tts: {
      provider_id: providerId,
      model_id: modelId,
      state: ttsState,
      error_message: errorMessage,
    },
    playback_state: "idle",
  };
}

function createCoordinatorHarness(
  settings: AppSettings = DEFAULT_APP_SETTINGS,
  options: { modelEvents?: boolean } = {},
) {
  const overlays: OverlayViewState[] = [];
  const streamListeners = new Set<(event: TTSStreamEvent) => void>();
  const modelEventListeners = new Set<(event: ModelEvent) => void>();
  const adapters = createMockAdapters();
  let nextControlResult: TTSControlResponse | null = null;

  const workerClient: InferenceWorkerClientPort = {
    health: vi.fn(async () => makeHealth("ready")),
    listProviders: vi.fn(async () => ({ stt: [], tts: [] })),
    loadModel: vi.fn(
      async (request): Promise<ModelStateResponse> => ({
        kind: request.kind,
        provider_id: request.provider_id,
        model_id: request.model_id,
        state: "ready",
        error_message: null,
      }),
    ),
    unloadModel: vi.fn(),
    transcribe: vi.fn(),
    speak: vi.fn(
      async (_req: TTSSpeakRequest): Promise<TTSSpeakResponse> => ({
        session_id: "sess-1",
        sentence_count: 1,
        status: "started",
      }),
    ),
    controlSpeech: vi.fn(async (req: TTSControlRequest): Promise<TTSControlResponse> => {
      if (nextControlResult) {
        const res = nextControlResult;
        nextControlResult = null;
        return res;
      }
      return {
        session_id: req.session_id ?? "sess-1",
        status:
          req.action === "pause" ? "paused" : req.action === "cancel" ? "cancelled" : "speaking",
        sentence_index: req.sentence_index ?? 0,
      };
    }),
    subscribeToTtsStream: (listener) => {
      streamListeners.add(listener);
      return () => streamListeners.delete(listener);
    },
    ...(options.modelEvents === false
      ? {}
      : {
          subscribeToModelEvents: (listener: (event: ModelEvent) => void) => {
            modelEventListeners.add(listener);
            return () => modelEventListeners.delete(listener);
          },
        }),
    close: vi.fn(),
  };

  const coordinator = new TTSQueueCoordinator({
    settingsStore: { get: () => structuredClone(settings) } as unknown as SettingsStore,
    workerClient,
    hotkeys: adapters.hotkeys,
    selectionCapture: adapters.selectionCapture,
    onOverlayUpdate: (overlay) => overlays.push(overlay),
  });
  coordinator.start();

  return {
    coordinator,
    overlays,
    workerClient,
    adapters,
    emitStreamEvent: (event: TTSStreamEvent) => {
      for (const listener of streamListeners) {
        listener(event);
      }
    },
    emitModelEvent: (event: ModelEvent) => {
      for (const listener of modelEventListeners) {
        listener(event);
      }
    },
    setNextControlResult: (res: TTSControlResponse) => {
      nextControlResult = res;
    },
  };
}

describe("TTSQueueCoordinator", () => {
  it("speaks trimmed selection, ignores blank selection, and discards stale selection captures", async () => {
    const { coordinator, workerClient, adapters } = createCoordinatorHarness();

    adapters.selectionCapture.nextSelection = "   ";
    await expect(coordinator.speakSelection()).resolves.toBeNull();
    expect(workerClient.speak).not.toHaveBeenCalled();

    let resolveFirst!: (text: string | null) => void;
    let resolveSecond!: (text: string | null) => void;
    const capture = vi
      .spyOn(adapters.selectionCapture, "captureSelectedText")
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );

    const first = coordinator.speakSelection();
    const second = coordinator.speakSelection();

    resolveSecond("  Newer selection.  ");
    await second;
    expect(workerClient.speak).toHaveBeenCalledTimes(1);
    expect(workerClient.speak).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Newer selection." }),
    );

    resolveFirst("Stale selection.");
    await expect(first).resolves.toBeNull();
    expect(workerClient.speak).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(2);

    coordinator.dispose();
  });
  it("re-triggers selection speech while a previous session is still active", async () => {
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();

    adapters.selectionCapture.nextSelection = "First selection.";
    await expect(coordinator.speakSelection()).resolves.toMatchObject({ session_id: "sess-1" });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", subtitle: "First selection." });

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "queued",
    });
    adapters.selectionCapture.nextSelection = "Replacement selection.";
    await expect(coordinator.speakSelection()).resolves.toMatchObject({ session_id: "sess-2" });
    expect(workerClient.speak).toHaveBeenCalledTimes(2);
    expect(workerClient.speak).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: "Replacement selection." }),
    );
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
      subtitle: "Replacement selection.",
    });

    coordinator.dispose();
  });

  it("speaks a fresh selection again after the previous selection session completes", async () => {
    const { coordinator, overlays, workerClient, adapters, emitStreamEvent } =
      createCoordinatorHarness();

    adapters.selectionCapture.nextSelection = "First selection.";
    await expect(coordinator.speakSelection()).resolves.toMatchObject({ session_id: "sess-1" });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", subtitle: "First selection." });

    emitStreamEvent({
      type: "completed",
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 100,
    });
    expect(overlays.at(-1)).toMatchObject({ phase: "idle", sessionId: null });

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    adapters.selectionCapture.nextSelection = "Second selection.";
    await expect(coordinator.speakSelection()).resolves.toMatchObject({ session_id: "sess-2" });
    expect(workerClient.speak).toHaveBeenCalledTimes(2);
    expect(workerClient.speak).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: "Second selection." }),
    );
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
      subtitle: "Second selection.",
    });

    coordinator.dispose();
  });

  it("shows a transient No text selected error for blank selection without calling TTS and auto-clears", async () => {
    vi.useFakeTimers();
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();
    try {
      adapters.selectionCapture.nextSelection = "   ";
      await expect(coordinator.speakSelection()).resolves.toBeNull();
      expect(workerClient.speak).not.toHaveBeenCalled();
      expect(overlays.at(-1)).toMatchObject({
        phase: "error",
        errorMessage: "No text selected.",
        sessionId: null,
      });

      await vi.advanceTimersByTimeAsync(TRANSIENT_OVERLAY_ERROR_MS - 1);
      expect(overlays.at(-1)?.phase).toBe("error");
      await vi.advanceTimersByTimeAsync(1);
      expect(overlays.at(-1)).toMatchObject({
        phase: "idle",
        errorMessage: null,
        sessionId: null,
      });
    } finally {
      coordinator.dispose();
      vi.useRealTimers();
    }
  });

  it("cancels the transient error timer when a newer speech state arrives", async () => {
    vi.useFakeTimers();
    const { coordinator, overlays, adapters } = createCoordinatorHarness();
    try {
      adapters.selectionCapture.nextSelection = "";
      await coordinator.speakSelection();
      adapters.selectionCapture.nextSelection = "Fresh selection.";
      await coordinator.speakSelection();
      expect(overlays.at(-1)).toMatchObject({
        phase: "speaking",
        subtitle: "Fresh selection.",
      });

      await vi.advanceTimersByTimeAsync(TRANSIENT_OVERLAY_ERROR_MS);
      expect(overlays.at(-1)).toMatchObject({
        phase: "speaking",
        subtitle: "Fresh selection.",
      });
    } finally {
      coordinator.dispose();
      vi.useRealTimers();
    }
  });

  it("cancels a pending transient error timer when a later error is reported and after dispose", async () => {
    vi.useFakeTimers();
    const { coordinator, overlays, adapters } = createCoordinatorHarness();
    try {
      adapters.selectionCapture.nextSelection = "   ";
      await expect(coordinator.speakSelection()).resolves.toBeNull();
      expect(overlays.at(-1)).toMatchObject({
        phase: "error",
        errorMessage: "No text selected.",
      });

      vi.spyOn(adapters.selectionCapture, "captureSelectedText").mockRejectedValueOnce(
        new Error("Selection capture failed"),
      );
      await expect(coordinator.speakSelection()).resolves.toBeNull();
      expect(overlays.at(-1)).toMatchObject({
        phase: "error",
        errorMessage: "Couldn't read the selected text.",
      });

      await vi.advanceTimersByTimeAsync(TRANSIENT_OVERLAY_ERROR_MS + 100);
      expect(overlays.at(-1)).toMatchObject({
        phase: "error",
        errorMessage: "Couldn't read the selected text.",
      });

      adapters.selectionCapture.nextSelection = "   ";
      await expect(coordinator.speakSelection()).resolves.toBeNull();
      const overlayCount = overlays.length;
      coordinator.dispose();
      await vi.advanceTimersByTimeAsync(TRANSIENT_OVERLAY_ERROR_MS + 100);
      expect(overlays).toHaveLength(overlayCount);
    } finally {
      coordinator.dispose();
      vi.useRealTimers();
    }
  });

  it("maps selection capture failures to exact Overlay Pill copy", async () => {
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();
    const capture = vi.spyOn(adapters.selectionCapture, "captureSelectedText");

    capture.mockRejectedValueOnce(
      new SelectionCaptureError("permission-denied", "Selection capture permission denied"),
    );
    await expect(coordinator.speakSelection()).resolves.toBeNull();
    expect(overlays.at(-1)).toMatchObject({
      phase: "error",
      errorMessage: "Couldn't read the selected text. Check Accessibility permissions in Settings.",
      sessionId: null,
    });

    capture.mockRejectedValueOnce(new Error("Selection capture failed"));
    await expect(coordinator.speakSelection()).resolves.toBeNull();
    expect(overlays.at(-1)).toMatchObject({
      phase: "error",
      errorMessage: "Couldn't read the selected text.",
      sessionId: null,
    });
    expect(workerClient.speak).not.toHaveBeenCalled();

    coordinator.dispose();
  });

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

  it("cancels an active worker playback session on dispose and awaits cancellation", async () => {
    const { coordinator, workerClient } = createCoordinatorHarness();
    await coordinator.speakText({ text: "Active playback.", policy: "interrupt" });
    let resolveCancel!: (response: TTSControlResponse) => void;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      () =>
        new Promise<TTSControlResponse>((resolve) => {
          resolveCancel = resolve;
        }),
    );

    const disposePromise = coordinator.dispose();
    expect(workerClient.controlSpeech).toHaveBeenCalledWith({
      action: "cancel",
      session_id: "sess-1",
    });
    let resolved = false;
    void disposePromise.then(() => {
      resolved = true;
    });
    await flushPromises();
    expect(resolved).toBe(false);

    resolveCancel({ session_id: "sess-1", status: "cancelled", sentence_index: 0 });
    await expect(disposePromise).resolves.toBeUndefined();
    expect(resolved).toBe(true);
  });

  it("bounds a hung cancel request on dispose and ignores cancellation errors", async () => {
    vi.useFakeTimers();
    const { coordinator, workerClient } = createCoordinatorHarness();
    try {
      await coordinator.speakText({ text: "Hung cancel playback.", policy: "interrupt" });
      vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
        () => new Promise<TTSControlResponse>(() => {}),
      );
      const disposePromise = coordinator.dispose();
      let resolved = false;
      void disposePromise.then(() => {
        resolved = true;
      });
      await vi.advanceTimersByTimeAsync(999);
      expect(resolved).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(disposePromise).resolves.toBeUndefined();

      const failing = createCoordinatorHarness();
      await failing.coordinator.speakText({
        text: "Rejecting cancel playback.",
        policy: "interrupt",
      });
      vi.mocked(failing.workerClient.controlSpeech).mockRejectedValueOnce(
        new Error("cancel failed"),
      );
      await expect(failing.coordinator.dispose()).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels a ghost worker session from an in-flight speak during dispose", async () => {
    const { coordinator, workerClient } = createCoordinatorHarness();
    let resolveSpeak!: (response: TTSSpeakResponse) => void;
    vi.mocked(workerClient.speak).mockImplementationOnce(
      () =>
        new Promise<TTSSpeakResponse>((resolve) => {
          resolveSpeak = resolve;
        }),
    );

    const pendingSpeak = coordinator.speakText({
      text: "Pending before quit.",
      policy: "interrupt",
    });
    await flushPromises();
    expect(workerClient.speak).toHaveBeenCalledTimes(1);

    const disposePromise = coordinator.dispose();
    let disposed = false;
    void disposePromise.then(() => {
      disposed = true;
    });
    await flushPromises();
    expect(disposed).toBe(false);

    resolveSpeak({ session_id: "ghost-session", sentence_count: 1, status: "started" });
    await expect(disposePromise).resolves.toBeUndefined();
    expect(disposed).toBe(true);
    expect(workerClient.controlSpeech).toHaveBeenCalledWith({
      action: "cancel",
      session_id: "ghost-session",
    });
    await expect(pendingSpeak).resolves.toMatchObject({ session_id: "cancelled" });
  });

  it("bounds dispose when an in-flight speak never resolves", async () => {
    vi.useFakeTimers();
    try {
      const { coordinator, workerClient } = createCoordinatorHarness();
      vi.mocked(workerClient.speak).mockImplementationOnce(
        () => new Promise<TTSSpeakResponse>(() => {}),
      );
      void coordinator.speakText({ text: "Stuck speak.", policy: "interrupt" });
      await flushPromises();
      expect(workerClient.speak).toHaveBeenCalledTimes(1);
      const disposePromise = coordinator.dispose();
      let disposed = false;
      void disposePromise.then(() => {
        disposed = true;
      });
      await vi.advanceTimersByTimeAsync(999);
      expect(disposed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(disposePromise).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels a Model-ready wait on dispose without further polls, timers, worker calls, or overlays", async () => {
    vi.useFakeTimers();
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness(undefined, {
      modelEvents: false,
    });
    try {
      vi.mocked(workerClient.health).mockResolvedValue(makeHealth("loading"));
      adapters.selectionCapture.nextSelection = "Pending selection.";
      const pending = coordinator.speakSelection();
      await flushPromises();
      expect(overlays.at(-1)).toMatchObject({
        phase: "speaking",
        subtitle: "Preparing speech…",
        sessionId: null,
      });
      expect(vi.getTimerCount()).toBeGreaterThan(0);

      const healthCallsBeforePoll = vi.mocked(workerClient.health).mock.calls.length;
      await vi.advanceTimersByTimeAsync(499);
      expect(vi.mocked(workerClient.health)).toHaveBeenCalledTimes(healthCallsBeforePoll);
      await vi.advanceTimersByTimeAsync(1);
      expect(vi.mocked(workerClient.health)).toHaveBeenCalledTimes(healthCallsBeforePoll + 1);

      const healthCallsBeforeDispose = vi.mocked(workerClient.health).mock.calls.length;
      const overlayCount = overlays.length;
      coordinator.dispose();
      await expect(pending).resolves.toBeNull();
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(5000);
      expect(vi.mocked(workerClient.health)).toHaveBeenCalledTimes(healthCallsBeforeDispose);
      expect(workerClient.speak).not.toHaveBeenCalled();
      expect(overlays).toHaveLength(overlayCount);
    } finally {
      coordinator.dispose();
      vi.useRealTimers();
    }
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

  it("ignores a stale selection capture rejection after a newer selection request wins", async () => {
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();

    let rejectFirst!: (error: Error) => void;
    let resolveSecond!: (text: string | null) => void;
    vi.spyOn(adapters.selectionCapture, "captureSelectedText")
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectFirst = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );

    const first = coordinator.speakSelection();
    const second = coordinator.speakSelection();

    resolveSecond("Newer selection.");
    await second;
    expect(workerClient.speak).toHaveBeenCalledTimes(1);

    rejectFirst(new Error("Stale capture timed out"));
    await expect(first).resolves.toBeNull();
    expect(workerClient.speak).toHaveBeenCalledTimes(1);
    expect(overlays.some((overlay) => overlay.phase === "error")).toBe(false);

    coordinator.dispose();
  });

  it("does not let a stale selection error cancel or overwrite a newer successful selection", async () => {
    const { coordinator, overlays, workerClient, adapters, emitStreamEvent } =
      createCoordinatorHarness();

    await coordinator.speakText({ text: "Old speech.", policy: "interrupt" });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-1" });

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    vi.spyOn(adapters.selectionCapture, "captureSelectedText")
      .mockRejectedValueOnce(new Error("Selection capture failed"))
      .mockResolvedValueOnce("Newer selection.");

    let resolveCancel!: (response: TTSControlResponse) => void;
    let cancelRequest: TTSControlRequest | null = null;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      (request) =>
        new Promise((resolve) => {
          cancelRequest = request;
          resolveCancel = resolve;
        }),
    );

    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => expect(resolveCancel).toBeDefined());
    expect(cancelRequest).toMatchObject({ action: "cancel", session_id: "sess-1" });

    await expect(coordinator.speakSelection()).resolves.toMatchObject({ session_id: "sess-2" });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-2" });

    resolveCancel({ session_id: "sess-1", status: "cancelled", sentence_index: 0 });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-2" });
    expect(overlays.some((overlay) => overlay.phase === "error")).toBe(false);

    emitStreamEvent({
      type: "sentence",
      session_id: "sess-2",
      sentence_index: 0,
      total_sentences: 1,
      text: "Newer sentence.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: 300,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
      subtitle: "Newer sentence.",
    });

    coordinator.dispose();
  });

  it("ignores a stale cancellation response after a newer session becomes active", async () => {
    const { coordinator, overlays, workerClient, setNextControlResult } =
      createCoordinatorHarness();

    await coordinator.speakText({ text: "Old speech.", policy: "interrupt" });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-1" });

    let resolveCancel!: (response: TTSControlResponse) => void;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCancel = resolve;
        }),
    );
    const cancelPromise = coordinator.control({ action: "cancel" });
    await vi.waitFor(() => expect(resolveCancel).toBeDefined());

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "Newer speech.", policy: "interrupt" });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-2" });

    resolveCancel({ session_id: "sess-1", status: "cancelled", sentence_index: 0 });
    await cancelPromise;

    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-2" });

    setNextControlResult({ session_id: "sess-2", status: "cancelled", sentence_index: 0 });
    await coordinator.control({ action: "cancel" });
    expect(overlays.at(-1)).toMatchObject({ phase: "idle", sessionId: null });

    coordinator.dispose();
  });

  it("clears the matching active session on an idle cancellation response with a null session id", async () => {
    const { coordinator, overlays, setNextControlResult } = createCoordinatorHarness();

    await coordinator.speakText({ text: "Old speech.", policy: "interrupt" });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-1" });

    setNextControlResult({ session_id: null, status: "idle", sentence_index: 0 });
    await coordinator.control({ action: "cancel" });
    expect(overlays.at(-1)).toMatchObject({ phase: "idle", sessionId: null });

    coordinator.dispose();
  });

  it("preserves a newer selection error when a stale cancellation response resolves", async () => {
    const { coordinator, overlays, workerClient, adapters } = createCoordinatorHarness();

    await coordinator.speakText({ text: "Old speech.", policy: "interrupt" });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-1" });

    let resolveCancel!: (response: TTSControlResponse) => void;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCancel = resolve;
        }),
    );
    const cancelPromise = coordinator.control({ action: "cancel" });
    await vi.waitFor(() => expect(resolveCancel).toBeDefined());

    vi.spyOn(adapters.selectionCapture, "captureSelectedText").mockResolvedValueOnce(
      "Newer selection.",
    );
    vi.mocked(workerClient.speak).mockRejectedValueOnce(new Error("Newer selection failed"));

    await expect(coordinator.speakSelection()).resolves.toBeNull();
    expect(overlays.at(-1)).toMatchObject({
      phase: "error",
      errorMessage: "Newer selection failed",
    });

    resolveCancel({ session_id: "sess-1", status: "cancelled", sentence_index: 0 });
    await cancelPromise;

    expect(overlays.at(-1)).toMatchObject({
      phase: "error",
      errorMessage: "Newer selection failed",
    });

    coordinator.dispose();
  });

  it("does not unpause a session paused between its started event and a delayed speak response", async () => {
    const { coordinator, overlays, workerClient, emitStreamEvent } = createCoordinatorHarness();

    let resolveSpeak!: (response: TTSSpeakResponse) => void;
    vi.mocked(workerClient.speak).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSpeak = resolve;
        }),
    );

    const pending = coordinator.speakText({ text: "Delayed speech.", policy: "interrupt" });
    await vi.waitFor(() => expect(resolveSpeak).toBeDefined());

    emitStreamEvent({
      type: "started",
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 1,
    });
    await coordinator.control({ action: "pause" });
    expect(overlays.at(-1)?.phase).toBe("paused");
    const overlayCountAfterPause = overlays.length;

    resolveSpeak({ session_id: "sess-1", sentence_count: 1, status: "started" });
    await pending;

    expect(overlays).toHaveLength(overlayCountAfterPause);
    expect(overlays.at(-1)?.phase).toBe("paused");

    coordinator.dispose();
  });

  it("holds highlight/subtitle sync behind audio start when audioHostConnected is true and ignores buffered pause/resume jumps", async () => {
    const { coordinator, overlays, emitStreamEvent, setNextControlResult } =
      createCoordinatorHarness();

    coordinator.setAudioHostConnected(true);
    await coordinator.speakText({ text: "First.", policy: "interrupt" }, "book-1");
    emitStreamEvent({
      type: "started",
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 100,
    });

    // Worker buffers sentences 0, 1, 2 ahead while audio hasn't started sentence 1 or 2 yet.
    for (const [idx, text, total] of [
      [0, "First.", 1],
      [1, "Second.", 2],
      [2, "Third.", 3],
    ] as const) {
      emitStreamEvent({
        type: "sentence",
        session_id: "sess-1",
        sentence_index: idx,
        total_sentences: total,
        text,
        sample_rate: 24000,
        channels: 1,
        sample_format: "f32le",
        byte_length: 8,
        timestamp_ms: 101 + idx,
      });
    }

    expect(overlays.at(-1)?.sentenceIndex).toBe(0);
    expect(overlays.at(-1)?.subtitle).toBe("First.");

    // Audio host reports sentence 0 actually started playing -> totalSentences reflects cached 3.
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-1",
      sentence_index: 0,
      text: "First.",
      total_sentences: 1,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-1",
      sentenceIndex: 0,
      subtitle: "First.",
      totalSentences: 3,
    });

    // Pausing while worker cursor is buffered ahead at sentence 2 must NOT snap overlay ahead.
    emitStreamEvent({
      type: "paused",
      session_id: "sess-1",
      sentence_index: 2,
      timestamp_ms: 200,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "paused",
      sentenceIndex: 0,
      subtitle: "First.",
    });

    setNextControlResult({ session_id: "sess-1", status: "paused", sentence_index: 3 });
    await coordinator.control({ action: "pause", session_id: "sess-1" });
    expect(overlays.at(-1)).toMatchObject({
      phase: "paused",
      sentenceIndex: 0,
      subtitle: "First.",
    });

    // Resuming must keep sentenceIndex at 0 until audio actually starts sentence 1.
    emitStreamEvent({
      type: "resumed",
      session_id: "sess-1",
      sentence_index: 2,
      timestamp_ms: 210,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sentenceIndex: 0,
      subtitle: "First.",
    });

    setNextControlResult({ session_id: "sess-1", status: "speaking", sentence_index: 3 });
    await coordinator.control({ action: "resume", session_id: "sess-1" });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sentenceIndex: 0,
      subtitle: "First.",
    });

    // Now audio host actually starts playing sentence 1 -> overlay advances to 1.
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-1",
      sentence_index: 1,
      text: "Second.",
      total_sentences: 3,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sentenceIndex: 1,
      subtitle: "Second.",
      totalSentences: 3,
    });

    coordinator.dispose();
  });

  it("adopts an audio-started session while speakText is still pending and keeps the owner and total stable", async () => {
    const { coordinator, overlays, workerClient, emitStreamEvent } = createCoordinatorHarness();
    coordinator.setAudioHostConnected(true);

    let resolveSpeak!: (res: TTSSpeakResponse) => void;
    vi.mocked(workerClient.speak).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSpeak = resolve;
        }),
    );
    const pending = coordinator.speakText({ text: "First.", policy: "interrupt" }, "book-1");
    await vi.waitFor(() => expect(resolveSpeak).toBeDefined());

    coordinator.handleAudioSentenceStarted({
      session_id: "sess-early-audio",
      sentence_index: 0,
      text: "First.",
      total_sentences: 1,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-early-audio",
      ownerBookId: "book-1",
      sentenceIndex: 0,
      subtitle: "First.",
      totalSentences: 1,
    });
    emitStreamEvent({
      type: "sentence",
      session_id: "sess-early-audio",
      sentence_index: 1,
      total_sentences: 2,
      text: "Second buffered.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: 150,
    });
    expect(overlays.at(-1)).toMatchObject({
      sentenceIndex: 0,
      subtitle: "First.",
    });

    resolveSpeak({ session_id: "sess-early-audio", sentence_count: 1, status: "started" });
    await pending;
    expect(coordinator.getActiveOwnerBookId()).toBe("book-1");
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-early-audio",
      sentenceIndex: 0,
      subtitle: "First.",
    });

    coordinator.dispose();
  });

  it("ignores stale/terminal/superseded sessions, adopts active non-terminal sessions, and handles backward seek", async () => {
    const { coordinator, overlays, workerClient, emitStreamEvent } = createCoordinatorHarness();
    coordinator.setAudioHostConnected(true);

    // 1. Adopt an active non-terminal session whose audio starts before metadata "started" event arrives
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-early",
      sentence_index: 0,
      text: "Early sentence.",
      total_sentences: 2,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-early",
      sentenceIndex: 0,
      subtitle: "Early sentence.",
    });

    // Advance then seek backward within the same session
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-early",
      sentence_index: 1,
      text: "Second early.",
      total_sentences: 2,
    });
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-early",
      sentence_index: 0,
      text: "Early sentence.",
      total_sentences: 2,
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-early",
      sentenceIndex: 0,
      subtitle: "Early sentence.",
    });

    // 2. While a new speakText() is awaiting worker, late progress from the superseded session is ignored
    let resolveNextSpeak!: (res: TTSSpeakResponse) => void;
    vi.mocked(workerClient.speak).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveNextSpeak = resolve;
        }),
    );
    const speakPromise = coordinator.speakText(
      { text: "New book.", policy: "interrupt" },
      "book-2",
    );
    await vi.waitFor(() => expect(resolveNextSpeak).toBeDefined());

    const countBeforeStale = overlays.length;
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-early",
      sentence_index: 1,
      text: "Stale from superseded session.",
      total_sentences: 2,
    });
    expect(overlays).toHaveLength(countBeforeStale);

    resolveNextSpeak({ session_id: "sess-2", sentence_count: 1, status: "started" });
    await speakPromise;

    // 3. Stale progress from sess-early while sess-2 is active is ignored
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-early",
      sentence_index: 0,
      text: "Stale.",
      total_sentences: 2,
    });
    expect(overlays.at(-1)?.sessionId).toBe("sess-2");

    // 4. Terminal session progress is ignored even after activeSessionId clears
    emitStreamEvent({
      type: "completed",
      session_id: "sess-2",
      total_sentences: 1,
      timestamp_ms: 500,
    });
    const countAfterComplete = overlays.length;
    coordinator.handleAudioSentenceStarted({
      session_id: "sess-2",
      sentence_index: 0,
      text: "Late after complete.",
      total_sentences: 1,
    });
    expect(overlays).toHaveLength(countAfterComplete);

    coordinator.dispose();
  });

  it("does not re-adopt a prior session from a late WebSocket sentence frame or superseded speak response while starting a new one", async () => {
    const { coordinator, overlays, workerClient, emitStreamEvent } = createCoordinatorHarness();
    coordinator.setAudioHostConnected(true);

    // 1. Start and handle sess-1
    await coordinator.speakText({ text: "Old book.", policy: "interrupt" }, "book-1");
    emitStreamEvent({
      type: "started",
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 100,
    });
    expect(coordinator.getActiveOwnerBookId()).toBe("book-1");

    // 2. Start speakText for book-2; hold workerClient.speak while activeSessionId is null & pendingOwnerBookId = "book-2"
    let resolveSpeak2!: (res: TTSSpeakResponse) => void;
    vi.mocked(workerClient.speak).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSpeak2 = resolve;
        }),
    );
    const speak2Promise = coordinator.speakText(
      { text: "New book.", policy: "interrupt" },
      "book-2",
    );
    await vi.waitFor(() => expect(resolveSpeak2).toBeDefined());

    const overlaysBeforeLateFrame = overlays.length;
    emitStreamEvent({
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 0,
      total_sentences: 1,
      text: "Late from old session.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: 150,
    });
    expect(overlays).toHaveLength(overlaysBeforeLateFrame);
    expect(coordinator.getActiveOwnerBookId()).toBeNull();

    // 3. Supersede speak2 with speak3 before speak2 resolves; stale speak2 response must be marked terminal before cancel
    let resolveSpeak3!: (res: TTSSpeakResponse) => void;
    vi.mocked(workerClient.speak).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSpeak3 = resolve;
        }),
    );
    const speak3Promise = coordinator.speakText(
      { text: "Third book.", policy: "interrupt" },
      "book-3",
    );
    await vi.waitFor(() => expect(resolveSpeak3).toBeDefined());

    resolveSpeak2({ session_id: "sess-stale", sentence_count: 1, status: "started" });
    await expect(speak2Promise).resolves.toEqual({
      session_id: "cancelled",
      sentence_count: 0,
      status: "queued",
    });
    expect(workerClient.controlSpeech).toHaveBeenCalledWith({
      action: "cancel",
      session_id: "sess-stale",
    });

    const overlaysBeforeStaleStream = overlays.length;
    emitStreamEvent({
      type: "sentence",
      session_id: "sess-stale",
      sentence_index: 0,
      total_sentences: 1,
      text: "Ghost from stale speak2.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: 200,
    });
    expect(overlays).toHaveLength(overlaysBeforeStaleStream);
    expect(coordinator.getActiveOwnerBookId()).toBeNull();

    resolveSpeak3({ session_id: "sess-3", sentence_count: 1, status: "started" });
    await speak3Promise;
    expect(coordinator.getActiveOwnerBookId()).toBe("book-3");

    coordinator.dispose();
  });
  it("handles generic Play/Pause toggle and Stop cancellation to idle", async () => {
    const { coordinator, overlays, workerClient } = createCoordinatorHarness();

    await coordinator.speakText({ text: "One. Two.", policy: "interrupt" });

    await coordinator.handleReadAloudCommand("toggle_play_pause");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "pause",
      session_id: "sess-1",
    });
    expect(overlays.at(-1)).toMatchObject({ phase: "paused", sessionId: "sess-1" });

    await coordinator.handleReadAloudCommand("toggle_play_pause");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "resume",
      session_id: "sess-1",
    });
    expect(overlays.at(-1)).toMatchObject({ phase: "speaking", sessionId: "sess-1" });

    await coordinator.handleReadAloudCommand("stop");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "cancel",
      session_id: "sess-1",
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "idle",
      sessionId: null,
      ownerBookId: null,
    });

    // Commands on idle sessions are safe no-ops.
    const controlsBeforeIdle = vi.mocked(workerClient.controlSpeech).mock.calls.length;
    await coordinator.handleReadAloudCommand("toggle_play_pause");
    await coordinator.handleReadAloudCommand("next_sentence");
    await coordinator.handleReadAloudCommand("stop");
    expect(vi.mocked(workerClient.controlSpeech).mock.calls).toHaveLength(controlsBeforeIdle);

    coordinator.dispose();
  });

  it("handles generic Previous/Next Sentence boundaries, clamps previous at 0, and stops at last", async () => {
    const { coordinator, workerClient, emitStreamEvent } = createCoordinatorHarness();
    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-1",
      sentence_count: 3,
      status: "started",
    });

    await coordinator.speakText({ text: "Zero. One. Two.", policy: "interrupt" });
    emitStreamEvent({
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 2,
      total_sentences: 3,
      text: "Two.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: 100,
    });
    vi.mocked(workerClient.controlSpeech).mockClear();

    await coordinator.handleReadAloudCommand("previous_sentence");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "seek_sentence",
      sentence_index: 1,
      session_id: "sess-1",
    });
    await coordinator.handleReadAloudCommand("previous_sentence");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "seek_sentence",
      sentence_index: 0,
      session_id: "sess-1",
    });
    await coordinator.handleReadAloudCommand("previous_sentence");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "seek_sentence",
      sentence_index: 0,
      session_id: "sess-1",
    });

    await coordinator.handleReadAloudCommand("next_sentence");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "seek_sentence",
      sentence_index: 1,
      session_id: "sess-1",
    });
    await coordinator.handleReadAloudCommand("next_sentence");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "seek_sentence",
      sentence_index: 2,
      session_id: "sess-1",
    });

    await coordinator.handleReadAloudCommand("next_sentence");
    expect(workerClient.controlSpeech).toHaveBeenLastCalledWith({
      action: "cancel",
      session_id: "sess-1",
    });
    expect(coordinator.getActivePlayback()).toEqual({ sessionId: null, ownerBookId: null });

    coordinator.dispose();
  });

  it("serializes rapid generic commands in order and ignores stale responses after a newer session starts", async () => {
    const { coordinator, overlays, workerClient, emitStreamEvent } = createCoordinatorHarness();
    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-1",
      sentence_count: 3,
      status: "started",
    });

    await coordinator.speakText({ text: "Zero. One. Two.", policy: "interrupt" });
    emitStreamEvent({
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 2,
      total_sentences: 3,
      text: "Two.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: 100,
    });
    vi.mocked(workerClient.controlSpeech).mockClear();

    const firstPrevious = coordinator.handleReadAloudCommand("previous_sentence");
    const secondPrevious = coordinator.handleReadAloudCommand("previous_sentence");
    await Promise.all([firstPrevious, secondPrevious]);
    expect(vi.mocked(workerClient.controlSpeech).mock.calls.map(([req]) => req)).toEqual([
      { action: "seek_sentence", sentence_index: 1, session_id: "sess-1" },
      { action: "seek_sentence", sentence_index: 0, session_id: "sess-1" },
    ]);

    // Generic Paragraph commands are safe no-ops (arbitrary text has no Paragraph metadata).
    const callsBeforeParagraph = vi.mocked(workerClient.controlSpeech).mock.calls.length;
    await coordinator.handleReadAloudCommand("previous_paragraph");
    await coordinator.handleReadAloudCommand("next_paragraph");
    expect(vi.mocked(workerClient.controlSpeech).mock.calls).toHaveLength(callsBeforeParagraph);

    let resolvePause!: (res: TTSControlResponse) => void;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePause = resolve;
        }),
    );
    const stalePause = coordinator.handleReadAloudCommand("toggle_play_pause");
    await vi.waitFor(() => expect(resolvePause).toBeDefined());

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "New session.", policy: "interrupt" });
    resolvePause({ session_id: "sess-1", status: "paused", sentence_index: 0 });
    await stalePause;

    expect(coordinator.getActivePlayback()).toEqual({ sessionId: "sess-2", ownerBookId: null });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
    });

    coordinator.dispose();
  });

  it("does not clear a newer session when a stale cancel request rejects", async () => {
    const { coordinator, overlays, workerClient } = createCoordinatorHarness();
    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-1",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "Old.", policy: "interrupt" }, "book-1");

    let rejectCancel!: (err: Error) => void;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectCancel = reject;
        }),
    );
    const staleCancel = coordinator.control({ action: "cancel", session_id: "sess-1" });
    await vi.waitFor(() => expect(rejectCancel).toBeDefined());

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "New.", policy: "interrupt" }, "book-2");

    rejectCancel(new Error("unknown_session"));
    await expect(staleCancel).rejects.toThrow("unknown_session");

    expect(coordinator.getActivePlayback()).toEqual({
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });

    coordinator.dispose();
  });

  it("does not clear a newer session when a cancel without session_id succeeds after new speech starts", async () => {
    const { coordinator, overlays, workerClient } = createCoordinatorHarness();

    let resolveCancel!: (res: TTSControlResponse) => void;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCancel = resolve;
        }),
    );
    const idleCancel = coordinator.control({ action: "cancel" });
    await vi.waitFor(() => expect(resolveCancel).toBeDefined());

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "New.", policy: "interrupt" }, "book-2");

    resolveCancel({ session_id: "sess-old", status: "cancelled", sentence_index: 0 });
    await idleCancel;

    expect(coordinator.getActivePlayback()).toEqual({
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });

    coordinator.dispose();
  });

  it("does not clear a newer session when a cancel without session_id rejects after new speech starts", async () => {
    const { coordinator, overlays, workerClient } = createCoordinatorHarness();

    let rejectCancel!: (err: Error) => void;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectCancel = reject;
        }),
    );
    const idleCancel = coordinator.control({ action: "cancel" });
    await vi.waitFor(() => expect(rejectCancel).toBeDefined());

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "New.", policy: "interrupt" }, "book-2");

    rejectCancel(new Error("no_active_session"));
    await expect(idleCancel).rejects.toThrow("no_active_session");

    expect(coordinator.getActivePlayback()).toEqual({
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });

    coordinator.dispose();
  });

  it("does not clear a newer session when stopIfOwnedByBook cancel rejects after another book starts", async () => {
    const { coordinator, overlays, workerClient } = createCoordinatorHarness();
    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-1",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "Old.", policy: "interrupt" }, "book-1");

    let rejectCancel!: (err: Error) => void;
    vi.mocked(workerClient.controlSpeech).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectCancel = reject;
        }),
    );
    const stopOldBook = coordinator.stopIfOwnedByBook("book-1");
    await vi.waitFor(() => expect(rejectCancel).toBeDefined());

    vi.mocked(workerClient.speak).mockResolvedValueOnce({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    await coordinator.speakText({ text: "New.", policy: "interrupt" }, "book-2");

    rejectCancel(new Error("unknown_session"));
    await expect(stopOldBook).resolves.toBe(true);

    expect(coordinator.getActivePlayback()).toEqual({
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });
    expect(overlays.at(-1)).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
      ownerBookId: "book-2",
    });

    coordinator.dispose();
  });
});
