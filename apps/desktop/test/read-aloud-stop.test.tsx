// @vitest-environment jsdom
import type {
  HealthResponse,
  LoadModelRequest,
  ModelStateResponse,
  OverlayViewState,
  ProvidersResponse,
  ReadAloudCommandMessage,
  ReadAloudStopRequest,
  STTTranscribeRequest,
  STTTranscribeResponse,
  TTSControlRequest,
  TTSControlResponse,
  TTSSpeakRequest,
  TTSSpeakResponse,
  TTSStreamEvent,
  UnloadModelRequest,
} from "@tranquility/shared";
import { IPC_CHANNELS } from "@tranquility/shared";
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

import { createMockAdapters } from "../src/main/adapters/mocks.js";
import type { AppController } from "../src/main/core/app-controller.js";
import { ReadAloudCommandDispatcher } from "../src/main/core/read-aloud-command-dispatcher.js";
import type { SettingsStore } from "../src/main/core/settings-store.js";
import { TTSQueueCoordinator } from "../src/main/core/tts-coordinator.js";
import type { InferenceWorkerClientPort } from "../src/main/core/worker-client.js";
import { registerIpcHandlers } from "../src/main/ipc-handlers.js";
import {
  type ReadAloudReaderPort,
  type ReadAloudSnapshot,
  ReadingRoomReadAloudController,
} from "../src/renderer/src/views/reading-room/read-aloud-controller.js";
import { createMockProviderSettings } from "./helpers/mock-provider-settings.js";

async function flushPromises(): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

class FakeWorkerClient implements InferenceWorkerClientPort {
  public speakCalls: TTSSpeakRequest[] = [];
  public controlCalls: TTSControlRequest[] = [];
  public ttsState: "ready" | "loading" = "ready";
  public speakHook?: (request: TTSSpeakRequest) => Promise<TTSSpeakResponse>;
  private sessionCounter = 0;
  private readonly streamListeners = new Set<(event: TTSStreamEvent) => void>();

