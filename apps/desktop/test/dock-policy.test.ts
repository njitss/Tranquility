import type { DockMode } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import { type DockPlatformPort, DockPolicyController } from "../src/main/core/dock-policy.js";

type DockCall = "hideDock" | "showDock" | `skipTaskbar:${boolean}`;

interface RecordingDockPort {
  port: DockPlatformPort;
  calls: DockCall[];
  hideDockCalls: number;
  showDockCalls: number;
  skipTaskbarValues: boolean[];
  clear: () => void;
}

function createRecordingPort(): RecordingDockPort {
  const calls: DockCall[] = [];
  const skipTaskbarValues: boolean[] = [];
  const state: RecordingDockPort = {
    calls,
    hideDockCalls: 0,
    showDockCalls: 0,
    skipTaskbarValues,
    port: {
      hideDock() {
        state.hideDockCalls += 1;
        calls.push("hideDock");
      },
      showDock() {
        state.showDockCalls += 1;
        calls.push("showDock");
      },
      setMainWindowSkipTaskbar(skip: boolean) {
        skipTaskbarValues.push(skip);
        calls.push(`skipTaskbar:${skip}`);
      },
    },
    clear() {
      calls.length = 0;
      skipTaskbarValues.length = 0;
      state.hideDockCalls = 0;
      state.showDockCalls = 0;
    },
  };
  return state;
}

function createPolicy(
  platform: NodeJS.Platform,
  initialMode: DockMode,
  startMinimizedToTray = false,
) {
  const recorder = createRecordingPort();
  const controller = new DockPolicyController({
    platform,
    port: recorder.port,
    initialMode,
    startMinimizedToTray,
  });
  return { controller, recorder };
}

