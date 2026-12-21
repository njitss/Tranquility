// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";

import { describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/renderer/src/views/SettingsView.js";
import { renderSettings } from "./helpers/appearance-settings-fixtures.js";

describe("appearance settings basics", () => {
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
    expect(
      Array.from(select.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["Light", "Dark", "System"]);
    expect(select).toHaveValue("system");
    expect(
      within(appSubsection).queryByTestId("app-custom-theme-controls"),
    ).not.toBeInTheDocument();

    const brushButton = within(appSubsection).getByRole("button", { name: "Edit App Theme" });
    expect(brushButton).toHaveAttribute("title", "Edit App Theme");
    expect(brushButton).toHaveAttribute("type", "button");

    expect(
      within(appSubsection).getByRole("button", { name: "About App Appearance" }),
    ).toBeInTheDocument();
  });

  it("maps select values to general.theme presets without clearing a Single Theme override", () => {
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

    expect(onUpdateSettings).toHaveBeenCalledWith({ general: { theme: "light" } });
    expect(screen.getByLabelText("App Appearance")).toHaveValue("light");
    expect(screen.getByLabelText("Custom Theme")).toHaveValue("theme-app-1");
    expect(screen.getByTestId("app-single-theme-override-note")).toHaveTextContent(
      "Single Theme overrides Light, Dark, and System.",
    );

    fireEvent.change(screen.getByLabelText("App Appearance"), { target: { value: "dark" } });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({ general: { theme: "dark" } });
    expect(screen.getByLabelText("App Appearance")).toHaveValue("dark");
    expect(screen.getByLabelText("Custom Theme")).toHaveValue("theme-app-1");

    fireEvent.change(screen.getByLabelText("App Appearance"), { target: { value: "custom" } });
    expect(onUpdateSettings).toHaveBeenCalledTimes(2);
  });

  it("keeps the custom App Theme editor visible in every Mode and changes the selected Single Theme without resetting Mode", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.appearance.appTheme = {
      activeCustomThemeId: "theme-app-1",
      customThemes: [
        { id: "theme-app-1", name: "Cozy Evening", baseMode: "standard", colors: {} },
        { id: "theme-app-2", name: "Forest", baseMode: "dark", colors: {} },
      ],
    };
    const { onUpdateSettings } = renderSettings(settings);

    expect(screen.getByLabelText("App Appearance")).toHaveValue("system");
    expect(screen.getByTestId("app-custom-theme-controls")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Custom Theme"), {
      target: { value: "theme-app-2" },
    });

    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: "theme-app-2",
          customThemes: settings.appearance.appTheme.customThemes,
        },
      },
    });
    expect(screen.getByLabelText("App Appearance")).toHaveValue("system");
    expect(screen.queryByRole("dialog", { name: "Edit Theme" })).not.toBeInTheDocument();
  });

  it("opens the Edit Theme modal from the brush button and returns focus to the brush on Done", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    renderSettings(settings);

    const brushButton = screen.getByRole("button", { name: "Edit App Theme" });
    fireEvent.click(brushButton);

    const dialog = screen.getByRole("dialog", { name: "Edit Theme" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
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

  it("hides the Theme Mode editor when no custom App Themes exist and starts creation from the brush modal", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const { onUpdateSettings } = renderSettings(settings);

    expect(screen.queryByTestId("app-custom-theme-controls")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit App Theme" }));
    const dialog = screen.getByRole("dialog", { name: "Edit Theme" });
    fireEvent.click(within(dialog).getByRole("button", { name: "New Theme" }));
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
});