  async health(): Promise<HealthResponse> {
    return {
      status: "ok",
      version: "0.1.0",
      pid: 1,
      mock_mode: true,
      active_stt: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
      active_tts: {
        provider_id: "mock-tts",
        model_id: "mock-tts-qwen-warm",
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
    return {
      kind: request.kind,
      provider_id: request.provider_id,
      model_id: request.model_id,
      state: "ready",
      error_message: null,
    };
  }

  async unloadModel(request: UnloadModelRequest): Promise<ModelStateResponse> {
    return {
      kind: request.kind,
      provider_id: null,
      model_id: null,
      state: "unloaded",
      error_message: null,
    };
  }

  async transcribe(_request: STTTranscribeRequest): Promise<STTTranscribeResponse> {
    return {
      text: "transcript",
      language: "en",
      duration_ms: 10,
      provider_id: "mock-stt",
      model_id: "mock-stt-base",
    };
  }

  async speak(request: TTSSpeakRequest): Promise<TTSSpeakResponse> {
    this.speakCalls.push(request);
    if (this.speakHook) {
      return this.speakHook(request);
    }
    if (request.policy === "append" && request.session_id) {
      return {
        session_id: request.session_id,
        sentence_count: 1,
        status: "started",
      };
    }
    this.sessionCounter += 1;
    return {
      session_id: `sess-${this.sessionCounter}`,
      sentence_count: 1,
      status: "started",
    };
  }

  async controlSpeech(request: TTSControlRequest): Promise<TTSControlResponse> {
    this.controlCalls.push(request);
    const status =
      request.action === "pause"
        ? "paused"
        : request.action === "cancel"
          ? "cancelled"
          : "speaking";
    return {
      session_id: request.session_id ?? `sess-${this.sessionCounter}`,
      status,
      sentence_index: request.sentence_index ?? 0,
    };
  }

  subscribeToTtsStream(listener: (event: TTSStreamEvent) => void): () => void {
    this.streamListeners.add(listener);
    return () => {
      this.streamListeners.delete(listener);
    };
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

function makeDoc(html: string): Document {
  const doc = document.implementation.createHTMLDocument("Section");
  doc.documentElement.lang = "en";
  doc.body.innerHTML = html;
  return doc;
}

function createFakeReaderPort(sections: Array<{ html: string }>) {
  const docs = sections.map((section) => makeDoc(section.html));
  let currentIndex = 0;
  const highlighted: Array<string | null> = [];
  const persistedCfis: string[] = [];

  const port: ReadAloudReaderPort = {
    getCurrentSection: () => {
      const doc = docs[currentIndex];
      if (!doc) {
        return null;
      }
      return {
        index: currentIndex,
        doc,
        language: "en",
        totalSections: docs.length,
        visibleRange: null,
      };
    },
    getSectionCount: () => docs.length,
    getBookLanguage: () => "en",
    getCfiForRange: (sectionIndex, range) =>
      `epubcfi(/6/${(sectionIndex + 1) * 2}!/4/${range.startOffset}:${range.endOffset})`,
    setTransientHighlight: (_sectionIndex, range) => {
      highlighted.push(range ? range.toString().trim() : null);
    },
    clearTransientHighlight: () => {
      highlighted.push(null);
    },
    scrollToRange: async (sectionIndex) => {
      currentIndex = sectionIndex;
    },
    goToSection: async (sectionIndex) => {
      const doc = docs[sectionIndex];
      if (!doc) {
        return null;
      }
      currentIndex = sectionIndex;
      return { index: sectionIndex, doc, language: "en" };
    },
    loadSectionDocument: async (sectionIndex) => {
      const doc = docs[sectionIndex];
      if (!doc) {
        return null;
      }
      return { doc, language: "en" };
    },
    persistProgress: (cfi) => {
      persistedCfis.push(cfi);
    },
  };

  return { port, highlighted, persistedCfis };
}

interface SentCommand {
  bookId: string;
  message: ReadAloudCommandMessage;
}

async function createStopHarness(options: { openBooks?: string[]; chapterPauseMs?: number } = {}) {
  const workerClient = new FakeWorkerClient();
  const adapters = createMockAdapters();
  const overlays: OverlayViewState[] = [];
  const sent: SentCommand[] = [];
  const ownerDeliveries: Array<{ bookId: string; message: ReadAloudCommandMessage }> = [];
  const openBooks = new Set(options.openBooks ?? ["book-1", "book-2"]);
  let deliveryChain: Promise<void> = Promise.resolve();
  let forwardOverlays = true;
  let speakReplyGate: Promise<void> | null = null;
  let controller: ReadingRoomReadAloudController | null = null;
  let idleBookTwoController: ReadingRoomReadAloudController | null = null;

  const coordinator = new TTSQueueCoordinator({
    settingsStore: {
      get: () => createMockProviderSettings(),
    } as unknown as SettingsStore,
    workerClient,
    hotkeys: adapters.hotkeys,
    selectionCapture: adapters.selectionCapture,
    onOverlayUpdate: (overlay) => {
      overlays.push(overlay);
      if (forwardOverlays) {
        controller?.handleOverlayState(overlay);
        idleBookTwoController?.handleOverlayState(overlay);
      }
    },
  });
  coordinator.start();

  const reader = createFakeReaderPort([
    { html: "<p>Alpha one.</p>" },
    { html: "<p>Beta one.</p>" },
  ]);
  const snapshots: ReadAloudSnapshot[] = [];
  controller = new ReadingRoomReadAloudController({
    bookId: "book-1",
    reader: reader.port,
    tts: {
      speak: async (request) => {
        const response = await coordinator.speakText(request, "book-1");
        if (speakReplyGate) {
          await speakReplyGate;
        }
        return response;
      },
      controlSpeech: (request) => coordinator.control(request),
    },
    chapterPauseMs: options.chapterPauseMs ?? 10,
    onChange: (snapshot) => snapshots.push(snapshot),
  });

  const idleReader = createFakeReaderPort([{ html: "<p>Other book.</p>" }]);
  idleBookTwoController = new ReadingRoomReadAloudController({
    bookId: "book-2",
    reader: idleReader.port,
    tts: {
      speak: (request) => coordinator.speakText(request, "book-2"),
      controlSpeech: (request) => coordinator.control(request),
    },
    chapterPauseMs: 10,
    onChange: () => {},
  });

  const dispatcher = new ReadAloudCommandDispatcher({
    getActivePlayback: () => coordinator.getActivePlayback(),
    getLastOwnerPlayback: () => coordinator.getLastOwnerPlayback(),
    getTerminalErrorPlayback: () => coordinator.getTerminalErrorPlayback(),
    sendToReadingRoomWindow: (bookId, message) => {
      if (!openBooks.has(bookId)) {
        return false;
      }
      sent.push({ bookId, message });
      ownerDeliveries.push({ bookId, message });
      deliveryChain = deliveryChain.then(async () => {
        if (bookId === "book-1") {
          await controller?.handleReadAloudCommand(message);
        }
      });
      return true;
    },
    dispatchGeneric: (command, dispatchOptions) =>
      coordinator.handleReadAloudCommand(
        command,
        dispatchOptions?.expectedSessionId,
        dispatchOptions?.requesterBookId,
      ),
  });

  const stopReadAloud = (request: ReadAloudStopRequest, requesterBookId?: string): Promise<void> =>
    dispatcher.dispatch("stop", {
      expectedSessionId: request.expectedSessionId,
      requesterBookId,
    });

  const fakeController = {
    onSettingsChanged: () => () => {},
    onStateChanged: () => () => {},
    setAudioHostConnected: () => {},
  } as unknown as AppController;
  const unregister = registerIpcHandlers(
    fakeController,
    vi.fn(async () => true),
    undefined,
    undefined,
    {
      stopReadAloud,
      resolveOwnerBookId: (webContentsId) => {
        if (webContentsId === 101) {
          return "book-1";
        }
        if (webContentsId === 102) {
          return "book-2";
        }
        return null;
      },
    },
  );

  const invokeStop = async (
    request?: ReadAloudStopRequest,
    requesterBookId?: string,
  ): Promise<void> => {
    const handler = electronMocks.handlers.get(IPC_CHANNELS.READ_ALOUD_STOP);
    if (!handler) {
      throw new Error("Missing Read-Aloud stop handler");
    }
    const event =
      requesterBookId === "book-1"
        ? { sender: { id: 101 } }
        : requesterBookId === "book-2"
          ? { sender: { id: 102 } }
          : {};
    await handler(event, request);
    await deliveryChain;
    await flushPromises();
  };

  return {
    workerClient,
    adapters,
    overlays,
    sent,
    ownerDeliveries,
    coordinator,
    controller,
    idleBookTwoController,
    reader,
    snapshots,
    dispatcher,
    invokeStop,
    flushDeliveries: async () => {
      await deliveryChain;
      await flushPromises();
    },
    setForwardOverlays: (value: boolean) => {
      forwardOverlays = value;
    },
    holdNextSpeakReply: () => {
      let release!: () => void;
      speakReplyGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => {
        speakReplyGate = null;
        release();
      };
    },
    cleanup: async () => {
      unregister();
      controller?.dispose();
      idleBookTwoController?.dispose();
      coordinator.dispose();
    },
  };
}

describe("owner-aware Read-Aloud manual stop path", () => {
  beforeEach(() => {
    electronMocks.handlers.clear();
  });

  afterEach(() => {
    electronMocks.handlers.clear();
  });

  it("resets the owning Reading Room, cancels the worker, clears overlay/highlight, and never auto-advances", async () => {
    const harness = await createStopHarness();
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

  it.each(["Overlay Pill", "Settings", "media-session", "tray", "FAB"])(
    "cancels the worker and prevents playback when %s Stop fires during Reading Room loading with a buffered overlay session",
    async (surface) => {
      const harness = await createStopHarness();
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

  it("does not let a non-owner FAB loading Stop cancel another book's pending preparation while owner Stop still cancels", async () => {
    const harness = await createStopHarness();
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
    const harness = await createStopHarness();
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

  it.each(["media-session", "Overlay Pill", "Settings"])(
    "cancels chapter auto-advance on %s Stop after natural completion while forwarding shared idle overlays",
    async (_surface) => {
      const harness = await createStopHarness({ chapterPauseMs: 250 });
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

  it("cancels pending auto-advance preparation on a stale expected-session Stop while loading", async () => {
    const harness = await createStopHarness({ chapterPauseMs: 10 });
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

  it("cancels ownerless selection, MCP, and Test Playback sessions through the coordinator with duplicate stops as no-ops", async () => {
    const harness = await createStopHarness();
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

  it("Settings Stop during pending speech preparation cancels the pending speak, clears preparing overlay, and emits no worker cancel", async () => {
    const harness = await createStopHarness();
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
    const harness = await createStopHarness();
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

  it("routes a late main-process Stop to the last owning Reading Room after main goes idle", async () => {
    const harness = await createStopHarness();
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
    const harness = await createStopHarness();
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
    const harness = await createStopHarness();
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
    const harness = await createStopHarness();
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
});
