import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  HealthResponse,
  LoadModelRequest,
  ModelStateResponse,
  ProvidersResponse,
  ReadAloudCommand,
  ReadAloudCommandMessage,
  STTTranscribeRequest,
  STTTranscribeResponse,
  TTSControlRequest,
  TTSControlResponse,
  TTSSpeakRequest,
  TTSSpeakResponse,
  TTSStreamEvent,
  UnloadModelRequest,
} from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type TemplateItem = {
  label?: string;
  type?: string;
  icon?: unknown;
  click?: (...args: unknown[]) => void;
  [key: string]: unknown;
};

const electronMocks = vi.hoisted(() => {
  const buildFromTemplate = vi.fn((template: TemplateItem[]) => ({ template }));
  const appIcon = { id: "mock-app-icon" };
  const createFromBitmap = vi.fn(() => appIcon);
  const pathImages: Array<{
    id: string;
    path: string;
    setTemplateImage: ReturnType<typeof vi.fn>;
  }> = [];
  const createFromPath = vi.fn((path: string) => {
    const image = {
      id: `template:${path}`,
      path,
      setTemplateImage: vi.fn(),
    };
    pathImages.push(image);
    return image;
  });
  const instances: Array<{
    setToolTip: ReturnType<typeof vi.fn>;
    setContextMenu: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
    handlers: Record<string, () => void>;
    on: ReturnType<typeof vi.fn>;
    removeListener: ReturnType<typeof vi.fn>;
  }> = [];

  class MockTray {
    setToolTip = vi.fn();
    setContextMenu = vi.fn();
    destroy = vi.fn();
    handlers: Record<string, () => void> = {};
    on = vi.fn((event: string, handler: () => void) => {
      this.handlers[event] = handler;
    });
    removeListener = vi.fn((event: string, handler: () => void) => {
      if (this.handlers[event] === handler) {
        delete this.handlers[event];
      }
    });

    constructor(_icon: unknown) {
      instances.push(this);
    }
  }

  return {
    appIcon,
    buildFromTemplate,
    createFromBitmap,
    createFromPath,
    pathImages,
    instances,
    MockTray,
  };
});

vi.mock("electron", () => ({
  Menu: {
    buildFromTemplate: electronMocks.buildFromTemplate,
  },
  Tray: electronMocks.MockTray,
  nativeImage: {
    createFromBitmap: electronMocks.createFromBitmap,
    createFromPath: electronMocks.createFromPath,
  },
}));

import { createMockAdapters } from "../src/main/adapters/mocks.js";
import { AppController } from "../src/main/core/app-controller.js";
import { ReadAloudCommandDispatcher } from "../src/main/core/read-aloud-command-dispatcher.js";
import { SettingsStore } from "../src/main/core/settings-store.js";
import type { InferenceWorkerClientPort } from "../src/main/core/worker-client.js";
import { TrayController } from "../src/main/windows/tray-controller.js";
import { createMockProviderSettings } from "./helpers/mock-provider-settings.js";

class FakeWorkerClient implements InferenceWorkerClientPort {
  public speakCalls: TTSSpeakRequest[] = [];
  public controlCalls: TTSControlRequest[] = [];
  public speakImpl: (request: TTSSpeakRequest) => Promise<TTSSpeakResponse>;
  private readonly streamListeners = new Set<(event: TTSStreamEvent) => void>();
  private sessionCounter = 0;
  private lastSentenceIndex = 0;

