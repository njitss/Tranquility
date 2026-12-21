// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { type AppSettings, DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, useAppTheme } from "../src/renderer/src/components/ThemeProvider.js";

function ThemeProbe() {
  const { currentTheme, systemPrefersDark, customAppThemeActive, resolvedAppTheme } = useAppTheme();
  return (
    <output data-testid="theme-probe">
      {currentTheme}:{resolvedAppTheme.scheme}:{resolvedAppTheme.dataTheme}:
      {String(systemPrefersDark)}:{String(customAppThemeActive)}
    </output>
  );
}

function settingsWithTheme(theme: AppSettings["general"]["theme"]): AppSettings {
  const settings = structuredClone(DEFAULT_APP_SETTINGS);
  settings.general.theme = theme;
  return settings;
}

describe("ThemeProvider", () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    cleanup();
    delete document.documentElement.dataset.theme;
    document.documentElement.removeAttribute("style");
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
  });

  it("resolves system, light, and dark modes and synchronizes the document root across consumers", () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        matches: query === "(prefers-color-scheme: dark)",
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(() => false),
      })),
    });

    const { rerender } = render(
      <ThemeProvider settings={settingsWithTheme("system")}>{() => <ThemeProbe />}</ThemeProvider>,
    );

    expect(screen.getByTestId("theme-probe")).toHaveTextContent("system:dark:system:true:false");
    expect(document.documentElement.dataset.theme).toBe("system");

    rerender(
      <ThemeProvider settings={settingsWithTheme("light")}>{() => <ThemeProbe />}</ThemeProvider>,
    );
    expect(screen.getByTestId("theme-probe")).toHaveTextContent("light:light:light:true:false");
    expect(document.documentElement.dataset.theme).toBe("light");

    rerender(
      <ThemeProvider settings={settingsWithTheme("dark")}>{() => <ThemeProbe />}</ThemeProvider>,
    );
    expect(screen.getByTestId("theme-probe")).toHaveTextContent("dark:dark:dark:true:false");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});
