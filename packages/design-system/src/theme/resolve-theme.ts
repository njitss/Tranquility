import {
  type AppTheme,
  type AppearanceSettings,
  type CustomAppTheme,
  type CustomReaderTheme,
  DEFAULT_APPEARANCE_SETTINGS,
  type ReaderFormatting,
  compositeHexColor,
  pickContrastingTextColor,
  resolveActiveThemeSelection,
  withAlpha,
} from "@tranquility/shared";
import { tokens } from "../generated/tokens.js";

export type ThemeOverrideMap = Record<string, string>;

export const THEME_OVERRIDE_PROPERTY_ALLOWLIST = [
  "--tq-primary",
  "--tq-on-primary",
  "--tq-background",
  "--tq-surface",
  "--tq-surface-dim",
  "--tq-surface-bright",
  "--tq-surface-card",
  "--tq-surface-container-lowest",
  "--tq-surface-container-low",
  "--tq-surface-low",
  "--tq-surface-container",
  "--tq-surface-container-high",
  "--tq-surface-container-highest",
  "--tq-glass-bg",
  "--tq-glass-surface",
  "--tq-glass-pill-surface",
  "--tq-on-surface",
  "--tq-on-background",
  "--tq-on-surface-variant",
  "--tq-on-surface-muted",
  "--tq-selection",
] as const;

export type ThemeOverrideProperty = (typeof THEME_OVERRIDE_PROPERTY_ALLOWLIST)[number];

export type ResolvedColorScheme = "light" | "dark";

export interface ResolvedAppRoleColors {
  accent: string;
  onAccent: string;
  background: string;
  cardSurface: string;
  primaryText: string;
  mutedText: string;
  selection: string;
}

export interface ResolvedReaderRoleColors {
  pageBackground: string;
  pageText: string;
  mutedText: string;
  selection: string;
}

export interface ResolvedAppTheme {
  dataTheme: "system" | "light" | "dark";
  scheme: ResolvedColorScheme;
  activeCustomTheme: CustomAppTheme | null;
  colors: ResolvedAppRoleColors;
  overrides: ThemeOverrideMap;
}

export type ResolvedReaderSurface = "paper" | "warm" | "obsidian" | "system" | "custom";

export interface ResolvedReaderTheme {
  surface: ResolvedReaderSurface;
  dataTheme: "light" | "dark" | undefined;
  scheme: ResolvedColorScheme;
  activeCustomTheme: CustomReaderTheme | null;
  colors: ResolvedReaderRoleColors;
  overrides: ThemeOverrideMap;
}

export interface ResolveAppThemeInput {
  preset: AppTheme;
  appearance?: AppearanceSettings;
  systemPrefersDark?: boolean;
}

export interface ResolveReaderThemeInput {
  appearance?: AppearanceSettings;
  formatting: Pick<ReaderFormatting, "surfaceTheme" | "matchSystemTheme">;
  systemPrefersDark?: boolean;
}

function appBaselineColors(scheme: ResolvedColorScheme): ResolvedAppRoleColors {
  const baseline = tokens[scheme];
  return {
    accent: baseline.primary,
    onAccent: baseline["on-primary"],
    background: baseline.background,
    cardSurface: baseline["surface-card"],
    primaryText: baseline["on-surface"],
    mutedText: baseline["on-surface-variant"],
    selection: baseline.selection,
  };
}

function readerPaperColors(): ResolvedReaderRoleColors {
  return {
    pageBackground: tokens.light.background,
    pageText: tokens.light["on-surface"],
    mutedText: tokens.light["on-surface-variant"],
    selection: tokens.light.selection,
  };
}

function readerWarmColors(): ResolvedReaderRoleColors {
  return {
    pageBackground: tokens.light["reader-warm-surface"],
    pageText: tokens.light["reader-warm-on-surface"],
    mutedText: tokens.light["reader-warm-on-surface-variant"],
    selection: tokens.light.selection,
  };
}

function readerDarkColors(): ResolvedReaderRoleColors {
  return {
    pageBackground: tokens.dark.background,
    pageText: tokens.dark["on-surface"],
    mutedText: tokens.dark["on-surface-variant"],
    selection: tokens.dark.selection,
  };
}

function deriveSurfaceDim(background: string, scheme: ResolvedColorScheme): string {
  return compositeHexColor(tokens[scheme].shadow, background, scheme === "dark" ? 0.25 : 0.07);
}

