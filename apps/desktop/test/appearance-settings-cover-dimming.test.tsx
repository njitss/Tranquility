// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/react";
import { type AppSettings, DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import { createCustomTheme, renderSettings } from "./helpers/appearance-settings-fixtures.js";

const COVER_DIMMING_LABEL = "Dim book covers in Dark mode";

function isAfter(node: Node, reference: Node): boolean {
  return Boolean(reference.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
}

describe("appearance settings cover dimming", () => {
  it("shows a 30% slider by default and persists numeric percentage changes", () => {
    const { onUpdateSettings } = renderSettings(structuredClone(DEFAULT_APP_SETTINGS));

    const slider = screen.getByRole("slider", { name: COVER_DIMMING_LABEL });
    expect(slider).toBeVisible();
    expect(slider).toHaveAttribute("type", "range");
    expect(slider).toHaveAttribute("min", "0");
    expect(slider).toHaveAttribute("max", "100");
    expect(slider).toHaveAttribute("step", "5");
    expect(slider).toHaveValue("30");
    expect(screen.getByText("30%")).toBeVisible();

    fireEvent.change(slider, { target: { value: "55" } });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: { dimBookCoversInDarkMode: 55 },
    });
    expect(slider).toHaveValue("55");
    expect(screen.getByText("55%")).toBeVisible();

    fireEvent.change(slider, { target: { value: "0" } });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: { dimBookCoversInDarkMode: 0 },
    });
    expect(slider).toHaveValue("0");
    expect(screen.getByText("0%")).toBeVisible();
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
  ])("keeps the slider visible and usable in %s", (_state, configure) => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    configure(settings);
    const { onUpdateSettings } = renderSettings(settings);

    const slider = screen.getByRole("slider", { name: COVER_DIMMING_LABEL });
    expect(slider).toBeVisible();
    expect(slider).toHaveValue("30");

    fireEvent.change(slider, { target: { value: "45" } });
    expect(onUpdateSettings).toHaveBeenLastCalledWith({
      appearance: { dimBookCoversInDarkMode: 45 },
    });
    expect(slider).toHaveValue("45");
  });

  it("places the slider at the bottom of App Appearance after mode and theme controls", () => {
    const settings = structuredClone(DEFAULT_APP_SETTINGS);
    const theme = createCustomTheme("theme-app-1", "Cozy Evening", { baseMode: "dark" });
    settings.appearance.appTheme = {
      activeCustomThemeId: theme.id,
      selectionMode: "single",
      customThemes: [theme],
    };
    renderSettings(settings);

    const slider = screen.getByRole("slider", { name: COVER_DIMMING_LABEL });
    const modeRow = screen.getByTestId("app-appearance-row");
    const themeModeRow = screen.getByTestId("app-custom-theme-mode-row");
    const presetRow = screen.getByTestId("app-custom-preset-row");

    expect(isAfter(slider, modeRow)).toBe(true);
    expect(isAfter(slider, themeModeRow)).toBe(true);
    expect(isAfter(slider, presetRow)).toBe(true);
  });

  it("places the slider after the mode row when no custom themes exist", () => {
    renderSettings(structuredClone(DEFAULT_APP_SETTINGS));

    const slider = screen.getByRole("slider", { name: COVER_DIMMING_LABEL });
    const modeRow = screen.getByTestId("app-appearance-row");
    expect(isAfter(slider, modeRow)).toBe(true);
    expect(screen.queryByTestId("app-custom-theme-controls")).not.toBeInTheDocument();
  });

  it("reveals the slider when searching for cover dimming terms", () => {
    renderSettings(structuredClone(DEFAULT_APP_SETTINGS));
    const search = screen.getByLabelText("Search settings");

    fireEvent.change(search, { target: { value: "book covers" } });
    expect(screen.getByRole("slider", { name: COVER_DIMMING_LABEL })).toBeVisible();

    fireEvent.change(search, { target: { value: "Dim book covers in Dark mode" } });
    expect(screen.getByRole("slider", { name: COVER_DIMMING_LABEL })).toBeVisible();
  });
});
