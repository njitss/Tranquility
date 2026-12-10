import { beforeEach, describe, expect, it, vi } from "vitest";

const electronMocks = vi.hoisted(() => {
  const buildFromTemplate = vi.fn((template: Array<{ label?: string; click?: () => void }>) => ({
    template,
  }));
  const mockIcon = { id: "mock-icon" };
  const createFromBitmap = vi.fn(() => mockIcon);
  const instances: Array<{
    icon: unknown;
    setToolTip: ReturnType<typeof vi.fn>;
    setContextMenu: ReturnType<typeof vi.fn>;
    on: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
    handlers: Record<string, () => void>;
  }> = [];

  class MockTray {
    icon: unknown;
    setToolTip = vi.fn();
    setContextMenu = vi.fn();
    destroy = vi.fn();
    handlers: Record<string, () => void> = {};
    on = vi.fn((event: string, handler: () => void) => {
      this.handlers[event] = handler;
    });

    constructor(icon: unknown) {
      this.icon = icon;
      instances.push(this);
    }
  }

  return {
    mockIcon,
    buildFromTemplate,
    createFromBitmap,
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
  },
}));

import { TrayController } from "../src/main/windows/tray-controller.js";

describe("TrayController", () => {
  beforeEach(() => {
    electronMocks.buildFromTemplate.mockClear();
    electronMocks.createFromBitmap.mockClear();
    electronMocks.instances.length = 0;
  });

  it("builds a tray menu with Open Library, Open Settings, and Quit Tranquility", () => {
    const onOpenLibrary = vi.fn();
    const onOpenSettings = vi.fn();
    const onQuit = vi.fn();

    const controller = new TrayController({ onOpenLibrary, onOpenSettings, onQuit });
    controller.create();

    expect(electronMocks.instances).toHaveLength(1);
    const trayInstance = electronMocks.instances[0];
    expect(trayInstance).toBeDefined();
    expect(trayInstance?.icon).toBe(electronMocks.mockIcon);
    expect(trayInstance?.setToolTip).toHaveBeenCalledWith("Tranquility");

    expect(electronMocks.buildFromTemplate).toHaveBeenCalledTimes(1);
    const template = electronMocks.buildFromTemplate.mock.calls[0]?.[0];
    expect(template).toHaveLength(3);
    expect(template?.map((item) => item.label)).toEqual([
      "Open Library",
      "Open Settings",
      "Quit Tranquility",
    ]);
    expect(trayInstance?.setContextMenu).toHaveBeenCalledWith({ template });

    template?.[0]?.click?.();
    expect(onOpenLibrary).toHaveBeenCalledTimes(1);

    template?.[1]?.click?.();
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    template?.[2]?.click?.();
    expect(onQuit).toHaveBeenCalledTimes(1);

    trayInstance?.handlers.click?.();
    expect(onOpenSettings).toHaveBeenCalledTimes(2);
  });

  it("ignores duplicate create calls and cleans up on destroy", () => {
    const controller = new TrayController({
      onOpenLibrary: vi.fn(),
      onOpenSettings: vi.fn(),
      onQuit: vi.fn(),
    });

    controller.create();
    controller.create();

    expect(electronMocks.instances).toHaveLength(1);
    expect(electronMocks.buildFromTemplate).toHaveBeenCalledTimes(1);

    const trayInstance = electronMocks.instances[0];
    controller.destroy();
    expect(trayInstance?.destroy).toHaveBeenCalledTimes(1);

    controller.destroy();
    expect(trayInstance?.destroy).toHaveBeenCalledTimes(1);
  });
});
