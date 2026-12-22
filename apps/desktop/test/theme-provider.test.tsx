// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { type AppSettings, DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { afterEach, describe, expect, it } from "vitest";
import { ThemeProvider, useAppTheme } from "../src/renderer/src/components/ThemeProvider.js";
import {
  installSystemDarkPreference,
  restoreSystemDarkPreference,
} from "./helpers/match-media-fixtures.js";

function ThemeProbe() {
  const { currentTheme, systemPrefersDark, resolvedAppTheme } = useAppTheme();
  return (
    <output data-testid="theme-probe">
      {currentTheme}:{resolvedAppTheme.scheme}:{resolvedAppTheme.dataTheme}:
      {String(systemPrefersDark)}
    </output>
  );
}

function settingsWithTheme(theme: AppSettings["general"]["theme"]): AppSettings {
  const settings = structuredClone(DEFAULT_APP_SETTINGS);
  settings.general.theme = theme;
  return settings;
}

function DimmingProbe() {
  const { dimBookCoversInDarkMode } = useAppTheme();
  return <output data-testid="dimming-probe">{String(dimBookCoversInDarkMode)}</output>;
}

describe("ThemeProvider", () => {
  afterEach(() => {
    cleanup();
    delete document.documentElement.dataset.theme;
    document.documentElement.removeAttribute("style");
    restoreSystemDarkPreference();
  });

  it("resolves system, light, and dark modes and synchronizes the document root across consumers", () => {
    installSystemDarkPreference(true);

    const { rerender } = render(
      <ThemeProvider settings={settingsWithTheme("system")}>{() => <ThemeProbe />}</ThemeProvider>,
    );

    expect(screen.getByTestId("theme-probe")).toHaveTextContent("system:dark:system:true");
    expect(document.documentElement.dataset.theme).toBe("system");

    rerender(
      <ThemeProvider settings={settingsWithTheme("light")}>{() => <ThemeProbe />}</ThemeProvider>,
    );
    expect(screen.getByTestId("theme-probe")).toHaveTextContent("light:light:light:true");
    expect(document.documentElement.dataset.theme).toBe("light");

    rerender(
      <ThemeProvider settings={settingsWithTheme("dark")}>{() => <ThemeProbe />}</ThemeProvider>,
    );
    expect(screen.getByTestId("theme-probe")).toHaveTextContent("dark:dark:dark:true");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("exposes the dark-mode cover dimming preference, defaulting to enabled", () => {
    const enabled = settingsWithTheme("dark");
    const { rerender } = render(
      <ThemeProvider settings={enabled}>{() => <DimmingProbe />}</ThemeProvider>,
    );
    expect(screen.getByTestId("dimming-probe")).toHaveTextContent("true");

    const disabled = structuredClone(enabled);
    disabled.appearance.dimBookCoversInDarkMode = false;
    rerender(<ThemeProvider settings={disabled}>{() => <DimmingProbe />}</ThemeProvider>);
    expect(screen.getByTestId("dimming-probe")).toHaveTextContent("false");

    rerender(<ThemeProvider settings={null}>{() => <DimmingProbe />}</ThemeProvider>);
    expect(screen.getByTestId("dimming-probe")).toHaveTextContent("true");
  });
});
