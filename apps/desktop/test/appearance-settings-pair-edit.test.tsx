// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";

import { describe, expect, it, vi } from "vitest";

import {
  createCustomTheme,
  openThemeModal,
  renderSettings,
} from "./helpers/appearance-settings-fixtures.js";

describe("appearance settings pair edit", () => {
  it("keeps the default App Theme pair unchanged and uses accurate copy when deleting an inactive theme", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const day = createCustomTheme("theme-app-day", "Day", { baseMode: "light" });
    const night = createCustomTheme("theme-app-night", "Night", { baseMode: "dark" });
    settings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: "default",
      customThemes: [day, night],
    };
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Day”?" });
    const copy =
      "This removes “Day” from your saved App Themes. Your current app theme stays the same.";
    expect(confirmDialog).toHaveTextContent(copy);
    expect(confirmDialog).toHaveAccessibleDescription(copy);
    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    });

    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: "default",
          darkCustomThemeId: "default",
          customThemes: [night],
        },
      },
    });
  });

  it("updates the pair preview live when OS appearance changes until a theme is manually selected", async () => {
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

    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "app-day",
      darkCustomThemeId: "app-night",
      customThemes: [
        {
          id: "app-day",
          name: "Day",
          baseMode: "light",
          colors: { background: "#fefefc", accent: "#123456" },
        },
        {
          id: "app-night",
          name: "Night",
          baseMode: "dark",
          colors: { background: "#101010", accent: "#abcdef" },
        },
      ],
    };

    try {
      renderSettings(settings);
      const dialog = openThemeModal();
      const preview = within(dialog).getByTestId("app-theme-preview");
      expect(preview).toHaveStyle({ backgroundColor: "#fefefc" });
      expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Day");

      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      expect(preview).toHaveStyle({ backgroundColor: "#101010" });
      expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Night");

      act(() => {
        prefersDark = false;
        for (const listener of changeListeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
      });
      expect(preview).toHaveStyle({ backgroundColor: "#fefefc" });

      fireEvent.click(within(dialog).getByRole("button", { name: "Night" }));
      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Night");
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });

  it("keeps in-progress edits and open delete confirmations pinned to the selected theme when OS appearance changes", async () => {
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
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "app-day",
      darkCustomThemeId: "app-night",
      customThemes: [
        {
          id: "app-day",
          name: "Day",
          baseMode: "light",
          colors: { background: "#fefefc", accent: "#123456" },
        },
        {
          id: "app-night",
          name: "Night",
          baseMode: "dark",
          colors: { background: "#101010", accent: "#abcdef" },
        },
      ],
    };

    try {
      renderSettings(structuredClone(settings));
      let dialog = openThemeModal();
      const accentHex = within(dialog).getByLabelText("Accent hex color");
      fireEvent.change(accentHex, { target: { value: "#12" } });
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        "Enter a 6-digit hex color like #3A7D44.",
      );

      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Day");
      expect(accentHex).toHaveValue("#12");
      expect(within(dialog).getByTestId("app-theme-preview")).toHaveStyle({
        backgroundColor: "#fefefc",
      });

      cleanup();
      prefersDark = false;
      renderSettings(structuredClone(settings));
      dialog = openThemeModal();
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
      const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Day”?" });

      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      expect(screen.getByRole("alertdialog", { name: "Delete “Day”?" })).toBe(confirmDialog);
      expect(confirmDialog).toHaveTextContent("Delete “Day”?");
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });

  it("creates a new App Theme into the matching pair slot when editing a light/dark pair", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const day = createCustomTheme("theme-app-day", "Day", { baseMode: "light" });
    const night = createCustomTheme("theme-app-night", "Night", { baseMode: "dark" });
    settings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: day.id,
      darkCustomThemeId: night.id,
      customThemes: [day, night],
    };
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "New Theme" }));
    const input = within(dialog).getByLabelText("New App Theme name");
    fireEvent.change(input, { target: { value: "Dawn" } });
    const creationForm = input.closest("form") as HTMLFormElement;
    fireEvent.click(within(creationForm).getByRole("radio", { name: "Dark" }));
    await act(async () => {
      fireEvent.click(within(creationForm).getByRole("button", { name: "Create" }));
    });

    const lastCall = onUpdateSettings.mock.calls.at(-1)?.[0];
    const nextLibrary = lastCall?.appearance?.appTheme;
    expect(nextLibrary).toMatchObject({
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: day.id,
      darkCustomThemeId: expect.stringMatching(/^theme-app-/),
      customThemes: [day, night, expect.objectContaining({ name: "Dawn", baseMode: "dark" })],
    });
    expect(nextLibrary.darkCustomThemeId).toBe(nextLibrary.customThemes[2].id);
    expect(within(dialog).getByTestId("app-theme-pair-summary")).toHaveTextContent(
      "Light: Day · Dark: Dawn",
    );
  });

  it("matches essential App Theme, theme, color, contrast, and preview search terms", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    renderSettings(settings);
    const search = screen.getByLabelText("Search settings");

    for (const query of [
      "App Theme",
      "theme",
      "color",
      "contrast",
      "preview",
      "palette",
      "swatch",
      "Default Light",
      "Default Dark",
    ]) {
      fireEvent.change(search, { target: { value: query } });
      expect(screen.getByTestId("appearance-section")).toBeVisible();
      expect(screen.getByLabelText("App Appearance")).toBeVisible();
      expect(screen.queryByTestId("general-section")).not.toBeInTheDocument();
    }

    fireEvent.change(search, { target: { value: "dictation" } });
    expect(screen.queryByTestId("appearance-section")).not.toBeInTheDocument();
    expect(screen.getByTestId("dictation-section")).toBeVisible();
  });
});
