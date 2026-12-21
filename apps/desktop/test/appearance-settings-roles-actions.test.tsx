// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import { DEFAULT_APP_SETTINGS, contrastRatio } from "@tranquility/shared";

import { describe, expect, it } from "vitest";

import {
  createCustomTheme,
  openThemeModal,
  renderSettings,
} from "./helpers/appearance-settings-fixtures.js";

describe("appearance settings roles actions", () => {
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
      "This removes “Cozy Evening” from your saved App Themes and returns the app to your Dark app theme.",
    );
    expect(confirmDialog).toHaveAccessibleDescription(
      "This removes “Cozy Evening” from your saved App Themes and returns the app to your Dark app theme.",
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

  it("shows an unselected Single Theme placeholder after deleting the active theme and lets another theme be activated", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const first = createCustomTheme("theme-app-1", "Cozy Evening");
    const second = createCustomTheme("theme-app-2", "Forest", { baseMode: "dark" });
    settings.general.theme = "dark";
    settings.appearance.appTheme = { activeCustomThemeId: first.id, customThemes: [first, second] };
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Cozy Evening”?" });
    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));

    const customThemeSelect = screen.getByLabelText("Custom Theme");
    expect(customThemeSelect).toHaveValue("");
    expect(
      Array.from(customThemeSelect.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["Select a theme", "Forest"]);
    expect(screen.queryByTestId("app-single-theme-override-note")).not.toBeInTheDocument();
    expect(screen.getByLabelText("App Appearance")).toHaveValue("dark");

    fireEvent.change(customThemeSelect, { target: { value: second.id } });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        appTheme: { activeCustomThemeId: second.id, customThemes: [second] },
      },
    });
    expect(customThemeSelect).toHaveValue(second.id);
    expect(screen.getByTestId("app-single-theme-override-note")).toBeVisible();
  });

  it("allows deleting the last custom App Theme and falls back to the active Mode without resetting it", async () => {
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
      "This removes “Cozy Evening” from your saved App Themes and returns the app to your Dark app theme.",
    );
    expect(confirmDialog).toHaveAccessibleDescription(
      "This removes “Cozy Evening” from your saved App Themes and returns the app to your Dark app theme.",
    );

    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    });

    expect(onUpdateSettings).toHaveBeenCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          customThemes: [],
        },
      },
    });
    expect(screen.getByLabelText("App Appearance")).toHaveValue("dark");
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

  it("switches custom App Themes between a single theme and a light/dark pair while preserving both selections and Mode", async () => {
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
          activeCustomThemeId: day.id,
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
          activeCustomThemeId: day.id,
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
          lightCustomThemeId: day.id,
          darkCustomThemeId: day.id,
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
    expect(onUpdateSettings).toHaveBeenLastCalledWith({ general: { theme: "light" } });
    expect(within(appSubsection).getByLabelText("Light Theme")).toHaveValue(day.id);
    expect(within(appSubsection).getByLabelText("Dark Theme")).toHaveValue(day.id);
  });
});
