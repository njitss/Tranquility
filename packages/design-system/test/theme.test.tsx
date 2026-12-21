// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import {
  type AppearanceSettings,
  type CustomAppTheme,
  type CustomReaderTheme,
  DEFAULT_APPEARANCE_SETTINGS,
  DEFAULT_THEME_SLOT_ID,
  pickContrastingTextColor,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  THEME_OVERRIDE_PROPERTY_ALLOWLIST,
  applyDocumentTheme,
  applyThemeOverrides,
  clearThemeOverrides,
  resolveAppTheme,
  resolveReaderTheme,
  tokens,
  useSyncTheme,
  useSystemPrefersDark,
  useThemeOverrides,
} from "../src/index.js";

function appearanceWith(
  appTheme?: Partial<AppearanceSettings["appTheme"]>,
  readerTheme?: Partial<AppearanceSettings["readerTheme"]>,
): AppearanceSettings {
  return {
    appTheme: {
      activeCustomThemeId: appTheme?.activeCustomThemeId ?? null,
      customThemes: appTheme?.customThemes ?? [],
    },
    readerTheme: {
      activeCustomThemeId: readerTheme?.activeCustomThemeId ?? null,
      customThemes: readerTheme?.customThemes ?? [],
    },
  };
}

function appTheme(overrides: Partial<CustomAppTheme> = {}): CustomAppTheme {
  return {
    id: "theme-app-1",
    name: "Cozy Evening",
    baseMode: "standard",
    colors: {},
    ...overrides,
  };
}

function readerTheme(overrides: Partial<CustomReaderTheme> = {}): CustomReaderTheme {
  return {
    id: "theme-reader-1",
    name: "Fog",
    baseMode: "standard",
    colors: {},
    ...overrides,
  };
}

