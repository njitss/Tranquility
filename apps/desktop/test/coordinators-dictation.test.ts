import type {
  DictationEngine,
  DictationEngineStartRequest,
  DictationEngineStatus,
  DictationStopResult,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanupControllerHarnessDirs,
  createControllerHarness,
} from "./helpers/coordinators-fixtures.js";

import { TRANSIENT_OVERLAY_ERROR_MS } from "../src/main/core/tts-coordinator.js";

afterEach(cleanupControllerHarnessDirs);

describe("Dictation coordination", () => {
  it("handles hold-to-talk and toggle dictation through the mock engine without worker STT", async () => {
    const { controller, adapters, workerClient } = await createControllerHarness();
    const phases: string[] = [];
    controller.onStateChanged((st) => phases.push(st.overlay.phase));

    // Hold mode: down starts recording, up transcribes & injects
    await controller.dictation.beginRecording();
    expect(controller.getState().overlay.phase).toBe("recording");
    const transcript = await controller.dictation.finishRecordingAndTranscribe();
    expect(transcript).toBe("Injected dictation transcript");
    expect(adapters.textInjector.injectedTexts).toEqual(["Injected dictation transcript"]);
    expect(workerClient.loadCalls.some((c) => c.kind === "stt")).toBe(false);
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
    expect(controller.getState().overlay.phase).toBe("idle");

    await controller.dispose();
  });

  it("completes hold-to-talk dictation cleanly when key-up fires while engine start is pending", async () => {
    let resolveStart!: () => void;
    const engine: DictationEngine = {
      getStatus: async (): Promise<DictationEngineStatus> => ({
        engine: "mock",
        api: "mock",
        state: "ready",
        reason: null,
        requestedLanguage: "auto",
        resolvedLocale: "en-US",
        supportedLanguages: [],
      }),
      start: (_request: DictationEngineStartRequest) =>
        new Promise<void>((resolve) => {
          resolveStart = resolve;
        }),
      stop: async (): Promise<DictationStopResult> => ({ text: "Injected dictation transcript" }),
      cancel: () => {},
      dispose: () => {},
    };
    const { controller, adapters } = await createControllerHarness({ dictationEngine: engine });

    adapters.hotkeys.triggerDown("dictate");
    // Release before engine start resolves
    adapters.hotkeys.triggerUp("dictate");
    resolveStart();

    await vi.waitFor(() => {
      expect(adapters.textInjector.injectedTexts).toEqual(["Injected dictation transcript"]);
    });
    expect(controller.getState().overlay.phase).toBe("idle");

    await controller.dispose();
  });

  it("keeps Dictation overlay state when a transient No text selected timer was pending", async () => {
    const { controller, adapters } = await createControllerHarness();
    vi.useFakeTimers();
    try {
      adapters.selectionCapture.nextSelection = "   ";
      await expect(controller.tts.speakSelection()).resolves.toBeNull();
      expect(controller.getState().overlay).toMatchObject({
        phase: "error",
        errorMessage: "No text selected.",
        sessionId: null,
      });

      await controller.dictation.beginRecording();
      expect(controller.getState().overlay).toMatchObject({
        phase: "recording",
        subtitle: "Listening...",
      });

      await vi.advanceTimersByTimeAsync(TRANSIENT_OVERLAY_ERROR_MS + 100);
      expect(controller.getState().overlay).toMatchObject({
        phase: "recording",
        subtitle: "Listening...",
      });
    } finally {
      vi.useRealTimers();
      await controller.dispose();
    }
  });

  it("finalizes hold-to-talk dictation when the hotkey is released", async () => {
    const { controller, adapters } = await createControllerHarness();

    adapters.hotkeys.triggerDown("dictate");
    await vi.waitFor(() => expect(controller.getState().overlay.phase).toBe("recording"));
    expect(controller.getState().overlay).toMatchObject({
      phase: "recording",
      subtitle: "Listening...",
      sessionId: null,
    });

    adapters.hotkeys.triggerUp("dictate");
    await vi.waitFor(() => {
      expect(adapters.textInjector.injectedTexts).toEqual(["Injected dictation transcript"]);
    });
    expect(controller.getState().overlay.phase).toBe("idle");

    await controller.dispose();
  });
});
