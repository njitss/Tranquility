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

import { createStopHarness, flushPromises } from "./helpers/read-aloud-stop-fixtures.js";

describe("Main-process dispatch and Overlay Pill owner-aware Read-Aloud stop", () => {
  beforeEach(() => {
    electronMocks.handlers.clear();
  });

  afterEach(() => {
    electronMocks.handlers.clear();
  });

  it("cancels ownerless selection, MCP, and Test Playback sessions through the coordinator with duplicate stops as no-ops", async () => {
    const harness = await createStopHarness(electronMocks);
    try {
      const cases: Array<{
        label: string;
        start: () => Promise<string | null | undefined>;
      }> = [
        {
          label: "selection",
          start: async () => {
            harness.adapters.selectionCapture.nextSelection = "Selected text.";
            const response = await harness.coordinator.speakSelection();
            return response?.session_id;
          },
        },
        {
          label: "MCP",
          start: async () => {
            const response = await harness.coordinator.speakText({
              text: "MCP speech.",
              policy: "interrupt",
            });
            return response.session_id;
          },
        },
        {
          label: "Test Playback",
          start: async () => {
            const response = await harness.coordinator.speakText({
              text: "Test playback.",
              policy: "interrupt",
            });
            return response.session_id;
          },
        },
      ];

      for (const testCase of cases) {
        const sessionId = await testCase.start();
        expect(sessionId).toBeTruthy();
        expect(harness.coordinator.getActivePlayback().ownerBookId).toBeNull();

        await harness.invokeStop({ expectedSessionId: sessionId ?? undefined });
        expect(harness.workerClient.controlCalls.at(-1)).toEqual({
          action: "cancel",
          session_id: sessionId,
        });
        expect(harness.overlays.at(-1)).toMatchObject({
          phase: "idle",
          sessionId: null,
          ownerBookId: null,
        });
        expect(harness.sent).toEqual([]);

        const controlCountAfterStop = harness.workerClient.controlCalls.length;
        await harness.invokeStop({ expectedSessionId: sessionId ?? undefined });
        await harness.invokeStop();
        expect(harness.workerClient.controlCalls).toHaveLength(controlCountAfterStop);
        expect(harness.overlays.at(-1)).toMatchObject({ phase: "idle", sessionId: null });
      }
    } finally {
      await harness.cleanup();
    }
  });

  it("routes a late main-process Stop to the last owning Reading Room after main goes idle", async () => {
    const harness = await createStopHarness(electronMocks);
    vi.useFakeTimers();
    try {
      await harness.controller.play();
      await flushPromises();
      const speakCountBeforeStop = harness.workerClient.speakCalls.length;

      harness.setForwardOverlays(false);
      harness.workerClient.emitStreamEvent({
        type: "completed",
        session_id: "sess-1",
        total_sentences: 1,
        timestamp_ms: 60,
      });
      expect(harness.coordinator.getActivePlayback()).toEqual({
        sessionId: null,
        ownerBookId: null,
      });
      expect(harness.controller.getSnapshot().status).toBe("playing");

      // A stale expected session from another surface must not reset the last owner.
      await harness.invokeStop({ expectedSessionId: "sess-other" });
      expect(harness.sent).toEqual([]);
      expect(harness.controller.getSnapshot().status).toBe("playing");

      // A matching late Stop still routes to the last owner even though main is already idle.
      await harness.invokeStop({ expectedSessionId: "sess-1" });
      expect(harness.sent).toEqual([
        { bookId: "book-1", message: { command: "stop", expectedSessionId: "sess-1" } },
      ]);
      expect(harness.controller.getSnapshot().status).toBe("idle");
      expect(harness.reader.highlighted.at(-1)).toBeNull();

      harness.setForwardOverlays(true);
      harness.controller.handleOverlayState(harness.overlays.at(-1) as OverlayViewState);
      await vi.advanceTimersByTimeAsync(30);
      expect(harness.controller.getSnapshot().status).toBe("idle");
      expect(harness.workerClient.speakCalls).toHaveLength(speakCountBeforeStop);
    } finally {
      vi.useRealTimers();
      await harness.cleanup();
    }
  });

  it("dismisses an owned terminal error through Overlay Pill Stop and resets the owning Reading Room error", async () => {
    const harness = await createStopHarness(electronMocks);
    try {
      await harness.controller.play();
      await flushPromises();
      harness.workerClient.emitStreamEvent({
        type: "error",
        session_id: "sess-1",
        message: "Owned Read-Aloud failed",
        recoverable: false,
        timestamp_ms: 70,
      });
      expect(harness.coordinator.getActivePlayback()).toEqual({
        sessionId: null,
        ownerBookId: null,
      });
      expect(harness.overlays.at(-1)).toMatchObject({
        phase: "error",
        sessionId: "sess-1",
      });
      expect(harness.controller.getSnapshot()).toMatchObject({
        status: "error",
        errorMessage: "Owned Read-Aloud failed",
      });
      expect(harness.controller.getSnapshot().activeCfi).not.toBeNull();

      // An unrelated idle overlay must not silently dismiss the owned error state.
      harness.controller.handleOverlayState({
        phase: "idle",
        subtitle: null,
        sessionId: null,
        ownerBookId: null,
        sentenceIndex: null,
        totalSentences: null,
        activeWord: null,
        errorMessage: null,
      });
      expect(harness.controller.getSnapshot()).toMatchObject({
        status: "error",
        errorMessage: "Owned Read-Aloud failed",
      });

      await harness.invokeStop({ expectedSessionId: "sess-1" });
      expect(harness.overlays.at(-1)).toMatchObject({
        phase: "idle",
        sessionId: null,
        errorMessage: null,
      });
      expect(harness.controller.getSnapshot()).toMatchObject({
        status: "idle",
        errorMessage: null,
        activeCfi: null,
      });
      expect(harness.coordinator.getLastOwnerPlayback()).toBeNull();
    } finally {
      await harness.cleanup();
    }
  });

  it("clears a terminal ownerless Read-Aloud error through Overlay Pill Stop without touching another session", async () => {
    const harness = await createStopHarness(electronMocks);
    try {
      await harness.coordinator.speakText({ text: "Ownerless speech." });
      harness.workerClient.emitStreamEvent({
        type: "error",
        session_id: "sess-1",
        message: "Read-Aloud failed",
        recoverable: false,
        timestamp_ms: 10,
      });
      expect(harness.overlays.at(-1)).toMatchObject({
        phase: "error",
        sessionId: "sess-1",
      });
      expect(harness.coordinator.getActivePlayback()).toEqual({
        sessionId: null,
        ownerBookId: null,
      });

      await harness.invokeStop({ expectedSessionId: "sess-1" });
      expect(harness.workerClient.controlCalls.at(-1)).toEqual({
        action: "cancel",
        session_id: "sess-1",
      });
      expect(harness.overlays.at(-1)).toMatchObject({
        phase: "idle",
        sessionId: null,
        errorMessage: null,
      });

      // A stale expected session cannot dismiss a newer terminal error.
      await harness.coordinator.speakText({ text: "Second ownerless speech." });
      harness.workerClient.emitStreamEvent({
        type: "error",
        session_id: "sess-2",
        message: "Second failure",
        recoverable: false,
        timestamp_ms: 20,
      });
      const controlsBeforeStale = harness.workerClient.controlCalls.length;
      await harness.invokeStop({ expectedSessionId: "sess-1" });
      expect(harness.workerClient.controlCalls).toHaveLength(controlsBeforeStale);
      expect(harness.overlays.at(-1)).toMatchObject({ phase: "error", sessionId: "sess-2" });
    } finally {
      await harness.cleanup();
    }
  });

  it("ignores stale or non-owner stops and keeps FAB/tray Stop behavior intact", async () => {
    const harness = await createStopHarness(electronMocks);
    vi.useFakeTimers();
    try {
      await harness.controller.play();
      await flushPromises();
      expect(harness.coordinator.getActivePlayback().sessionId).toBe("sess-1");

      // Stale expected session from another window does not cancel Book 1.
      await harness.invokeStop({ expectedSessionId: "sess-other" });
      expect(harness.sent).toEqual([]);
      expect(harness.workerClient.controlCalls).toEqual([]);
      expect(harness.coordinator.getActivePlayback()).toEqual({
        sessionId: "sess-1",
        ownerBookId: "book-1",
      });
      expect(harness.controller.getSnapshot().status).toBe("playing");

      // FAB Stop in an idle non-owning Reading Room stays a local no-op.
      await harness.idleBookTwoController.stop();
      expect(harness.coordinator.getActivePlayback().sessionId).toBe("sess-1");
      expect(harness.workerClient.controlCalls).toEqual([]);

      // FAB Stop in the owning Reading Room routes through the same validated stop contract.
      const speakCountBeforeFabStop = harness.workerClient.speakCalls.length;
      const fabSessionId = harness.controller.getActiveSessionId();
      expect(fabSessionId).toBe("sess-1");
      await harness.invokeStop({ expectedSessionId: fabSessionId ?? undefined });
      expect(harness.sent.at(-1)).toEqual({
        bookId: "book-1",
        message: { command: "stop", expectedSessionId: "sess-1" },
      });
      expect(harness.controller.getSnapshot().status).toBe("idle");
      expect(harness.reader.highlighted.at(-1)).toBeNull();
      expect(harness.workerClient.controlCalls).toEqual([
        { action: "cancel", session_id: "sess-1" },
      ]);
      expect(harness.coordinator.getActivePlayback()).toEqual({
        sessionId: null,
        ownerBookId: null,
      });
      await vi.advanceTimersByTimeAsync(30);
      expect(harness.workerClient.speakCalls).toHaveLength(speakCountBeforeFabStop);

      // Tray Stop routes through the dispatcher without expectedSessionId.
      harness.workerClient.controlCalls.length = 0;
      await harness.controller.play();
      await flushPromises();
      expect(harness.coordinator.getActivePlayback()).toEqual({
        sessionId: "sess-2",
        ownerBookId: "book-1",
      });
      await harness.dispatcher.dispatch("stop");
      await harness.flushDeliveries();
      expect(harness.sent.at(-1)).toEqual({
        bookId: "book-1",
        message: { command: "stop", expectedSessionId: "sess-2" },
      });
      expect(harness.controller.getSnapshot().status).toBe("idle");
      expect(harness.reader.highlighted.at(-1)).toBeNull();
      expect(harness.workerClient.controlCalls).toEqual([
        { action: "cancel", session_id: "sess-2" },
      ]);
      await vi.advanceTimersByTimeAsync(30);
      expect(harness.workerClient.speakCalls).toHaveLength(speakCountBeforeFabStop + 1);
    } finally {
      vi.useRealTimers();
      await harness.cleanup();
    }
  });

  it.each(["media-session", "Overlay Pill", "Settings"])(
    "cancels chapter auto-advance on %s Stop after natural completion while forwarding shared idle overlays",
    async (_surface) => {
      const harness = await createStopHarness(electronMocks, { chapterPauseMs: 250 });
      vi.useFakeTimers();
      try {
        await harness.controller.play();
        await flushPromises();
        const speakCountBeforeStop = harness.workerClient.speakCalls.length;

        harness.workerClient.emitStreamEvent({
          type: "completed",
          session_id: "sess-1",
          total_sentences: 1,
          timestamp_ms: 80,
        });
        // Real overlay forwarding consumes idle and enters the chapter-pause auto-advance window.
        await flushPromises();
        expect(harness.controller.getSnapshot().status).toBe("playing");
        expect(harness.controller.getActiveSessionId()).toBeNull();
        expect(harness.controller.getSnapshot().activeCfi).not.toBeNull();
        expect(harness.overlays.at(-1)).toMatchObject({ phase: "idle", sessionId: null });

        await harness.invokeStop({ expectedSessionId: "sess-1" });

        expect(harness.sent).toEqual([
          { bookId: "book-1", message: { command: "stop", expectedSessionId: "sess-1" } },
        ]);
        expect(harness.controller.getSnapshot()).toMatchObject({
          status: "idle",
          activeCfi: null,
          errorMessage: null,
        });
        expect(harness.reader.highlighted.at(-1)).toBeNull();
        await vi.advanceTimersByTimeAsync(320);
        expect(harness.controller.getSnapshot().status).toBe("idle");
        expect(harness.workerClient.speakCalls).toHaveLength(speakCountBeforeStop);
      } finally {
        vi.useRealTimers();
        await harness.cleanup();
      }
    },
  );
});
