// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electronMocks = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  return {
    handlers,
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      handlers.set(channel, handler);
    },
    removeHandler: (channel: string) => {
      handlers.delete(channel);
    },
  };
});

vi.mock("electron", () => ({
  ipcMain: {
    handle: electronMocks.handle,
    removeHandler: electronMocks.removeHandler,
  },
  BrowserWindow: {
    getAllWindows: () => [],
  },
}));

import { ReadingRoomReadAloudController } from "../src/renderer/src/views/reading-room/read-aloud-controller.js";
import {
  createFakeReaderPort,
  createStopHarness,
  flushPromises,
} from "./helpers/read-aloud-stop-fixtures.js";

describe("Reading Room and Settings owner-aware Read-Aloud stop", () => {
  beforeEach(() => {
    electronMocks.handlers.clear();
  });

  afterEach(() => {
    electronMocks.handlers.clear();
  });

  it("resets the owning Reading Room, cancels the worker, clears overlay/highlight, and never auto-advances", async () => {
    const harness = await createStopHarness(electronMocks);
    vi.useFakeTimers();
    try {
      await harness.controller.play();
      await flushPromises();
      expect(harness.controller.getSnapshot().status).toBe("playing");
      expect(harness.coordinator.getActivePlayback()).toEqual({
        sessionId: "sess-1",
        ownerBookId: "book-1",
      });
      expect(harness.reader.highlighted.at(-1)).toBe("Alpha one.");
      const speakCountBeforeStop = harness.workerClient.speakCalls.length;

      // Overlay Pill, media-session controls, and Settings Stop all send this validated request.
      await harness.invokeStop({ expectedSessionId: "sess-1" });

      expect(harness.sent).toEqual([
        { bookId: "book-1", message: { command: "stop", expectedSessionId: "sess-1" } },
      ]);
      expect(harness.controller.getSnapshot().status).toBe("idle");
      expect(harness.reader.highlighted.at(-1)).toBeNull();
      expect(harness.reader.persistedCfis.length).toBeGreaterThan(0);
      expect(harness.workerClient.controlCalls).toEqual([
        { action: "cancel", session_id: "sess-1" },
      ]);
      expect(harness.coordinator.getActivePlayback()).toEqual({
        sessionId: null,
        ownerBookId: null,
      });
      expect(harness.coordinator.getLastOwnerPlayback()).toBeNull();
      expect(harness.overlays.at(-1)).toMatchObject({
        phase: "idle",
        sessionId: null,
        ownerBookId: null,
        errorMessage: null,
      });

      // The resulting shared idle overlay must not be treated as section completion.
      await vi.advanceTimersByTimeAsync(30);
      expect(harness.controller.getSnapshot().status).toBe("idle");
      expect(harness.workerClient.speakCalls).toHaveLength(speakCountBeforeStop);
    } finally {
      vi.useRealTimers();
      await harness.cleanup();
    }
  });

  it("does not let a non-owner FAB loading Stop cancel another book's pending preparation while owner Stop still cancels", async () => {
    const harness = await createStopHarness(electronMocks);
    let resolveBook2Speak!: (response: TTSSpeakResponse) => void;
    let book2Controller: ReadingRoomReadAloudController | null = null;
    try {
      harness.workerClient.ttsState = "loading";
      const book1Pending = harness.coordinator.speakText(
        { text: "Book one pending.", policy: "interrupt" },
        "book-1",
      );
      await vi.waitFor(() =>
        expect(harness.overlays.at(-1)).toMatchObject({
          phase: "speaking",
          subtitle: "Preparing speech…",
          sessionId: null,
        }),
      );
      expect(harness.coordinator.getActivePlayback()).toEqual({
        sessionId: null,
        ownerBookId: null,
      });

      const book2Reader = createFakeReaderPort([{ html: "<p>Book two loading.</p>" }]);
      book2Controller = new ReadingRoomReadAloudController({
        bookId: "book-2",
        reader: book2Reader.port,
        tts: {
          speak: () =>
            new Promise<TTSSpeakResponse>((resolve) => {
              resolveBook2Speak = resolve;
            }),
          controlSpeech: async (request) => ({
            session_id: request.session_id ?? "sess-book-2",
            status: request.action === "cancel" ? "cancelled" : "speaking",
            sentence_index: 0,
          }),
        },
        chapterPauseMs: 10,
        onChange: () => {},
      });
      const book2Play = book2Controller.play();
      await vi.waitFor(() => expect(book2Controller?.getSnapshot().status).toBe("loading"));

      // Book 2 FAB loading Stop resets Book 2 locally and must not cancel Book 1's pending prep.
      await book2Controller.stop();
      await harness.invokeStop(undefined, "book-2");
      expect(harness.overlays.at(-1)).toMatchObject({
        phase: "speaking",
        subtitle: "Preparing speech…",
        sessionId: null,
      });
      expect(harness.workerClient.controlCalls).toEqual([]);
      expect(harness.workerClient.speakCalls).toEqual([]);
      expect(book2Controller.getSnapshot().status).toBe("idle");

      resolveBook2Speak({ session_id: "sess-book-2", sentence_count: 1, status: "started" });
      await book2Play;
      expect(book2Controller.getSnapshot().status).toBe("idle");

      // Book 1 owner FAB loading Stop still cancels its own pending preparation.
      await harness.invokeStop(undefined, "book-1");
      await expect(book1Pending).resolves.toEqual({
        session_id: "cancelled",
        sentence_count: 0,
        status: "queued",
      });
      expect(harness.overlays.at(-1)).toMatchObject({
        phase: "idle",
        sessionId: null,
        errorMessage: null,
      });
      expect(harness.workerClient.controlCalls).toEqual([]);
      expect(harness.workerClient.speakCalls).toEqual([]);
    } finally {
      book2Controller?.dispose();
      await harness.cleanup();
    }
  });

  it("clears both local Reading Room error and shared overlay on FAB Stop during terminal error", async () => {
    const harness = await createStopHarness(electronMocks);
    try {
      await harness.controller.play();
      await flushPromises();
      harness.workerClient.emitStreamEvent({
        type: "error",
        session_id: "sess-1",
        message: "Owned Read-Aloud failed",
        recoverable: false,
        timestamp_ms: 75,
      });
      expect(harness.controller.getSnapshot()).toMatchObject({
        status: "error",
        errorMessage: "Owned Read-Aloud failed",
      });
      expect(harness.overlays.at(-1)).toMatchObject({
        phase: "error",
        sessionId: "sess-1",
      });
      const errorSessionId = harness.controller.getErrorSessionId();
      expect(errorSessionId).toBe("sess-1");

      await harness.controller.stop();
      await harness.invokeStop({ expectedSessionId: errorSessionId ?? undefined }, "book-1");

      expect(harness.controller.getSnapshot()).toMatchObject({
        status: "idle",
        errorMessage: null,
      });
      expect(harness.overlays.at(-1)).toMatchObject({
        phase: "idle",
        sessionId: null,
        errorMessage: null,
      });
    } finally {
      await harness.cleanup();
    }
  });

  it("cancels pending auto-advance preparation on a stale expected-session Stop while loading", async () => {
    const harness = await createStopHarness(electronMocks, { chapterPauseMs: 10 });
    let resolveSecondSpeak!: (response: TTSSpeakResponse) => void;
    vi.useFakeTimers();
    try {
      await harness.controller.play();
      await flushPromises();
      harness.workerClient.speakHook = () =>
        new Promise<TTSSpeakResponse>((resolve) => {
          resolveSecondSpeak = resolve;
        });

      harness.workerClient.emitStreamEvent({
        type: "completed",
        session_id: "sess-1",
        total_sentences: 1,
        timestamp_ms: 90,
      });
      await flushPromises();
      await vi.advanceTimersByTimeAsync(10);
      await flushPromises();
      expect(harness.workerClient.speakCalls).toHaveLength(2);
      expect(harness.controller.getSnapshot().status).toBe("loading");
      expect(harness.controller.getActiveSessionId()).toBeNull();

      await harness.invokeStop({ expectedSessionId: "sess-1" });
      expect(harness.controller.getSnapshot().status).toBe("loading");

      resolveSecondSpeak({ session_id: "sess-2", sentence_count: 1, status: "started" });
      await flushPromises();
      expect(harness.controller.getSnapshot().status).toBe("idle");
      await vi.advanceTimersByTimeAsync(40);

      expect(harness.controller.getSnapshot().status).toBe("idle");
      expect(harness.coordinator.getActivePlayback()).toEqual({
        sessionId: null,
        ownerBookId: null,
      });
      expect(harness.workerClient.speakCalls).toHaveLength(2);
      expect(harness.overlays.at(-1)).toMatchObject({ phase: "idle", sessionId: null });
    } finally {
      vi.useRealTimers();
      await harness.cleanup();
    }
  });

  it("Settings Stop during pending speech preparation cancels the pending speak, clears preparing overlay, and emits no worker cancel", async () => {
    const harness = await createStopHarness(electronMocks);
    try {
      harness.workerClient.ttsState = "loading";
      const pending = harness.coordinator.speakText({
        text: "Pending Settings playback.",
        policy: "interrupt",
      });
      await vi.waitFor(() =>
        expect(harness.overlays.at(-1)).toMatchObject({
          phase: "speaking",
          subtitle: "Preparing speech…",
          sessionId: null,
        }),
      );

      await harness.invokeStop();
      await expect(pending).resolves.toEqual({
        session_id: "cancelled",
        sentence_count: 0,
        status: "queued",
      });
      expect(harness.workerClient.speakCalls).toEqual([]);
      expect(harness.workerClient.controlCalls).toEqual([]);
      expect(harness.overlays.at(-1)).toMatchObject({
        phase: "idle",
        sessionId: null,
        ownerBookId: null,
        errorMessage: null,
      });

      const overlayCount = harness.overlays.length;
      await harness.invokeStop();
      expect(harness.workerClient.controlCalls).toEqual([]);
      expect(harness.overlays).toHaveLength(overlayCount);
    } finally {
      await harness.cleanup();
    }
  });

  it("FAB Stop resets the stale owning controller locally before a late idle overlay can auto-advance", async () => {
    const harness = await createStopHarness(electronMocks);
    vi.useFakeTimers();
    try {
      await harness.controller.play();
      await flushPromises();
      expect(harness.controller.getSnapshot().status).toBe("playing");
      const speakCountBeforeStop = harness.workerClient.speakCalls.length;

      // Main finishes naturally while the Reading Room has not yet processed the shared idle overlay.
      harness.setForwardOverlays(false);
      harness.workerClient.emitStreamEvent({
        type: "completed",
        session_id: "sess-1",
        total_sentences: 1,
        timestamp_ms: 50,
      });
      expect(harness.coordinator.getActivePlayback()).toEqual({
        sessionId: null,
        ownerBookId: null,
      });
      expect(harness.controller.getSnapshot().status).toBe("playing");

      // FAB Stop resets locally and still sends the owner-aware stop request.
      await harness.controller.stop();
      await harness.invokeStop({ expectedSessionId: "sess-1" });

      harness.setForwardOverlays(true);
      harness.controller.handleOverlayState(harness.overlays.at(-1) as OverlayViewState);
      expect(harness.controller.getSnapshot().status).toBe("idle");
      expect(harness.reader.highlighted.at(-1)).toBeNull();
      await vi.advanceTimersByTimeAsync(30);
      expect(harness.workerClient.speakCalls).toHaveLength(speakCountBeforeStop);
    } finally {
      vi.useRealTimers();
      await harness.cleanup();
    }
  });

  it.each(["Overlay Pill", "Settings", "media-session", "tray", "FAB"])(
    "cancels the worker and prevents playback when %s Stop fires during Reading Room loading with a buffered overlay session",
    async (surface) => {
      const harness = await createStopHarness(electronMocks);
      let releaseSpeak = () => {};
      try {
        releaseSpeak = harness.holdNextSpeakReply();
        const playPromise = harness.controller.play();
        await vi.waitFor(() => {
          expect(harness.controller.getSnapshot().status).toBe("loading");
          expect(harness.coordinator.getActivePlayback()).toEqual({
            sessionId: "sess-1",
            ownerBookId: "book-1",
          });
          expect(harness.overlays.at(-1)).toMatchObject({
            phase: "speaking",
            sessionId: "sess-1",
            ownerBookId: "book-1",
          });
        });
        expect(harness.controller.getActiveSessionId()).toBeNull();

        if (surface === "tray") {
          await harness.dispatcher.dispatch("stop");
          await harness.flushDeliveries();
        } else if (surface === "FAB") {
          const localStop = harness.controller.stop();
          await harness.invokeStop(undefined, "book-1");
          await localStop;
        } else {
          await harness.invokeStop({ expectedSessionId: "sess-1" });
        }

        if (surface === "FAB") {
          expect(harness.sent.every((entry) => entry.bookId === "book-1")).toBe(true);
        } else {
          expect(harness.sent).toEqual([
            { bookId: "book-1", message: { command: "stop", expectedSessionId: "sess-1" } },
          ]);
        }
        expect(harness.controller.getSnapshot().status).toBe("idle");
        expect(harness.reader.highlighted.at(-1)).toBeNull();
        expect(harness.workerClient.controlCalls).toEqual([
          { action: "cancel", session_id: "sess-1" },
        ]);
        expect(harness.coordinator.getActivePlayback()).toEqual({
          sessionId: null,
          ownerBookId: null,
        });
        expect(harness.overlays.at(-1)).toMatchObject({
          phase: "idle",
          sessionId: null,
          ownerBookId: null,
        });

        releaseSpeak();
        await playPromise;
        await flushPromises();
        await harness.flushDeliveries();

        expect(harness.controller.getSnapshot().status).toBe("idle");
        expect(harness.reader.highlighted.at(-1)).toBeNull();
        expect(harness.workerClient.controlCalls).toEqual([
          { action: "cancel", session_id: "sess-1" },
        ]);
        expect(harness.workerClient.speakCalls).toHaveLength(1);
        expect(harness.overlays.at(-1)).toMatchObject({ phase: "idle", sessionId: null });
        expect(harness.sent.every((entry) => entry.bookId === "book-1")).toBe(true);
        expect(harness.idleBookTwoController.getSnapshot().status).toBe("idle");
      } finally {
        releaseSpeak();
        await harness.cleanup();
      }
    },
  );
});
