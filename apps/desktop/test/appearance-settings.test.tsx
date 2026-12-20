// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  type AppSettings,
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
  type PartialAppSettings,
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

function renderSettings(initial: AppSettings, options?: { rejectUpdates?: boolean }) {
  const onUpdateSettings = vi.fn();
  function Harness() {
    const [settings, setSettings] = useState(() => structuredClone(initial));
    return (
      <SettingsView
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
  selectAppearance();
  expandAppAppearance();
  return { onUpdateSettings };
}

function selectAppearance() {
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", {
      name: "Appearance",
    }),
  );
}

function expandAppAppearance() {
  const disclosure = screen.getByRole("button", { name: "App Appearance" });
  if (disclosure.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(disclosure);
  }
}

function openThemeModal(name = "Edit App Theme") {
  selectAppearance();
  expandAppAppearance();
  const brush = screen.getByRole("button", { name });
  fireEvent.click(brush);
  return screen.getByRole("dialog", { name: "Edit Theme" });
}

function createCustomTheme(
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

describe("Settings Appearance App Theme row and modal", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders the flat Appearance modal section with collapsed subsections, status badge, and App Appearance controls", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    render(<SettingsView settings={settings} onUpdateSettings={vi.fn()} />);

    const dialog = screen.getByRole("dialog", { name: "Settings" });
    expect(within(dialog).getByRole("heading", { name: "Settings" })).toBeVisible();
    const navLabels = within(dialog)
      .getByRole("navigation", { name: "Settings sections" })
      .querySelectorAll("button");
    expect(Array.from(navLabels).map((button) => button.textContent?.trim())).toEqual([
      "General",
      "Appearance",
      "Storage",
      "Read-Aloud (TTS)",
      "Dictation (STT)",
      "MCP Server",
    ]);
    expect(screen.getByTestId("general-section")).toBeVisible();
    expect(screen.queryByTestId("appearance-section")).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Appearance" }));
    expect(screen.queryByTestId("general-section")).not.toBeInTheDocument();
    const appearanceSection = screen.getByTestId("appearance-section");
    expect(appearanceSection).toBeVisible();
    expect(appearanceSection).not.toHaveClass("tq-nested-card");
    expect(within(appearanceSection).getByTestId("appearance-status-badge")).toHaveTextContent(
      "System",
    );
    const appSubsection = within(appearanceSection).getByTestId("app-appearance-subsection");
    const readerSubsection = within(appearanceSection).getByTestId("reader-appearance-subsection");
    const highlightSubsection = within(appearanceSection).getByTestId(
      "highlight-colors-subsection",
    );
    expect(appSubsection.compareDocumentPosition(readerSubsection)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(readerSubsection.compareDocumentPosition(highlightSubsection)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    const appDisclosure = within(appSubsection).getByRole("button", { name: "App Appearance" });
    const readerDisclosure = within(readerSubsection).getByRole("button", {
      name: "E-Reader Appearance",
    });
    const highlightDisclosure = within(highlightSubsection).getByRole("button", {
      name: /^Highlight Colors/i,
    });
    expect(appDisclosure).toHaveAttribute("aria-expanded", "false");
    expect(readerDisclosure).toHaveAttribute("aria-expanded", "false");
    expect(highlightDisclosure).toHaveAttribute("aria-expanded", "false");
    expect(within(appSubsection).getByLabelText("App Appearance")).not.toBeVisible();

    expect(within(appSubsection).getByRole("heading", { name: "App Appearance" })).toBeVisible();
    expect(
      within(appSubsection).getByText(
        "Set the window theme, custom presets, and interface colors.",
      ),
    ).toBeVisible();
    fireEvent.click(appDisclosure);
    expect(appDisclosure).toHaveAttribute("aria-expanded", "true");

    const select = within(appSubsection).getByLabelText("App Appearance");
    expect(select.tagName).toBe("SELECT");
    expect(select).toHaveClass("w-36");
    expect(
      Array.from(select.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["Light", "Dark", "System", "Custom"]);
    expect(select).toHaveValue("system");

    const brushButton = within(appSubsection).getByRole("button", { name: "Edit App Theme" });
    expect(brushButton).toHaveAttribute("title", "Edit App Theme");
    expect(brushButton).toHaveAttribute("type", "button");

    expect(
      within(appSubsection).getByRole("button", { name: "About App Appearance" }),
    ).toBeInTheDocument();
  });

  it("maps built-in select values to general.theme presets and clears active custom App Theme", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.general.theme = "system";
    settings.appearance.appTheme = {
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
    const { onUpdateSettings } = renderSettings(settings);

    fireEvent.change(screen.getByLabelText("App Appearance"), { target: { value: "light" } });

    expect(onUpdateSettings).toHaveBeenCalledWith({
      general: { theme: "light" },
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          customThemes: settings.appearance.appTheme.customThemes,
        },
      },
    });
    expect(screen.getByLabelText("App Appearance")).toHaveValue("light");

    fireEvent.change(screen.getByLabelText("App Appearance"), { target: { value: "dark" } });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({ general: { theme: "dark" } });
    expect(screen.getByLabelText("App Appearance")).toHaveValue("dark");
  });

  it("selecting Custom activates the selected saved custom App Theme", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.appearance.appTheme = {
      activeCustomThemeId: null,
      customThemes: [
        { id: "theme-app-1", name: "Cozy Evening", baseMode: "standard", colors: {} },
        { id: "theme-app-2", name: "Forest", baseMode: "dark", colors: {} },
      ],
    };
    const { onUpdateSettings } = renderSettings(settings);

    fireEvent.change(screen.getByLabelText("App Appearance"), { target: { value: "custom" } });

    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: "theme-app-1",
          customThemes: settings.appearance.appTheme.customThemes,
        },
      },
    });
    expect(screen.getByLabelText("App Appearance")).toHaveValue("custom");
    expect(screen.queryByRole("dialog", { name: "Edit Theme" })).not.toBeInTheDocument();
  });

  it("opens the Edit Theme modal from the brush button and returns focus to the brush on Done", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    renderSettings(settings);

    const brushButton = screen.getByRole("button", { name: "Edit App Theme" });
    fireEvent.click(brushButton);

    const dialog = screen.getByRole("dialog", { name: "Edit Theme" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveClass("max-w-lg");
    expect(within(dialog).getByText("Edit Theme")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Close Edit Theme" })).toBeInTheDocument();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(within(dialog).getByText("No custom App Themes yet.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Reset" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Delete" })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Edit Theme" })).not.toBeInTheDocument();
    expect(brushButton).toHaveFocus();
  });

  it("opens the creation flow when selecting Custom with no saved App Themes and makes no changes on Cancel", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const { onUpdateSettings } = renderSettings(settings);

    fireEvent.change(screen.getByLabelText("App Appearance"), { target: { value: "custom" } });

    const dialog = screen.getByRole("dialog", { name: "Edit Theme" });
    const createInput = within(dialog).getByPlaceholderText("Theme name");
    expect(createInput).toHaveFocus();
    expect(createInput).toHaveAttribute("aria-label", "New App Theme name");

    const baseGroup = within(dialog).getByRole("radiogroup", { name: "New App Theme base" });
    expect(within(baseGroup).getByRole("radio", { name: "Standard" })).toBeChecked();
    expect(within(baseGroup).getByRole("radio", { name: "Light" })).not.toBeChecked();
    expect(within(baseGroup).getByRole("radio", { name: "Dark" })).not.toBeChecked();

    fireEvent.change(createInput, { target: { value: "Draft Theme" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(within(dialog).queryByLabelText("New App Theme name")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "New Theme" })).toHaveFocus();
    expect(onUpdateSettings).not.toHaveBeenCalled();
  });

  it("validates new App Theme names for empty, length, and case-insensitive uniqueness", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.appearance.appTheme.customThemes = [createCustomTheme("theme-app-1", "Cozy Evening")];
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "New Theme" }));
    const input = within(dialog).getByLabelText("New App Theme name");
    const createButton = within(dialog).getByRole("button", { name: "Create" });

    fireEvent.click(createButton);
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a theme name.");
    expect(input).toHaveAttribute("aria-invalid", "true");

    fireEvent.change(input, { target: { value: "x".repeat(41) } });
    fireEvent.click(createButton);
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Theme names can be up to 40 characters.",
    );

    fireEvent.change(input, { target: { value: "  cozy evening  " } });
    fireEvent.click(createButton);
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "That name is already used by another App Theme.",
    );
    expect(onUpdateSettings).not.toHaveBeenCalled();
  });

  it("creates, activates, selects, and opens the new App Theme while keeping the editor open", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "New Theme" }));
    const input = within(dialog).getByLabelText("New App Theme name");
    fireEvent.change(input, { target: { value: "  Night Garden  " } });
    const creationForm = input.closest("form") as HTMLFormElement;
    fireEvent.click(within(creationForm).getByRole("radio", { name: "Dark" }));
    await act(async () => {
      fireEvent.click(within(creationForm).getByRole("button", { name: "Create" }));
    });

    const createCall = onUpdateSettings.mock.calls.find(
      ([patch]) => patch?.appearance?.appTheme?.customThemes?.length === 1,
    );
    expect(createCall).toBeTruthy();
    const nextLibrary = createCall?.[0].appearance?.appTheme;
    expect(nextLibrary?.customThemes).toHaveLength(1);
    const created = nextLibrary?.customThemes[0];
    expect(created.id).toMatch(/^theme-app-/);
    expect(created).toMatchObject({
      name: "Night Garden",
      baseMode: "dark",
      colors: {},
    });
    expect(nextLibrary?.activeCustomThemeId).toBe(created.id);
    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: { appTheme: nextLibrary },
    });

    expect(within(dialog).queryByLabelText("New App Theme name")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Night Garden" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Night Garden");
    expect(within(dialog).getByLabelText("Theme name")).toHaveFocus();
    expect(screen.getByLabelText("App Appearance")).toHaveValue("custom");
    expect(within(dialog).getByText("Edit Theme")).toBeInTheDocument();
  });

  it("selects and activates saved custom App Theme pills with color dots", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const first = createCustomTheme("theme-app-1", "Cozy Evening", {
      colors: { accent: "#123456" },
    });
    const second = createCustomTheme("theme-app-2", "Forest", {
      baseMode: "dark",
      colors: { accent: "#abcdef" },
    });
    settings.appearance.appTheme = {
      activeCustomThemeId: first.id,
      customThemes: [first, second],
    };
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    const firstPill = within(dialog).getByRole("button", { name: "Cozy Evening" });
    const secondPill = within(dialog).getByRole("button", { name: "Forest" });
    expect(firstPill).toHaveAttribute("aria-pressed", "true");
    expect(secondPill).toHaveAttribute("aria-pressed", "false");
    expect(firstPill.querySelector('span[aria-hidden="true"]')).toHaveStyle({
      backgroundColor: "#123456",
    });
    expect(secondPill.querySelector('span[aria-hidden="true"]')).toHaveStyle({
      backgroundColor: "#abcdef",
    });

    fireEvent.click(secondPill);

    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: second.id,
          customThemes: [first, second],
        },
      },
    });
    expect(secondPill).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Forest");
  });

  it("persists valid theme renames on blur and Enter and rejects invalid names inline", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createCustomTheme("theme-app-1", "Cozy Evening", {
      colors: { accent: "#123456" },
    });
    settings.appearance.appTheme = {
      activeCustomThemeId: theme.id,
      customThemes: [theme, createCustomTheme("theme-app-2", "Other Theme")],
    };
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    const nameInput = within(dialog).getByLabelText("Theme name");
    fireEvent.change(nameInput, { target: { value: "   " } });
    fireEvent.blur(nameInput);
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a theme name.");
    expect(onUpdateSettings).not.toHaveBeenCalled();

    fireEvent.change(nameInput, { target: { value: "x".repeat(41) } });
    fireEvent.keyDown(nameInput, { key: "Enter" });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Theme names can be up to 40 characters.",
    );
    expect(onUpdateSettings).not.toHaveBeenCalled();

    fireEvent.change(nameInput, { target: { value: "  other theme  " } });
    fireEvent.blur(nameInput);
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "That name is already used by another App Theme.",
    );
    expect(onUpdateSettings).not.toHaveBeenCalled();

    fireEvent.change(nameInput, { target: { value: "  Night Garden  " } });
    expect(onUpdateSettings).not.toHaveBeenCalled();
    fireEvent.keyDown(nameInput, { key: "Enter" });

    expect(onUpdateSettings).toHaveBeenCalledTimes(1);
    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: theme.id,
          customThemes: [
            { ...theme, name: "Night Garden" },
            createCustomTheme("theme-app-2", "Other Theme"),
          ],
        },
      },
    });
    expect(within(dialog).getByRole("button", { name: "Night Garden" })).toBeInTheDocument();
    expect(nameInput).toHaveValue("Night Garden");

    fireEvent.change(nameInput, { target: { value: "Other Theme" } });
    fireEvent.blur(nameInput);
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "That name is already used by another App Theme.",
    );
    expect(within(dialog).getByRole("button", { name: "Night Garden" })).toBeInTheDocument();

    fireEvent.change(nameInput, { target: { value: "Renamed Again" } });
    fireEvent.blur(nameInput);
    expect(onUpdateSettings).toHaveBeenCalledTimes(2);
  });

  it("changes base mode while keeping role overrides and updates preview and contrast cues", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createCustomTheme("theme-app-1", "Cozy Evening", {
      baseMode: "standard",
      colors: { accent: "#3a7d44" },
    });
    settings.appearance.appTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    const preview = within(dialog).getByTestId("app-theme-preview");
    expect(preview).toHaveAttribute("aria-hidden", "true");
    expect(preview).toHaveStyle({ backgroundColor: "#FEFEFC", color: "#1D1D1F" });
    expect(within(dialog).getByTestId("app-preview-card")).toHaveStyle({
      backgroundColor: "#FFFFFF",
    });
    expect(within(dialog).getByTestId("app-preview-pill")).toHaveStyle({
      backgroundColor: "#3a7d44",
    });
    expect(within(dialog).getByTestId("app-preview-button")).toHaveStyle({
      backgroundColor: "#3a7d44",
    });
    expect(within(dialog).getByTestId("app-preview-muted")).toHaveStyle({
      color: "#494949",
    });
    expect(within(dialog).getByTestId("app-preview-selection")).toHaveStyle({
      backgroundColor: "#597D58",
    });
    expect(within(dialog).queryByTestId("app-theme-warning-primaryText")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("status")).not.toBeInTheDocument();

    const baseGroup = within(dialog).getByRole("radiogroup", { name: "Base" });
    fireEvent.click(within(baseGroup).getByRole("radio", { name: "Dark" }));

    const lastCall = onUpdateSettings.mock.calls.at(-1)?.[0];
    expect(lastCall).toEqual({
      appearance: {
        appTheme: {
          activeCustomThemeId: theme.id,
          customThemes: [{ ...theme, baseMode: "dark" }],
        },
      },
    });
    expect(preview).toHaveStyle({ backgroundColor: "#181918", color: "#F4F0E6" });
    expect(within(dialog).getByTestId("app-preview-card")).toHaveStyle({
      backgroundColor: "#212221",
    });
    expect(within(dialog).getByTestId("app-preview-pill")).toHaveStyle({
      backgroundColor: "#3a7d44",
    });
    expect(within(dialog).getByTestId("app-preview-muted")).toHaveStyle({
      color: "#C8C6BE",
    });
    expect(within(dialog).getByLabelText("Accent hex color")).toHaveValue("#3A7D44");
    expect(within(dialog).getByLabelText("Background hex color")).toHaveValue("#181918");

    fireEvent.click(within(baseGroup).getByRole("radio", { name: "Light" }));
    expect(preview).toHaveStyle({ backgroundColor: "#FEFEFC", color: "#1D1D1F" });
    expect(within(dialog).getByLabelText("Accent hex color")).toHaveValue("#3A7D44");
  });

  it("edits role colors immediately with picker and hex inputs, validates hex inline, and updates preview", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createCustomTheme("theme-app-1", "Cozy Evening", {
      colors: { accent: "#597d58" },
    });
    settings.appearance.appTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    expect(within(dialog).getByTestId("app-role-accent")).toHaveAttribute(
      "title",
      "Primary buttons, active sidebar pill, and focus rings.",
    );
    expect(within(dialog).getByTestId("app-role-background")).toHaveAttribute(
      "title",
      "Main window canvas and sidebar backdrop.",
    );
    expect(within(dialog).getByTestId("app-role-cardSurface")).toHaveAttribute(
      "title",
      "Elevated Settings sections and panels.",
    );
    expect(within(dialog).getByTestId("app-role-primaryText")).toHaveAttribute(
      "title",
      "Headings, body labels, and control titles.",
    );
    expect(within(dialog).getByTestId("app-role-mutedText")).toHaveAttribute(
      "title",
      "Helper captions, metadata, and secondary labels.",
    );
    expect(within(dialog).getByTestId("app-role-selection")).toHaveAttribute(
      "title",
      "Highlight backdrop when selecting text in UI fields.",
    );

    const accentHex = within(dialog).getByLabelText("Accent hex color");
    fireEvent.change(accentHex, { target: { value: "#3A7D44" } });

    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: theme.id,
          customThemes: [{ ...theme, colors: { accent: "#3a7d44" } }],
        },
      },
    });
    expect(within(dialog).getByTestId("app-preview-pill")).toHaveStyle({
      backgroundColor: "#3a7d44",
    });
    expect(within(dialog).getByTestId("app-preview-button")).toHaveStyle({
      backgroundColor: "#3a7d44",
    });
    expect(within(dialog).getByLabelText("Accent color picker")).toHaveValue("#3a7d44");

    const callCountBeforeInvalid = onUpdateSettings.mock.calls.length;
    fireEvent.change(accentHex, { target: { value: "#GGGGGG" } });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Enter a 6-digit hex color like #3A7D44.",
    );
    expect(accentHex).toHaveAttribute("aria-invalid", "true");
    expect(onUpdateSettings).toHaveBeenCalledTimes(callCountBeforeInvalid);
    expect(within(dialog).getByTestId("app-preview-pill")).toHaveStyle({
      backgroundColor: "#3a7d44",
    });

    fireEvent.change(accentHex, { target: { value: "#ABCDEF" } });
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    expect(accentHex).not.toHaveAttribute("aria-invalid");
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: theme.id,
          customThemes: [{ ...theme, colors: { accent: "#abcdef" } }],
        },
      },
    });

    const backgroundPicker = within(dialog).getByLabelText("Background color picker");
    fireEvent.change(backgroundPicker, { target: { value: "#f0f0f0" } });

    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: theme.id,
          customThemes: [{ ...theme, colors: { accent: "#abcdef", background: "#f0f0f0" } }],
        },
      },
    });
    expect(within(dialog).getByLabelText("Background hex color")).toHaveValue("#F0F0F0");
    expect(within(dialog).getByTestId("app-theme-preview")).toHaveStyle({
      backgroundColor: "#f0f0f0",
    });
    expect(within(dialog).getByLabelText("Background color picker")).toHaveValue("#f0f0f0");
  });

  it("shows non-blocking accessible contrast warnings naming failing pairs and hides them when resolved", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const lowContrastColors = {
      accent: "#597d58",
      background: "#ffffff",
      cardSurface: "#ffffff",
      primaryText: "#ffffff",
      mutedText: "#dddddd",
      selection: "#ffffff",
    };
    const theme = createCustomTheme("theme-app-1", "Low Contrast", { colors: lowContrastColors });
    settings.appearance.appTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    renderSettings(settings);
    const dialog = openThemeModal();

    const primaryWarning = within(dialog).getByTestId("app-theme-warning-primaryText");
    expect(primaryWarning.tagName).toBe("OUTPUT");
    expect(primaryWarning).toHaveAttribute("aria-live", "polite");
    expect(primaryWarning).toHaveTextContent(
      "Low contrast: Primary text/Background (1.0:1). Warnings don’t block changes.",
    );
    expect(primaryWarning).toHaveTextContent(
      "Low contrast: Primary text/Card surface (1.0:1). Warnings don’t block changes.",
    );
    expect(primaryWarning).toHaveAttribute(
      "title",
      expect.stringContaining(
        "Low contrast: Primary text/Background (1.0:1). Warnings don’t block changes.",
      ),
    );

    const mutedRatio = contrastRatio("#dddddd", "#ffffff").toFixed(1);
    const mutedWarning = within(dialog).getByTestId("app-theme-warning-mutedText");
    expect(mutedWarning).toHaveTextContent(
      `Low contrast: Muted text/Background (${mutedRatio}:1). Warnings don’t block changes.`,
    );
    expect(mutedWarning).toHaveTextContent(
      `Low contrast: Muted text/Card surface (${mutedRatio}:1). Warnings don’t block changes.`,
    );

    const selectionWarning = within(dialog).getByTestId("app-theme-warning-selection");
    expect(selectionWarning).toHaveTextContent(
      "Low contrast: Text selection/Background (1.0:1). Warnings don’t block changes.",
    );

    const hexByLabel = {
      "Primary text hex color": "#000000",
      "Muted text hex color": "#444444",
      "Text selection hex color": "#888888",
      "Background hex color": "#ffffff",
      "Card surface hex color": "#ffffff",
    };
    for (const [label, value] of Object.entries(hexByLabel)) {
      fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
    }

    expect(within(dialog).queryByTestId("app-theme-warning-primaryText")).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId("app-theme-warning-mutedText")).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId("app-theme-warning-selection")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("status")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Done" })).toBeEnabled();
  });

  it("confirms Reset, restores the base-mode palette while keeping name and base, and disables Reset without overrides", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createCustomTheme("theme-app-1", "Cozy Evening", {
      baseMode: "dark",
      colors: { accent: "#123456", background: "#222222" },
    });
    settings.appearance.appTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    const resetTrigger = within(dialog).getByRole("button", { name: "Reset" });
    expect(resetTrigger).toBeEnabled();

    fireEvent.click(resetTrigger);
    const confirmDialog = screen.getByRole("alertdialog", {
      name: "Reset “Cozy Evening” to base colors?",
    });
    expect(confirmDialog).toHaveTextContent("Reset “Cozy Evening” to base colors?");
    expect(confirmDialog).toHaveAccessibleDescription(
      "This restores the default dark palette for this theme.",
    );
    expect(within(confirmDialog).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(within(confirmDialog).getByRole("button", { name: "Reset" })).toBeInTheDocument();

    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onUpdateSettings).not.toHaveBeenCalled();
    const restoredResetTrigger = within(dialog).getByRole("button", { name: "Reset" });
    expect(restoredResetTrigger).toHaveFocus();

    fireEvent.click(restoredResetTrigger);
    const nextConfirm = screen.getByRole("alertdialog", {
      name: "Reset “Cozy Evening” to base colors?",
    });
    await act(async () => {
      fireEvent.click(within(nextConfirm).getByRole("button", { name: "Reset" }));
    });

    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: theme.id,
          customThemes: [{ ...theme, colors: {} }],
        },
      },
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Cozy Evening");
    expect(within(dialog).getByLabelText("Theme name")).toHaveFocus();
    const baseGroup = within(dialog).getByRole("radiogroup", { name: "Base" });
    expect(within(baseGroup).getByRole("radio", { name: "Dark" })).toBeChecked();
    expect(within(dialog).getByLabelText("Accent hex color")).toHaveValue("#A9D1A6");
    expect(within(dialog).getByLabelText("Background hex color")).toHaveValue("#181918");
    expect(within(dialog).getByTestId("app-theme-preview")).toHaveStyle({
      backgroundColor: "#181918",
    });
    expect(within(dialog).getByRole("button", { name: "Reset" })).toBeDisabled();
  });

  it("confirms Delete with fallback copy, keeps remaining saved themes, and avoids duplicate modal stacks", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const first = createCustomTheme("theme-app-1", "Cozy Evening", {
      colors: { accent: "#123456" },
    });
    const second = createCustomTheme("theme-app-2", "Forest", { baseMode: "dark" });
    settings.general.theme = "dark";
    settings.appearance.appTheme = { activeCustomThemeId: first.id, customThemes: [first, second] };
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    expect(screen.getAllByRole("dialog")).toHaveLength(2);
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Edit Theme" })).toBeInTheDocument();
    expect(screen.getAllByTestId("appearance-section")).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" });
    expect(confirmDialog).toHaveTextContent(
      "This removes “Cozy Evening” from your saved App Themes and switches the app back to the Dark app theme.",
    );
    expect(confirmDialog).toHaveAccessibleDescription(
      "This removes “Cozy Evening” from your saved App Themes and switches the app back to the Dark app theme.",
    );
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);

    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onUpdateSettings).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("button", { name: "Delete" })).toHaveFocus();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const nextConfirm = screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" });
    await act(async () => {
      fireEvent.click(within(nextConfirm).getByRole("button", { name: "Delete" }));
    });

    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          customThemes: [second],
        },
      },
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Forest" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(dialog).getByLabelText("Theme name")).toHaveValue("Forest");
    expect(within(dialog).getByLabelText("Theme name")).toHaveFocus();
  });

  it("allows deleting the last custom App Theme and falls back to the built-in System preset", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createCustomTheme("theme-app-1", "Cozy Evening", {
      colors: { accent: "#123456" },
    });
    settings.general.theme = "dark";
    settings.appearance.appTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" });
    expect(confirmDialog).toHaveTextContent(
      "This removes “Cozy Evening” from your saved App Themes and switches the app back to the System app theme.",
    );
    expect(confirmDialog).toHaveAccessibleDescription(
      "This removes “Cozy Evening” from your saved App Themes and switches the app back to the System app theme.",
    );

    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    });

    expect(onUpdateSettings).toHaveBeenCalledWith({
      general: { theme: "system" },
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          customThemes: [],
        },
      },
    });
    expect(screen.getByLabelText("App Appearance")).toHaveValue("system");
    expect(within(dialog).getByText("No custom App Themes yet.")).toBeInTheDocument();
    expect(within(dialog).queryByTestId("app-theme-editor")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Delete" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "New Theme" })).toHaveFocus();

    const brush = screen.getByRole("button", { name: "Edit App Theme" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Edit Theme" })).not.toBeInTheDocument();
    expect(brush).toHaveFocus();
  });

  it("announces save and delete failures inline without closing the modal or losing the theme", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createCustomTheme("theme-app-1", "Cozy Evening", {
      colors: { accent: "#123456" },
    });
    settings.appearance.appTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    renderSettings(settings, { rejectUpdates: true });
    const dialog = openThemeModal();

    const accentHex = within(dialog).getByLabelText("Accent hex color");
    fireEvent.change(accentHex, { target: { value: "#3a7d44" } });
    expect(await within(dialog).findByText("Couldn’t save this theme. Try again.")).toHaveAttribute(
      "role",
      "alert",
    );
    expect(screen.getByRole("dialog", { name: "Edit Theme" })).toBeInTheDocument();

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
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" });
    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    });

    expect(
      await within(confirmDialog).findByText("Couldn’t delete this theme. Try again."),
    ).toHaveAttribute("role", "alert");
    expect(screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" })).toBeInTheDocument();

    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Cancel" }));
    const restoredDialog = screen.getByRole("dialog", { name: "Edit Theme" });
    expect(restoredDialog).toBeInTheDocument();
    expect(
      within(restoredDialog).getByRole("button", { name: "Cozy Evening" }),
    ).toBeInTheDocument();
  });

  it("closes the modal from the close icon and Escape while keeping focus return to the brush button", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    renderSettings(settings);
    const brush = screen.getByRole("button", { name: "Edit App Theme" });

    fireEvent.click(brush);
    let dialog = screen.getByRole("dialog", { name: "Edit Theme" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close Edit Theme" }));
    expect(screen.queryByRole("dialog", { name: "Edit Theme" })).not.toBeInTheDocument();
    expect(brush).toHaveFocus();

    fireEvent.click(brush);
    dialog = screen.getByRole("dialog", { name: "Edit Theme" });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Edit Theme" })).not.toBeInTheDocument();
    expect(brush).toHaveFocus();
  });

  it("switches custom App Themes between a single theme and a light/dark pair and preserves libraries on built-in presets", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const day = createCustomTheme("theme-app-day", "Day", {
      baseMode: "light",
      colors: { accent: "#123456" },
    });
    const night = createCustomTheme("theme-app-night", "Night", {
      baseMode: "dark",
      colors: { accent: "#abcdef" },
    });
    settings.appearance.appTheme = {
      activeCustomThemeId: day.id,
      customThemes: [day, night],
    };
    const { onUpdateSettings } = renderSettings(settings);
    const appSubsection = screen.getByTestId("app-appearance-subsection");

    const modeGroup = within(appSubsection).getByRole("radiogroup", {
      name: "Custom App Theme Mode",
    });
    expect(within(modeGroup).getByRole("radio", { name: "Single Theme" })).toBeChecked();
    expect(within(appSubsection).getByLabelText("Custom Theme")).toHaveValue(day.id);

    fireEvent.click(within(modeGroup).getByRole("radio", { name: "Light & Dark" }));
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: day.id,
          darkCustomThemeId: night.id,
          customThemes: [day, night],
        },
      },
    });
    const lightSelect = within(appSubsection).getByLabelText("Light Theme");
    const darkSelect = within(appSubsection).getByLabelText("Dark Theme");
    expect(lightSelect).toHaveValue(day.id);
    expect(darkSelect).toHaveValue(night.id);
    expect(
      Array.from(lightSelect.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["Default Light", "Day", "Night"]);
    expect(
      Array.from(darkSelect.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["Default Dark", "Day", "Night"]);

    fireEvent.change(darkSelect, { target: { value: day.id } });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: day.id,
          darkCustomThemeId: day.id,
          customThemes: [day, night],
        },
      },
    });
    expect(within(appSubsection).getByLabelText("Dark Theme")).toHaveValue(day.id);

    fireEvent.click(
      within(
        within(appSubsection).getByRole("radiogroup", { name: "Custom App Theme Mode" }),
      ).getByRole("radio", { name: "Single Theme" }),
    );
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: day.id,
          selectionMode: "single",
          lightCustomThemeId: null,
          darkCustomThemeId: null,
          customThemes: [day, night],
        },
      },
    });
    expect(within(appSubsection).getByLabelText("Custom Theme")).toHaveValue(day.id);

    await act(async () => {
      fireEvent.change(within(appSubsection).getByLabelText("Custom Theme"), {
        target: { value: night.id },
      });
    });
    expect(within(appSubsection).getByLabelText("Custom Theme")).toHaveValue(night.id);
    await act(async () => {
      fireEvent.click(
        within(
          within(appSubsection).getByRole("radiogroup", { name: "Custom App Theme Mode" }),
        ).getByRole("radio", { name: "Light & Dark" }),
      );
    });
    expect(
      within(appSubsection).getByRole("radiogroup", { name: "Custom App Theme Mode" }),
    ).toBeInTheDocument();

    fireEvent.change(within(appSubsection).getByLabelText("App Appearance"), {
      target: { value: "light" },
    });
    expect(onUpdateSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({
        general: { theme: "light" },
        appearance: {
          appTheme: expect.objectContaining({
            activeCustomThemeId: null,
            lightCustomThemeId: null,
            darkCustomThemeId: null,
            customThemes: [day, night],
          }),
        },
      }),
    );
  });

  it("supports default Light and Dark slot options in the App Theme pair and persists default selections", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const day = createCustomTheme("theme-app-day", "Day", {
      baseMode: "light",
      colors: { accent: "#123456" },
    });
    const night = createCustomTheme("theme-app-night", "Night", {
      baseMode: "dark",
      colors: { accent: "#abcdef" },
    });
    settings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: day.id,
      darkCustomThemeId: night.id,
      customThemes: [day, night],
    };
    const { onUpdateSettings } = renderSettings(settings);
    const appSubsection = screen.getByTestId("app-appearance-subsection");

    const lightSelect = within(appSubsection).getByLabelText("Light Theme");
    const darkSelect = within(appSubsection).getByLabelText("Dark Theme");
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
        appTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: "default",
          darkCustomThemeId: night.id,
          customThemes: [day, night],
        },
      },
    });
    expect(lightSelect).toHaveValue("default");
    expect(within(appSubsection).getByLabelText("App Appearance")).toHaveValue("custom");

    await act(async () => {
      fireEvent.change(darkSelect, { target: { value: "default" } });
    });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        appTheme: {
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
        within(appSubsection).getByRole("radiogroup", { name: "Custom App Theme Mode" }),
      ).getByRole("radio", { name: "Light & Dark" }),
    ).toBeChecked();

    const lightThemeSelect = within(appSubsection).getByLabelText("Light Theme");
    await act(async () => {
      fireEvent.change(lightThemeSelect, { target: { value: day.id } });
    });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: day.id,
          darkCustomThemeId: "default",
          customThemes: [day, night],
        },
      },
    });
    expect(lightThemeSelect).toHaveValue(day.id);
  });

  it("keeps Custom App Appearance visible for default-only pairs and clears defaults on built-in presets", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.general.theme = "light";
    settings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: "default",
      customThemes: [],
    };
    const { onUpdateSettings } = renderSettings(settings);
    const appSubsection = screen.getByTestId("app-appearance-subsection");

    expect(within(appSubsection).getByLabelText("App Appearance")).toHaveValue("custom");
    expect(within(appSubsection).getByLabelText("Light Theme")).toHaveValue("default");
    expect(within(appSubsection).getByLabelText("Dark Theme")).toHaveValue("default");
    expect(
      Array.from(
        within(appSubsection).getByLabelText("Light Theme").querySelectorAll("option"),
      ).map((option) => option.textContent),
    ).toEqual(["Default Light"]);

    fireEvent.change(within(appSubsection).getByLabelText("App Appearance"), {
      target: { value: "light" },
    });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      general: { theme: "light" },
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: null,
          darkCustomThemeId: null,
          customThemes: [],
        },
      },
    });
  });

  it("shows pair summary, preserves pair metadata on edits, and clears pair selection when deleting an active pair theme", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const day = createCustomTheme("theme-app-day", "Day", {
      baseMode: "light",
      colors: { accent: "#123456" },
    });
    const night = createCustomTheme("theme-app-night", "Night", {
      baseMode: "dark",
      colors: { accent: "#abcdef" },
    });
    settings.general.theme = "system";
    settings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: day.id,
      darkCustomThemeId: night.id,
      customThemes: [day, night],
    };
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    expect(within(dialog).getByTestId("app-theme-pair-summary")).toHaveTextContent(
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
    fireEvent.change(within(dialog).getByLabelText("Accent hex color"), {
      target: { value: "#654321" },
    });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: day.id,
          darkCustomThemeId: night.id,
          customThemes: [day, { ...night, colors: { accent: "#654321" } }],
        },
      },
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Night”?" });
    expect(confirmDialog).toHaveTextContent(
      "This removes “Night” from your saved App Themes and switches the app back to the System app theme.",
    );
    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: null,
          darkCustomThemeId: null,
          customThemes: [day],
        },
      },
    });
  });

  it("summarizes default App Theme pair slots and preserves defaults while editing and creating themes", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const night = createCustomTheme("theme-app-night", "Night", {
      baseMode: "dark",
      colors: { accent: "#abcdef" },
    });
    settings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: night.id,
      customThemes: [night],
    };
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    expect(within(dialog).getByTestId("app-theme-pair-summary")).toHaveTextContent(
      "Light: Default Light · Dark: Night",
    );
    expect(within(dialog).getByRole("button", { name: "Night" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.change(within(dialog).getByLabelText("Accent hex color"), {
      target: { value: "#654321" },
    });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: "default",
          darkCustomThemeId: night.id,
          customThemes: [{ ...night, colors: { accent: "#654321" } }],
        },
      },
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "New Theme" }));
    const input = within(dialog).getByLabelText("New App Theme name");
    fireEvent.change(input, { target: { value: "Dawn" } });
    const creationForm = input.closest("form") as HTMLFormElement;
    fireEvent.click(within(creationForm).getByRole("radio", { name: "Dark" }));
    await act(async () => {
      fireEvent.click(within(creationForm).getByRole("button", { name: "Create" }));
    });
    const lastLibrary = onUpdateSettings.mock.calls.at(-1)?.[0]?.appearance?.appTheme;
    expect(lastLibrary).toMatchObject({
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: expect.stringMatching(/^theme-app-/),
      customThemes: [
        expect.objectContaining({ id: night.id, name: "Night", baseMode: "dark" }),
        expect.objectContaining({ name: "Dawn", baseMode: "dark" }),
      ],
    });
    expect(lastLibrary.darkCustomThemeId).toBe(lastLibrary.customThemes[1].id);
    expect(within(dialog).getByTestId("app-theme-pair-summary")).toHaveTextContent(
      "Light: Default Light · Dark: Dawn",
    );
  });

  it("falls back to default pair slots when deleting the selected App Theme next to a default slot", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const night = createCustomTheme("theme-app-night", "Night", {
      baseMode: "dark",
      colors: { accent: "#abcdef" },
    });
    settings.general.theme = "dark";
    settings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: night.id,
      customThemes: [night],
    };
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Night”?" });
    const copy =
      "This removes “Night” from your saved App Themes and switches the Light & Dark pair to Default Light and Default Dark.";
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
          customThemes: [],
        },
      },
    });
    expect(screen.getByLabelText("App Appearance")).toHaveValue("custom");
    expect(screen.getByLabelText("Light Theme")).toHaveValue("default");
    expect(screen.getByLabelText("Dark Theme")).toHaveValue("default");
    expect(within(dialog).getByText("No custom App Themes yet.")).toBeInTheDocument();
  });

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
