// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";

import { describe, expect, it } from "vitest";

import {
  createCustomTheme,
  openThemeModal,
  renderSettings,
} from "./helpers/appearance-settings-fixtures.js";

describe("appearance settings pairs", () => {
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
    expect(within(appSubsection).getByLabelText("App Appearance")).toHaveValue("system");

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

  it("keeps the slot editor visible for default-only pairs and preserves defaults when Mode changes", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.general.theme = "system";
    settings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: "default",
      customThemes: [],
    };
    const { onUpdateSettings } = renderSettings(settings);
    const appSubsection = screen.getByTestId("app-appearance-subsection");

    expect(within(appSubsection).getByLabelText("App Appearance")).toHaveValue("system");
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
    expect(onUpdateSettings).toHaveBeenLastCalledWith({ general: { theme: "light" } });
    expect(within(appSubsection).getByLabelText("Light Theme")).toHaveValue("default");
    expect(within(appSubsection).getByLabelText("Dark Theme")).toHaveValue("default");
  });

  it("shows pair summary, preserves pair metadata on edits, and resets only the deleted slot to default", async () => {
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
      "This removes “Night” from your saved App Themes and resets the Dark Theme slot to Default Dark.",
    );
    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: {
        appTheme: {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: day.id,
          darkCustomThemeId: "default",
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

  it("shows default App Theme slot labels in the pair summary for null or dangling slot IDs", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const day = createCustomTheme("theme-app-day", "Day", { baseMode: "light" });
    settings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: null,
      darkCustomThemeId: "missing-dark",
      customThemes: [day],
    };
    renderSettings(settings);
    const dialog = openThemeModal();

    expect(within(dialog).getByTestId("app-theme-pair-summary")).toHaveTextContent(
      "Light: Default Light · Dark: Default Dark",
    );
  });

  it("resets both slots when deleting an App Theme that fills Light and Dark", async () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const day = createCustomTheme("theme-app-day", "Day", { baseMode: "light" });
    const night = createCustomTheme("theme-app-night", "Night", { baseMode: "dark" });
    settings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: day.id,
      darkCustomThemeId: day.id,
      customThemes: [day, night],
    };
    const { onUpdateSettings } = renderSettings(settings);
    const dialog = openThemeModal();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const confirmDialog = screen.getByRole("alertdialog", { name: "Delete “Day”?" });
    const copy =
      "This removes “Day” from your saved App Themes and resets the Light Theme and Dark Theme slots to Default Light and Default Dark.";
    expect(confirmDialog).toHaveTextContent(copy);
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
      "This removes “Night” from your saved App Themes and resets the Dark Theme slot to Default Dark.";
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
    expect(screen.getByLabelText("App Appearance")).toHaveValue("dark");
    expect(screen.getByLabelText("Light Theme")).toHaveValue("default");
    expect(screen.getByLabelText("Dark Theme")).toHaveValue("default");
    expect(within(dialog).getByText("No custom App Themes yet.")).toBeInTheDocument();
  });
});
