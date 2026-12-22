// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/react";
import { type AppSettings, DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import { createCustomTheme, renderSettings } from "./helpers/appearance-settings-fixtures.js";

const COVER_DIMMING_LABEL = "Dim book covers in Dark mode";

describe("appearance settings cover dimming", () => {
  it("shows the checkbox checked by default and persists toggles through partial appearance updates", () => {
    const { onUpdateSettings } = renderSettings(structuredClone(DEFAULT_APP_SETTINGS));

    const checkbox = screen.getByRole("checkbox", { name: COVER_DIMMING_LABEL });
    expect(checkbox).toBeVisible();
    expect(checkbox).toBeChecked();

    fireEvent.click(checkbox);
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: { dimBookCoversInDarkMode: false },
    });
    expect(checkbox).not.toBeChecked();

    fireEvent.click(checkbox);
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: { dimBookCoversInDarkMode: true },
    });
    expect(checkbox).toBeChecked();
  });

  it.each([
    [
      "Light mode",
      (settings: AppSettings) => {
        settings.general.theme = "light";
      },
    ],
    [
      "Dark mode",
      (settings: AppSettings) => {
        settings.general.theme = "dark";
      },
    ],
    [
      "System mode",
      (settings: AppSettings) => {
        settings.general.theme = "system";
      },
    ],
    [
      "custom Single Theme",
      (settings: AppSettings) => {
        settings.general.theme = "dark";
        const theme = createCustomTheme("theme-app-1", "Cozy Evening", { baseMode: "dark" });
        settings.appearance.appTheme = {
          activeCustomThemeId: theme.id,
          selectionMode: "single",
          customThemes: [theme],
        };
      },
    ],
    [
      "custom Light & Dark pair",
      (settings: AppSettings) => {
        const day = createCustomTheme("theme-app-day", "Day", { baseMode: "light" });
        const night = createCustomTheme("theme-app-night", "Night", { baseMode: "dark" });
        settings.appearance.appTheme = {
          activeCustomThemeId: null,
          selectionMode: "pair",
          lightCustomThemeId: day.id,
          darkCustomThemeId: night.id,
          customThemes: [day, night],
        };
      },
    ],
  ])("keeps the checkbox visible and usable in %s", (_state, configure) => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    configure(settings);
    const { onUpdateSettings } = renderSettings(settings);

    const checkbox = screen.getByRole("checkbox", { name: COVER_DIMMING_LABEL });
    expect(checkbox).toBeVisible();
    expect(checkbox).toBeChecked();

    fireEvent.click(checkbox);
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: { dimBookCoversInDarkMode: false },
    });
    expect(checkbox).not.toBeChecked();
  });

  it("reveals the checkbox when searching for cover dimming terms", () => {
    renderSettings(structuredClone(DEFAULT_APP_SETTINGS));
    const search = screen.getByLabelText("Search settings");

    fireEvent.change(search, { target: { value: "book covers" } });
    expect(screen.getByRole("checkbox", { name: COVER_DIMMING_LABEL })).toBeVisible();

    fireEvent.change(search, { target: { value: "Dim book covers in Dark mode" } });
    expect(screen.getByRole("checkbox", { name: COVER_DIMMING_LABEL })).toBeVisible();
  });
});
