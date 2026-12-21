// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import {
  type AppRoute,
  type AppSettings,
  DEFAULT_APP_SETTINGS,
  type SettingsSection,
} from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/renderer/src/AppShell.js";
import { installBridgeMock, renderLibraryShell } from "./helpers/app-shell-fixtures.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("AppShell — settings theme", () => {
  let canvasContextSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    canvasContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  });

  afterEach(() => {
    canvasContextSpy.mockRestore();
  });

  it("cycles Appearance theme via bridge and respects onSettingsChanged ordering", async () => {
    const repository = createTestLibraryRepository();
    const initial = structuredClone(DEFAULT_APP_SETTINGS);
    const light = structuredClone(initial);
    light.general.theme = "light";
    const dark = structuredClone(initial);
    dark.general.theme = "dark";

    let settingsListener: ((next: AppSettings) => void) | null = null;
    const updateSettingsMock = vi.fn().mockResolvedValueOnce(light).mockResolvedValueOnce(dark);

    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(initial),
      updateSettings: updateSettingsMock,
      onSettingsChanged: vi.fn().mockImplementation((listener) => {
        settingsListener = listener;
        return () => {};
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      expect(document.documentElement.dataset.theme).toBe("system");

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Appearance/i }));
      });
      expect(updateSettingsMock).toHaveBeenNthCalledWith(1, { general: { theme: "light" } });
      expect(document.documentElement.dataset.theme).toBe("light");

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Appearance/i }));
      });
      expect(updateSettingsMock).toHaveBeenNthCalledWith(2, { general: { theme: "dark" } });
      expect(document.documentElement.dataset.theme).toBe("dark");

      act(() => {
        settingsListener?.(initial);
      });
      expect(document.documentElement.dataset.theme).toBe("system");
    } finally {
      restore();
    }
  });

  it("opens the Settings modal on Read-Aloud with deep-link focus and expands Provider & Voice on bridge.onSettingsFocus", async () => {
    const repository = createTestLibraryRepository();
    let focusListener: ((section: SettingsSection) => void) | null = null;
    const { restore } = installBridgeMock({
      onSettingsFocus: vi.fn().mockImplementation((listener) => {
        focusListener = listener;
        return () => {};
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();

      act(() => {
        focusListener?.("read-aloud");
      });
      const dialog = await screen.findByRole("dialog", { name: "Settings" });
      const readAloudNav = within(dialog).getByRole("button", { name: "Read-Aloud (TTS)" });
      expect(readAloudNav).toHaveFocus();
      expect(readAloudNav).toHaveAttribute("aria-current", "page");
      const section = screen.getByTestId("read-aloud-section");
      expect(section).toBeVisible();
      expect(within(section).getByRole("button", { name: "Provider & Voice" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(within(section).getByLabelText("Speech Engine")).toBeVisible();
      expect(
        within(section).queryByRole("button", { name: "Sleep timer" }),
      ).not.toBeInTheDocument();
      // The active route stays mounted behind the modal overlay.
      expect(screen.getByText("Lanterns at Dusk")).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("applies active custom App Theme overrides on the document root, updates live, and clears on preset switch", async () => {
    const repository = createTestLibraryRepository();
    const customSettings = structuredClone(DEFAULT_APP_SETTINGS);
    customSettings.appearance.appTheme = {
      activeCustomThemeId: "theme-app-1",
      customThemes: [
        {
          id: "theme-app-1",
          name: "Cozy Evening",
          baseMode: "standard",
          colors: {
            accent: "#123456",
            background: "#f0f0f0",
            cardSurface: "#ffffff",
            primaryText: "#101010",
            mutedText: "#555555",
            selection: "#eeeeee",
          },
        },
      ],
    };
    const presetSettings = structuredClone(DEFAULT_APP_SETTINGS);
    presetSettings.general.theme = "dark";

    let settingsListener: ((next: AppSettings) => void) | null = null;
    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(customSettings),
      onSettingsChanged: vi.fn((listener) => {
        settingsListener = listener;
        return () => {};
      }),
    });

    try {
      const { unmount } = renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
      });
      expect(document.documentElement.style.getPropertyValue("--tq-on-primary")).toBe("#ffffff");
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("#f0f0f0");
      expect(document.documentElement.style.getPropertyValue("--tq-surface-card")).toBe("#ffffff");
      expect(document.documentElement.style.getPropertyValue("--tq-glass-bg")).toBe(
        "rgba(255, 255, 255, 0.86)",
      );
      expect(document.documentElement.style.getPropertyValue("--tq-on-surface")).toBe("#101010");
      expect(document.documentElement.style.getPropertyValue("--tq-selection")).toBe("#eeeeee");

      await act(async () => {
        settingsListener?.(presetSettings);
      });
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("");
      expect(document.documentElement.style.getPropertyValue("--tq-selection")).toBe("");

      await act(async () => {
        settingsListener?.(customSettings);
      });
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
      unmount();
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("");
    } finally {
      restore();
    }
  });

  it("switches an active custom App Theme light/dark pair live when the OS appearance changes", async () => {
    const repository = createTestLibraryRepository();
    const originalMatchMedia = window.matchMedia;
    let prefersDark = false;
    const changeListeners = new Set<(event: MediaQueryListEvent) => void>();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: prefersDark,
        media: query,
        onchange: null,
        addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        addListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        dispatchEvent: () => true,
      })),
    });

    const pairSettings = structuredClone(DEFAULT_APP_SETTINGS);
    pairSettings.general.theme = "system";
    pairSettings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "app-day",
      darkCustomThemeId: "app-night",
      customThemes: [
        {
          id: "app-day",
          name: "Day",
          baseMode: "light",
          colors: { accent: "#123456" },
        },
        {
          id: "app-night",
          name: "Night",
          baseMode: "dark",
          colors: { accent: "#abcdef" },
        },
      ],
    };
    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(pairSettings),
    });

    try {
      const { unmount } = renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
      });
      const sidebar = screen.getByRole("complementary", { name: /library sidebar/i });
      const appearanceButton = within(sidebar).getByRole("button", { name: /Appearance/i });
      expect(within(appearanceButton).getByText("Custom")).toBeInTheDocument();

      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#abcdef");

      act(() => {
        prefersDark = false;
        for (const listener of changeListeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");

      unmount();
      expect(changeListeners.size).toBe(0);
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
      restore();
    }
  });

  it("switches default App Theme pair slots live with OS appearance and shows Custom on the sidebar", async () => {
    const repository = createTestLibraryRepository();
    const originalMatchMedia = window.matchMedia;
    let prefersDark = false;
    const changeListeners = new Set<(event: MediaQueryListEvent) => void>();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: prefersDark,
        media: query,
        onchange: null,
        addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        addListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        dispatchEvent: () => true,
      })),
    });

    const pairSettings = structuredClone(DEFAULT_APP_SETTINGS);
    pairSettings.general.theme = "system";
    pairSettings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: "app-night",
      customThemes: [
        {
          id: "app-day",
          name: "Day",
          baseMode: "light",
          colors: { accent: "#123456" },
        },
        {
          id: "app-night",
          name: "Night",
          baseMode: "dark",
          colors: { accent: "#abcdef" },
        },
      ],
    };
    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(pairSettings),
    });

    try {
      const { unmount } = renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("light");
      });
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
      const sidebar = screen.getByRole("complementary", { name: /library sidebar/i });
      const appearanceButton = within(sidebar).getByRole("button", { name: /Appearance/i });
      expect(within(appearanceButton).getByText("Custom")).toBeInTheDocument();

      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#abcdef");

      act(() => {
        prefersDark = false;
        for (const listener of changeListeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");

      unmount();
      expect(changeListeners.size).toBe(0);
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
      restore();
    }
  });

  it("shows Custom on the sidebar Appearance control and clears active custom App Theme while cycling presets", async () => {
    const repository = createTestLibraryRepository();
    const initial = structuredClone(DEFAULT_APP_SETTINGS);
    initial.general.theme = "system";
    initial.appearance.appTheme = {
      activeCustomThemeId: "theme-app-1",
      customThemes: [
        {
          id: "theme-app-1",
          name: "Cozy Evening",
          baseMode: "standard",
          colors: { accent: "#123456" },
        },
      ],
    };
    const updated = structuredClone(initial);
    updated.general.theme = "light";
    updated.appearance.appTheme.activeCustomThemeId = null;
    const updateSettingsMock = vi.fn().mockResolvedValue(updated);

    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(initial),
      updateSettings: updateSettingsMock,
      onSettingsChanged: vi.fn().mockReturnValue(() => {}),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      const sidebar = screen.getByRole("complementary", { name: /library sidebar/i });

      const expandedAppearance = within(sidebar).getByRole("button", { name: /Appearance/i });
      expect(within(expandedAppearance).getByText("Custom")).toBeInTheDocument();

      fireEvent.click(within(sidebar).getByRole("button", { name: /Collapse sidebar/i }));
      expect(
        within(sidebar).getByRole("button", { name: "Appearance (Custom)" }),
      ).toBeInTheDocument();
      fireEvent.click(within(sidebar).getByRole("button", { name: /Expand sidebar/i }));

      await act(async () => {
        fireEvent.click(within(sidebar).getByRole("button", { name: /Appearance/i }));
      });
      expect(updateSettingsMock).toHaveBeenCalledWith({
        general: { theme: "light" },
        appearance: {
          appTheme: {
            activeCustomThemeId: null,
            customThemes: initial.appearance.appTheme.customThemes,
          },
        },
      });
      expect(document.documentElement.dataset.theme).toBe("light");
      await vi.waitFor(() => {
        const updatedAppearance = within(sidebar).getByRole("button", { name: /Appearance/i });
        expect(within(updatedAppearance).getByText("Light")).toBeInTheDocument();
      });
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
    } finally {
      restore();
    }
  });

  it("propagates App Theme save and delete failures from the AppShell bridge and surfaces inline alerts with preserved state", async () => {
    const repository = createTestLibraryRepository();
    const initial = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = {
      id: "theme-app-1",
      name: "Cozy Evening",
      baseMode: "standard" as const,
      colors: { accent: "#123456" },
    };
    initial.appearance.appTheme = {
      activeCustomThemeId: theme.id,
      customThemes: [theme],
    };
    const updateSettingsMock = vi.fn().mockRejectedValue(new Error("IPC failed"));

    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(initial),
      updateSettings: updateSettingsMock,
      onSettingsChanged: vi.fn().mockReturnValue(() => {}),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
      await screen.findByTestId("general-section");
      const settingsDialog = screen.getByRole("dialog", { name: "Settings" });
      fireEvent.click(within(settingsDialog).getByRole("button", { name: "Appearance" }));
      const appDisclosure = screen.getByRole("button", { name: "App Appearance" });
      if (appDisclosure.getAttribute("aria-expanded") !== "true") {
        fireEvent.click(appDisclosure);
      }

      const brush = screen.getByRole("button", { name: "Edit App Theme" });
      fireEvent.click(brush);
      const dialog = screen.getByRole("dialog", { name: "Edit Theme" });
      const accentHex = within(dialog).getByLabelText("Accent hex color");
      expect(accentHex).toHaveValue("#123456");

      fireEvent.change(accentHex, { target: { value: "#3a7d44" } });
      expect(
        await within(dialog).findByText("Couldn’t save this theme. Try again."),
      ).toHaveAttribute("role", "alert");
      expect(updateSettingsMock).toHaveBeenCalledWith({
        appearance: {
          appTheme: {
            activeCustomThemeId: theme.id,
            customThemes: [{ ...theme, colors: { accent: "#3a7d44" } }],
          },
        },
      });

      fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
      fireEvent.click(brush);
      const reopened = screen.getByRole("dialog", { name: "Edit Theme" });
      expect(within(reopened).getByLabelText("Accent hex color")).toHaveValue("#123456");

      fireEvent.click(within(reopened).getByRole("button", { name: "Delete" }));
      const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" });
      await act(async () => {
        fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
      });
      expect(
        await within(confirmDialog).findByText("Couldn’t delete this theme. Try again."),
      ).toHaveAttribute("role", "alert");
      expect(
        screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" }),
      ).toBeInTheDocument();
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Cancel" }));
      expect(within(reopened).getByRole("button", { name: "Cozy Evening" })).toBeInTheDocument();
      expect(within(reopened).getByLabelText("Theme name")).toHaveValue("Cozy Evening");
    } finally {
      restore();
    }
  });

  it("opens Settings as a modal over the current route, keeps sidebar navigation working, closes with focus return, and routes bridge.onNavigate", async () => {
    const repository = createTestLibraryRepository();
    let navigateListener: ((route: AppRoute) => void) | null = null;
    const updated = structuredClone(DEFAULT_APP_SETTINGS);
    updated.general.dockMode = "always";
    const updateSettingsMock = vi.fn().mockResolvedValue(updated);

    const { restore } = installBridgeMock({
      updateSettings: updateSettingsMock,
      onNavigate: vi.fn().mockImplementation((listener) => {
        navigateListener = listener;
        return () => {};
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");

      const settingsButton = screen.getByRole("button", { name: /^Settings$/ });
      settingsButton.focus();
      fireEvent.click(settingsButton);

      const dialog = await screen.findByRole("dialog", { name: "Settings" });
      expect(dialog).toBeVisible();
      expect(await screen.findByTestId("general-section")).toBeInTheDocument();
      expect(screen.getByText("Lanterns at Dusk")).toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: /library/i })).toBeInTheDocument();
      expect(settingsButton).toHaveAttribute("aria-current", "page");

      await act(async () => {
        fireEvent.change(screen.getByTestId("general-dock-mode"), {
          target: { value: "always" },
        });
      });
      expect(updateSettingsMock).toHaveBeenCalledWith({ general: { dockMode: "always" } });

      fireEvent.click(within(dialog).getByRole("button", { name: "Close Settings" }));
      expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
      expect(settingsButton).toHaveFocus();
      expect(screen.getByText("Lanterns at Dusk")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /Voice Design/i }));
      expect(await screen.findByTestId("saved-voices-section")).toBeInTheDocument();
      expect(
        within(screen.getByRole("navigation", { name: "Library navigation" })).getByRole("button", {
          name: /Voice Design/i,
        }),
      ).toHaveAttribute("aria-current", "page");

      act(() => {
        navigateListener?.("voice-design");
      });
      expect(await screen.findByTestId("clone-from-audio-section")).toBeInTheDocument();

      act(() => {
        navigateListener?.("library");
      });
      expect(await screen.findByText("Lanterns at Dusk")).toBeInTheDocument();

      // bridge.onNavigate closes an open Settings modal when the main window navigates.
      fireEvent.click(settingsButton);
      await screen.findByRole("dialog", { name: "Settings" });
      act(() => {
        navigateListener?.("library");
      });
      expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });
});
