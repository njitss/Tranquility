import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dockMocks = vi.hoisted(() => ({
  hide: vi.fn(),
  show: vi.fn(async () => undefined),
}));

vi.mock("electron", () => ({
  app: {
    dock: {
      hide: dockMocks.hide,
      show: dockMocks.show,
    },
  },
}));

import { createElectronDockPlatformPort } from "../src/main/windows/dock-platform.js";

const originalPlatform = process.platform;

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, "platform", { configurable: true, value: platform });
}

describe("Electron Dock platform adapter", () => {
  beforeEach(() => {
    dockMocks.hide.mockClear();
    dockMocks.show.mockClear();
  });

  afterEach(() => {
    Object.defineProperty(process, "platform", { configurable: true, value: originalPlatform });
  });

  it("hides and shows the macOS Dock, skipping reveal for headless E2E", () => {
    setPlatform("darwin");
    const port = createElectronDockPlatformPort(() => null);
    port.hideDock();
    port.showDock();
    expect(dockMocks.hide).toHaveBeenCalledTimes(1);
    expect(dockMocks.show).toHaveBeenCalledTimes(1);

    const headless = createElectronDockPlatformPort(() => null, true);
    headless.showDock();
    expect(dockMocks.show).toHaveBeenCalledTimes(1);
  });

  it("does not touch the Dock API on non-macOS platforms", () => {
    setPlatform("linux");
    const port = createElectronDockPlatformPort(() => null);
    port.hideDock();
    port.showDock();
    expect(dockMocks.hide).not.toHaveBeenCalled();
    expect(dockMocks.show).not.toHaveBeenCalled();
  });

  it("updates skip-taskbar only for a live main window", () => {
    setPlatform("win32");
    const liveWindow = {
      isDestroyed: () => false,
      setSkipTaskbar: vi.fn(),
    };
    const port = createElectronDockPlatformPort(
      () => liveWindow as unknown as Electron.BrowserWindow,
    );
    port.setMainWindowSkipTaskbar(true);
    expect(liveWindow.setSkipTaskbar).toHaveBeenCalledWith(true);

    const destroyedWindow = {
      isDestroyed: () => true,
      setSkipTaskbar: vi.fn(),
    };
    createElectronDockPlatformPort(
      () => destroyedWindow as unknown as Electron.BrowserWindow,
    ).setMainWindowSkipTaskbar(false);
    expect(destroyedWindow.setSkipTaskbar).not.toHaveBeenCalled();

    const noWindow = createElectronDockPlatformPort(() => null);
    expect(() => noWindow.setMainWindowSkipTaskbar(false)).not.toThrow();
  });
});
