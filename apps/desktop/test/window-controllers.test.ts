import { beforeEach, describe, expect, it, vi } from "vitest";

const electronMocks = vi.hoisted(() => {
  const browserWindowCalls: Array<Record<string, unknown>> = [];
  const instances: MockBrowserWindow[] = [];
  let nextLoadFileImpl: (() => Promise<void>) | null = null;

  class MockBrowserWindow {
    destroyed = false;
    handlers: Record<string, (...args: unknown[]) => void> = {};
    webContents = {
      send: vi.fn(),
    };
    show = vi.fn();
    focus = vi.fn();
    hide = vi.fn();
    maximize = vi.fn();
    showInactive = vi.fn();
    setAlwaysOnTop = vi.fn();
    setVisibleOnAllWorkspaces = vi.fn();
    setIgnoreMouseEvents = vi.fn();
    setBounds = vi.fn();
    loadURL = vi.fn().mockResolvedValue(undefined);
    loadFile = vi.fn(() => (nextLoadFileImpl ? nextLoadFileImpl() : Promise.resolve()));
    isDestroyed = vi.fn(() => this.destroyed);
    destroy = vi.fn(() => {
      this.destroyed = true;
    });
    on = vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      this.handlers[event] = handler;
    });

    constructor(options: Record<string, unknown>) {
      browserWindowCalls.push(options);
      instances.push(this);
    }
  }

  return {
    browserWindowCalls,
    instances,
    MockBrowserWindow,
    setNextLoadFileImpl: (fn: (() => Promise<void>) | null) => {
      nextLoadFileImpl = fn;
    },
    getPrimaryDisplay: vi.fn(() => ({
      workArea: { x: 0, y: 0, width: 1440, height: 900 },
    })),
  };
});

vi.mock("electron", () => ({
  BrowserWindow: electronMocks.MockBrowserWindow,
  screen: {
    getPrimaryDisplay: electronMocks.getPrimaryDisplay,
  },
}));

import { IPC_CHANNELS } from "@tranquility/shared/ipc-channels";
import { OverlayController } from "../src/main/windows/overlay-controller.js";
import { SettingsWindowController } from "../src/main/windows/settings-window.js";

function createDeferredLoadFile(): () => void {
  let resolveLoadFile: (() => void) | undefined;
  electronMocks.setNextLoadFileImpl(
    () =>
      new Promise<void>((resolve) => {
        resolveLoadFile = resolve;
      }),
  );
  return () => resolveLoadFile?.();
}