function appendBackgroundFamily(
  overrides: ThemeOverrideMap,
  background: string,
  scheme: ResolvedColorScheme,
): void {
  overrides["--tq-background"] = background;
  overrides["--tq-surface"] = background;
  overrides["--tq-surface-dim"] = deriveSurfaceDim(background, scheme);
}

function appendCardSurfaceFamily(
  overrides: ThemeOverrideMap,
  cardSurface: string,
  primaryText: string,
  scheme: ResolvedColorScheme,
): void {
  const mixTowardText = (alpha: number) => compositeHexColor(primaryText, cardSurface, alpha);
  const containerLowest =
    scheme === "dark" ? compositeHexColor(tokens[scheme].shadow, cardSurface, 0.45) : cardSurface;
  const containerLow = scheme === "dark" ? cardSurface : mixTowardText(0.03);
  const container = mixTowardText(0.06);
  const containerHigh = mixTowardText(0.1);
  const containerHighest = mixTowardText(0.15);
  const surfaceBright = scheme === "dark" ? mixTowardText(0.18) : cardSurface;

  overrides["--tq-surface-card"] = cardSurface;
  overrides["--tq-surface-bright"] = surfaceBright;
  overrides["--tq-surface-container-lowest"] = containerLowest;
  overrides["--tq-surface-container-low"] = containerLow;
  overrides["--tq-surface-low"] = containerLow;
  overrides["--tq-surface-container"] = container;
  overrides["--tq-surface-container-high"] = containerHigh;
  overrides["--tq-surface-container-highest"] = containerHighest;

  const glassSurfaceAlpha = scheme === "dark" ? 0.86 : 0.88;
  overrides["--tq-glass-bg"] = withAlpha(cardSurface, 0.86);
  overrides["--tq-glass-surface"] = withAlpha(containerLow, glassSurfaceAlpha);
  overrides["--tq-glass-pill-surface"] = withAlpha(surfaceBright, 0.9);
}

function appOverridesForTheme(
  theme: CustomAppTheme,
  scheme: ResolvedColorScheme,
  colors: ResolvedAppRoleColors,
): ThemeOverrideMap {
  const overrides: ThemeOverrideMap = {};
  if (theme.colors.accent) {
    overrides["--tq-primary"] = colors.accent;
    overrides["--tq-on-primary"] = colors.onAccent;
  }
  if (theme.colors.background) {
    appendBackgroundFamily(overrides, colors.background, scheme);
  }
  if (theme.colors.cardSurface) {
    appendCardSurfaceFamily(overrides, colors.cardSurface, colors.primaryText, scheme);
  }
  if (theme.colors.primaryText) {
    overrides["--tq-on-surface"] = colors.primaryText;
    overrides["--tq-on-background"] = colors.primaryText;
  }
  if (theme.colors.mutedText) {
    overrides["--tq-on-surface-variant"] = colors.mutedText;
    overrides["--tq-on-surface-muted"] = colors.mutedText;
  }
  if (theme.colors.selection) {
    overrides["--tq-selection"] = colors.selection;
  }
  return overrides;
}

export function resolveAppTheme({
  preset,
  appearance = DEFAULT_APPEARANCE_SETTINGS,
  systemPrefersDark = false,
}: ResolveAppThemeInput): ResolvedAppTheme {
  const activeSelection = resolveActiveThemeSelection(appearance.appTheme, {
    mode: preset,
    systemPrefersDark,
  });
  if (activeSelection.kind === "default") {
    const scheme: ResolvedColorScheme = activeSelection.slot === "dark" ? "dark" : "light";
    return {
      dataTheme: scheme,
      scheme,
      activeCustomTheme: null,
      colors: appBaselineColors(scheme),
      overrides: {},
    };
  }
  const activeCustomTheme = activeSelection.kind === "custom" ? activeSelection.theme : null;
  if (!activeCustomTheme) {
    const scheme: ResolvedColorScheme =
      preset === "dark"
        ? "dark"
        : preset === "light"
          ? "light"
          : systemPrefersDark
            ? "dark"
            : "light";
    return {
      dataTheme: preset,
      scheme,
      activeCustomTheme: null,
      colors: appBaselineColors(scheme),
      overrides: {},
    };
  }

  const scheme: ResolvedColorScheme = activeCustomTheme.baseMode === "dark" ? "dark" : "light";
  const baseline = appBaselineColors(scheme);
  const colors: ResolvedAppRoleColors = {
    accent: activeCustomTheme.colors.accent ?? baseline.accent,
    onAccent: activeCustomTheme.colors.accent
      ? pickContrastingTextColor(activeCustomTheme.colors.accent)
      : baseline.onAccent,
    background: activeCustomTheme.colors.background ?? baseline.background,
    cardSurface: activeCustomTheme.colors.cardSurface ?? baseline.cardSurface,
    primaryText: activeCustomTheme.colors.primaryText ?? baseline.primaryText,
    mutedText: activeCustomTheme.colors.mutedText ?? baseline.mutedText,
    selection: activeCustomTheme.colors.selection ?? baseline.selection,
  };

  return {
    dataTheme: scheme,
    scheme,
    activeCustomTheme,
    colors,
    overrides: appOverridesForTheme(activeCustomTheme, scheme, colors),
  };
}

