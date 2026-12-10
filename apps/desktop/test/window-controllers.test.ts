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
    showInactive = vi.fn();
    setAlwaysOnTop = vi.fn();
    setVisibleOnAllWorkspaces = vi.fn();
    setIgnoreMouseEvents = vi.fn();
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
    for (const opts of electronMocks.browserWindowCalls) {
      const webPreferences = opts.webPreferences as Record<string, unknown>;
      expect(webPreferences.contextIsolation).toBe(true);
      expect(webPreferences.nodeIntegration).toBe(false);
      expect(webPreferences.sandbox).toBe(true);
    }
  });

  it("OverlayController.create(true) does not call showInactive() if setVisible(false) happened while loadFile was awaiting", async () => {
    const resolveLoadFile = createDeferredLoadFile();

    const overlayController = new OverlayController({
      preloadPath: "/tmp/preload.cjs",
      overlayHtmlPath: "/tmp/overlay.html",
    });

    const createPromise = overlayController.create(true);
    expect(electronMocks.instances).toHaveLength(1);
    const win = electronMocks.instances[0];

    overlayController.setVisible(false);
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

  it("OverlayController.create syncs visibility on repeat calls for an existing window", async () => {
    const overlayController = new OverlayController({
      preloadPath: "/tmp/preload.cjs",
      overlayHtmlPath: "/tmp/overlay.html",
    });

    await overlayController.create(true);
    expect(overlayController.isVisible()).toBe(true);
    const win = electronMocks.instances[0];

    await overlayController.create(false);
    expect(overlayController.isVisible()).toBe(false);
    expect(win?.hide).toHaveBeenCalledTimes(1);
  });

  it("SettingsWindowController.openRoute shows and navigates an existing loaded window", async () => {
    const settingsController = new SettingsWindowController({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      isQuitting: () => false,
    });

    await settingsController.createOrShow(false);
    const win = electronMocks.instances[0];
    expect(win?.show).not.toHaveBeenCalled();

    await settingsController.openRoute("settings");

    expect(win?.show).toHaveBeenCalledTimes(1);
    expect(win?.focus).toHaveBeenCalledTimes(1);
    expect(win?.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.NAVIGATE, "settings");
  });

  it("SettingsWindowController.openRoute defers navigation until initial load finishes", async () => {
    const resolveLoadFile = createDeferredLoadFile();
    const settingsController = new SettingsWindowController({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      isQuitting: () => false,
    });

    const initialLoad = settingsController.createOrShow(false);
    const win = electronMocks.instances[0];

    const openSettings = settingsController.openRoute("settings");
    expect(win?.webContents.send).not.toHaveBeenCalled();

    resolveLoadFile();
    await Promise.all([initialLoad, openSettings]);

    expect(win?.show).toHaveBeenCalledTimes(1);
    expect(win?.focus).toHaveBeenCalledTimes(1);
    expect(win?.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.NAVIGATE, "settings");
  });

  it("SettingsWindowController.openRoute skips show and navigate if destroyed while loading", async () => {
    const resolveLoadFile = createDeferredLoadFile();
    const settingsController = new SettingsWindowController({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      isQuitting: () => false,
    });

    const openSettings = settingsController.openRoute("settings");
    const win = electronMocks.instances[0];

    settingsController.destroy();
    resolveLoadFile();
    await openSettings;

    expect(win?.show).not.toHaveBeenCalled();
    expect(win?.webContents.send).not.toHaveBeenCalled();
  });
});
