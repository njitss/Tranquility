// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type AppSettings, DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/renderer/src/AppShell.js";

function installBridgeMock(overrides?: {
  getSettings?: () => Promise<AppSettings>;
  updateSettings?: (patch: unknown) => Promise<AppSettings>;
  onSettingsChanged?: (listener: (next: AppSettings) => void) => () => void;
}) {
  const original = window.tranquility;
  const mockBridge = {
    getSettings: overrides?.getSettings ?? vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
    updateSettings: overrides?.updateSettings ?? vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
    onSettingsChanged: overrides?.onSettingsChanged ?? vi.fn().mockReturnValue(() => {}),
  };

  Object.defineProperty(window, "tranquility", {
    configurable: true,
    value: mockBridge,
  });

  return {
    mockBridge,
    restore: () => {
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: original,
      });
    },
  };
}

describe("AppShell", () => {
  afterEach(() => {
    cleanup();
    delete document.documentElement.dataset.theme;
  });

  it("renders only the General Preferences section with no header or removed sections", async () => {
    const { restore } = installBridgeMock();

    try {
      const { container } = render(<AppShell />);
      const generalSection = await screen.findByTestId("general-section");

      expect(container.querySelector("header")).toBeNull();
      expect(container.querySelector("nav")).toBeNull();

      const main = container.querySelector("main");
      expect(main).not.toBeNull();
      expect(main?.children).toHaveLength(1);
      expect(main?.firstElementChild).toBe(generalSection);

      expect(screen.getByTestId("general-dock-mode")).toHaveValue("menu-bar-only");
      expect(screen.getByTestId("general-theme-select")).toHaveValue("system");
      expect(screen.getByTestId("general-start-minimized")).not.toBeChecked();
      expect(screen.getByTestId("general-show-overlay")).toBeChecked();
      expect(screen.getByTestId("general-launch-login")).not.toBeChecked();

      expect(screen.queryByTestId("stt-section")).toBeNull();
      expect(screen.queryByTestId("tts-section")).toBeNull();
    } finally {
      restore();
    }
  });

  it("loads settings from bridge and updates on onSettingsChanged", async () => {
    let settingsListener: ((next: AppSettings) => void) | null = null;
    const initial = structuredClone(DEFAULT_APP_SETTINGS);
    const updated = structuredClone(DEFAULT_APP_SETTINGS);
    updated.general.dockMode = "always";
    updated.general.theme = "light";

    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(initial),
      onSettingsChanged: vi.fn().mockImplementation((listener) => {
        settingsListener = listener;
        return () => {};
      }),
    });

    try {
      render(<AppShell />);
      expect(screen.getByText("Connecting to Tranquility core...")).toBeInTheDocument();

      expect(await screen.findByTestId("general-section")).toBeInTheDocument();
      expect(screen.getByTestId("general-dock-mode")).toHaveValue("menu-bar-only");

      act(() => {
        settingsListener?.(updated);
      });

      expect(screen.getByTestId("general-dock-mode")).toHaveValue("always");
      expect(document.documentElement.dataset.theme).toBe("light");
    } finally {
      restore();
    }
  });

  it("synchronizes document theme and emits general settings updates", async () => {
    const darkSettings = structuredClone(DEFAULT_APP_SETTINGS);
    darkSettings.general.theme = "dark";
    const nextSettings = structuredClone(darkSettings);
    nextSettings.general.theme = "light";

    const updateSettingsMock = vi.fn().mockResolvedValue(nextSettings);
    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(darkSettings),
      updateSettings: updateSettingsMock,
    });

    try {
      render(<AppShell />);
      await screen.findByTestId("general-section");
      expect(document.documentElement.dataset.theme).toBe("dark");

      await act(async () => {
        fireEvent.change(screen.getByTestId("general-theme-select"), {
          target: { value: "light" },
        });
      });
      expect(updateSettingsMock).toHaveBeenCalledWith({ general: { theme: "light" } });

      await act(async () => {
        fireEvent.change(screen.getByTestId("general-dock-mode"), {
          target: { value: "show-when-open" },
        });
      });
      expect(updateSettingsMock).toHaveBeenCalledWith({
        general: { dockMode: "show-when-open" },
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId("general-start-minimized"));
      });
      expect(updateSettingsMock).toHaveBeenCalledWith({
        general: { startMinimizedToTray: true },
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId("general-show-overlay"));
      });
      expect(updateSettingsMock).toHaveBeenCalledWith({
        general: { showOverlay: false },
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId("general-launch-login"));
      });
      expect(updateSettingsMock).toHaveBeenCalledWith({
        general: { launchAtLogin: true },
      });
    } finally {
      restore();
    }
  });

  it("ignores stale updateSettings responses when a newer toggle or onSettingsChanged arrives", async () => {
    const initial = structuredClone(DEFAULT_APP_SETTINGS);
    initial.general.showOverlay = true;
    initial.general.launchAtLogin = false;

    const staleFirstResponse = structuredClone(initial);
    staleFirstResponse.general.launchAtLogin = true;
    staleFirstResponse.general.showOverlay = true;

    const secondResponse = structuredClone(initial);
    secondResponse.general.launchAtLogin = true;
    secondResponse.general.showOverlay = false;

    const pushedUpdate = structuredClone(secondResponse);
    pushedUpdate.general.theme = "dark";

    let resolveFirst: ((value: AppSettings) => void) | undefined;
    let resolveSecond: ((value: AppSettings) => void) | undefined;
    let settingsListener: ((next: AppSettings) => void) | null = null;

    const updateSettingsMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<AppSettings>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<AppSettings>((resolve) => {
            resolveSecond = resolve;
          }),
      );

    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(initial),
      updateSettings: updateSettingsMock,
      onSettingsChanged: vi.fn().mockImplementation((listener) => {
        settingsListener = listener;
        return () => {};
      }),
    });

    try {
      render(<AppShell />);
      await screen.findByTestId("general-section");

      fireEvent.click(screen.getByTestId("general-launch-login"));
      fireEvent.click(screen.getByTestId("general-show-overlay"));

      await act(async () => {
        resolveSecond?.(secondResponse);
      });
      expect(screen.getByTestId("general-show-overlay")).not.toBeChecked();

      await act(async () => {
        resolveFirst?.(staleFirstResponse);
      });
      expect(screen.getByTestId("general-show-overlay")).not.toBeChecked();

      act(() => {
        settingsListener?.(pushedUpdate);
      });
      expect(screen.getByTestId("general-theme-select")).toHaveValue("dark");
      expect(screen.getByTestId("general-show-overlay")).not.toBeChecked();
    } finally {
      restore();
    }
  });

  it("ignores stale updateSettings response after an onSettingsChanged push and handles rejections", async () => {
    const initial = structuredClone(DEFAULT_APP_SETTINGS);
    initial.general.showOverlay = true;
    initial.general.launchAtLogin = false;

    const staleResponse = structuredClone(initial);
    staleResponse.general.launchAtLogin = true;
    staleResponse.general.showOverlay = true;

    const pushedUpdate = structuredClone(initial);
    pushedUpdate.general.launchAtLogin = true;
    pushedUpdate.general.showOverlay = false;

    let resolveFirst: ((value: AppSettings) => void) | undefined;
    let settingsListener: ((next: AppSettings) => void) | null = null;

    const updateSettingsMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<AppSettings>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockRejectedValueOnce(new Error("IPC failed"));

    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(initial),
      updateSettings: updateSettingsMock,
      onSettingsChanged: vi.fn().mockImplementation((listener) => {
        settingsListener = listener;
        return () => {};
      }),
    });

    try {
      render(<AppShell />);
      await screen.findByTestId("general-section");

      fireEvent.click(screen.getByTestId("general-launch-login"));

      act(() => {
        settingsListener?.(pushedUpdate);
      });
      expect(screen.getByTestId("general-show-overlay")).not.toBeChecked();

      await act(async () => {
        resolveFirst?.(staleResponse);
      });
      expect(screen.getByTestId("general-show-overlay")).not.toBeChecked();

      await act(async () => {
        fireEvent.click(screen.getByTestId("general-show-overlay"));
      });
      expect(screen.getByTestId("general-show-overlay")).not.toBeChecked();
    } finally {
      restore();
    }
  });
});