  constructor() {
    this.speakImpl = async (request) => {
      this.sessionCounter += 1;
      return {
        session_id:
          request.policy === "append" && request.session_id
            ? request.session_id
            : `sess-${this.sessionCounter}`,
        sentence_count: 1,
        status: "started",
      };
    };
  }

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
        state: "ready",
        error_message: null,
      },
      playback_state: "idle",
    };
  }

  async listProviders(): Promise<ProvidersResponse> {
    return { stt: [], tts: [] };
  }

  async loadModel(_request: LoadModelRequest): Promise<ModelStateResponse> {
    return {
      kind: "tts",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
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
    return this.speakImpl(request);
  }

  async controlSpeech(request: TTSControlRequest): Promise<TTSControlResponse> {
    this.controlCalls.push(request);
    const status =
      request.action === "pause"
        ? "paused"
        : request.action === "cancel"
          ? "cancelled"
          : "speaking";
    const sentenceIndex = request.sentence_index ?? this.lastSentenceIndex;
    this.lastSentenceIndex = sentenceIndex;
    return {
      session_id: request.session_id ?? "sess-1",
      status,
      sentence_index: sentenceIndex,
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

function lastTemplate(): TemplateItem[] {
  const template = electronMocks.buildFromTemplate.mock.calls.at(-1)?.[0];
  if (!template) {
    throw new Error("Expected a menu template to be built");
  }
  return template;
}

function menuLabels(): string[] {
  return lastTemplate().map((item) => (item.type === "separator" ? "---" : (item.label ?? "")));
}

async function clickMenuItem(label: string): Promise<void> {
  const item = lastTemplate().find((entry) => entry.label === label);
  expect(item).toBeDefined();
  item?.click?.();
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

const cleanupTasks: Array<() => Promise<void> | void> = [];

function createHarness() {
  const dir = mkdtempSync(join(tmpdir(), "tranquility-tray-integration-"));
  const settingsStore = new SettingsStore({ storageDir: dir });
  settingsStore.update(createMockProviderSettings());
  const workerClient = new FakeWorkerClient();
  const adapters = createMockAdapters();
  const appController = new AppController({
    settingsStore,
    workerClient,
    adapters,
  });
  const openBooks = new Set<string>();
  const sentToReaderWindows: Array<{ bookId: string; message: ReadAloudCommandMessage }> = [];
  const genericDispatchStarted: ReadAloudCommand[] = [];
  const dispatcher = new ReadAloudCommandDispatcher({
    getActivePlayback: () => appController.getActivePlayback(),
    sendToReadingRoomWindow: (bookId, message) => {
      if (!openBooks.has(bookId)) {
        return false;
      }
      sentToReaderWindows.push({ bookId, message });
      return true;
    },
    dispatchGeneric: (command) => {
      genericDispatchStarted.push(command);
      return appController.dispatchGenericReadAloudCommand(command);
    },
  });
  const actions = {
    onOpenLibrary: vi.fn(),
    onOpenSettings: vi.fn(),
    onReloadApp: vi.fn(),
    onQuit: vi.fn(),
    onReadAloudCommand: (command: ReadAloudCommand) => {
      void dispatcher.dispatch(command).catch(() => {});
    },
  };
  const trayController = new TrayController(actions, {
    platform: "darwin",
    stateStream: {
      getOverlay: () => appController.getState().overlay,
      subscribe: (listener) =>
        appController.onStateChanged((state) => {
          listener(state.overlay);
        }),
    },
  });
  cleanupTasks.push(async () => {
    trayController.destroy();
    await appController.dispose();
    rmSync(dir, { recursive: true, force: true });
  });

  return {
    appController,
    workerClient,
    openBooks,
    sentToReaderWindows,
    genericDispatchStarted,
    actions,
    trayController,
    initialize: async () => {
      await appController.initialize();
      trayController.create();
    },
  };
}

describe("TrayController Read-Aloud integration", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    electronMocks.buildFromTemplate.mockClear();
    electronMocks.createFromBitmap.mockClear();
    electronMocks.createFromPath.mockClear();
    electronMocks.pathImages.length = 0;
    electronMocks.instances.length = 0;
  });

  afterEach(async () => {
    for (const task of cleanupTasks.splice(0).reverse()) {
      await task();
    }
    vi.useRealTimers();
  });

  it("hides the playback block while loading/preparing/error and routes all owner commands through the dispatcher", async () => {
    const harness = createHarness();
    await harness.initialize();
    harness.openBooks.add("book-1");

    const builds = () => electronMocks.buildFromTemplate.mock.calls.length;
    expect(menuLabels()).toEqual([
      "Open Library",
      "Open Settings",
      "---",
      "Reload App",
      "Quit Tranquility",
    ]);
    expect(builds()).toBe(1);

    // Loading: speak() is still awaiting the worker and no active session exists.
    let resolveSpeak!: (response: TTSSpeakResponse) => void;
    harness.workerClient.speakImpl = () =>
      new Promise<TTSSpeakResponse>((resolve) => {
        resolveSpeak = resolve;
      });
    const pendingSpeak = harness.appController.speak(
      { text: "First sentence. Second sentence.", policy: "interrupt" },
      "book-1",
    );
    await vi.waitFor(() => expect(resolveSpeak).toBeDefined());
    expect(harness.appController.getState().overlay.phase).toBe("idle");
    expect(menuLabels()).toEqual([
      "Open Library",
      "Open Settings",
      "---",
      "Reload App",
      "Quit Tranquility",
    ]);
    expect(builds()).toBe(1);

    // Preparing: the worker stream starts before the speak response resolves.
    harness.workerClient.emitStreamEvent({
      type: "started",
      session_id: "sess-1",
      total_sentences: 2,
      timestamp_ms: 10,
    });
    expect(harness.appController.getState().overlay).toMatchObject({
      phase: "speaking",
      subtitle: "Preparing speech…",
      sessionId: "sess-1",
      ownerBookId: "book-1",
    });
    expect(menuLabels()).toEqual([
      "Open Library",
      "Open Settings",
      "---",
      "Reload App",
      "Quit Tranquility",
    ]);
    expect(builds()).toBe(1);

    resolveSpeak({ session_id: "sess-1", sentence_count: 2, status: "started" });
    await pendingSpeak;
    expect(menuLabels()).toEqual([
      "Open Library",
      "Open Settings",
      "---",
      "Reload App",
      "Quit Tranquility",
    ]);
    expect(builds()).toBe(1);

    // First sentence makes playback visible with the full Reading Room Paragraph set.
    harness.workerClient.emitStreamEvent({
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 0,
      total_sentences: 2,
      text: "First sentence.",
      timestamp_ms: 11,
    });
    expect(menuLabels()).toEqual([
      "Pause Read-Aloud",
      "Previous Paragraph",
      "Next Paragraph",
      "Previous Sentence",
      "Next Sentence",
      "Stop Read-Aloud",
      "---",
      "Open Library",
      "Open Settings",
      "---",
      "Reload App",
      "Quit Tranquility",
    ]);
    const buildsAfterPlaying = builds();
    expect(buildsAfterPlaying).toBe(2);

    // Later sentences/subtitles must not rebuild the menu.
    harness.workerClient.emitStreamEvent({
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 1,
      total_sentences: 2,
      text: "Second sentence.",
      timestamp_ms: 12,
    });
    expect(builds()).toBe(buildsAfterPlaying);

    // All six Reading Room commands route to the owner window with expectedSessionId.
    const ownerCommands: Array<[string, ReadAloudCommand]> = [
      ["Pause Read-Aloud", "toggle_play_pause"],
      ["Previous Paragraph", "previous_paragraph"],
      ["Next Paragraph", "next_paragraph"],
      ["Previous Sentence", "previous_sentence"],
      ["Next Sentence", "next_sentence"],
      ["Stop Read-Aloud", "stop"],
    ];
    for (let i = 0; i < ownerCommands.length; i += 1) {
      const [label, command] = ownerCommands[i];
      if (command === undefined) {
        continue;
      }
      const before = harness.sentToReaderWindows.length;
      await clickMenuItem(label ?? "");
      expect(harness.sentToReaderWindows).toHaveLength(before + 1);
      expect(harness.sentToReaderWindows.at(-1)).toEqual({
        bookId: "book-1",
        message: { command, expectedSessionId: "sess-1" },
      });
    }
    expect(harness.genericDispatchStarted).toEqual([]);
    expect(harness.workerClient.controlCalls).toEqual([]);

    // Paused state swaps the first label to Resume Read-Aloud.
    harness.workerClient.emitStreamEvent({
      type: "paused",
      session_id: "sess-1",
      sentence_index: 1,
      timestamp_ms: 13,
    });
    expect(menuLabels()[0]).toBe("Resume Read-Aloud");

    // Read-Aloud error hides the entire playback block again.
    harness.workerClient.emitStreamEvent({
      type: "error",
      session_id: "sess-1",
      message: "Synthesis failed",
      recoverable: false,
      timestamp_ms: 14,
    });
    expect(harness.appController.getState().overlay.phase).toBe("error");
    expect(menuLabels()).toEqual([
      "Open Library",
      "Open Settings",
      "---",
      "Reload App",
      "Quit Tranquility",
    ]);
  });

  it("hides Paragraph items for generic sessions and verifies pause/resume, sentence boundaries, and Stop via tray clicks", async () => {
    const harness = createHarness();
    await harness.initialize();

    await harness.appController.speak({ text: "Zero. One. Two.", policy: "interrupt" });
    expect(harness.appController.getState().overlay).toMatchObject({
      phase: "speaking",
      ownerBookId: null,
    });
    expect(menuLabels()).toEqual([
      "Pause Read-Aloud",
      "Previous Sentence",
      "Next Sentence",
      "Stop Read-Aloud",
      "---",
      "Open Library",
      "Open Settings",
      "---",
      "Reload App",
      "Quit Tranquility",
    ]);

    harness.workerClient.emitStreamEvent({
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 2,
      total_sentences: 3,
      text: "Two.",
      timestamp_ms: 20,
    });

    await clickMenuItem("Pause Read-Aloud");
    expect(harness.workerClient.controlCalls.at(-1)).toEqual({
      action: "pause",
      session_id: "sess-1",
    });
    expect(harness.appController.getState().overlay.phase).toBe("paused");
    expect(menuLabels()[0]).toBe("Resume Read-Aloud");

    await clickMenuItem("Resume Read-Aloud");
    expect(harness.workerClient.controlCalls.at(-1)).toEqual({
      action: "resume",
      session_id: "sess-1",
    });
    expect(harness.appController.getState().overlay.phase).toBe("speaking");

    // Previous Sentence from index 2 moves to 1, then 0, then clamps at 0.
    await clickMenuItem("Previous Sentence");
    expect(harness.workerClient.controlCalls.at(-1)).toEqual({
      action: "seek_sentence",
      sentence_index: 1,
      session_id: "sess-1",
    });
    await clickMenuItem("Previous Sentence");
    expect(harness.workerClient.controlCalls.at(-1)).toEqual({
      action: "seek_sentence",
      sentence_index: 0,
      session_id: "sess-1",
    });
    await clickMenuItem("Previous Sentence");
    expect(harness.workerClient.controlCalls.at(-1)).toEqual({
      action: "seek_sentence",
      sentence_index: 0,
      session_id: "sess-1",
    });

    // Next Sentence moves 0 -> 1 -> 2, then cancels/stops at the last sentence boundary.
    await clickMenuItem("Next Sentence");
    expect(harness.workerClient.controlCalls.at(-1)).toEqual({
      action: "seek_sentence",
      sentence_index: 1,
      session_id: "sess-1",
    });
    await clickMenuItem("Next Sentence");
    expect(harness.workerClient.controlCalls.at(-1)).toEqual({
      action: "seek_sentence",
      sentence_index: 2,
      session_id: "sess-1",
    });
    await clickMenuItem("Next Sentence");
    expect(harness.workerClient.controlCalls.at(-1)).toEqual({
      action: "cancel",
      session_id: "sess-1",
    });
    expect(harness.appController.getState().overlay.phase).toBe("idle");
    expect(menuLabels()).toEqual([
      "Open Library",
      "Open Settings",
      "---",
      "Reload App",
      "Quit Tranquility",
    ]);

    // Stop cancels an active generic session to idle.
    await harness.appController.speak({ text: "Alpha. Beta.", policy: "interrupt" });
    await clickMenuItem("Stop Read-Aloud");
    expect(harness.workerClient.controlCalls.at(-1)).toEqual({
      action: "cancel",
      session_id: "sess-2",
    });
    expect(harness.appController.getState().overlay.phase).toBe("idle");
    expect(harness.sentToReaderWindows).toEqual([]);
    expect(harness.genericDispatchStarted).toContain("toggle_play_pause");
    expect(harness.genericDispatchStarted).toContain("stop");
  });

  it("switches Paragraph visibility and routing on latest-request-wins owner changes", async () => {
    const harness = createHarness();
    await harness.initialize();
    harness.openBooks.add("book-1");

    // Reading Room session owns playback -> full Paragraph menu and owner routing.
    await harness.appController.speak({ text: "Book text.", policy: "interrupt" }, "book-1");
    expect(menuLabels()).toContain("Previous Paragraph");
    expect(menuLabels()).toContain("Next Paragraph");
    expect(harness.appController.getActivePlayback()).toEqual({
      sessionId: "sess-1",
      ownerBookId: "book-1",
    });

    // A newer generic session supersedes it -> Paragraph items hide and commands go generic.
    await harness.appController.speak({ text: "MCP text.", policy: "interrupt" });
    expect(harness.appController.getActivePlayback()).toEqual({
      sessionId: "sess-2",
      ownerBookId: null,
    });
    expect(menuLabels()).toEqual([
      "Pause Read-Aloud",
      "Previous Sentence",
      "Next Sentence",
      "Stop Read-Aloud",
      "---",
      "Open Library",
      "Open Settings",
      "---",
      "Reload App",
      "Quit Tranquility",
    ]);

    await clickMenuItem("Pause Read-Aloud");
    expect(harness.sentToReaderWindows).toEqual([]);
    expect(harness.workerClient.controlCalls.at(-1)).toEqual({
      action: "pause",
      session_id: "sess-2",
    });
  });

  it("hides the playback block while an interrupt request loads and updates ownership when the new session starts", async () => {
    const harness = createHarness();
    await harness.initialize();
    harness.openBooks.add("book-1");

    await harness.appController.speak({ text: "Book text.", policy: "interrupt" }, "book-1");
    expect(harness.appController.getState().overlay).toMatchObject({
      phase: "speaking",
      sessionId: "sess-1",
      ownerBookId: "book-1",
    });
    expect(menuLabels()).toContain("Previous Paragraph");
    expect(menuLabels()).toContain("Next Paragraph");

    let resolveGenericSpeak!: (response: TTSSpeakResponse) => void;
    harness.workerClient.speakImpl = () =>
      new Promise<TTSSpeakResponse>((resolve) => {
        resolveGenericSpeak = resolve;
      });
    const pendingGeneric = harness.appController.speak({
      text: "MCP text.",
      policy: "interrupt",
    });
    await vi.waitFor(() => expect(resolveGenericSpeak).toBeDefined());

    expect(harness.appController.getActivePlayback()).toEqual({
      sessionId: null,
      ownerBookId: null,
    });
    expect(harness.appController.getState().overlay).toMatchObject({
      phase: "idle",
      sessionId: null,
      ownerBookId: null,
      subtitle: null,
    });
    expect(menuLabels()).toEqual([
      "Open Library",
      "Open Settings",
      "---",
      "Reload App",
      "Quit Tranquility",
    ]);

    resolveGenericSpeak({ session_id: "sess-2", sentence_count: 1, status: "started" });
    await pendingGeneric;

    expect(harness.appController.getState().overlay).toMatchObject({
      phase: "speaking",
      sessionId: "sess-2",
      ownerBookId: null,
    });
    expect(menuLabels()).toEqual([
      "Pause Read-Aloud",
      "Previous Sentence",
      "Next Sentence",
      "Stop Read-Aloud",
      "---",
      "Open Library",
      "Open Settings",
      "---",
      "Reload App",
      "Quit Tranquility",
    ]);
  });
});
