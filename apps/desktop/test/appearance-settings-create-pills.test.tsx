// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";

import { describe, expect, it } from "vitest";

import {
  createCustomTheme,
  openThemeModal,
  renderSettings,
} from "./helpers/appearance-settings-fixtures.js";

describe("appearance settings create pills", () => {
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
    expect(screen.getByLabelText("App Appearance")).toHaveValue("system");
    expect(screen.getByTestId("app-single-theme-override-note")).toBeVisible();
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
});
