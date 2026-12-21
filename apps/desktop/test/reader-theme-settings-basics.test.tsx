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
