// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";

import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";

import { describe, expect, it, vi } from "vitest";

import {
  createReaderTheme,
  expandReaderAppearance,
  openReaderThemeModal,
  renderSettingsWithFormatting,
} from "./helpers/reader-theme-settings-fixtures.js";

describe("reader theme settings pairs", () => {
  it("switches custom Reader Themes between a single theme and a light/dark pair while preserving both selections and Mode", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const day = createReaderTheme("theme-reader-day", "Day", {
      baseMode: "light",
      colors: { pageBackground: "#fefefc" },
    });
    const night = createReaderTheme("theme-reader-night", "Night", {
      baseMode: "dark",
      colors: { pageBackground: "#101112" },
    });
    settings.appearance.readerTheme = {
      activeCustomThemeId: day.id,
      customThemes: [day, night],
    };
    const { onUpdateSettings, libraryCall } = renderSettingsWithFormatting(settings);
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    expandReaderAppearance();

    const readerSubsection = screen.getByTestId("reader-appearance-subsection");
    const modeGroup = within(readerSubsection).getByRole("radiogroup", {
      name: "Custom Reader Theme Mode",
    });
    expect(within(modeGroup).getByRole("radio", { name: "Single Theme" })).toBeChecked();
    expect(within(readerSubsection).getByLabelText("Custom Theme")).toHaveValue(day.id);

    fireEvent.click(within(modeGroup).getByRole("radio", { name: "Light & Dark" }));
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: day.id,
          selectionMode: "pair",
          lightCustomThemeId: day.id,
          darkCustomThemeId: night.id,
          customThemes: [day, night],
        },
      },
    });
    const lightSelect = within(readerSubsection).getByLabelText("Light Theme");
    const darkSelect = within(readerSubsection).getByLabelText("Dark Theme");
    expect(lightSelect).toHaveValue(day.id);
    expect(darkSelect).toHaveValue(night.id);
    expect(
      Array.from(lightSelect.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["Paper", "Day", "Night"]);
    expect(
      Array.from(darkSelect.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["Obsidian", "Day", "Night"]);

    fireEvent.change(lightSelect, { target: { value: night.id } });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: day.id,
          selectionMode: "pair",
          lightCustomThemeId: night.id,
          darkCustomThemeId: night.id,
          customThemes: [day, night],
        },
      },
    });

    fireEvent.change(within(readerSubsection).getByLabelText("Mode"), {
      target: { value: "dark" },
    });
    expect(libraryCall).toHaveBeenCalledWith({
      method: "updateReaderFormatting",
      patch: { surfaceTheme: "obsidian", matchSystemTheme: false },
    });
    expect(lightSelect).toHaveValue(night.id);
    expect(darkSelect).toHaveValue(night.id);
    expect(onUpdateSettings).toHaveBeenCalledTimes(2);
  });

  it("supports default Light and Dark slot options in the Reader Theme pair and persists default selections", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const day = createReaderTheme("theme-reader-day", "Day", {
      baseMode: "light",
      colors: { pageBackground: "#fefefc" },
    });
    const night = createReaderTheme("theme-reader-night", "Night", {
      baseMode: "dark",
      colors: { pageBackground: "#101112" },
    });
    settings.appearance.readerTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: day.id,
      darkCustomThemeId: night.id,
      customThemes: [day, night],
    };
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    await act(async () => {
      await Promise.resolve();
    });
    expandReaderAppearance();
    const readerSubsection = screen.getByTestId("reader-appearance-subsection");
    const lightSelect = within(readerSubsection).getByLabelText("Light Theme");
    const darkSelect = within(readerSubsection).getByLabelText("Dark Theme");
    expect(
      Array.from(lightSelect.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["Paper", "Day", "Night"]);
    expect(
      Array.from(darkSelect.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["Obsidian", "Day", "Night"]);

    await act(async () => {
      fireEvent.change(lightSelect, { target: { value: "default" } });
    });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: "default",
          darkCustomThemeId: night.id,
          customThemes: [day, night],
        },
      },
    });
    expect(lightSelect).toHaveValue("default");
    expect(within(readerSubsection).getByLabelText("Mode")).toHaveValue("system");

    await act(async () => {
      fireEvent.change(darkSelect, { target: { value: "default" } });
    });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: "default",
          darkCustomThemeId: "default",
          customThemes: [day, night],
        },
      },
    });
    expect(darkSelect).toHaveValue("default");
    expect(
      within(
        within(readerSubsection).getByRole("radiogroup", { name: "Custom Reader Theme Mode" }),
      ).getByRole("radio", { name: "Light & Dark" }),
    ).toBeChecked();

    await act(async () => {
      fireEvent.change(within(readerSubsection).getByLabelText("Mode"), {
        target: { value: "dark" },
      });
    });
    expect(lightSelect).toHaveValue("default");
    expect(darkSelect).toHaveValue("default");
  });

  it("keeps the Reader Theme slot editor visible for default-only pairs", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.appearance.readerTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: "default",
      customThemes: [],
    };
    renderSettingsWithFormatting(settings);
    await act(async () => {
      await Promise.resolve();
    });
    expandReaderAppearance();
    const readerSubsection = screen.getByTestId("reader-appearance-subsection");

    expect(within(readerSubsection).getByLabelText("Mode")).toHaveValue("system");
    expect(within(readerSubsection).getByLabelText("Light Theme")).toHaveValue("default");
    expect(within(readerSubsection).getByLabelText("Dark Theme")).toHaveValue("default");
    expect(
      Array.from(
        within(readerSubsection).getByLabelText("Dark Theme").querySelectorAll("option"),
      ).map((option) => option.textContent),
    ).toEqual(["Obsidian"]);
  });

  it("shows pair summary, preserves pair metadata on Reader Theme edits, deletes active pair themes, and creates into the matching slot", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const day = createReaderTheme("theme-reader-day", "Day", {
      baseMode: "light",
      colors: { pageBackground: "#fefefc", pageText: "#111111" },
    });
    const night = createReaderTheme("theme-reader-night", "Night", {
      baseMode: "dark",
      colors: { pageBackground: "#101112", pageText: "#eeeeee" },
    });
    settings.appearance.readerTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: day.id,
      darkCustomThemeId: night.id,
      customThemes: [day, night],
    };
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    expect(within(dialog).getByTestId("reader-theme-pair-summary")).toHaveTextContent(
      "Light: Day · Dark: Night",
    );
    expect(within(dialog).getByRole("button", { name: "Day" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(dialog).getByRole("button", { name: "Night" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Night" }));
    });
    fireEvent.change(within(dialog).getByLabelText("Page text hex color"), {
      target: { value: "#abcdef" },
    });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: day.id,
          darkCustomThemeId: night.id,
          customThemes: [day, { ...night, colors: { ...night.colors, pageText: "#abcdef" } }],
        },
      },
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Night”?" });
    expect(confirmDialog).toHaveTextContent(
      "This removes “Night” from your saved Reader Themes and resets the Dark Theme slot to Obsidian.",
    );
    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: day.id,
          darkCustomThemeId: "default",
          customThemes: [day],
        },
      },
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "New Theme" }));
    const input = within(dialog).getByLabelText("New Reader Theme name");
    fireEvent.change(input, { target: { value: "Moon" } });
    const creationForm = input.closest("form") as HTMLFormElement;
    fireEvent.click(within(creationForm).getByRole("radio", { name: "Dark" }));
    await act(async () => {
      fireEvent.click(within(creationForm).getByRole("button", { name: "Create" }));
    });
    const lastLibrary = onUpdateSettings.mock.calls.at(-1)?.[0]?.appearance?.readerTheme;
    expect(lastLibrary).toMatchObject({
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: day.id,
      darkCustomThemeId: expect.stringMatching(/^theme-reader-/),
      customThemes: [day, expect.objectContaining({ name: "Moon", baseMode: "dark" })],
    });
    expect(lastLibrary.darkCustomThemeId).toBe(lastLibrary.customThemes[1].id);
    expect(within(dialog).getByTestId("reader-theme-pair-summary")).toHaveTextContent(
      "Light: Day · Dark: Moon",
    );
  });

  it("summarizes default Reader Theme pair slots and preserves defaults while editing and creating themes", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const night = createReaderTheme("theme-reader-night", "Night", {
      baseMode: "dark",
      colors: { pageBackground: "#101112", pageText: "#eeeeee" },
    });
    settings.appearance.readerTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: night.id,
      customThemes: [night],
    };
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    expect(within(dialog).getByTestId("reader-theme-pair-summary")).toHaveTextContent(
      "Light: Paper · Dark: Night",
    );
    expect(within(dialog).getByRole("button", { name: "Night" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.change(within(dialog).getByLabelText("Page text hex color"), {
      target: { value: "#abcdef" },
    });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: "default",
          darkCustomThemeId: night.id,
          customThemes: [{ ...night, colors: { ...night.colors, pageText: "#abcdef" } }],
        },
      },
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "New Theme" }));
    const input = within(dialog).getByLabelText("New Reader Theme name");
    fireEvent.change(input, { target: { value: "Dawn" } });
    const creationForm = input.closest("form") as HTMLFormElement;
    fireEvent.click(within(creationForm).getByRole("radio", { name: "Dark" }));
    await act(async () => {
      fireEvent.click(within(creationForm).getByRole("button", { name: "Create" }));
    });
    const lastLibrary = onUpdateSettings.mock.calls.at(-1)?.[0]?.appearance?.readerTheme;
    expect(lastLibrary).toMatchObject({
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: expect.stringMatching(/^theme-reader-/),
      customThemes: [
        expect.objectContaining({ id: night.id, name: "Night", baseMode: "dark" }),
        expect.objectContaining({ name: "Dawn", baseMode: "dark" }),
      ],
    });
    expect(lastLibrary.darkCustomThemeId).toBe(lastLibrary.customThemes[1].id);
    expect(within(dialog).getByTestId("reader-theme-pair-summary")).toHaveTextContent(
      "Light: Paper · Dark: Dawn",
    );
  });

  it("falls back to default pair slots when deleting the selected Reader Theme next to a default slot", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const night = createReaderTheme("theme-reader-night", "Night", {
      baseMode: "dark",
      colors: { pageBackground: "#101112", pageText: "#eeeeee" },
    });
    settings.appearance.readerTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: night.id,
      customThemes: [night],
    };
    const { onUpdateSettings, libraryCall } = renderSettingsWithFormatting(settings);
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Night”?" });
    const copy =
      "This removes “Night” from your saved Reader Themes and resets the Dark Theme slot to Obsidian.";
    expect(confirmDialog).toHaveTextContent(copy);
    expect(confirmDialog).toHaveAccessibleDescription(copy);
    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    });

    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: "default",
          darkCustomThemeId: "default",
          customThemes: [],
        },
      },
    });
    expect(
      libraryCall.mock.calls.filter(([request]) => request.method === "updateReaderFormatting"),
    ).toHaveLength(0);
    expect(screen.getByLabelText("Mode")).toHaveValue("system");
    expect(screen.getByLabelText("Light Theme")).toHaveValue("default");
    expect(screen.getByLabelText("Dark Theme")).toHaveValue("default");
    expect(within(dialog).getByText("No custom Reader Themes yet.")).toBeInTheDocument();
  });

  it("shows Paper and Obsidian labels in the Reader Theme pair summary for null or dangling slot IDs", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const day = createReaderTheme("theme-reader-day", "Day", { baseMode: "light" });
    settings.appearance.readerTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: null,
      darkCustomThemeId: "missing-dark",
      customThemes: [day],
    };
    renderSettingsWithFormatting(settings);
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    expect(within(dialog).getByTestId("reader-theme-pair-summary")).toHaveTextContent(
      "Light: Paper · Dark: Obsidian",
    );
  });

  it("resets both slots when deleting a Reader Theme that fills Light and Dark", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const day = createReaderTheme("theme-reader-day", "Day", { baseMode: "light" });
    const night = createReaderTheme("theme-reader-night", "Night", { baseMode: "dark" });
    settings.appearance.readerTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: day.id,
      darkCustomThemeId: day.id,
      customThemes: [day, night],
    };
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Day”?" });
    const copy =
      "This removes “Day” from your saved Reader Themes and resets the Light Theme and Dark Theme slots to Paper and Obsidian.";
    expect(confirmDialog).toHaveTextContent(copy);
    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: "default",
          darkCustomThemeId: "default",
          customThemes: [night],
        },
      },
    });
  });

  it("keeps the default Reader Theme pair unchanged and uses accurate copy when deleting an inactive theme", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const day = createReaderTheme("theme-reader-day", "Day", { baseMode: "light" });
    const night = createReaderTheme("theme-reader-night", "Night", { baseMode: "dark" });
    settings.appearance.readerTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: "default",
      customThemes: [day, night],
    };
    const { onUpdateSettings, libraryCall } = renderSettingsWithFormatting(settings);
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Day”?" });
    const copy =
      "This removes “Day” from your saved Reader Themes. Your current Reader Theme stays the same.";
    expect(confirmDialog).toHaveTextContent(copy);
    expect(confirmDialog).toHaveAccessibleDescription(copy);
    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    });

    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: "default",
          darkCustomThemeId: "default",
          customThemes: [night],
        },
      },
    });
    expect(
      libraryCall.mock.calls.filter(([request]) => request.method === "updateReaderFormatting"),
    ).toHaveLength(0);
  });

  it("keeps in-progress name drafts and open delete confirmations pinned to the selected theme when OS appearance changes", async () => {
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
    settings.appearance.readerTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "reader-day",
      darkCustomThemeId: "reader-night",
      customThemes: [
        {
          id: "reader-day",
          name: "Day",
          baseMode: "light",
          colors: { pageBackground: "#fefefc", pageText: "#111111" },
        },
        {
          id: "reader-night",
          name: "Night",
          baseMode: "dark",
          colors: { pageBackground: "#101112", pageText: "#eeeeee" },
        },
      ],
    };

    try {
      renderSettingsWithFormatting(structuredClone(settings));
      await act(async () => {
        await Promise.resolve();
      });
      let dialog = openReaderThemeModal();
      const nameInput = within(dialog).getByLabelText("Theme name");
      fireEvent.change(nameInput, { target: { value: "Day Draft" } });

      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Day Draft");
      expect(within(dialog).getByTestId("reader-theme-preview")).toHaveStyle({
        backgroundColor: "#fefefc",
      });

      cleanup();
      prefersDark = false;
      renderSettingsWithFormatting(structuredClone(settings));
      await act(async () => {
        await Promise.resolve();
      });
      dialog = openReaderThemeModal();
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

  it("matches essential E-Reader Appearance, Reader Theme, preset, role, contrast, and preview search terms", () => {
    renderSettingsWithFormatting(structuredClone(DEFAULT_APP_SETTINGS));
    const search = screen.getByLabelText("Search settings");

    for (const query of [
      "E-Reader Appearance",
      "Reader Theme",
      "Reader Themes",
      "preset",
      "role",
      "contrast",
      "preview",
      "page background",
      "muted text",
      "text selection",
      "System",
      "Paper",
      "Warm",
      "Obsidian",
      "Default Light",
      "Default Dark",
      "Dim images in Dark mode",
      "dim images",
      "EPUB images",
      "image dimming",
    ]) {
      fireEvent.change(search, { target: { value: query } });
      expect(screen.getByTestId("appearance-section")).toBeVisible();
      expect(screen.getByLabelText("Mode")).toBeVisible();
      expect(screen.getByRole("slider", { name: "Dim images in Dark mode" })).toBeVisible();
      expect(screen.getByRole("button", { name: "E-Reader Appearance" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(screen.queryByTestId("dictation-section")).not.toBeInTheDocument();
    }

    fireEvent.change(search, { target: { value: "E-Reader Appearance" } });
    expect(screen.queryByTestId("app-appearance-row")).not.toBeInTheDocument();
    expect(screen.getByTestId("reader-appearance-subsection")).toBeVisible();

    fireEvent.change(search, { target: { value: "dictation" } });
    expect(screen.queryByTestId("appearance-section")).not.toBeInTheDocument();
    expect(screen.getByTestId("dictation-section")).toBeVisible();
  });

  it("validates new Reader Theme names for empty, length, and case-insensitive uniqueness and makes Cancel a no-op", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.appearance.readerTheme.customThemes = [
      createReaderTheme("theme-reader-1", "Cozy Evening"),
    ];
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    const dialog = openReaderThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "New Theme" }));
    const input = within(dialog).getByLabelText("New Reader Theme name");
    const createButton = within(dialog).getByRole("button", { name: "Create" });

    fireEvent.click(createButton);
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a theme name.");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveFocus();

    fireEvent.change(input, { target: { value: "x".repeat(41) } });
    fireEvent.click(createButton);
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Theme names can be up to 40 characters.",
    );

    fireEvent.change(input, { target: { value: "  cozy evening  " } });
    fireEvent.click(createButton);
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "That name is already used by another Reader Theme.",
    );
    expect(onUpdateSettings).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "Draft Theme" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(within(dialog).queryByLabelText("New Reader Theme name")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "New Theme" })).toHaveFocus();
    expect(onUpdateSettings).not.toHaveBeenCalled();
  });
});