function readerOverridesForColors(
  colors: ResolvedReaderRoleColors,
  scheme: ResolvedColorScheme,
): ThemeOverrideMap {
  const overrides: ThemeOverrideMap = {};
  appendBackgroundFamily(overrides, colors.pageBackground, scheme);
  overrides["--tq-on-surface"] = colors.pageText;
  overrides["--tq-on-background"] = colors.pageText;
  overrides["--tq-on-surface-variant"] = colors.mutedText;
  overrides["--tq-on-surface-muted"] = colors.mutedText;
  overrides["--tq-selection"] = colors.selection;
  return overrides;
}

export function resolveReaderTheme({
  appearance = DEFAULT_APPEARANCE_SETTINGS,
  formatting,
  systemPrefersDark = false,
}: ResolveReaderThemeInput): ResolvedReaderTheme {
  if (!formatting.matchSystemTheme && formatting.surfaceTheme === "warm") {
    const colors = readerWarmColors();
    return {
      surface: "warm",
      dataTheme: undefined,
      scheme: "light",
      activeCustomTheme: null,
      colors,
      overrides: readerOverridesForColors(colors, "light"),
    };
  }
  const mode = formatting.matchSystemTheme
    ? "system"
    : formatting.surfaceTheme === "obsidian"
      ? "dark"
      : "light";
  const activeSelection = resolveActiveThemeSelection(appearance.readerTheme, {
    mode,
    systemPrefersDark,
  });
  if (activeSelection.kind === "default") {
    const scheme: ResolvedColorScheme = activeSelection.slot === "dark" ? "dark" : "light";
    const colors = scheme === "dark" ? readerDarkColors() : readerPaperColors();
    return {
      surface: scheme === "dark" ? "obsidian" : "paper",
      dataTheme: scheme,
      scheme,
      activeCustomTheme: null,
      colors,
      overrides: readerOverridesForColors(colors, scheme),
    };
  }
  const activeCustomTheme = activeSelection.kind === "custom" ? activeSelection.theme : null;
  if (activeCustomTheme) {
    const scheme: ResolvedColorScheme = activeCustomTheme.baseMode === "dark" ? "dark" : "light";
    const baseline = scheme === "dark" ? readerDarkColors() : readerPaperColors();
    const colors: ResolvedReaderRoleColors = {
      pageBackground: activeCustomTheme.colors.pageBackground ?? baseline.pageBackground,
      pageText: activeCustomTheme.colors.pageText ?? baseline.pageText,
      mutedText: activeCustomTheme.colors.mutedText ?? baseline.mutedText,
      selection: activeCustomTheme.colors.selection ?? baseline.selection,
    };
    return {
      surface: "custom",
      dataTheme: scheme,
      scheme,
      activeCustomTheme,
      colors,
      overrides: readerOverridesForColors(colors, scheme),
    };
  }

  if (formatting.matchSystemTheme) {
    const scheme: ResolvedColorScheme = systemPrefersDark ? "dark" : "light";
    const colors = scheme === "dark" ? readerDarkColors() : readerPaperColors();
    return {
      surface: "system",
      dataTheme: scheme,
      scheme,
      activeCustomTheme: null,
      colors,
      overrides: readerOverridesForColors(colors, scheme),
    };
  }

  if (formatting.surfaceTheme === "obsidian") {
    const colors = readerDarkColors();
    return {
      surface: "obsidian",
      dataTheme: "dark",
      scheme: "dark",
      activeCustomTheme: null,
      colors,
      overrides: readerOverridesForColors(colors, "dark"),
    };
  }
  const colors = readerPaperColors();
  return {
    surface: "paper",
    dataTheme: "light",
    scheme: "light",
    activeCustomTheme: null,
    colors,
    overrides: readerOverridesForColors(colors, "light"),
  };
}
