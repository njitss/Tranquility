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
import { vi } from "vitest";
import { createMockAdapters } from "../../src/main/adapters/mocks.js";
import type { AppController } from "../../src/main/core/app-controller.js";
import { ReadAloudCommandDispatcher } from "../../src/main/core/read-aloud-command-dispatcher.js";
import type { SettingsStore } from "../../src/main/core/settings-store.js";
import { TTSQueueCoordinator } from "../../src/main/core/tts-coordinator.js";
import type { InferenceWorkerClientPort } from "../../src/main/core/worker-client.js";
import { registerIpcHandlers } from "../../src/main/ipc-handlers.js";
import {
  type ReadAloudReaderPort,
  type ReadAloudSnapshot,
  ReadingRoomReadAloudController,
} from "../../src/renderer/src/views/reading-room/read-aloud-controller.js";
import { createMockProviderSettings } from "./mock-provider-settings.js";

export async function flushPromises(): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

export class FakeWorkerClient implements InferenceWorkerClientPort {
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

export function makeDoc(html: string): Document {
  const doc = document.implementation.createHTMLDocument("Section");
  doc.documentElement.lang = "en";
  doc.body.innerHTML = html;
  return doc;
}

export function createFakeReaderPort(sections: Array<{ html: string }>) {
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
      const section = sections[sectionIndex];
      if (!section) {
        return null;
      }
      return { doc: makeDoc(section.html), language: "en" };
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

export interface StopHarnessElectronMock {
  handlers: Map<string, (event: unknown, ...args: unknown[]) => unknown>;
}

export async function createStopHarness(
  electronMocks: StopHarnessElectronMock,
  options: { openBooks?: string[]; chapterPauseMs?: number } = {},
) {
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
