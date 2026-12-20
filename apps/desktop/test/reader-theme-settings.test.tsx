// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { tokens } from "@tranquility/design-system";
import {
  type AppSettings,
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
  DEFAULT_READER_FORMATTING,
  type LibraryRpcRequest,
  type PartialAppSettings,
  type PartialReaderFormatting,
  type ReaderFormatting,
  ReaderFormattingSchema,
  type TranquilityBridge,
  contrastRatio,
} from "@tranquility/shared";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/renderer/src/views/SettingsView.js";

function applySettingsPatch(current: AppSettings, patch: PartialAppSettings): AppSettings {
  return AppSettingsSchema.parse({
    general: { ...current.general, ...(patch.general ?? {}) },
    stt: { ...current.stt, ...(patch.stt ?? {}) },
    tts: { ...current.tts, ...(patch.tts ?? {}) },
    appearance: { ...current.appearance, ...(patch.appearance ?? {}) },
  });
}

function createReaderFormattingBridge(initialFormatting?: Partial<ReaderFormatting>) {
  let formatting: ReaderFormatting = ReaderFormattingSchema.parse({
    ...DEFAULT_READER_FORMATTING,
    ...(initialFormatting ?? {}),
  });
  const libraryCall = vi.fn(async (request: LibraryRpcRequest) => {
    if (request.method === "getReaderFormatting") {
      return structuredClone(formatting);
    }
    if (request.method === "updateReaderFormatting") {
      formatting = ReaderFormattingSchema.parse({ ...formatting, ...request.patch });
      return structuredClone(formatting);
    }
    return null;
  });
  const bridge = {
    libraryCall,
    onLibraryChanged: vi.fn(() => () => {}),
  } as unknown as TranquilityBridge;
  return {
    bridge,
    libraryCall,
    getFormatting: () => formatting,
    setFormatting: (patch: PartialReaderFormatting) => {
      formatting = ReaderFormattingSchema.parse({ ...formatting, ...patch });
    },
  };
}

function renderSettings(
  initial: AppSettings,
  options?: {
    rejectUpdates?: boolean;
    bridge?: TranquilityBridge;
    rejectFormatting?: boolean;
  },
) {
  const onUpdateSettings = vi.fn();
  function Harness() {
    const [settings, setSettings] = useState(() => structuredClone(initial));
    return (
      <SettingsView
        bridge={options?.bridge}
        settings={settings}
        onUpdateSettings={async (patch) => {
          onUpdateSettings(patch);
          if (options?.rejectUpdates) {
            throw new Error("Settings update failed");
          }
          setSettings((prev) => applySettingsPatch(prev, patch));
        }}
      />
    );
  }
  render(<Harness />);
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", {
      name: "Appearance",
    }),
  );
  const appDisclosure = screen.getByRole("button", { name: "App Appearance" });
  if (appDisclosure.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(appDisclosure);
  }
  return { onUpdateSettings };
}

function renderSettingsWithFormatting(
  initial: AppSettings,
  formattingOptions?: {
    initialFormatting?: Partial<ReaderFormatting>;
    rejectGetFormatting?: boolean;
    rejectUpdates?: boolean;
  },
) {
  const formattingBridge = createReaderFormattingBridge(formattingOptions?.initialFormatting);
  if (formattingOptions?.rejectGetFormatting) {
    formattingBridge.libraryCall.mockImplementation(async (request: LibraryRpcRequest) => {
      if (request.method === "getReaderFormatting") {
        throw new Error("Formatting unavailable");
      }
      if (request.method === "updateReaderFormatting") {
        return structuredClone(DEFAULT_READER_FORMATTING);
      }
      return null;
    });
  }
  const rendered = renderSettings(initial, {
    bridge: formattingBridge.bridge,
    rejectUpdates: formattingOptions?.rejectUpdates,
  });
  return { ...rendered, ...formattingBridge };
}

function expandReaderAppearance() {
  const disclosure = screen.getByRole("button", { name: "E-Reader Appearance" });
  if (disclosure.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(disclosure);
  }
}

function openReaderThemeModal() {
  expandReaderAppearance();
  const brush = screen.getByRole("button", { name: "Manage E-Reader Themes" });
  fireEvent.click(brush);
  return screen.getByRole("dialog", { name: "E-Reader Themes" });
}

function createReaderTheme(
  id: string,
  name: string,
  overrides?: Partial<{
    baseMode: "standard" | "light" | "dark";
    colors: Record<string, string>;
  }>,
) {
  return {
    id,
    name,
    baseMode: overrides?.baseMode ?? ("standard" as const),
    colors: overrides?.colors ?? {},
  };
}