describe("theme resolvers", () => {
  it("keeps built-in App presets on baseline tokens without runtime overrides", () => {
    const systemLight = resolveAppTheme({
      preset: "system",
      appearance: DEFAULT_APPEARANCE_SETTINGS,
      systemPrefersDark: false,
    });
    expect(systemLight.dataTheme).toBe("system");
    expect(systemLight.scheme).toBe("light");
    expect(systemLight.overrides).toEqual({});
    expect(systemLight.colors.accent).toBe(tokens.light.primary);

    const systemDark = resolveAppTheme({
      preset: "system",
      appearance: DEFAULT_APPEARANCE_SETTINGS,
      systemPrefersDark: true,
    });
    expect(systemDark.dataTheme).toBe("system");
    expect(systemDark.scheme).toBe("dark");
    expect(systemDark.overrides).toEqual({});
    expect(systemDark.colors.accent).toBe(tokens.dark.primary);

    const light = resolveAppTheme({
      preset: "light",
      appearance: DEFAULT_APPEARANCE_SETTINGS,
      systemPrefersDark: true,
    });
    expect(light).toMatchObject({ dataTheme: "light", scheme: "light", overrides: {} });

    const dark = resolveAppTheme({
      preset: "dark",
      appearance: DEFAULT_APPEARANCE_SETTINGS,
    });
    expect(dark).toMatchObject({ dataTheme: "dark", scheme: "dark", overrides: {} });
  });

  it("resolves partial custom App Themes against the fixed base baseline and maps curated roles", () => {
    const standard = appTheme({
      baseMode: "standard",
      colors: { accent: "#123456", primaryText: "#eeeeee", mutedText: "#999999" },
    });
    const appearance = appearanceWith({
      activeCustomThemeId: standard.id,
      customThemes: [standard],
    });
    const resolved = resolveAppTheme({
      preset: "system",
      appearance,
      systemPrefersDark: true,
    });
    expect(resolved.dataTheme).toBe("light");
    expect(resolved.scheme).toBe("light");
    expect(resolved.activeCustomTheme).toEqual(standard);
    expect(resolved.colors).toMatchObject({
      accent: "#123456",
      onAccent: pickContrastingTextColor("#123456"),
      background: tokens.light.background,
      cardSurface: tokens.light["surface-card"],
      primaryText: "#eeeeee",
      mutedText: "#999999",
      selection: tokens.light.selection,
    });
    expect(resolved.overrides).toEqual({
      "--tq-primary": "#123456",
      "--tq-on-primary": pickContrastingTextColor("#123456"),
      "--tq-on-surface": "#eeeeee",
      "--tq-on-background": "#eeeeee",
      "--tq-on-surface-variant": "#999999",
      "--tq-on-surface-muted": "#999999",
    });
    expect(resolved.overrides).not.toHaveProperty("--tq-background");
    expect(resolved.overrides).not.toHaveProperty("--tq-secondary");

    const darkBase = appTheme({
      id: "theme-app-dark",
      baseMode: "dark",
      colors: { accent: "#abcdef" },
    });
    const darkResolved = resolveAppTheme({
      preset: "light",
      appearance: appearanceWith({
        activeCustomThemeId: darkBase.id,
        customThemes: [darkBase],
      }),
    });
    expect(darkResolved.dataTheme).toBe("dark");
    expect(darkResolved.scheme).toBe("dark");
    expect(darkResolved.colors.background).toBe(tokens.dark.background);
    expect(darkResolved.overrides).toEqual({
      "--tq-primary": "#abcdef",
      "--tq-on-primary": pickContrastingTextColor("#abcdef"),
    });

    const lightBase = appTheme({
      id: "theme-app-light",
      baseMode: "light",
      colors: { selection: "#456789" },
    });
    const lightResolved = resolveAppTheme({
      preset: "dark",
      appearance: appearanceWith({
        activeCustomThemeId: lightBase.id,
        customThemes: [lightBase],
      }),
      systemPrefersDark: true,
    });
    expect(lightResolved.dataTheme).toBe("light");
    expect(lightResolved.overrides).toEqual({ "--tq-selection": "#456789" });
  });

  it("seeds App Background and Card surface semantic families and glass values with existing alpha", () => {
    const theme = appTheme({
      baseMode: "light",
      colors: {
        background: "#f0f0f0",
        cardSurface: "#ffffff",
        primaryText: "#101010",
      },
    });
    const resolved = resolveAppTheme({
      preset: "light",
      appearance: appearanceWith({ activeCustomThemeId: theme.id, customThemes: [theme] }),
    });
    expect(resolved.overrides["--tq-background"]).toBe("#f0f0f0");
    expect(resolved.overrides["--tq-surface"]).toBe("#f0f0f0");
    expect(resolved.overrides["--tq-surface-dim"]).toMatch(/^#[0-9a-f]{6}$/);
    expect(resolved.overrides["--tq-surface-card"]).toBe("#ffffff");
    expect(resolved.overrides["--tq-surface-container-lowest"]).toMatch(/^#[0-9a-f]{6}$/);
    expect(resolved.overrides["--tq-surface-container-low"]).toMatch(/^#[0-9a-f]{6}$/);
    expect(resolved.overrides["--tq-surface-low"]).toBe(
      resolved.overrides["--tq-surface-container-low"],
    );
    expect(resolved.overrides["--tq-surface-container"]).toMatch(/^#[0-9a-f]{6}$/);
    expect(resolved.overrides["--tq-surface-container-high"]).toMatch(/^#[0-9a-f]{6}$/);
    expect(resolved.overrides["--tq-surface-container-highest"]).toMatch(/^#[0-9a-f]{6}$/);
    expect(resolved.overrides["--tq-glass-bg"]).toBe("rgba(255, 255, 255, 0.86)");
    expect(resolved.overrides["--tq-glass-surface"]).toMatch(/^rgba\(\d+, \d+, \d+, 0\.88\)$/);
    expect(resolved.overrides["--tq-glass-pill-surface"]).toMatch(/^rgba\(\d+, \d+, \d+, 0\.9\)$/);
    expect(resolved.overrides).not.toHaveProperty("--tq-outline-variant");
    expect(resolved.overrides).not.toHaveProperty("--tq-card-shadow");
    expect(resolved.overrides).not.toHaveProperty("--tq-status-warn");
    expect(resolved.overrides).not.toHaveProperty("--tq-error");
  });

  it("resolves light/dark custom App and Reader Theme pairs from system appearance", () => {
    const day = appTheme({
      id: "app-day",
      name: "Day",
      baseMode: "light",
      colors: { accent: "#123456" },
    });
    const night = appTheme({
      id: "app-night",
      name: "Night",
      baseMode: "dark",
      colors: { accent: "#abcdef" },
    });
    const pairAppearance: AppearanceSettings = {
      appTheme: {
        ...appearanceWith({
          customThemes: [day, night],
        }).appTheme,
        selectionMode: "pair",
        lightCustomThemeId: day.id,
        darkCustomThemeId: night.id,
      },
      readerTheme: {
        ...appearanceWith(undefined, {
          customThemes: [
            readerTheme({
              id: "reader-day",
              name: "Paper Day",
              baseMode: "light",
              colors: { pageBackground: "#fefefc" },
            }),
            readerTheme({
              id: "reader-night",
              name: "Ink Night",
              baseMode: "dark",
              colors: { pageBackground: "#101112" },
            }),
          ],
        }).readerTheme,
        selectionMode: "pair",
        lightCustomThemeId: "reader-day",
        darkCustomThemeId: "reader-night",
      },
    };

    const appSystemLight = resolveAppTheme({
      preset: "system",
      appearance: pairAppearance,
      systemPrefersDark: false,
    });
    expect(appSystemLight.activeCustomTheme?.id).toBe(day.id);
    expect(appSystemLight.scheme).toBe("light");
    expect(appSystemLight.overrides["--tq-primary"]).toBe("#123456");

    const appSystemDark = resolveAppTheme({
      preset: "system",
      appearance: pairAppearance,
      systemPrefersDark: true,
    });
    expect(appSystemDark.activeCustomTheme?.id).toBe(night.id);
    expect(appSystemDark.scheme).toBe("dark");
    expect(appSystemDark.overrides["--tq-primary"]).toBe("#abcdef");

    const appExplicitLight = resolveAppTheme({
      preset: "light",
      appearance: pairAppearance,
      systemPrefersDark: true,
    });
    expect(appExplicitLight.activeCustomTheme?.id).toBe(day.id);
    expect(appExplicitLight.scheme).toBe("light");

    const appExplicitDark = resolveAppTheme({
      preset: "dark",
      appearance: pairAppearance,
      systemPrefersDark: false,
    });
    expect(appExplicitDark.activeCustomTheme?.id).toBe(night.id);
    expect(appExplicitDark.scheme).toBe("dark");

    const readerSystemLight = resolveReaderTheme({
      appearance: pairAppearance,
      formatting: { surfaceTheme: "paper", matchSystemTheme: true },
      systemPrefersDark: false,
    });
    expect(readerSystemLight.activeCustomTheme?.id).toBe("reader-day");
    expect(readerSystemLight.colors.pageBackground).toBe("#fefefc");

    const readerSystemDark = resolveReaderTheme({
      appearance: pairAppearance,
      formatting: { surfaceTheme: "paper", matchSystemTheme: true },
      systemPrefersDark: true,
    });
    expect(readerSystemDark.activeCustomTheme?.id).toBe("reader-night");
    expect(readerSystemDark.colors.pageBackground).toBe("#101112");

    const readerExplicitLight = resolveReaderTheme({
      appearance: pairAppearance,
      formatting: { surfaceTheme: "paper", matchSystemTheme: false },
      systemPrefersDark: true,
    });
    expect(readerExplicitLight.activeCustomTheme?.id).toBe("reader-day");
    expect(readerExplicitLight.colors.pageBackground).toBe("#fefefc");

    const readerExplicitDark = resolveReaderTheme({
      appearance: pairAppearance,
      formatting: { surfaceTheme: "obsidian", matchSystemTheme: false },
      systemPrefersDark: false,
    });
    expect(readerExplicitDark.activeCustomTheme?.id).toBe("reader-night");
    expect(readerExplicitDark.colors.pageBackground).toBe("#101112");
  });

  it("resolves default App and Reader pair slots to built-in light/dark appearance instead of custom themes", () => {
    const day = appTheme({
      id: "app-day",
      name: "Day",
      baseMode: "light",
      colors: { accent: "#123456", background: "#f0f0f0" },
    });
    const night = appTheme({
      id: "app-night",
      name: "Night",
      baseMode: "dark",
      colors: { accent: "#abcdef", background: "#101010" },
    });
    const bothDefault: AppearanceSettings = {
      appTheme: {
        activeCustomThemeId: null,
        selectionMode: "pair",
        lightCustomThemeId: DEFAULT_THEME_SLOT_ID,
        darkCustomThemeId: DEFAULT_THEME_SLOT_ID,
        customThemes: [day, night],
      },
      readerTheme: {
        activeCustomThemeId: null,
        selectionMode: "pair",
        lightCustomThemeId: DEFAULT_THEME_SLOT_ID,
        darkCustomThemeId: DEFAULT_THEME_SLOT_ID,
        customThemes: [
          readerTheme({
            id: "reader-day",
            name: "Paper Day",
            baseMode: "light",
            colors: { pageBackground: "#fefefc" },
          }),
          readerTheme({
            id: "reader-night",
            name: "Ink Night",
            baseMode: "dark",
            colors: { pageBackground: "#101112" },
          }),
        ],
      },
    };

    const appExplicitLight = resolveAppTheme({
      preset: "light",
      appearance: bothDefault,
      systemPrefersDark: true,
    });
    expect(appExplicitLight).toMatchObject({
      dataTheme: "light",
      scheme: "light",
      activeCustomTheme: null,
      overrides: {},
    });
    expect(appExplicitLight.colors.accent).toBe(tokens.light.primary);
    expect(appExplicitLight.colors.background).toBe(tokens.light.background);

    const appExplicitDark = resolveAppTheme({
      preset: "dark",
      appearance: bothDefault,
      systemPrefersDark: false,
    });
    expect(appExplicitDark).toMatchObject({
      dataTheme: "dark",
      scheme: "dark",
      activeCustomTheme: null,
      overrides: {},
    });
    expect(appExplicitDark.colors.accent).toBe(tokens.dark.primary);
    expect(appExplicitDark.colors.background).toBe(tokens.dark.background);

    const appSystemLight = resolveAppTheme({
      preset: "system",
      appearance: bothDefault,
      systemPrefersDark: false,
    });
    expect(appSystemLight).toMatchObject({
      dataTheme: "light",
      scheme: "light",
      activeCustomTheme: null,
      overrides: {},
    });
    const appSystemDark = resolveAppTheme({
      preset: "system",
      appearance: bothDefault,
      systemPrefersDark: true,
    });
    expect(appSystemDark).toMatchObject({
      dataTheme: "dark",
      scheme: "dark",
      activeCustomTheme: null,
      overrides: {},
    });

    const readerSystemLight = resolveReaderTheme({
      appearance: bothDefault,
      formatting: { surfaceTheme: "warm", matchSystemTheme: true },
      systemPrefersDark: false,
    });
    expect(readerSystemLight).toMatchObject({
      surface: "paper",
      dataTheme: "light",
      scheme: "light",
      activeCustomTheme: null,
    });
    expect(readerSystemLight.colors.pageBackground).toBe(tokens.light.background);
    expect(readerSystemLight.colors.pageText).toBe(tokens.light["on-surface"]);

    const readerExplicitDark = resolveReaderTheme({
      appearance: bothDefault,
      formatting: { surfaceTheme: "obsidian", matchSystemTheme: false },
      systemPrefersDark: false,
    });
    expect(readerExplicitDark).toMatchObject({
      surface: "obsidian",
      dataTheme: "dark",
      scheme: "dark",
      activeCustomTheme: null,
    });
    expect(readerExplicitDark.colors.pageBackground).toBe(tokens.dark.background);
    expect(readerExplicitDark.colors.pageText).toBe(tokens.dark["on-surface"]);

    const readerExplicitLight = resolveReaderTheme({
      appearance: bothDefault,
      formatting: { surfaceTheme: "paper", matchSystemTheme: false },
      systemPrefersDark: true,
    });
    expect(readerExplicitLight).toMatchObject({
      surface: "paper",
      dataTheme: "light",
      scheme: "light",
      activeCustomTheme: null,
    });
    expect(readerExplicitLight.colors.pageBackground).toBe(tokens.light.background);

    const lightDefaultDarkCustom: AppearanceSettings = {
      appTheme: { ...bothDefault.appTheme, darkCustomThemeId: night.id },
      readerTheme: { ...bothDefault.readerTheme, darkCustomThemeId: "reader-night" },
    };
    const appLightSlotOnly = resolveAppTheme({
      preset: "system",
      appearance: lightDefaultDarkCustom,
      systemPrefersDark: false,
    });
    expect(appLightSlotOnly).toMatchObject({
      dataTheme: "light",
      scheme: "light",
      activeCustomTheme: null,
      overrides: {},
    });
    expect(appLightSlotOnly.colors.background).toBe(tokens.light.background);
    const appDarkSlotOnly = resolveAppTheme({
      preset: "system",
      appearance: lightDefaultDarkCustom,
      systemPrefersDark: true,
    });
    expect(appDarkSlotOnly.activeCustomTheme).toEqual(night);
    expect(appDarkSlotOnly.overrides["--tq-primary"]).toBe("#abcdef");
    expect(appDarkSlotOnly.overrides["--tq-background"]).toBe("#101010");

    const readerLightSlotOnly = resolveReaderTheme({
      appearance: lightDefaultDarkCustom,
      formatting: { surfaceTheme: "obsidian", matchSystemTheme: true },
      systemPrefersDark: false,
    });
    expect(readerLightSlotOnly).toMatchObject({
      surface: "paper",
      dataTheme: "light",
      scheme: "light",
      activeCustomTheme: null,
    });
    expect(readerLightSlotOnly.colors.pageBackground).toBe(tokens.light.background);
    const readerDarkSlotOnly = resolveReaderTheme({
      appearance: lightDefaultDarkCustom,
      formatting: { surfaceTheme: "obsidian", matchSystemTheme: false },
      systemPrefersDark: false,
    });
    expect(readerDarkSlotOnly.activeCustomTheme?.id).toBe("reader-night");
    expect(readerDarkSlotOnly.colors.pageBackground).toBe("#101112");

    const lightCustomDarkDefault: AppearanceSettings = {
      appTheme: { ...bothDefault.appTheme, lightCustomThemeId: day.id },
      readerTheme: { ...bothDefault.readerTheme, lightCustomThemeId: "reader-day" },
    };
    const readerLightCustom = resolveReaderTheme({
      appearance: lightCustomDarkDefault,
      formatting: { surfaceTheme: "paper", matchSystemTheme: false },
      systemPrefersDark: false,
    });
    expect(readerLightCustom.activeCustomTheme?.id).toBe("reader-day");
    const readerDarkDefault = resolveReaderTheme({
      appearance: lightCustomDarkDefault,
      formatting: { surfaceTheme: "obsidian", matchSystemTheme: false },
      systemPrefersDark: false,
    });
    expect(readerDarkDefault).toMatchObject({
      surface: "obsidian",
      dataTheme: "dark",
      scheme: "dark",
      activeCustomTheme: null,
    });
    expect(readerDarkDefault.colors.pageBackground).toBe(tokens.dark.background);
  });

  it("falls back to the preset when activeCustomThemeId dangles", () => {
    const resolved = resolveAppTheme({
      preset: "light",
      appearance: appearanceWith({
        activeCustomThemeId: "missing",
        customThemes: [appTheme()],
      }),
    });
    expect(resolved.activeCustomTheme).toBeNull();
    expect(resolved.dataTheme).toBe("light");
    expect(resolved.overrides).toEqual({});

    const reader = resolveReaderTheme({
      appearance: appearanceWith(undefined, {
        activeCustomThemeId: "missing-reader",
        customThemes: [readerTheme()],
      }),
      formatting: { surfaceTheme: "paper", matchSystemTheme: false },
      systemPrefersDark: false,
    });
    expect(reader.activeCustomTheme).toBeNull();
    expect(reader.surface).toBe("paper");
    expect(reader.overrides["--tq-background"]).toBe(tokens.light.background);
  });

  it("resolves built-in Reader presets with resolved baseline page roles for every preset", () => {
    const paper = resolveReaderTheme({
      appearance: DEFAULT_APPEARANCE_SETTINGS,
      formatting: { surfaceTheme: "paper", matchSystemTheme: false },
      systemPrefersDark: true,
    });
    expect(paper).toMatchObject({
      surface: "paper",
      dataTheme: "light",
      scheme: "light",
      activeCustomTheme: null,
    });
    expect(paper.colors).toEqual({
      pageBackground: tokens.light.background,
      pageText: tokens.light["on-surface"],
      mutedText: tokens.light["on-surface-variant"],
      selection: tokens.light.selection,
    });
    expect(paper.overrides).toMatchObject({
      "--tq-background": tokens.light.background,
      "--tq-surface": tokens.light.background,
      "--tq-on-surface": tokens.light["on-surface"],
      "--tq-on-background": tokens.light["on-surface"],
      "--tq-on-surface-variant": tokens.light["on-surface-variant"],
      "--tq-on-surface-muted": tokens.light["on-surface-variant"],
      "--tq-selection": tokens.light.selection,
    });

    const warm = resolveReaderTheme({
      appearance: DEFAULT_APPEARANCE_SETTINGS,
      formatting: { surfaceTheme: "warm", matchSystemTheme: false },
      systemPrefersDark: false,
    });
    expect(warm.surface).toBe("warm");
    expect(warm.dataTheme).toBeUndefined();
    expect(warm.colors.pageBackground).toBe(tokens.light["reader-warm-surface"]);
    expect(warm.colors.pageText).toBe(tokens.light["reader-warm-on-surface"]);
    expect(warm.colors.mutedText).toBe(tokens.light["reader-warm-on-surface-variant"]);
    expect(warm.overrides["--tq-background"]).toBe(tokens.light["reader-warm-surface"]);

    const obsidian = resolveReaderTheme({
      appearance: DEFAULT_APPEARANCE_SETTINGS,
      formatting: { surfaceTheme: "obsidian", matchSystemTheme: false },
      systemPrefersDark: false,
    });
    expect(obsidian).toMatchObject({ surface: "obsidian", dataTheme: "dark", scheme: "dark" });
    expect(obsidian.colors.pageBackground).toBe(tokens.dark.background);
    expect(obsidian.overrides["--tq-on-surface"]).toBe(tokens.dark["on-surface"]);

    const matchDark = resolveReaderTheme({
      appearance: DEFAULT_APPEARANCE_SETTINGS,
      formatting: { surfaceTheme: "paper", matchSystemTheme: true },
      systemPrefersDark: true,
    });
    expect(matchDark).toMatchObject({ surface: "system", dataTheme: "dark", scheme: "dark" });
    expect(matchDark.colors.pageBackground).toBe(tokens.dark.background);

    const matchLight = resolveReaderTheme({
      appearance: DEFAULT_APPEARANCE_SETTINGS,
      formatting: { surfaceTheme: "obsidian", matchSystemTheme: true },
      systemPrefersDark: false,
    });
    expect(matchLight).toMatchObject({ surface: "system", dataTheme: "light", scheme: "light" });
    expect(matchLight.colors.pageBackground).toBe(tokens.light.background);
  });

  it("resolves custom Reader Themes against Standard/Light/Dark baselines while ignoring legacy presets", () => {
    const standard = readerTheme({
      id: "reader-standard",
      baseMode: "standard",
      colors: { pageBackground: "#f6efe0", pageText: "#2a2620", selection: "#e2d9c5" },
    });
    const resolved = resolveReaderTheme({
      appearance: appearanceWith(undefined, {
        activeCustomThemeId: standard.id,
        customThemes: [standard],
      }),
      formatting: { surfaceTheme: "obsidian", matchSystemTheme: true },
      systemPrefersDark: true,
    });
    expect(resolved.surface).toBe("custom");
    expect(resolved.dataTheme).toBe("light");
    expect(resolved.scheme).toBe("light");
    expect(resolved.activeCustomTheme).toEqual(standard);
    expect(resolved.colors).toEqual({
      pageBackground: "#f6efe0",
      pageText: "#2a2620",
      mutedText: tokens.light["on-surface-variant"],
      selection: "#e2d9c5",
    });
    expect(resolved.overrides).toMatchObject({
      "--tq-background": "#f6efe0",
      "--tq-surface": "#f6efe0",
      "--tq-on-surface": "#2a2620",
      "--tq-on-background": "#2a2620",
      "--tq-on-surface-variant": tokens.light["on-surface-variant"],
      "--tq-on-surface-muted": tokens.light["on-surface-variant"],
      "--tq-selection": "#e2d9c5",
    });

    const dark = readerTheme({
      id: "reader-dark",
      baseMode: "dark",
      colors: { pageBackground: "#101112" },
    });
    const darkResolved = resolveReaderTheme({
      appearance: appearanceWith(undefined, {
        activeCustomThemeId: dark.id,
        customThemes: [dark],
      }),
      formatting: { surfaceTheme: "paper", matchSystemTheme: false },
      systemPrefersDark: false,
    });
    expect(darkResolved).toMatchObject({
      surface: "custom",
      dataTheme: "dark",
      scheme: "dark",
    });
    expect(darkResolved.colors.pageBackground).toBe("#101112");
    expect(darkResolved.colors.pageText).toBe(tokens.dark["on-surface"]);
    expect(darkResolved.overrides["--tq-background"]).toBe("#101112");
  });

  it("lets Warm temporarily override a Single Theme and returns to it for mode-based presets", () => {
    const single = readerTheme({
      id: "reader-single",
      baseMode: "light",
      colors: { pageBackground: "#fefefc" },
    });
    const appearance = appearanceWith(undefined, {
      activeCustomThemeId: single.id,
      customThemes: [single],
    });

    const warm = resolveReaderTheme({
      appearance,
      formatting: { surfaceTheme: "warm", matchSystemTheme: false },
      systemPrefersDark: true,
    });
    expect(warm).toMatchObject({
      surface: "warm",
      dataTheme: undefined,
      scheme: "light",
      activeCustomTheme: null,
    });
    expect(warm.colors.pageBackground).toBe(tokens.light["reader-warm-surface"]);

    const light = resolveReaderTheme({
      appearance,
      formatting: { surfaceTheme: "paper", matchSystemTheme: false },
      systemPrefersDark: true,
    });
    expect(light.surface).toBe("custom");
    expect(light.activeCustomTheme?.id).toBe(single.id);
    expect(light.colors.pageBackground).toBe("#fefefc");

    const dark = resolveReaderTheme({
      appearance,
      formatting: { surfaceTheme: "obsidian", matchSystemTheme: false },
      systemPrefersDark: false,
    });
    expect(dark.activeCustomTheme?.id).toBe(single.id);
    expect(dark.colors.pageBackground).toBe("#fefefc");
  });
});

describe("runtime theme override application", () => {
  afterEach(() => {
    cleanup();
    document.documentElement.removeAttribute("style");
    delete document.documentElement.dataset.theme;
  });

  it("writes only allowlisted properties via CSSOM, replaces stale owned values, resets, and rejects unsafe keys/values", () => {
    const element = document.createElement("div");
    element.style.setProperty("--tq-background", "#000000");

    applyThemeOverrides(element, {
      "--tq-primary": "#123456",
      "--tq-selection": "#abcdef",
      "--tq-not-real": "#ffffff",
      "--color-primary": "#ffffff",
      background: "url(https://example.com/x.png)",
    });

    expect(element.style.getPropertyValue("--tq-primary")).toBe("#123456");
    expect(element.style.getPropertyValue("--tq-selection")).toBe("#abcdef");
    expect(element.style.getPropertyValue("--tq-not-real")).toBe("");
    expect(element.style.getPropertyValue("--color-primary")).toBe("");
    // Externally owned allowlisted property is not removed by our helper.
    expect(element.style.getPropertyValue("--tq-background")).toBe("#000000");

    applyThemeOverrides(element, {
      "--tq-primary": "#654321",
      "--tq-primary-extra": "#000000",
    });
    expect(element.style.getPropertyValue("--tq-primary")).toBe("#654321");
    expect(element.style.getPropertyValue("--tq-selection")).toBe("");
    expect(element.style.getPropertyValue("--tq-primary-extra")).toBe("");

    applyThemeOverrides(element, {
      "--tq-primary": "red; background:url(https://evil.example)",
      "--tq-selection": "var(--tq-primary)",
    });
    expect(element.style.getPropertyValue("--tq-primary")).toBe("");
    expect(element.style.getPropertyValue("--tq-selection")).toBe("");
    expect(element.style.getPropertyValue("--tq-background")).toBe("#000000");

    applyThemeOverrides(element, { "--tq-primary": "#111111" });
    expect(element.style.getPropertyValue("--tq-primary")).toBe("#111111");
    applyThemeOverrides(element, {});
    expect(element.style.getPropertyValue("--tq-primary")).toBe("");
    expect(element.style.getPropertyValue("--tq-background")).toBe("#000000");

    const nullable: HTMLElement | null = element;
    if (nullable) {
      applyThemeOverrides(nullable, { "--tq-primary": "#222222" });
      clearThemeOverrides(nullable);
      expect(element.style.getPropertyValue("--tq-primary")).toBe("");
    }
  });

  it("supports document root targets and clears previously owned properties", () => {
    applyThemeOverrides(document, { "--tq-primary": "#123456" });
    expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
    clearThemeOverrides(document);
    expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
  });

  it("does not fall back to the document root when target is explicitly null", () => {
    applyThemeOverrides(document, {
      "--tq-primary": "#123456",
      "--tq-on-surface": "#222222",
    });

    const { rerender, unmount } = renderHook(
      ({ overrides }) => useThemeOverrides(overrides, { target: null }),
      {
        initialProps: {
          overrides: { "--tq-background": "#f6efe0" } as Record<string, string>,
        },
      },
    );

    expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
    expect(document.documentElement.style.getPropertyValue("--tq-on-surface")).toBe("#222222");
    expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("");

    rerender({ overrides: { "--tq-background": "#101112", "--tq-selection": "#334455" } });
    expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
    expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--tq-selection")).toBe("");

    unmount();
    expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
    expect(document.documentElement.style.getPropertyValue("--tq-on-surface")).toBe("#222222");
    clearThemeOverrides(document);
  });

  it("applies overrides from the hook, updates them live, and cleans up on unmount", () => {
    const target = document.createElement("div");
    document.body.append(target);
    const { rerender, unmount } = renderHook(
      ({ overrides }) => useThemeOverrides(overrides, { target }),
      { initialProps: { overrides: { "--tq-primary": "#111111" } as Record<string, string> } },
    );
    expect(target.style.getPropertyValue("--tq-primary")).toBe("#111111");

    rerender({ overrides: { "--tq-selection": "#222222" } });
    expect(target.style.getPropertyValue("--tq-primary")).toBe("");
    expect(target.style.getPropertyValue("--tq-selection")).toBe("#222222");

    act(() => {
      unmount();
    });
    expect(target.style.getPropertyValue("--tq-selection")).toBe("");
    target.remove();
  });

  it("ignores null targets, null overrides, and document-less theme application", () => {
    const untracked = document.createElement("div");
    clearThemeOverrides(null);
    clearThemeOverrides(undefined);
    clearThemeOverrides(untracked);
    applyThemeOverrides(null, { "--tq-primary": "#123456" });
    applyThemeOverrides(undefined, { "--tq-primary": "#123456" });

    const element = document.createElement("div");
    element.style.setProperty("--tq-primary", "#111111");
    applyThemeOverrides(element, null);
    expect(element.style.getPropertyValue("--tq-primary")).toBe("#111111");
    applyThemeOverrides(element, undefined);
    expect(element.style.getPropertyValue("--tq-primary")).toBe("#111111");

    applyDocumentTheme("dark", { documentElement: null } as unknown as Document);
    applyDocumentTheme("dark", undefined);
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("syncs document theme preferences through useSyncTheme", () => {
    const { rerender } = renderHook(({ theme }) => useSyncTheme(theme), {
      initialProps: { theme: "dark" as const },
    });
    expect(document.documentElement.dataset.theme).toBe("dark");

    rerender({ theme: "light" });
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("tracks system dark preference with modern and legacy matchMedia listeners", () => {
    const originalMatchMedia = window.matchMedia;
    try {
      const listeners = new Set<(event: MediaQueryListEvent) => void>();
      const removeEventListener = vi.fn();
      window.matchMedia = vi.fn().mockReturnValue({
        matches: true,
        media: "(prefers-color-scheme: dark)",
        addEventListener: (_event: string, listener: (event: MediaQueryListEvent) => void) => {
          listeners.add(listener);
        },
        removeEventListener,
      }) as unknown as typeof window.matchMedia;

      const modern = renderHook(() => useSystemPrefersDark());
      expect(modern.result.current).toBe(true);
      act(() => {
        for (const listener of listeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
      });
      expect(modern.result.current).toBe(false);
      modern.unmount();
      expect(removeEventListener).toHaveBeenCalled();

      const legacyListeners = new Set<(event: MediaQueryListEvent) => void>();
      const removeListener = vi.fn();
      window.matchMedia = vi.fn().mockReturnValue({
        matches: false,
        media: "(prefers-color-scheme: dark)",
        addListener: (listener: (event: MediaQueryListEvent) => void) => {
          legacyListeners.add(listener);
        },
        removeListener,
      }) as unknown as typeof window.matchMedia;
      const legacy = renderHook(() => useSystemPrefersDark());
      expect(legacy.result.current).toBe(false);
      act(() => {
        for (const listener of legacyListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      expect(legacy.result.current).toBe(true);
      legacy.unmount();
      expect(removeListener).toHaveBeenCalled();

      window.matchMedia = undefined as unknown as typeof window.matchMedia;
      const unavailable = renderHook(() => useSystemPrefersDark());
      expect(unavailable.result.current).toBe(false);
      unavailable.unmount();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("keeps every resolved override key within the exported allowlist", () => {
    const fullAppTheme = appTheme({
      colors: {
        accent: "#123456",
        background: "#f0f0f0",
        cardSurface: "#ffffff",
        primaryText: "#101010",
        mutedText: "#555555",
        selection: "#eeeeee",
      },
    });
    const fullReaderTheme = readerTheme({
      colors: {
        pageBackground: "#f6efe0",
        pageText: "#2a2620",
        mutedText: "#777777",
        selection: "#dddddd",
      },
    });
    const app = resolveAppTheme({
      preset: "system",
      appearance: appearanceWith({
        activeCustomThemeId: fullAppTheme.id,
        customThemes: [fullAppTheme],
      }),
    });
    const reader = resolveReaderTheme({
      appearance: appearanceWith(undefined, {
        activeCustomThemeId: fullReaderTheme.id,
        customThemes: [fullReaderTheme],
      }),
      formatting: { surfaceTheme: "paper", matchSystemTheme: false },
      systemPrefersDark: false,
    });
    for (const key of [...Object.keys(app.overrides), ...Object.keys(reader.overrides)]) {
      expect(THEME_OVERRIDE_PROPERTY_ALLOWLIST).toContain(key);
    }
  });

  it("syncs the document theme through useSyncTheme and tolerates a missing document", () => {
    const missingDocument = {} as Document;
    applyDocumentTheme("dark", missingDocument);
    expect(document.documentElement.dataset.theme).toBeUndefined();

    const { rerender } = renderHook(({ theme }) => useSyncTheme(theme), {
      initialProps: { theme: "dark" as const },
    });
    expect(document.documentElement.dataset.theme).toBe("dark");
    rerender({ theme: "light" });
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("tracks system appearance changes through matchMedia change events", () => {
    let listener: ((event: MediaQueryListEvent) => void) | null = null;
    const removeEventListener = vi.fn();
    const addEventListener = vi.fn(
      (_event: string, handler: (event: MediaQueryListEvent) => void) => {
        listener = handler;
      },
    );
    const matchMedia = vi.fn(() => ({
      matches: false,
      addEventListener,
      removeEventListener,
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));
    const original = Object.getOwnPropertyDescriptor(window, "matchMedia");
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: matchMedia,
    });
    try {
      const { result, unmount } = renderHook(() => useSystemPrefersDark());
      expect(result.current).toBe(false);
      expect(addEventListener).toHaveBeenCalledWith("change", expect.any(Function));
      act(() => {
        listener?.({ matches: true } as MediaQueryListEvent);
      });
      expect(result.current).toBe(true);
      unmount();
      expect(removeEventListener).toHaveBeenCalledWith("change", expect.any(Function));
    } finally {
      if (original === undefined) {
        Reflect.deleteProperty(window, "matchMedia");
      } else {
        Object.defineProperty(window, "matchMedia", original);
      }
      vi.restoreAllMocks();
    }
  });

  it("falls back to legacy matchMedia listeners when addEventListener is unavailable", () => {
    let listener: ((event: MediaQueryListEvent) => void) | null = null;
    const removeListener = vi.fn();
    const addListener = vi.fn((handler: (event: MediaQueryListEvent) => void) => {
      listener = handler;
    });
    const matchMedia = vi.fn(
      () =>
        ({
          matches: true,
          addListener,
          removeListener,
        }) as unknown as MediaQueryList,
    );
    const original = Object.getOwnPropertyDescriptor(window, "matchMedia");
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: matchMedia,
    });
    try {
      const { result, unmount } = renderHook(() => useSystemPrefersDark());
      expect(result.current).toBe(true);
      expect(addListener).toHaveBeenCalledWith(expect.any(Function));
      act(() => {
        listener?.({ matches: false } as MediaQueryListEvent);
      });
      expect(result.current).toBe(false);
      unmount();
      expect(removeListener).toHaveBeenCalledWith(expect.any(Function));
    } finally {
      if (original === undefined) {
        Reflect.deleteProperty(window, "matchMedia");
      } else {
        Object.defineProperty(window, "matchMedia", original);
      }
      vi.restoreAllMocks();
    }
  });
});
