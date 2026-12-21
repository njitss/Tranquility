// @vitest-environment jsdom
import {
  DEFAULT_APP_SETTINGS,
  type ReadAloudCommand,
  type TTSControlRequest,
  type TTSControlResponse,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/renderer/src/vendor/foliate-js/view.js", () => ({}));
import { createMockAdapters } from "../src/main/adapters/mocks.js";
import { ReadAloudCommandDispatcher } from "../src/main/core/read-aloud-command-dispatcher.js";
import type { SettingsStore } from "../src/main/core/settings-store.js";
import { TTSQueueCoordinator } from "../src/main/core/tts-coordinator.js";
import type { InferenceWorkerClientPort } from "../src/main/core/worker-client.js";
import { ReadingRoomReadAloudController } from "../src/renderer/src/views/reading-room/read-aloud-controller.js";
import {
  createFakeReaderPort,
  createFakeTtsPort,
  overlayState,
} from "./helpers/read-aloud-controller-fixtures.js";

describe("ReadingRoomReadAloudController — commands", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("handles typed Read-Aloud commands for the owned session, preserves lookahead/highlight, and ignores stale expected session ids", async () => {
    const reader = createFakeReaderPort([
      {
        html: "<p>Alpha one. Alpha two. Alpha three.</p><p>Bravo one. Bravo two.</p>",
      },
    ]);
    const tts = createFakeTtsPort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.play();
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    expect(reader.highlighted.at(-1)?.text).toBe("Alpha two.");

    // Every command with a stale/mismatched expectedSessionId is ignored.
    tts.speakCalls.length = 0;
    tts.controlCalls.length = 0;
    for (const command of [
      "toggle_play_pause",
      "stop",
      "previous_sentence",
      "next_sentence",
      "previous_paragraph",
      "next_paragraph",
    ] as const) {
      await controller.handleReadAloudCommand({
        command,
        expectedSessionId: "sess-stale",
      });
    }
    expect(tts.speakCalls).toEqual([]);
    expect(tts.controlCalls).toEqual([]);
    expect(controller.getSnapshot().status).toBe("playing");
    expect(reader.highlighted.at(-1)?.text).toBe("Alpha two.");

    // Play/Pause toggles pause while playing, then resume while paused.
    await controller.handleReadAloudCommand({
      command: "toggle_play_pause",
      expectedSessionId: "sess-1",
    });
    expect(controller.getSnapshot().status).toBe("paused");
    expect(tts.controlCalls).toContainEqual({ action: "pause", session_id: "sess-1" });

    await controller.handleReadAloudCommand({
      command: "toggle_play_pause",
      expectedSessionId: "sess-1",
    });
    expect(controller.getSnapshot().status).toBe("playing");
    expect(tts.controlCalls).toContainEqual({ action: "resume", session_id: "sess-1" });

    // Next Paragraph via command routes through the controller with lookahead, highlight, and auto-follow.
    tts.speakCalls.length = 0;
    await controller.handleReadAloudCommand({
      command: "next_paragraph",
      expectedSessionId: "sess-1",
    });
    expect(tts.speakCalls[0]).toMatchObject({ text: "Bravo one.", policy: "interrupt" });
    expect(tts.speakCalls.slice(1).map((call) => call.text)).toEqual(["Bravo two."]);
    expect(tts.speakCalls.slice(1).every((call) => call.policy === "append")).toBe(true);
    expect(reader.highlighted.at(-1)?.text).toBe("Bravo one.");
    expect(reader.scrolled.at(-1)?.text).toBe("Bravo one.");
    expect(controller.getSnapshot()).toMatchObject({ status: "playing", autoFollow: true });

    // After the jump the old session id is stale and must be ignored.
    tts.speakCalls.length = 0;
    tts.controlCalls.length = 0;
    await controller.handleReadAloudCommand({
      command: "stop",
      expectedSessionId: "sess-1",
    });
    expect(tts.speakCalls).toEqual([]);
    expect(tts.controlCalls).toEqual([]);
    expect(controller.getSnapshot().status).toBe("playing");

    // Stop with the current active session cancels and returns to idle.
    await controller.handleReadAloudCommand({
      command: "stop",
      expectedSessionId: "sess-2",
    });
    expect(controller.getSnapshot().status).toBe("idle");
    expect(tts.controlCalls).toEqual([{ action: "cancel", session_id: "sess-2" }]);
    expect(reader.highlighted.at(-1)?.text).toBeNull();

    controller.dispose();
  });

  it("handles Prev/Next Sentence commands at boundaries and keeps paused Paragraph jumps consistent while unfocused", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>Alpha one. Alpha two.</p><p>Alpha three.</p>" },
    ]);
    const tts = createFakeTtsPort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.play();
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );

    // Previous Sentence at the first sentence restarts sentence 0.
    tts.speakCalls.length = 0;
    await controller.handleReadAloudCommand({
      command: "previous_sentence",
      expectedSessionId: "sess-1",
    });
    expect(tts.speakCalls[0]).toMatchObject({ text: "Alpha one.", policy: "interrupt" });
    expect(reader.highlighted.at(-1)?.text).toBe("Alpha one.");

    // Next Sentence re-attaches auto-follow, updates highlight, and keeps lookahead fed.
    controller.notifyManualNavigation();
    expect(controller.getSnapshot().autoFollow).toBe(false);
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-2",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    tts.speakCalls.length = 0;
    await controller.handleReadAloudCommand({
      command: "next_sentence",
      expectedSessionId: "sess-2",
    });
    expect(tts.speakCalls[0]).toMatchObject({ text: "Alpha two.", policy: "interrupt" });
    expect(tts.speakCalls.every((call, index) => index === 0 || call.policy === "append")).toBe(
      true,
    );
    expect(reader.highlighted.at(-1)?.text).toBe("Alpha two.");
    expect(reader.scrolled.at(-1)?.text).toBe("Alpha two.");
    expect(controller.getSnapshot().autoFollow).toBe(true);

    // Next Sentence at the final sentence stops Read-Aloud.
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-3",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    await controller.handleReadAloudCommand({
      command: "next_sentence",
      expectedSessionId: "sess-3",
    });
    await vi.waitFor(() => expect(controller.getSnapshot().status).toBe("idle"));
    expect(reader.highlighted.at(-1)?.text).toBeNull();

    // Paused Paragraph jump via typed command preserves paused state and highlight even when unfocused.
    await controller.play();
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-4",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    await controller.pause();
    expect(controller.getSnapshot().status).toBe("paused");
    tts.speakCalls.length = 0;
    const visibilitySpy = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    window.dispatchEvent(new Event("blur"));
    expect(document.visibilityState).toBe("hidden");

    await controller.handleReadAloudCommand({
      command: "previous_paragraph",
      expectedSessionId: "sess-4",
    });
    expect(controller.getSnapshot()).toMatchObject({ status: "paused", autoFollow: true });
    expect(tts.speakCalls).toEqual([]);
    expect(
      tts.controlCalls.filter((call) => call.action === "cancel" && call.session_id === "sess-4"),
    ).toEqual([]);
    expect(reader.highlighted.at(-1)?.text).toBe("Alpha one.");
    expect(reader.scrolled.at(-1)?.text).toBe("Alpha one.");

    // Follow-up command with the preserved paused session ownership resumes from the new position.
    await controller.handleReadAloudCommand({
      command: "toggle_play_pause",
      expectedSessionId: "sess-4",
    });
    expect(tts.controlCalls).toContainEqual({ action: "cancel", session_id: "sess-4" });
    expect(tts.speakCalls[0]).toMatchObject({ text: "Alpha one.", policy: "interrupt" });
    expect(controller.getSnapshot().status).toBe("playing");
    visibilitySpy.mockRestore();

    controller.dispose();
  });

  it("routes pause -> next_paragraph -> toggle_play_pause through the dispatcher and resumes from the new Paragraph", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>Alpha one. Alpha two.</p><p>Bravo one.</p>" },
    ]);
    const adapters = createMockAdapters();
    const speakCalls: TTSSpeakRequest[] = [];
    const sessionSentenceCounts = new Map<string, number>();
    let sessionCounter = 0;
    const workerClient: InferenceWorkerClientPort = {
      health: vi.fn(async () => ({
        status: "ok",
        version: "0.1.0",
        pid: 1,
        mock_mode: true,
        active_stt: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
        active_tts: {
          provider_id: DEFAULT_APP_SETTINGS.tts.providerId,
          model_id: DEFAULT_APP_SETTINGS.tts.modelId,
          state: "ready",
          error_message: null,
        },
        playback_state: "idle",
      })),
      listProviders: vi.fn(async () => ({ stt: [], tts: [] })),
      loadModel: vi.fn(),
      unloadModel: vi.fn(),
      transcribe: vi.fn(),
      speak: vi.fn(async (request: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
        speakCalls.push(request);
        const sessionId =
          request.policy === "append" && request.session_id
            ? request.session_id
            : `sess-${++sessionCounter}`;
        const sentenceCount =
          request.policy === "append" ? (sessionSentenceCounts.get(sessionId) ?? 1) + 1 : 1;
        sessionSentenceCounts.set(sessionId, sentenceCount);
        return { session_id: sessionId, sentence_count: sentenceCount, status: "started" };
      }),
      controlSpeech: vi.fn(
        async (request: TTSControlRequest): Promise<TTSControlResponse> => ({
          session_id: request.session_id ?? "sess-1",
          status:
            request.action === "pause"
              ? "paused"
              : request.action === "resume" || request.action === "seek_sentence"
                ? "speaking"
                : "cancelled",
          sentence_index: request.sentence_index ?? 0,
        }),
      ),
      subscribeToTtsStream: () => () => {},
      close: vi.fn(),
    };

    let controller: ReadingRoomReadAloudController | null = null;
    const coordinator = new TTSQueueCoordinator({
      settingsStore: {
        get: () => structuredClone(DEFAULT_APP_SETTINGS),
      } as unknown as SettingsStore,
      workerClient,
      hotkeys: adapters.hotkeys,
      selectionCapture: adapters.selectionCapture,
      onOverlayUpdate: (overlay) => controller?.handleOverlayState(overlay),
    });
    coordinator.start();
    controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts: {
        speak: (request) => coordinator.speakText(request, "book-1"),
        controlSpeech: (request) => coordinator.control(request),
      },
      chapterPauseMs: 800,
      onChange: () => {},
    });

    const delivered: Array<{ command: ReadAloudCommand; expectedSessionId: string }> = [];
    const generic: ReadAloudCommand[] = [];
    let pendingCommand: Promise<void> = Promise.resolve();
    const dispatcher = new ReadAloudCommandDispatcher({
      getActivePlayback: () => coordinator.getActivePlayback(),
      sendToReadingRoomWindow: (bookId, message) => {
        if (bookId !== "book-1") {
          return false;
        }
        delivered.push(message);
        pendingCommand = pendingCommand.then(() => controller?.handleReadAloudCommand(message));
        return true;
      },
      dispatchGeneric: async (command) => {
        generic.push(command);
        await coordinator.handleReadAloudCommand(command);
      },
    });
    const dispatch = async (command: ReadAloudCommand): Promise<void> => {
      await dispatcher.dispatch(command);
      await pendingCommand;
    };

    try {
      await controller.play();
      expect(coordinator.getActivePlayback()).toEqual({
        sessionId: "sess-1",
        ownerBookId: "book-1",
      });

      await dispatch("toggle_play_pause");
      expect(controller.getSnapshot().status).toBe("paused");
      expect(coordinator.getActivePlayback()).toEqual({
        sessionId: "sess-1",
        ownerBookId: "book-1",
      });

      await dispatch("next_paragraph");
      expect(controller.getSnapshot().status).toBe("paused");
      expect(reader.highlighted.at(-1)?.text).toBe("Bravo one.");
      expect(coordinator.getActivePlayback()).toEqual({
        sessionId: "sess-1",
        ownerBookId: "book-1",
      });
      expect(
        speakCalls.filter((call) => call.policy === "interrupt").map((call) => call.text),
      ).toEqual(["Alpha one."]);

      await dispatch("toggle_play_pause");
      expect(controller.getSnapshot().status).toBe("playing");
      expect(coordinator.getActivePlayback()).toEqual({
        sessionId: "sess-2",
        ownerBookId: "book-1",
      });
      expect(
        speakCalls.filter((call) => call.policy === "interrupt").map((call) => call.text),
      ).toEqual(["Alpha one.", "Bravo one."]);
      expect(delivered).toEqual([
        { command: "toggle_play_pause", expectedSessionId: "sess-1" },
        { command: "next_paragraph", expectedSessionId: "sess-1" },
        { command: "toggle_play_pause", expectedSessionId: "sess-1" },
      ]);
      expect(generic).toEqual([]);
    } finally {
      controller.dispose();
      coordinator.dispose();
    }
  });
});
