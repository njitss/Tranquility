import type { NarrationSettings } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanupControllerHarnessDirs,
  createControllerHarness,
} from "./helpers/coordinators-fixtures.js";

afterEach(cleanupControllerHarnessDirs);

describe("Read-Aloud playback coordination", () => {
  it("speaks selected text via hotkey, interrupts paused Read-Aloud, and resets overlay to speaking", async () => {
    const { controller, adapters, workerClient } = await createControllerHarness();
    workerClient.ttsState = "ready";

    adapters.selectionCapture.nextSelection = " First selection. ";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(1));
    expect(workerClient.speakCalls[0]?.text).toBe("First selection.");

    workerClient.emitStreamEvent({
      type: "started",
      session_id: "sess-1",
      total_sentences: 1,
      timestamp_ms: 1,
    });
    await controller.controlSpeech({ action: "pause" });
    expect(controller.getState().overlay.phase).toBe("paused");

    adapters.selectionCapture.nextSelection = "Second selection.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(2));
    expect(workerClient.speakCalls[1]?.text).toBe("Second selection.");
    await vi.waitFor(() => expect(controller.getState().overlay.phase).toBe("speaking"));
    expect(controller.getState().overlay.subtitle).toBe("Second selection.");

    await controller.dispose();
  });

  it("broadcasts effective playback config on owner changes and global Settings edits while preserving per-book overrides", async () => {
    const overrides: Record<string, NarrationSettings> = {
      "book-a": {
        id: "book-a",
        bookId: "book-a",
        providerId: null,
        modelId: null,
        voiceId: null,
        speed: 2.0,
        expressiveness: null,
      },
    };
    const { controller } = await createControllerHarness({
      narrationSettingsReader: {
        getNarrationSettings: async (bookId) => overrides[bookId] ?? null,
      },
    });
    const configs: Array<{
      speed: number;
      volume: number;
      nativeSpeed: boolean;
      ownerBookId: string | null;
    }> = [];
    const unsubscribe = controller.onTtsPlaybackConfigChanged((config) => configs.push(config));

    await expect(controller.getTtsPlaybackConfig()).resolves.toEqual({
      speed: 1,
      volume: 1,
      nativeSpeed: true,
      ownerBookId: null,
    });

    await controller.speak({ text: "Book speech." }, "book-a");
    await vi.waitFor(() =>
      expect(configs).toContainEqual({
        speed: 2,
        volume: 1,
        nativeSpeed: true,
        ownerBookId: "book-a",
      }),
    );
    await expect(controller.getTtsPlaybackConfig()).resolves.toEqual({
      speed: 2,
      volume: 1,
      nativeSpeed: true,
      ownerBookId: "book-a",
    });

    const emittedBeforeSettings = configs.length;
    await controller.updateSettings({ tts: { speed: 1.5, volume: 0.7 } });
    await vi.waitFor(() =>
      expect(configs.at(-1)).toEqual({
        speed: 2,
        volume: 0.7,
        nativeSpeed: true,
        ownerBookId: "book-a",
      }),
    );
    expect(configs.length).toBe(emittedBeforeSettings + 1);

    await controller.controlSpeech({ action: "cancel" });
    await vi.waitFor(() =>
      expect(configs.at(-1)).toEqual({
        speed: 1.5,
        volume: 0.7,
        nativeSpeed: true,
        ownerBookId: null,
      }),
    );

    await controller.updateSettings({ tts: { speed: 1.75 } });
    await vi.waitFor(() =>
      expect(configs.at(-1)).toEqual({
        speed: 1.75,
        volume: 0.7,
        nativeSpeed: true,
        ownerBookId: null,
      }),
    );

    unsubscribe();
    await controller.dispose();
  });

  it("tracks selection TTS playback stream events, pause/resume, and cancel", async () => {
    const { controller, workerClient } = await createControllerHarness();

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

  it("does not overwrite early terminal TTS stream events back to speaking when speak() resolves", async () => {
    const { controller, workerClient } = await createControllerHarness();
    workerClient.ttsState = "ready";
    workerClient.speakHook = async () => {
      workerClient.emitStreamEvent({
        type: "started",
        session_id: "sess-fast",
        total_sentences: 1,
        timestamp_ms: 100,
      });
      workerClient.emitStreamEvent({
        type: "completed",
        session_id: "sess-fast",
        total_sentences: 1,
        timestamp_ms: 105,
      });
      return {
        session_id: "sess-fast",
        sentence_count: 1,
        status: "started",
      };
    };

    await controller.speak({ text: "Hi." });
    expect(controller.getState().overlay.phase).toBe("idle");
    expect(controller.getState().overlay.sessionId).toBeNull();
    expect(controller.getState().overlay.subtitle).toBeNull();

    await controller.dispose();
  });

  it("clears cached subtitle and sentence indices on error and cancel", async () => {
    const { controller, workerClient } = await createControllerHarness();
    workerClient.ttsState = "ready";

    await controller.speak({ text: "First sentence. Second sentence." });
    workerClient.emitStreamEvent({
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 1,
      total_sentences: 2,
      text: "Second sentence.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: 1000,
    });

    workerClient.emitStreamEvent({
      type: "error",
      session_id: "sess-1",
      message: "Synthesis failed",
      recoverable: false,
      timestamp_ms: 1005,
    });
    expect(controller.getState().overlay).toMatchObject({
      phase: "error",
      subtitle: null,
      sentenceIndex: null,
      totalSentences: null,
      errorMessage: "Synthesis failed",
    });

    // Next session must not flash leftover subtitle from previous session
    workerClient.emitStreamEvent({
      type: "started",
      session_id: "sess-2",
      total_sentences: 1,
      timestamp_ms: 1010,
    });
    expect(controller.getState().overlay.subtitle).toBe("Preparing speech…");

    await controller.controlSpeech({ action: "cancel", session_id: "sess-2" });
    expect(controller.getState().overlay).toMatchObject({
      phase: "idle",
      subtitle: null,
      sentenceIndex: null,
      totalSentences: null,
    });

    await controller.dispose();
  });

  it("cancels active Read-Aloud before surfacing a selection capture failure", async () => {
    const { controller, adapters, workerClient } = await createControllerHarness();
    workerClient.ttsState = "ready";

    adapters.selectionCapture.nextSelection = "Currently speaking.";
    adapters.hotkeys.triggerDown("speak_selection");
    await vi.waitFor(() => expect(workerClient.speakCalls).toHaveLength(1));
    expect(controller.getState().overlay.phase).toBe("speaking");

    vi.spyOn(adapters.selectionCapture, "captureSelectedText").mockRejectedValueOnce(
      Object.assign(new Error("Selection capture permission denied"), {
        code: "permission-denied",
      }),
    );
    adapters.hotkeys.triggerDown("speak_selection");

    await vi.waitFor(() => {
      expect(controller.getState().overlay.phase).toBe("error");
    });
    expect(workerClient.controlCalls).toContainEqual({
      action: "cancel",
      session_id: "sess-1",
    });
    expect(controller.getState().overlay.errorMessage).toBe(
      "Couldn't read the selected text. Check Accessibility permissions in Settings.",
    );
    expect(controller.getState().overlay.sessionId).toBeNull();

    // Stale stream events from the cancelled session must not overwrite the error overlay.
    workerClient.emitStreamEvent({
      type: "paused",
      session_id: "sess-1",
      sentence_index: 0,
      timestamp_ms: 2,
    });
    expect(controller.getState().overlay.phase).toBe("error");

    await controller.dispose();
  });

  it("resets overlay to idle on cancel when worker reports error status or throws", async () => {
    const { controller, workerClient } = await createControllerHarness();
    workerClient.ttsState = "ready";

    // Case 1: errored session dismissed via cancel when worker returns status: "error"
    await controller.speak({ text: "Sentence one." });
    workerClient.emitStreamEvent({
      type: "error",
      session_id: "sess-1",
      message: "Read-Aloud failed",
      recoverable: false,
      timestamp_ms: 1000,
    });
    expect(controller.getState().overlay.phase).toBe("error");

    const origControl = workerClient.controlSpeech.bind(workerClient);
    workerClient.controlSpeech = async (req) => ({
      session_id: req.session_id ?? "sess-1",
      status: "error",
      sentence_index: 0,
    });

    await controller.controlSpeech({ action: "cancel", session_id: "sess-1" });
    expect(controller.getState().overlay).toMatchObject({
      phase: "idle",
      sessionId: null,
      errorMessage: null,
    });

    // Case 2: worker throws during cancel -> still clears session cache and resets overlay to idle
    workerClient.controlSpeech = origControl;
    workerClient.speakHook = async () => ({
      session_id: "sess-2",
      sentence_count: 1,
      status: "started",
    });
    await controller.speak({ text: "Sentence two." }, "book-err");
    expect(controller.getState().overlay.phase).toBe("speaking");
    expect(controller.getActiveOwnerBookId()).toBe("book-err");

    workerClient.controlSpeech = async () => {
      throw new Error("Worker disconnected");
    };

    await expect(controller.controlSpeech({ action: "cancel" })).rejects.toThrow(
      "Worker disconnected",
    );
    expect(controller.getActiveOwnerBookId()).toBeNull();
    expect(controller.getState().overlay).toMatchObject({
      phase: "idle",
      sessionId: null,
      ownerBookId: null,
      errorMessage: null,
    });

    await controller.dispose();
  });
});