describe("DockPolicyController", () => {
  describe("menu-bar-only mode", () => {
    it("hides Dock and skips taskbar on darwin regardless of window visibility", () => {
      for (const startMinimizedToTray of [false, true]) {
        const { controller, recorder } = createPolicy(
          "darwin",
          "menu-bar-only",
          startMinimizedToTray,
        );

        expect(controller.getMode()).toBe("menu-bar-only");
        expect(controller.shouldShowWindowInitially()).toBe(!startMinimizedToTray);
        expect(controller.shouldSkipTaskbarOnCreate()).toBe(true);

        controller.applyStartup();
        expect(recorder.calls).toEqual(["hideDock", "skipTaskbar:true"]);

        recorder.clear();
        controller.onWindowShown();
        expect(recorder.calls).toEqual(["hideDock", "skipTaskbar:true"]);

        recorder.clear();
        controller.onWindowHidden();
        expect(recorder.calls).toEqual(["hideDock", "skipTaskbar:true"]);
        expect(recorder.showDockCalls).toBe(0);
      }
    });

    it("skips taskbar on win32 and linux without calling macOS Dock APIs", () => {
      for (const platform of ["win32", "linux"] as const) {
        const { controller, recorder } = createPolicy(platform, "menu-bar-only", false);

        expect(controller.shouldSkipTaskbarOnCreate()).toBe(true);
        controller.applyStartup();
        controller.onWindowShown();
        controller.onWindowHidden();

        expect(recorder.hideDockCalls).toBe(0);
        expect(recorder.showDockCalls).toBe(0);
        expect(recorder.skipTaskbarValues).toEqual([true, true, true]);
      }
    });
  });

  describe("show-when-open mode", () => {
    it("shows Dock and taskbar when window opens on darwin and hides them when closed", () => {
      const { controller, recorder } = createPolicy("darwin", "show-when-open", false);

      expect(controller.getMode()).toBe("show-when-open");
      expect(controller.shouldShowWindowInitially()).toBe(true);
      expect(controller.shouldSkipTaskbarOnCreate()).toBe(false);

      controller.applyStartup();
      expect(recorder.calls).toEqual(["showDock", "skipTaskbar:false"]);

      recorder.clear();
      controller.onWindowHidden();
      expect(recorder.calls).toEqual(["hideDock", "skipTaskbar:true"]);

      recorder.clear();
      controller.onWindowShown();
      expect(recorder.calls).toEqual(["showDock", "skipTaskbar:false"]);
    });

    it("starts hidden from Dock and taskbar when startMinimizedToTray is true on darwin", () => {
      const { controller, recorder } = createPolicy("darwin", "show-when-open", true);

      expect(controller.shouldShowWindowInitially()).toBe(false);
      expect(controller.shouldSkipTaskbarOnCreate()).toBe(true);

      controller.applyStartup();
      expect(recorder.calls).toEqual(["hideDock", "skipTaskbar:true"]);

      recorder.clear();
      controller.onWindowShown();
      expect(recorder.calls).toEqual(["showDock", "skipTaskbar:false"]);

      recorder.clear();
      controller.onWindowHidden();
      expect(recorder.calls).toEqual(["hideDock", "skipTaskbar:true"]);
    });

    it("toggles taskbar visibility on win32 and linux without calling macOS Dock APIs", () => {
      for (const platform of ["win32", "linux"] as const) {
        const normalStart = createPolicy(platform, "show-when-open", false);
        expect(normalStart.controller.shouldSkipTaskbarOnCreate()).toBe(false);

        normalStart.controller.applyStartup();
        normalStart.controller.onWindowHidden();
        normalStart.controller.onWindowShown();
        expect(normalStart.recorder.hideDockCalls).toBe(0);
        expect(normalStart.recorder.showDockCalls).toBe(0);
        expect(normalStart.recorder.skipTaskbarValues).toEqual([false, true, false]);

        const trayStart = createPolicy(platform, "show-when-open", true);
        expect(trayStart.controller.shouldSkipTaskbarOnCreate()).toBe(true);
        trayStart.controller.applyStartup();
        trayStart.controller.onWindowShown();
        trayStart.controller.onWindowHidden();
        expect(trayStart.recorder.hideDockCalls).toBe(0);
        expect(trayStart.recorder.showDockCalls).toBe(0);
        expect(trayStart.recorder.skipTaskbarValues).toEqual([true, false, true]);
      }
    });

    it("keeps Dock/taskbar visible in show-when-open mode while any Reading Room window is open", () => {
      const { controller, recorder } = createPolicy("darwin", "show-when-open", false);
      controller.applyStartup();
      controller.onWindowHidden();
      expect(recorder.calls).toEqual([
        "showDock",
        "skipTaskbar:false",
        "hideDock",
        "skipTaskbar:true",
      ]);

      recorder.clear();
      controller.setOpenReaderWindowCount(1);
      expect(recorder.calls).toEqual(["showDock", "skipTaskbar:false"]);

      recorder.clear();
      controller.setOpenReaderWindowCount(2);
      expect(recorder.calls).toEqual(["showDock", "skipTaskbar:false"]);

      recorder.clear();
      controller.setOpenReaderWindowCount(0);
      expect(recorder.calls).toEqual(["hideDock", "skipTaskbar:true"]);

      // Menu-bar-only still hides Dock even with open reader windows
      recorder.clear();
      controller.setMode("menu-bar-only");
      controller.setOpenReaderWindowCount(1);
      expect(recorder.calls).toEqual([
        "hideDock",
        "skipTaskbar:true",
        "hideDock",
        "skipTaskbar:true",
      ]);
    });
  });

  describe("always mode", () => {
    it("keeps Dock and taskbar visible on darwin even when minimized to tray or hidden", () => {
      for (const startMinimizedToTray of [false, true]) {
        const { controller, recorder } = createPolicy("darwin", "always", startMinimizedToTray);

        expect(controller.getMode()).toBe("always");
        expect(controller.shouldShowWindowInitially()).toBe(!startMinimizedToTray);
        expect(controller.shouldSkipTaskbarOnCreate()).toBe(false);

        controller.applyStartup();
        expect(recorder.calls).toEqual(["showDock", "skipTaskbar:false"]);

        recorder.clear();
        controller.onWindowHidden();
        expect(recorder.calls).toEqual(["showDock", "skipTaskbar:false"]);

        recorder.clear();
        controller.onWindowShown();
        expect(recorder.calls).toEqual(["showDock", "skipTaskbar:false"]);
        expect(recorder.hideDockCalls).toBe(0);
      }
    });

    it("keeps taskbar visible on win32 and linux without calling macOS Dock APIs", () => {
      for (const platform of ["win32", "linux"] as const) {
        const { controller, recorder } = createPolicy(platform, "always", true);

        expect(controller.shouldSkipTaskbarOnCreate()).toBe(false);
        controller.applyStartup();
        controller.onWindowHidden();
        controller.onWindowShown();

        expect(recorder.hideDockCalls).toBe(0);
        expect(recorder.showDockCalls).toBe(0);
        expect(recorder.skipTaskbarValues).toEqual([false, false, false]);
      }
    });
  });

  describe("setMode transitions", () => {
    it("reconciles darwin Dock and taskbar immediately when switching modes while window is open", () => {
      const { controller, recorder } = createPolicy("darwin", "menu-bar-only", false);
      controller.applyStartup();
      recorder.clear();

      controller.setMode("show-when-open");
      expect(controller.getMode()).toBe("show-when-open");
      expect(controller.shouldSkipTaskbarOnCreate()).toBe(false);
      expect(recorder.calls).toEqual(["showDock", "skipTaskbar:false"]);

      recorder.clear();
      controller.setMode("always");
      expect(controller.getMode()).toBe("always");
      expect(controller.shouldSkipTaskbarOnCreate()).toBe(false);
      expect(recorder.calls).toEqual(["showDock", "skipTaskbar:false"]);

      recorder.clear();
      controller.setMode("menu-bar-only");
      expect(controller.getMode()).toBe("menu-bar-only");
      expect(controller.shouldSkipTaskbarOnCreate()).toBe(true);
      expect(recorder.calls).toEqual(["hideDock", "skipTaskbar:true"]);
    });

    it("respects current hidden window state across mode changes on darwin", () => {
      const { controller, recorder } = createPolicy("darwin", "menu-bar-only", true);
      controller.applyStartup();
      recorder.clear();

      controller.setMode("show-when-open");
      expect(controller.shouldSkipTaskbarOnCreate()).toBe(true);
      expect(recorder.calls).toEqual(["hideDock", "skipTaskbar:true"]);

      recorder.clear();
      controller.setMode("always");
      expect(controller.shouldSkipTaskbarOnCreate()).toBe(false);
      expect(recorder.calls).toEqual(["showDock", "skipTaskbar:false"]);

      recorder.clear();
      controller.setMode("show-when-open");
      expect(recorder.calls).toEqual(["hideDock", "skipTaskbar:true"]);

      recorder.clear();
      controller.onWindowShown();
      expect(recorder.calls).toEqual(["showDock", "skipTaskbar:false"]);
    });

    it("updates skipTaskbar across mode transitions on win32 and linux without Dock calls", () => {
      for (const platform of ["win32", "linux"] as const) {
        const { controller, recorder } = createPolicy(platform, "menu-bar-only", false);
        controller.applyStartup();
        controller.setMode("show-when-open");
        controller.onWindowHidden();
        controller.setMode("always");
        controller.setMode("menu-bar-only");

        expect(recorder.hideDockCalls).toBe(0);
        expect(recorder.showDockCalls).toBe(0);
        expect(recorder.skipTaskbarValues).toEqual([true, false, true, false, true]);
      }
    });
  });
});