describe("Window Controllers", () => {
  beforeEach(() => {
    electronMocks.browserWindowCalls.length = 0;
    electronMocks.instances.length = 0;
    electronMocks.setNextLoadFileImpl(null);
    electronMocks.getPrimaryDisplay.mockClear();
  });

  it("enforces contextIsolation, disables nodeIntegration, and enables sandbox in webPreferences", async () => {
    const settingsController = new SettingsWindowController({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      appIconPath: "/tmp/icon.png",
      isQuitting: () => false,
    });
    const overlayController = new OverlayController({
      preloadPath: "/tmp/preload.cjs",
      overlayHtmlPath: "/tmp/overlay.html",
    });

    await settingsController.createOrShow(false);
    await overlayController.create(false);

    expect(electronMocks.browserWindowCalls).toHaveLength(2);
    expect(electronMocks.browserWindowCalls[0]?.titleBarStyle).toBe("hiddenInset");
    expect(electronMocks.browserWindowCalls[0]?.icon).toBe("/tmp/icon.png");
    expect(electronMocks.browserWindowCalls[1]?.icon).toBeUndefined();
    for (const opts of electronMocks.browserWindowCalls) {
      const webPreferences = opts.webPreferences as Record<string, unknown>;
      expect(webPreferences.contextIsolation).toBe(true);
      expect(webPreferences.nodeIntegration).toBe(false);
      expect(webPreferences.sandbox).toBe(true);
    }
  });

  it("resizes OverlayController bounds for wide quiet Dictation errors and narrow Read-Aloud interaction", async () => {
    electronMocks.getPrimaryDisplay.mockReturnValueOnce({
      workArea: { x: 100, y: 50, width: 1440, height: 900 },
    });
    const controller = new OverlayController({
      preloadPath: "/tmp/preload.cjs",
      overlayHtmlPath: "/tmp/overlay.html",
    });
    await controller.create(true);
    expect(electronMocks.browserWindowCalls[0]).toMatchObject({
      width: 380,
      height: 84,
      x: 630,
      y: 50 + 900 - 84 - 24,
    });
    const win = electronMocks.instances[0];

    electronMocks.getPrimaryDisplay.mockReturnValueOnce({
      workArea: { x: 100, y: 50, width: 1440, height: 900 },
    });
    controller.setOverlayState({
      phase: "error",
      subtitle: null,
      sessionId: null,
      source: "dictation",
      ownerBookId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: "On-device Dictation isn’t available for this language on this Mac.",
    });
    expect(win?.setBounds).toHaveBeenLastCalledWith({
      x: 520,
      y: 50 + 900 - 84 - 24,
      width: 600,
      height: 84,
    });
    expect(win?.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true });

    electronMocks.getPrimaryDisplay.mockReturnValueOnce({
      workArea: { x: 100, y: 50, width: 1440, height: 900 },
    });
    controller.setOverlayState({
      phase: "speaking",
      subtitle: "Read-Aloud sentence.",
      sessionId: "sess-1",
      source: "read-aloud",
      ownerBookId: null,
      sentenceIndex: 0,
      totalSentences: 1,
      activeWord: null,
      errorMessage: null,
    });
    expect(win?.setBounds).toHaveBeenLastCalledWith({
      x: 630,
      y: 50 + 900 - 84 - 24,
      width: 380,
      height: 84,
    });
    expect(win?.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false);
    const readAloudBoundsCalls = win?.setBounds.mock.calls.length;

    // Paused and Read-Aloud error states with a session keep the narrow clickable bounds.
    electronMocks.getPrimaryDisplay.mockReturnValueOnce({
      workArea: { x: 100, y: 50, width: 1440, height: 900 },
    });
    controller.setOverlayState({
      phase: "error",
      subtitle: null,
      sessionId: "sess-1",
      source: "read-aloud",
      ownerBookId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: "Read-Aloud failed",
    });
    expect(win?.setBounds).toHaveBeenLastCalledWith({
      x: 630,
      y: 50 + 900 - 84 - 24,
      width: 380,
      height: 84,
    });
    expect(win?.setBounds.mock.calls.length).toBe(readAloudBoundsCalls);
    expect(win?.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false);

    electronMocks.browserWindowCalls.length = 0;
    electronMocks.instances.length = 0;
    electronMocks.getPrimaryDisplay.mockReturnValueOnce({
      workArea: { x: 0, y: 0, width: 480, height: 800 },
    });
    const narrowController = new OverlayController({
      preloadPath: "/tmp/preload.cjs",
      overlayHtmlPath: "/tmp/overlay.html",
    });
    await narrowController.create(true);
    expect(electronMocks.browserWindowCalls[0]).toMatchObject({
      width: 380,
      x: 50,
    });
    electronMocks.getPrimaryDisplay.mockReturnValueOnce({
      workArea: { x: 0, y: 0, width: 480, height: 800 },
    });
    narrowController.setOverlayState({
      phase: "error",
      subtitle: null,
      sessionId: null,
      source: "dictation",
      ownerBookId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: "On-device Dictation isn’t available for this language on this Mac.",
    });
    expect(electronMocks.instances[0]?.setBounds).toHaveBeenLastCalledWith({
      x: 12,
      y: 800 - 84 - 24,
      width: 456,
      height: 84,
    });
  });

  it("OverlayController.create(true) stays hidden while idle and shows when active Read-Aloud starts", async () => {
    const overlayController = new OverlayController({
      preloadPath: "/tmp/preload.cjs",
      overlayHtmlPath: "/tmp/overlay.html",
    });

    await overlayController.create(true);
    const win = electronMocks.instances[0];
    const opts = electronMocks.browserWindowCalls[0];

    expect(opts?.focusable).toBe(false);
    expect(overlayController.isVisible()).toBe(false);
    expect(win?.showInactive).not.toHaveBeenCalled();
    expect(win?.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true });

    overlayController.setOverlayState({
      phase: "speaking",
      subtitle: "Hello from MCP",
      sessionId: "sess-1",
      ownerBookId: null,
      sentenceIndex: 0,
      totalSentences: 1,
      activeWord: null,
      errorMessage: null,
    });

    expect(overlayController.isVisible()).toBe(true);
    expect(win?.showInactive).toHaveBeenCalledTimes(1);
    expect(win?.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false);

    overlayController.setOverlayState({
      phase: "idle",
      subtitle: null,
      sessionId: null,
      ownerBookId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: null,
    });

    expect(overlayController.isVisible()).toBe(false);
    expect(win?.hide).toHaveBeenCalledTimes(1);
    expect(win?.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true });
  });

  it("OverlayController suppresses visibility while the owning Reading Room is focused and appears when backgrounded", async () => {
    const overlayController = new OverlayController({
      preloadPath: "/tmp/preload.cjs",
      overlayHtmlPath: "/tmp/overlay.html",
    });

    await overlayController.create(true);
    const win = electronMocks.instances[0];

    overlayController.setFocusedReaderBookId("book-1");
    overlayController.setOverlayState({
      phase: "speaking",
      subtitle: "Reading chapter one.",
      sessionId: "sess-rr",
      ownerBookId: "book-1",
      sentenceIndex: 0,
      totalSentences: 4,
      activeWord: null,
      errorMessage: null,
    });

    expect(overlayController.isVisible()).toBe(false);
    expect(win?.showInactive).not.toHaveBeenCalled();

    // User switches to another app or window
    overlayController.setFocusedReaderBookId(null);
    expect(overlayController.isVisible()).toBe(true);
    expect(win?.showInactive).toHaveBeenCalledTimes(1);
    expect(win?.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false);

    // User switches to a different Reading Room window (does not own playback)
    overlayController.setFocusedReaderBookId("book-2");
    expect(overlayController.isVisible()).toBe(true);
    expect(win?.hide).not.toHaveBeenCalled();

    // User returns to the owning Reading Room window
    overlayController.setFocusedReaderBookId("book-1");
    expect(overlayController.isVisible()).toBe(false);
    expect(win?.hide).toHaveBeenCalledTimes(1);
    expect(win?.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true });
  });

  it("OverlayController respects showOverlay toggle and keeps Dictation click-through", async () => {
    const overlayController = new OverlayController({
      preloadPath: "/tmp/preload.cjs",
      overlayHtmlPath: "/tmp/overlay.html",
    });

    await overlayController.create(true);
    const win = electronMocks.instances[0];

    // Dictation stays visible but click-through
    overlayController.setOverlayState({
      phase: "recording",
      subtitle: "Listening...",
      sessionId: null,
      ownerBookId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: null,
    });
    expect(overlayController.isVisible()).toBe(true);
    expect(win?.showInactive).toHaveBeenCalledTimes(1);
    expect(win?.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true });

    // Preparing Read-Aloud without a session yet stays click-through
    overlayController.setOverlayState({
      phase: "speaking",
      subtitle: "Preparing speech…",
      sessionId: null,
      ownerBookId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: null,
    });
    expect(overlayController.isVisible()).toBe(true);
    expect(win?.showInactive).toHaveBeenCalledTimes(1);
    expect(win?.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true });

    // Paused and error Read-Aloud states accept clicks
    overlayController.setOverlayState({
      phase: "paused",
      subtitle: "Paused sentence.",
      sessionId: "sess-2",
      ownerBookId: null,
      sentenceIndex: 1,
      totalSentences: 3,
      activeWord: null,
      errorMessage: null,
    });
    expect(win?.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false);

    overlayController.setOverlayState({
      phase: "error",
      subtitle: null,
      sessionId: "sess-2",
      ownerBookId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: "Read-Aloud failed",
    });
    expect(overlayController.isVisible()).toBe(true);
    expect(win?.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false);

    // Dictation error (sessionId: null) stays click-through
    overlayController.setOverlayState({
      phase: "error",
      subtitle: null,
      sessionId: null,
      ownerBookId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: "Dictation failed",
    });
    expect(overlayController.isVisible()).toBe(true);
    expect(win?.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true });

    // Restore Read-Aloud error before testing showOverlay toggle
    overlayController.setOverlayState({
      phase: "error",
      subtitle: null,
      sessionId: "sess-2",
      ownerBookId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: "Read-Aloud failed",
    });
    expect(win?.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false);

    // Disabling showOverlay hides immediately; re-enabling restores visibility
    overlayController.setEnabled(false);
    expect(overlayController.isVisible()).toBe(false);
    expect(win?.hide).toHaveBeenCalledTimes(1);

    overlayController.setEnabled(true);
    expect(overlayController.isVisible()).toBe(true);
    expect(win?.showInactive).toHaveBeenCalledTimes(2);
    expect(win?.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false);
  });

  it("OverlayController.create(true) does not call showInactive() if setEnabled(false) happened while loadFile was awaiting", async () => {
    const resolveLoadFile = createDeferredLoadFile();

    const overlayController = new OverlayController({
      preloadPath: "/tmp/preload.cjs",
      overlayHtmlPath: "/tmp/overlay.html",
    });
    overlayController.setOverlayState({
      phase: "speaking",
      subtitle: "Speaking",
      sessionId: "sess-1",
      ownerBookId: null,
      sentenceIndex: 0,
      totalSentences: 1,
      activeWord: null,
      errorMessage: null,
    });

    const createPromise = overlayController.create(true);
    expect(electronMocks.instances).toHaveLength(1);
    const win = electronMocks.instances[0];

    overlayController.setEnabled(false);
    resolveLoadFile();
    await createPromise;

    expect(win?.showInactive).not.toHaveBeenCalled();
  });

  it("OverlayController.create(true) does not call showInactive() if destroy() happened while loadFile was awaiting", async () => {
    const resolveLoadFile = createDeferredLoadFile();

    const overlayController = new OverlayController({
      preloadPath: "/tmp/preload.cjs",
      overlayHtmlPath: "/tmp/overlay.html",
    });
    overlayController.setOverlayState({
      phase: "speaking",
      subtitle: "Speaking",
      sessionId: "sess-1",
      ownerBookId: null,
      sentenceIndex: 0,
      totalSentences: 1,
      activeWord: null,
      errorMessage: null,
    });

    const createPromise = overlayController.create(true);
    expect(electronMocks.instances).toHaveLength(1);
    const win = electronMocks.instances[0];

    overlayController.destroy();
    resolveLoadFile();
    await createPromise;

    expect(win?.showInactive).not.toHaveBeenCalled();
  });

  it("SettingsWindowController.createOrShow(true) does not call show() if destroy() happened while loadFile was awaiting", async () => {
    const resolveLoadFile = createDeferredLoadFile();

    const settingsController = new SettingsWindowController({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      isQuitting: () => false,
    });

    const createPromise = settingsController.createOrShow(true);
    expect(electronMocks.instances).toHaveLength(1);
    const win = electronMocks.instances[0];

    settingsController.destroy();
    resolveLoadFile();
    await createPromise;

    expect(win?.show).not.toHaveBeenCalled();
  });

  it("OverlayController.create syncs enabled state on repeat calls for an existing window", async () => {
    const overlayController = new OverlayController({
      preloadPath: "/tmp/preload.cjs",
      overlayHtmlPath: "/tmp/overlay.html",
    });
    overlayController.setOverlayState({
      phase: "speaking",
      subtitle: "Speaking",
      sessionId: "sess-1",
      ownerBookId: null,
      sentenceIndex: 0,
      totalSentences: 1,
      activeWord: null,
      errorMessage: null,
    });

    await overlayController.create(true);
    expect(overlayController.isVisible()).toBe(true);
    const win = electronMocks.instances[0];

    await overlayController.create(false);
    expect(overlayController.isVisible()).toBe(false);
    expect(win?.hide).toHaveBeenCalledTimes(1);
  });

  it("maximizes the main window once when first presented and skips maximizing in headless E2E mode", async () => {
    const settingsController = new SettingsWindowController({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      isQuitting: () => false,
    });

    await settingsController.createOrShow(false);
    const win = electronMocks.instances[0];
    expect(win?.maximize).not.toHaveBeenCalled();

    await settingsController.createOrShow(true);
    expect(win?.maximize).toHaveBeenCalledTimes(1);
    expect(win?.show).toHaveBeenCalledTimes(1);

    await settingsController.createOrShow(true);
    expect(win?.maximize).toHaveBeenCalledTimes(1);

    const headlessController = new SettingsWindowController({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      isQuitting: () => false,
      headlessE2e: true,
    });
    await headlessController.createOrShow(true);
    expect(electronMocks.instances[1]?.maximize).not.toHaveBeenCalled();
  });

  it("SettingsWindowController.openSettings shows and opens Settings on the requested section without navigating routes", async () => {
    const settingsController = new SettingsWindowController({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      isQuitting: () => false,
    });

    await settingsController.createOrShow(false);
    const win = electronMocks.instances[0];
    expect(win?.show).not.toHaveBeenCalled();

    await settingsController.openSettings("read-aloud");

    expect(win?.show).toHaveBeenCalledTimes(1);
    expect(win?.focus).toHaveBeenCalledTimes(1);
    expect(win?.webContents.send).toHaveBeenCalledTimes(1);
    expect(win?.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.SETTINGS_FOCUS, "read-aloud");
  });

  it("SettingsWindowController.openSettings defaults to General and openRoute only navigates app routes", async () => {
    const settingsController = new SettingsWindowController({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      isQuitting: () => false,
    });

    await settingsController.createOrShow(false);
    const win = electronMocks.instances[0];

    await settingsController.openSettings();
    expect(win?.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.SETTINGS_FOCUS, "general");

    await settingsController.openRoute("library");
    expect(win?.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.NAVIGATE, "library");

    await settingsController.openRoute("voice-design");
    expect(win?.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.NAVIGATE, "voice-design");
  });

  it("SettingsWindowController.openSettings defers focus until initial load finishes", async () => {
    const resolveLoadFile = createDeferredLoadFile();
    const settingsController = new SettingsWindowController({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      isQuitting: () => false,
    });

    const initialLoad = settingsController.createOrShow(false);
    const win = electronMocks.instances[0];

    const openSettings = settingsController.openSettings("read-aloud");
    expect(win?.webContents.send).not.toHaveBeenCalled();

    resolveLoadFile();
    await Promise.all([initialLoad, openSettings]);

    expect(win?.show).toHaveBeenCalledTimes(1);
    expect(win?.focus).toHaveBeenCalledTimes(1);
    expect(win?.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.SETTINGS_FOCUS, "read-aloud");
  });

  it("SettingsWindowController.openSettings skips show and focus if destroyed while loading", async () => {
    const resolveLoadFile = createDeferredLoadFile();
    const settingsController = new SettingsWindowController({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      isQuitting: () => false,
    });

    const openSettings = settingsController.openSettings("read-aloud");
    const win = electronMocks.instances[0];

    settingsController.destroy();
    resolveLoadFile();
    await openSettings;

    expect(win?.show).not.toHaveBeenCalled();
    expect(win?.webContents.send).not.toHaveBeenCalled();
  });

  it("SettingsWindowController wires visibility, close prevention, closed cleanup, dev URL, and headless window behavior", async () => {
    const onShow = vi.fn();
    const onHide = vi.fn();
    let quitting = false;
    const settingsController = new SettingsWindowController({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      rendererDevUrl: "http://localhost:5173/",
      isQuitting: () => quitting,
      headlessE2e: true,
      onShow,
      onHide,
    });

    expect(settingsController.getWindow()).toBeNull();
    const win = await settingsController.createOrShow(true);
    if (!electronMocks.instances[0]) {
      throw new Error("Expected Settings window");
    }
    expect(settingsController.getWindow()).toBe(win);
    expect(electronMocks.browserWindowCalls[0]).toMatchObject({
      skipTaskbar: true,
      opacity: 0,
    });
    expect(win.setIgnoreMouseEvents).toHaveBeenCalledWith(true);
    expect(win.loadURL).toHaveBeenCalledWith("http://localhost:5173/index.html");
    expect(win.showInactive).toHaveBeenCalledTimes(1);

    await settingsController.createOrShow(true);
    expect(win.showInactive).toHaveBeenCalledTimes(2);

    electronMocks.instances[0]?.handlers.show?.();
    expect(onShow).toHaveBeenCalledTimes(1);
    electronMocks.instances[0]?.handlers.hide?.();
    electronMocks.instances[0]?.handlers.hide?.();
    expect(onHide).toHaveBeenCalledTimes(1);

    const preventClose = vi.fn();
    electronMocks.instances[0]?.handlers.close?.({ preventDefault: preventClose });
    expect(preventClose).toHaveBeenCalledTimes(1);
    expect(win.hide).toHaveBeenCalledTimes(1);

    quitting = true;
    const preventQuitClose = vi.fn();
    electronMocks.instances[0]?.handlers.close?.({ preventDefault: preventQuitClose });
    expect(preventQuitClose).not.toHaveBeenCalled();

    electronMocks.instances[0]?.handlers.closed?.();
    expect(settingsController.getWindow()).toBeNull();
  });
});
