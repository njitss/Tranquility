// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";

import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";

import { describe, expect, it } from "vitest";

import {
  createReaderTheme,
  expandReaderAppearance,
  renderSettingsWithFormatting,
} from "./helpers/reader-theme-settings-fixtures.js";

describe("reader theme settings basics", () => {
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
    expect(
      Array.from(select.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["Light", "Dark", "System"]);
    expect(select).toHaveValue("system");

    const brush = within(modeRow).getByRole("button", { name: "Manage E-Reader Themes" });
    expect(brush).toHaveAttribute("title", "Manage E-Reader Themes");
    expect(brush).toHaveAttribute("type", "button");
    expect(within(readerSubsection).queryByLabelText("Custom Theme")).not.toBeInTheDocument();
  });

  it("shows a 30% Dim images in Dark mode slider in E-Reader Appearance and persists numeric changes in Light, Dark, and System modes", async () => {
    const { libraryCall } = renderSettingsWithFormatting(structuredClone(DEFAULT_APP_SETTINGS));
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    expandReaderAppearance();

    const readerSubsection = screen.getByTestId("reader-appearance-subsection");
    const slider = within(readerSubsection).getByRole("slider", {
      name: "Dim images in Dark mode",
    });
    expect(slider).toBeVisible();
    expect(slider).toHaveAttribute("type", "range");
    expect(slider).toHaveAttribute("min", "0");
    expect(slider).toHaveAttribute("max", "100");
    expect(slider).toHaveAttribute("step", "5");
    expect(slider).toHaveValue("30");
    expect(within(readerSubsection).getByText("30%")).toBeVisible();

    fireEvent.change(slider, { target: { value: "45" } });
    expect(slider).toHaveValue("45");
    expect(within(readerSubsection).getByText("45%")).toBeVisible();
    await waitFor(() => {
      expect(libraryCall).toHaveBeenLastCalledWith({
        method: "updateReaderFormatting",
        patch: { dimImagesInDarkMode: 45 },
      });
    });

    const mode = screen.getByLabelText("Mode");
    let value = 50;
    for (const modeValue of ["light", "dark", "system"]) {
      fireEvent.change(mode, { target: { value: modeValue } });
      expect(slider).toBeVisible();
      fireEvent.change(slider, { target: { value: String(value) } });
      expect(slider).toHaveValue(String(value));
      await waitFor(() => {
        expect(libraryCall).toHaveBeenLastCalledWith({
          method: "updateReaderFormatting",
          patch: { dimImagesInDarkMode: value },
        });
      });
      value += 10;
    }
  });

  it("keeps the Dim images in Dark mode slider visible and usable in Warm mode", async () => {
    const { libraryCall } = renderSettingsWithFormatting(structuredClone(DEFAULT_APP_SETTINGS), {
      initialFormatting: { surfaceTheme: "warm", matchSystemTheme: false },
    });
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    expandReaderAppearance();

    expect(screen.getByTestId("reader-warm-override-badge")).toBeVisible();
    const slider = screen.getByRole("slider", { name: "Dim images in Dark mode" });
    expect(slider).toBeVisible();
    expect(slider).toHaveValue("30");

    fireEvent.change(slider, { target: { value: "60" } });
    expect(slider).toHaveValue("60");
    await waitFor(() => {
      expect(libraryCall).toHaveBeenLastCalledWith({
        method: "updateReaderFormatting",
        patch: { dimImagesInDarkMode: 60 },
      });
    });
  });

  it("places the slider at the bottom of E-Reader Appearance after mode and theme controls", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening");
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { libraryCall } = renderSettingsWithFormatting(settings);
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    expandReaderAppearance();

    const slider = screen.getByRole("slider", { name: "Dim images in Dark mode" });
    const modeRow = screen.getByTestId("reader-appearance-row");
    const customThemeModeRow = screen.getByTestId("reader-custom-theme-mode-row");
    const presetRow = screen.getByTestId("reader-custom-preset-row");

    for (const control of [modeRow, customThemeModeRow, presetRow]) {
      expect(
        Boolean(control.compareDocumentPosition(slider) & Node.DOCUMENT_POSITION_FOLLOWING),
      ).toBe(true);
    }
  });

  it("places the slider after the mode row when no custom Reader Themes exist", async () => {
    const { libraryCall } = renderSettingsWithFormatting(structuredClone(DEFAULT_APP_SETTINGS));
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    expandReaderAppearance();

    const slider = screen.getByRole("slider", { name: "Dim images in Dark mode" });
    const modeRow = screen.getByTestId("reader-appearance-row");
    expect(
      Boolean(modeRow.compareDocumentPosition(slider) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);
    expect(screen.queryByTestId("reader-custom-theme-mode-row")).not.toBeInTheDocument();
  });

  it("shows the conditional Custom Theme selector and edit action for an active custom Reader Theme", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const first = createReaderTheme("theme-reader-1", "Cozy Evening");
    const second = createReaderTheme("theme-reader-2", "Warm Sepia", { baseMode: "light" });
    settings.appearance.readerTheme = {
      activeCustomThemeId: first.id,
      customThemes: [first, second],
    };
    const { onUpdateSettings, libraryCall } = renderSettingsWithFormatting(settings);
    expandReaderAppearance();

    expect(screen.getByLabelText("Mode")).toHaveValue("system");
    expect(screen.getByTestId("reader-single-theme-override-note")).toHaveTextContent(
      "Single Theme overrides Light, Dark, and System.",
    );
    const slider = screen.getByRole("slider", { name: "Dim images in Dark mode" });
    expect(slider).toBeVisible();
    expect(slider).toHaveValue("30");
    fireEvent.change(slider, { target: { value: "35" } });
    expect(slider).toHaveValue("35");
    await waitFor(() => {
      expect(libraryCall).toHaveBeenLastCalledWith({
        method: "updateReaderFormatting",
        patch: { dimImagesInDarkMode: 35 },
      });
    });
    const customThemeSelect = screen.getByLabelText("Custom Theme");
    expect(customThemeSelect.tagName).toBe("SELECT");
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

  it("maps Mode values to Reader Formatting presets without clearing custom Reader Theme selections", async () => {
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
    expect(screen.getByLabelText("Mode")).toHaveValue("system");

    fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "light" } });
    expect(libraryCall).toHaveBeenCalledWith({
      method: "updateReaderFormatting",
      patch: { surfaceTheme: "paper", matchSystemTheme: false },
    });
    expect(screen.getByLabelText("Mode")).toHaveValue("light");
    expect(screen.getByLabelText("Custom Theme")).toHaveValue(theme.id);
    expect(onUpdateSettings).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "dark" } });
    expect(libraryCall).toHaveBeenCalledWith({
      method: "updateReaderFormatting",
      patch: { surfaceTheme: "obsidian", matchSystemTheme: false },
    });
    expect(screen.getByLabelText("Mode")).toHaveValue("dark");
    expect(screen.getByLabelText("Custom Theme")).toHaveValue(theme.id);

    fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "system" } });
    expect(libraryCall).toHaveBeenCalledWith({
      method: "updateReaderFormatting",
      patch: { matchSystemTheme: true },
    });
    expect(screen.getByLabelText("Mode")).toHaveValue("system");
    expect(onUpdateSettings).not.toHaveBeenCalled();
  });

  it("keeps the custom Reader Theme editor visible for saved themes and hides it when the library is empty", async () => {
    const withCustom = structuredClone(DEFAULT_APP_SETTINGS);
    const first = createReaderTheme("theme-reader-1", "Cozy Evening");
    const second = createReaderTheme("theme-reader-2", "Warm Sepia", { baseMode: "light" });
    withCustom.appearance.readerTheme = {
      activeCustomThemeId: null,
      customThemes: [first, second],
    };
    const firstRender = renderSettingsWithFormatting(withCustom);
    expandReaderAppearance();
    const customThemeSelect = screen.getByLabelText("Custom Theme");
    expect(customThemeSelect).toHaveValue("");
    expect(
      Array.from(customThemeSelect.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["Select a theme", "Cozy Evening", "Warm Sepia"]);
    fireEvent.change(customThemeSelect, { target: { value: first.id } });
    expect(firstRender.onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        readerTheme: { activeCustomThemeId: first.id, customThemes: [first, second] },
      },
    });
    expect(customThemeSelect).toHaveValue(first.id);
    fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "dark" } });
    expect(firstRender.onUpdateSettings).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Custom Theme")).toBeVisible();
    cleanup();

    renderSettingsWithFormatting(structuredClone(DEFAULT_APP_SETTINGS));
    expandReaderAppearance();
    expect(screen.queryByLabelText("Custom Theme")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("radiogroup", { name: "Custom Reader Theme Mode" }),
    ).not.toBeInTheDocument();
  });

  it("shows Warm as an active override in E-Reader Appearance and clears it by choosing a mode without resetting custom selections", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createReaderTheme("theme-reader-1", "Cozy Evening", {
      colors: { pageBackground: "#f6efe0", pageText: "#2a2620" },
    });
    settings.appearance.readerTheme = { activeCustomThemeId: theme.id, customThemes: [theme] };
    const { onUpdateSettings, libraryCall } = renderSettingsWithFormatting(settings, {
      initialFormatting: { surfaceTheme: "warm", matchSystemTheme: false },
    });
    await waitFor(() => {
      expect(libraryCall).toHaveBeenCalledWith({ method: "getReaderFormatting" });
    });
    expandReaderAppearance();

    const mode = screen.getByLabelText("Mode");
    expect(mode).toHaveValue("");
    expect(Array.from(mode.querySelectorAll("option")).map((option) => option.textContent)).toEqual(
      ["Choose mode", "Light", "Dark", "System"],
    );
    expect(screen.getByTestId("reader-warm-override-badge")).toHaveTextContent("Warm override");
    expect(screen.getByTestId("reader-warm-override-note")).toHaveTextContent(
      "Warm overrides your Reader Theme slots and Single Theme. Choose Light, Dark, or System to leave Warm.",
    );

    fireEvent.change(mode, { target: { value: "dark" } });
    expect(libraryCall).toHaveBeenCalledWith({
      method: "updateReaderFormatting",
      patch: { surfaceTheme: "obsidian", matchSystemTheme: false },
    });
    expect(mode).toHaveValue("dark");
    expect(screen.queryByTestId("reader-warm-override-badge")).not.toBeInTheDocument();
    expect(screen.queryByTestId("reader-warm-override-note")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Custom Theme")).toHaveValue(theme.id);
    expect(onUpdateSettings).not.toHaveBeenCalled();

    const updateCallsBefore = libraryCall.mock.calls.filter(
      ([request]) => request.method === "updateReaderFormatting",
    ).length;
    fireEvent.change(mode, { target: { value: "warm" } });
    expect(
      libraryCall.mock.calls.filter(([request]) => request.method === "updateReaderFormatting"),
    ).toHaveLength(updateCallsBefore);
  });

  it("opens the E-Reader Themes modal from the brush button, shows the empty state, and returns focus on Done", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    renderSettingsWithFormatting(settings);
    expandReaderAppearance();

    const brush = screen.getByRole("button", { name: "Manage E-Reader Themes" });
    fireEvent.click(brush);
    const dialog = screen.getByRole("dialog", { name: "E-Reader Themes" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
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
});