describe("Settings Appearance E-Reader row and Reader Themes modal", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders the Stitch E-Reader Appearance expandable subsection after App Appearance with disclosure, helper copy, and Mode row", async () => {
    const { libraryCall } = renderSettingsWithFormatting(structuredClone(DEFAULT_APP_SETTINGS));
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });

    const appearanceSection = screen.getByTestId("appearance-section");
    expect(screen.getAllByTestId("appearance-section")).toHaveLength(1);
    const appRow = within(appearanceSection).getByTestId("app-appearance-row");
    const readerSubsection = within(appearanceSection).getByTestId("reader-appearance-subsection");
    expect(appRow.compareDocumentPosition(readerSubsection)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(readerSubsection).getByTestId("reader-appearance-disclosure")).toHaveTextContent(
      "E-Reader Appearance",
    );
    const disclosure = within(readerSubsection).getByRole("button", {
      name: "E-Reader Appearance",
    });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(disclosure).toHaveAttribute("aria-controls", "reader-appearance-panel");
    expect(
      within(readerSubsection).getByText(
        "Set the reading canvas theme, custom presets, and page contrast.",
      ),
    ).toBeVisible();
    expect(
      within(readerSubsection).getByRole("button", { name: "About E-Reader Appearance" }),
    ).toBeInTheDocument();
    expect(within(readerSubsection).queryByLabelText("Mode")).not.toBeInTheDocument();
    expect(
      within(readerSubsection).queryByRole("button", { name: "Manage E-Reader Themes" }),
    ).not.toBeInTheDocument();

    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    const modeRow = within(readerSubsection).getByTestId("reader-appearance-row");
    const select = within(modeRow).getByLabelText("Mode");
    expect(select.tagName).toBe("SELECT");
    expect(select).toHaveClass("w-36");
    expect(
      Array.from(select.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["Light", "Dark", "System", "Custom"]);
    expect(select).toHaveValue("light");

    const brush = within(modeRow).getByRole("button", { name: "Manage E-Reader Themes" });
    expect(brush).toHaveAttribute("title", "Manage E-Reader Themes");
    expect(brush).toHaveAttribute("type", "button");
    expect(within(readerSubsection).queryByLabelText("Custom Theme")).not.toBeInTheDocument();
  });

  it("shows the conditional Custom Theme selector and edit action for an active custom Reader Theme", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const first = createReaderTheme("theme-reader-1", "Cozy Evening");
    const second = createReaderTheme("theme-reader-2", "Warm Sepia", { baseMode: "light" });
    settings.appearance.readerTheme = {
      activeCustomThemeId: first.id,
      customThemes: [first, second],
    };
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    expandReaderAppearance();

    expect(screen.getByLabelText("Mode")).toHaveValue("custom");
    const customThemeSelect = screen.getByLabelText("Custom Theme");
    expect(customThemeSelect.tagName).toBe("SELECT");
    expect(customThemeSelect).toHaveClass("w-44");
    expect(
      Array.from(customThemeSelect.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["Cozy Evening", "Warm Sepia"]);
    expect(customThemeSelect).toHaveValue(first.id);

    const editButton = screen.getByRole("button", { name: "Edit selected reader theme" });
    expect(editButton).toHaveAttribute("title", "Edit selected reader theme");

    fireEvent.change(customThemeSelect, { target: { value: second.id } });
    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        readerTheme: { activeCustomThemeId: second.id, customThemes: [first, second] },
      },
    });
    expect(customThemeSelect).toHaveValue(second.id);

    fireEvent.click(editButton);
    expect(screen.getByRole("dialog", { name: "E-Reader Themes" })).toBeInTheDocument();
  });

  it("maps built-in E-Reader select values to Reader Formatting presets and clears the active custom Reader Theme", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: { pageBackground: "#f6efe0", pageText: "#2a2620" },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { onUpdateSettings, libraryCall } = renderSettingsWithFormatting(settings);
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    expandReaderAppearance();
    expect(screen.getByLabelText("Mode")).toHaveValue("custom");

    fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "light" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        readerTheme: { activeCustomThemeId: null, customThemes: [theme] },
      },
    });
    expect(libraryCall).toHaveBeenCalledWith({
      method: "updateReaderFormatting",
      patch: { surfaceTheme: "paper", matchSystemTheme: false },
    });
    expect(screen.getByLabelText("Mode")).toHaveValue("light");

    fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "dark" } });
    expect(libraryCall).toHaveBeenCalledWith({
      method: "updateReaderFormatting",
      patch: { surfaceTheme: "obsidian", matchSystemTheme: false },
    });
    expect(screen.getByLabelText("Mode")).toHaveValue("dark");

    fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "system" } });
    expect(libraryCall).toHaveBeenCalledWith({
      method: "updateReaderFormatting",
      patch: { matchSystemTheme: true },
    });
    expect(screen.getByLabelText("Mode")).toHaveValue("system");
  });

  it("selecting Custom activates a saved custom Reader Theme or opens the creation flow when none exists", async () => {
    const withCustom = structuredClone(DEFAULT_APP_SETTINGS);
    const first = createReaderTheme("theme-reader-1", "Cozy Evening");
    const second = createReaderTheme("theme-reader-2", "Warm Sepia", { baseMode: "light" });
    withCustom.appearance.readerTheme = {
      activeCustomThemeId: null,
      customThemes: [first, second],
    };
    const firstRender = renderSettingsWithFormatting(withCustom);
    expandReaderAppearance();
    fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "custom" } });
    expect(firstRender.onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        readerTheme: { activeCustomThemeId: first.id, customThemes: [first, second] },
      },
    });
    expect(screen.getByLabelText("Mode")).toHaveValue("custom");
    expect(screen.queryByRole("dialog", { name: "E-Reader Themes" })).not.toBeInTheDocument();
    cleanup();

    const { onUpdateSettings } = renderSettingsWithFormatting(
      structuredClone(DEFAULT_APP_SETTINGS),
    );
    expandReaderAppearance();
    fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "custom" } });
    const dialog = screen.getByRole("dialog", { name: "E-Reader Themes" });
    const createInput = within(dialog).getByPlaceholderText("Theme name");
    expect(createInput).toHaveFocus();
    expect(createInput).toHaveAttribute("aria-label", "New Reader Theme name");
    expect(onUpdateSettings).not.toHaveBeenCalled();
  });

  it("opens the E-Reader Themes modal from the brush button, shows the empty state, and returns focus on Done", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    renderSettingsWithFormatting(settings);
    expandReaderAppearance();

    const brush = screen.getByRole("button", { name: "Manage E-Reader Themes" });
    fireEvent.click(brush);
    const dialog = screen.getByRole("dialog", { name: "E-Reader Themes" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveClass("max-w-lg");
    expect(within(dialog).getByText("E-Reader Themes")).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Close E-Reader Themes" }),
    ).toBeInTheDocument();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(within(dialog).getByText("No custom Reader Themes yet.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Reset" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Delete" })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "E-Reader Themes" })).not.toBeInTheDocument();
    expect(brush).toHaveFocus();
  });

  it("switches custom Reader Themes between a single theme and a light/dark pair and clears pair selections on presets", async () => {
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
          activeCustomThemeId: null,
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
    ).toEqual(["Default Light", "Day", "Night"]);
    expect(
      Array.from(darkSelect.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["Default Dark", "Day", "Night"]);

    fireEvent.change(lightSelect, { target: { value: night.id } });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: null,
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
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: null,
          darkCustomThemeId: null,
          customThemes: [day, night],
        },
      },
    });
    expect(libraryCall).toHaveBeenCalledWith({
      method: "updateReaderFormatting",
      patch: { surfaceTheme: "obsidian", matchSystemTheme: false },
    });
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
    ).toEqual(["Default Light", "Day", "Night"]);
    expect(
      Array.from(darkSelect.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["Default Dark", "Day", "Night"]);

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
    expect(within(readerSubsection).getByLabelText("Mode")).toHaveValue("custom");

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
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: null,
          darkCustomThemeId: null,
          customThemes: [day, night],
        },
      },
    });
  });

  it("keeps Custom E-Reader Appearance visible for default-only pairs", async () => {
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

    expect(within(readerSubsection).getByLabelText("Mode")).toHaveValue("custom");
    expect(within(readerSubsection).getByLabelText("Light Theme")).toHaveValue("default");
    expect(within(readerSubsection).getByLabelText("Dark Theme")).toHaveValue("default");
    expect(
      Array.from(
        within(readerSubsection).getByLabelText("Dark Theme").querySelectorAll("option"),
      ).map((option) => option.textContent),
    ).toEqual(["Default Dark"]);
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
      "This removes “Night” from your saved Reader Themes and switches the Reading Room back to the Paper Reader Theme.",
    );
    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: null,
          darkCustomThemeId: null,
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
      "Light: Default Light · Dark: Night",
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
      "Light: Default Light · Dark: Dawn",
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
      "This removes “Night” from your saved Reader Themes and switches the Light & Dark pair to Default Light and Default Dark.";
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
    expect(screen.getByLabelText("Mode")).toHaveValue("custom");
    expect(screen.getByLabelText("Light Theme")).toHaveValue("default");
    expect(screen.getByLabelText("Dark Theme")).toHaveValue("default");
    expect(within(dialog).getByText("No custom Reader Themes yet.")).toBeInTheDocument();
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
      "Match macOS",
      "Paper",
      "Warm",
      "Obsidian",
      "Default Light",
      "Default Dark",
    ]) {
      fireEvent.change(search, { target: { value: query } });
      expect(screen.getByTestId("appearance-section")).toBeVisible();
      expect(screen.getByLabelText("Mode")).toBeVisible();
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

  it("creates, activates, selects, and clears the new Reader Theme form with no auto-generated names", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    const dialog = openReaderThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "New Theme" }));
    const input = within(dialog).getByLabelText("New Reader Theme name");
    expect(input).toHaveValue("");
    expect(input).toHaveFocus();
    const baseGroup = within(dialog).getByRole("radiogroup", { name: "New Reader Theme base" });
    expect(within(baseGroup).getByRole("radio", { name: "Standard" })).toBeChecked();
    expect(within(baseGroup).getByRole("radio", { name: "Light" })).not.toBeChecked();
    expect(within(baseGroup).getByRole("radio", { name: "Dark" })).not.toBeChecked();

    fireEvent.change(input, { target: { value: "  Night Garden  " } });
    fireEvent.click(within(baseGroup).getByRole("radio", { name: "Dark" }));
    const creationForm = input.closest("form") as HTMLFormElement;
    await act(async () => {
      fireEvent.click(within(creationForm).getByRole("button", { name: "Create" }));
    });

    const createCall = onUpdateSettings.mock.calls.find(
      ([patch]) => patch?.appearance?.readerTheme?.customThemes?.length === 1,
    );
    expect(createCall).toBeTruthy();
    const nextLibrary = createCall?.[0].appearance?.readerTheme;
    expect(nextLibrary?.customThemes).toHaveLength(1);
    const created = nextLibrary?.customThemes[0];
    expect(created.id).toMatch(/^theme-reader-/);
    expect(created).toMatchObject({ name: "Night Garden", baseMode: "dark", colors: {} });
    expect(nextLibrary?.activeCustomThemeId).toBe(created.id);
    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: { readerTheme: nextLibrary },
    });

    expect(within(dialog).queryByLabelText("New Reader Theme name")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Night Garden" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Night Garden");
    expect(within(dialog).getByLabelText("Theme name")).toHaveFocus();
    expect(screen.getByLabelText("Mode")).toHaveValue("custom");
    expect(within(dialog).getByTestId("reader-theme-preview")).toHaveStyle({
      backgroundColor: tokens.dark.background,
    });
  });

  it("selects and activates saved custom Reader Theme pills with page-background color dots", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const first = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: { pageBackground: "#123456" },
    });
    const second = createReaderTheme("theme-reader-2", "Warm Sepia", {
      baseMode: "light",
      colors: { pageBackground: "#abcdef" },
    });
    settings.appearance.readerTheme = {
      activeCustomThemeId: first.id,
      customThemes: [first, second],
    };
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    const dialog = openReaderThemeModal();

    const firstPill = within(dialog).getByRole("button", { name: "Cozy Evening" });
    const secondPill = within(dialog).getByRole("button", { name: "Warm Sepia" });
    expect(firstPill).toHaveAttribute("aria-pressed", "true");
    expect(secondPill).toHaveAttribute("aria-pressed", "false");
    expect(firstPill.querySelector('span[aria-hidden="true"]')).toHaveStyle({
      backgroundColor: "#123456",
    });
    expect(secondPill.querySelector('span[aria-hidden="true"]')).toHaveStyle({
      backgroundColor: "#abcdef",
    });

    await act(async () => {
      fireEvent.click(secondPill);
    });

    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: second.id,
          customThemes: [first, second],
        },
      },
    });
    expect(secondPill).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Warm Sepia");
    expect(within(dialog).getByTestId("reader-theme-preview")).toHaveStyle({
      backgroundColor: "#abcdef",
    });
  });

  it("does not mark any Reader Theme pill pressed when no custom Reader Theme is active", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const first = createReaderTheme("theme-reader-1", "Cozy Evening");
    const second = createReaderTheme("theme-reader-2", "Warm Sepia", { baseMode: "light" });
    settings.appearance.readerTheme = {
      activeCustomThemeId: null,
      customThemes: [first, second],
    };
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    const dialog = openReaderThemeModal();

    const firstPill = within(dialog).getByRole("button", { name: "Cozy Evening" });
    const secondPill = within(dialog).getByRole("button", { name: "Warm Sepia" });
    expect(firstPill).toHaveAttribute("aria-pressed", "false");
    expect(secondPill).toHaveAttribute("aria-pressed", "false");
    expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Cozy Evening");

    await act(async () => {
      fireEvent.click(secondPill);
    });
    expect(secondPill).toHaveAttribute("aria-pressed", "true");
    expect(firstPill).toHaveAttribute("aria-pressed", "false");
    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: second.id,
          customThemes: [first, second],
        },
      },
    });
  });

  it("renders the decorative sample-page preview with active colors and current global Reader typography", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: {
        pageBackground: "#f6efe0",
        pageText: "#2a2620",
        mutedText: "#827a6e",
        selection: "#e2d9c5",
      },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { libraryCall } = renderSettingsWithFormatting(settings, {
      initialFormatting: {
        fontFamily: "commissioner",
        fontSizePx: 24,
        lineHeight: 2,
        alignment: "center",
      },
    });
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    const preview = within(dialog).getByTestId("reader-theme-preview");
    expect(preview).toHaveAttribute("aria-hidden", "true");
    expect(preview).toHaveStyle({ backgroundColor: "#f6efe0", color: "#2a2620" });
    expect(preview.style.fontFamily).toBe(tokens.fontFamily.sans);
    const heading = within(dialog).getByTestId("reader-preview-heading");
    expect(heading).toHaveTextContent("Chapter IV · Quiet Rooms");
    expect(heading.style.fontFamily).toBe(tokens.fontFamily.sans);
    expect(within(dialog).getByTestId("reader-preview-page")).toHaveTextContent("Page 142");
    expect(within(dialog).getByTestId("reader-preview-page")).toHaveStyle({ color: "#827a6e" });
    const paragraph = within(dialog).getByTestId("reader-preview-paragraph");
    expect(paragraph).toHaveTextContent("Inhabited space transcends geometrical space.");
    expect(paragraph.style.fontFamily).toBe(tokens.fontFamily.sans);
    expect(paragraph).toHaveStyle({
      fontFamily: tokens.fontFamily.sans,
      fontSize: "24px",
      lineHeight: "2",
      textAlign: "center",
    });
    expect(paragraph.textContent).toContain("Silence is the true threshold of daydreaming");
    expect(within(dialog).getByTestId("reader-preview-selection")).toHaveStyle({
      backgroundColor: "#e2d9c5",
      color: "#2a2620",
    });
    expect(within(dialog).queryByTestId("reader-preview-supporting")).not.toBeInTheDocument();
  });

  it("uses the serif preview font when Reader Formatting publisherFont is enabled", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: { pageBackground: "#f6efe0", pageText: "#2a2620" },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { libraryCall } = renderSettingsWithFormatting(settings, {
      initialFormatting: { fontFamily: "red-hat-mono", publisherFont: true },
    });
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    const paragraph = within(dialog).getByTestId("reader-preview-paragraph");
    const heading = within(dialog).getByTestId("reader-preview-heading");
    expect(paragraph.style.fontFamily).toBe(tokens.fontFamily.serif);
    expect(heading.style.fontFamily).toBe(tokens.fontFamily.serif);
    expect(within(dialog).getByTestId("reader-theme-preview").style.fontFamily).toBe(
      tokens.fontFamily.serif,
    );
  });

  it("falls back to safe default preview typography when Reader Formatting is unavailable", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: { pageBackground: "#f6efe0", pageText: "#2a2620" },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { libraryCall } = renderSettingsWithFormatting(settings, {
      rejectGetFormatting: true,
    });
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    const preview = within(dialog).getByTestId("reader-theme-preview");
    expect(preview.style.fontFamily).toBe(tokens.fontFamily.serif);
    expect(within(dialog).getByTestId("reader-preview-paragraph")).toHaveStyle({
      fontSize: "18px",
      lineHeight: "1.65",
      textAlign: "left",
    });
  });

  it("edits role colors immediately with native picker and hex payloads, validates hex inline, and has no per-role clear", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: {
        pageBackground: "#f6efe0",
        pageText: "#2a2620",
        mutedText: "#827a6e",
        selection: "#e2d9c5",
      },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    const dialog = openReaderThemeModal();

    expect(within(dialog).getByTestId("reader-role-pageBackground")).toHaveAttribute(
      "title",
      "Paper canvas behind EPUB chapters.",
    );
    expect(within(dialog).getByTestId("reader-role-pageText")).toHaveAttribute(
      "title",
      "Primary serif prose and chapter headings.",
    );
    expect(within(dialog).getByTestId("reader-role-mutedText")).toHaveAttribute(
      "title",
      "Page numbers, running headers, and footnotes.",
    );
    expect(within(dialog).getByTestId("reader-role-selection")).toHaveAttribute(
      "title",
      "Selected passage tint before creating a Highlight.",
    );
    expect(within(dialog).queryAllByRole("button", { name: /clear/i })).toHaveLength(0);

    const pageTextHex = within(dialog).getByLabelText("Page text hex color");
    expect(pageTextHex).toHaveValue("#2A2620");
    fireEvent.change(pageTextHex, { target: { value: "#ABCDEF" } });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: theme.id,
          customThemes: [{ ...theme, colors: { ...theme.colors, pageText: "#abcdef" } }],
        },
      },
    });
    expect(within(dialog).getByTestId("reader-theme-preview")).toHaveStyle({
      color: "#abcdef",
    });
    expect(within(dialog).getByLabelText("Page text color picker")).toHaveValue("#abcdef");

    const callCountBeforeInvalid = onUpdateSettings.mock.calls.length;
    fireEvent.change(pageTextHex, { target: { value: "#GGGGGG" } });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Enter a 6-digit hex color like #3A7D44.",
    );
    expect(pageTextHex).toHaveAttribute("aria-invalid", "true");
    expect(onUpdateSettings).toHaveBeenCalledTimes(callCountBeforeInvalid);
    expect(within(dialog).getByTestId("reader-theme-preview")).toHaveStyle({
      color: "#abcdef",
    });

    fireEvent.change(pageTextHex, { target: { value: "#2A2620" } });
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    const backgroundPicker = within(dialog).getByLabelText("Page background color picker");
    fireEvent.change(backgroundPicker, { target: { value: "#101112" } });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: theme.id,
          customThemes: [
            {
              ...theme,
              colors: {
                ...theme.colors,
                pageText: "#2a2620",
                pageBackground: "#101112",
              },
            },
          ],
        },
      },
    });
    expect(within(dialog).getByLabelText("Page background hex color")).toHaveValue("#101112");
    expect(backgroundPicker).toHaveValue("#101112");
    expect(within(dialog).getByTestId("reader-theme-preview")).toHaveStyle({
      backgroundColor: "#101112",
    });
  });

  it("shows compact accessible contrast warnings for failing Reader pairs and hides them when resolved", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Low Contrast", {
      colors: {
        pageBackground: "#ffffff",
        pageText: "#ffffff",
        mutedText: "#dddddd",
        selection: "#ffffff",
      },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    renderSettingsWithFormatting(settings);
    const dialog = openReaderThemeModal();

    const pageWarning = within(dialog).getByTestId("reader-theme-warning-pageText");
    expect(pageWarning.tagName).toBe("OUTPUT");
    expect(pageWarning).toHaveAttribute("aria-live", "polite");
    expect(pageWarning).toHaveTextContent(
      "Low contrast: Page text/Page background (1.0:1). Warnings don’t block changes.",
    );
    expect(pageWarning).toHaveAttribute(
      "title",
      expect.stringContaining(
        "Low contrast: Page text/Page background (1.0:1). Warnings don’t block changes.",
      ),
    );

    const mutedRatio = contrastRatio("#dddddd", "#ffffff").toFixed(1);
    const mutedWarning = within(dialog).getByTestId("reader-theme-warning-mutedText");
    expect(mutedWarning).toHaveTextContent(
      `Low contrast: Muted text/Page background (${mutedRatio}:1). Warnings don’t block changes.`,
    );

    const selectionWarning = within(dialog).getByTestId("reader-theme-warning-selection");
    expect(selectionWarning).toHaveTextContent(
      "Low contrast: Text selection/Page background (1.0:1). Warnings don’t block changes.",
    );

    fireEvent.change(within(dialog).getByLabelText("Page text hex color"), {
      target: { value: "#000000" },
    });
    fireEvent.change(within(dialog).getByLabelText("Muted text hex color"), {
      target: { value: "#444444" },
    });
    fireEvent.change(within(dialog).getByLabelText("Text selection hex color"), {
      target: { value: "#888888" },
    });

    expect(within(dialog).queryByTestId("reader-theme-warning-pageText")).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId("reader-theme-warning-mutedText")).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId("reader-theme-warning-selection")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("status")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Done" })).toBeEnabled();
  });

  it("changes base mode while keeping overrides, and confirms Reset restoring the selected base-mode colors", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      baseMode: "standard",
      colors: { pageBackground: "#101112" },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { onUpdateSettings } = renderSettingsWithFormatting(settings);
    const dialog = openReaderThemeModal();

    const baseGroup = within(dialog).getByRole("radiogroup", { name: "Base" });
    fireEvent.click(within(baseGroup).getByRole("radio", { name: "Dark" }));
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: theme.id,
          customThemes: [{ ...theme, baseMode: "dark" }],
        },
      },
    });
    expect(within(dialog).getByLabelText("Page background hex color")).toHaveValue("#101112");
    expect(within(dialog).getByLabelText("Page text hex color")).toHaveValue(
      tokens.dark["on-surface"].toUpperCase(),
    );
    expect(within(dialog).getByTestId("reader-theme-preview")).toHaveStyle({
      backgroundColor: "#101112",
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));
    const cancelConfirm = screen.getByRole("alertdialog", {
      name: "Reset “Cozy Evening” to base colors?",
    });
    fireEvent.click(within(cancelConfirm).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Reset" })).toHaveFocus();
    expect(onUpdateSettings).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));
    const confirm = screen.getByRole("alertdialog", {
      name: "Reset “Cozy Evening” to base colors?",
    });
    await act(async () => {
      fireEvent.click(within(confirm).getByRole("button", { name: "Reset" }));
    });

    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: theme.id,
          customThemes: [{ ...theme, baseMode: "dark", colors: {} }],
        },
      },
    });
    expect(within(dialog).getByLabelText("Page background hex color")).toHaveValue(
      tokens.dark.background.toUpperCase(),
    );
    expect(within(dialog).getByLabelText("Page text hex color")).toHaveValue(
      tokens.dark["on-surface"].toUpperCase(),
    );
    expect(within(dialog).getByTestId("reader-theme-preview")).toHaveStyle({
      backgroundColor: tokens.dark.background,
    });
    expect(tokens.dark.background).not.toBe(tokens.light["reader-warm-surface"]);
    expect(within(dialog).getByRole("button", { name: "Reset" })).toBeDisabled();
    expect(within(dialog).getByLabelText("Theme name")).toHaveFocus();
  });

  it("confirms Delete with the fallback preset copy, keeps remaining custom themes, and returns focus", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const first = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: { pageBackground: "#123456" },
    });
    const second = createReaderTheme("theme-reader-2", "Warm Sepia", { baseMode: "light" });
    settings.appearance.readerTheme = {
      activeCustomThemeId: first.id,
      customThemes: [first, second],
    };
    const { onUpdateSettings, libraryCall } = renderSettingsWithFormatting(settings, {
      initialFormatting: { surfaceTheme: "warm" },
    });
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" });
    const fallbackCopy =
      "This removes “Cozy Evening” from your saved Reader Themes and switches the Reading Room back to the Warm Reader Theme.";
    expect(confirmDialog).toHaveTextContent(fallbackCopy);
    expect(confirmDialog).toHaveAccessibleDescription(fallbackCopy);

    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Delete" })).toHaveFocus();
    expect(onUpdateSettings).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const nextConfirm = screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" });
    await act(async () => {
      fireEvent.click(within(nextConfirm).getByRole("button", { name: "Delete" }));
    });

    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: null,
          customThemes: [second],
        },
      },
    });
    expect(
      libraryCall.mock.calls.filter(([request]) => request.method === "updateReaderFormatting"),
    ).toHaveLength(0);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    const remainingPill = within(dialog).getByRole("button", { name: "Warm Sepia" });
    expect(remainingPill).toHaveAttribute("aria-pressed", "false");
    expect(
      within(dialog)
        .getAllByRole("button")
        .filter((button) => button.getAttribute("aria-pressed") === "true"),
    ).toHaveLength(0);
    expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Warm Sepia");
    expect(within(dialog).getByLabelText("Theme name")).toHaveFocus();

    await act(async () => {
      fireEvent.click(remainingPill);
    });
    expect(remainingPill).toHaveAttribute("aria-pressed", "true");
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        readerTheme: {
          activeCustomThemeId: second.id,
          customThemes: [second],
        },
      },
    });
  });

  it("allows deleting the last custom Reader Theme, falling back to built-in Paper and returning focus to the brush on Done", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: { pageBackground: "#123456" },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { onUpdateSettings, libraryCall } = renderSettingsWithFormatting(settings, {
      initialFormatting: { surfaceTheme: "obsidian" },
    });
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    const dialog = openReaderThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" });
    const fallbackCopy =
      "This removes “Cozy Evening” from your saved Reader Themes and switches the Reading Room back to the Paper Reader Theme.";
    expect(confirmDialog).toHaveTextContent(fallbackCopy);

    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    });

    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        readerTheme: { activeCustomThemeId: null, customThemes: [] },
      },
    });
    expect(libraryCall).toHaveBeenCalledWith({
      method: "updateReaderFormatting",
      patch: { surfaceTheme: "paper", matchSystemTheme: false },
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(within(dialog).getByText("No custom Reader Themes yet.")).toBeInTheDocument();
    expect(within(dialog).queryByTestId("reader-theme-editor")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Delete" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Reset" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "New Theme" })).toHaveFocus();
    expect(screen.getByLabelText("Mode")).toHaveValue("light");

    const brush = screen.getByRole("button", { name: "Manage E-Reader Themes" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "E-Reader Themes" })).not.toBeInTheDocument();
    expect(brush).toHaveFocus();
  });

  it("announces save and delete failures inline without closing the modal or losing the theme", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: { pageText: "#123456" },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    renderSettingsWithFormatting(settings, { rejectUpdates: true });
    const dialog = openReaderThemeModal();

    fireEvent.change(within(dialog).getByLabelText("Page text hex color"), {
      target: { value: "#3a7d44" },
    });
    expect(await within(dialog).findByText("Couldn’t save this theme. Try again.")).toHaveAttribute(
      "role",
      "alert",
    );
    expect(screen.getByRole("dialog", { name: "E-Reader Themes" })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));
    const resetConfirm = screen.getByRole("alertdialog", {
      name: "Reset “Cozy Evening” to base colors?",
    });
    await act(async () => {
      fireEvent.click(within(resetConfirm).getByRole("button", { name: "Reset" }));
    });
    expect(
      await within(resetConfirm).findByText("Couldn’t save this theme. Try again."),
    ).toHaveAttribute("role", "alert");
    expect(
      screen.getByRole("alertdialog", { name: "Reset “Cozy Evening” to base colors?" }),
    ).toBeInTheDocument();
    expect(within(resetConfirm).getByRole("button", { name: "Reset" })).toBeEnabled();
    fireEvent.click(within(resetConfirm).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const deleteConfirm = screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" });
    await act(async () => {
      fireEvent.click(within(deleteConfirm).getByRole("button", { name: "Delete" }));
    });
    expect(
      await within(deleteConfirm).findByText("Couldn’t delete this theme. Try again."),
    ).toHaveAttribute("role", "alert");
    expect(screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" })).toBeInTheDocument();

    fireEvent.click(within(deleteConfirm).getByRole("button", { name: "Cancel" }));
    const restoredDialog = screen.getByRole("dialog", { name: "E-Reader Themes" });
    expect(restoredDialog).toBeInTheDocument();
    expect(
      within(restoredDialog).getByRole("button", { name: "Cozy Evening" }),
    ).toBeInTheDocument();
  });

  it("closes the E-Reader Themes modal from the close icon and Escape while returning focus to the brush button", () => {
    renderSettingsWithFormatting(structuredClone(DEFAULT_APP_SETTINGS));
    expandReaderAppearance();
    const brush = screen.getByRole("button", { name: "Manage E-Reader Themes" });

    fireEvent.click(brush);
    let dialog = screen.getByRole("dialog", { name: "E-Reader Themes" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close E-Reader Themes" }));
    expect(screen.queryByRole("dialog", { name: "E-Reader Themes" })).not.toBeInTheDocument();
    expect(brush).toHaveFocus();

    fireEvent.click(brush);
    dialog = screen.getByRole("dialog", { name: "E-Reader Themes" });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "E-Reader Themes" })).not.toBeInTheDocument();
    expect(brush).toHaveFocus();
  });
});
