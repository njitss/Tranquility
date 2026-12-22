import {
  type ResolvedAppTheme,
  resolveAppTheme,
  useSyncTheme,
  useSystemPrefersDark,
  useThemeOverrides,
} from "@tranquility/design-system";
import {
  type AppSettings,
  type AppTheme,
  DEFAULT_IMAGE_DIMMING_PERCENT,
} from "@tranquility/shared";
import { type ReactNode, createContext, useContext, useMemo } from "react";

export interface AppThemeContextValue {
  currentTheme: AppTheme;
  systemPrefersDark: boolean;
  resolvedAppTheme: ResolvedAppTheme;
  dimBookCoversInDarkMode: number;
}

const AppThemeContext = createContext<AppThemeContextValue | null>(null);

export function useAppTheme(): AppThemeContextValue {
  const context = useContext(AppThemeContext);
  if (!context) {
    throw new Error("useAppTheme must be used within a ThemeProvider.");
  }
  return context;
}

export function useOptionalAppTheme(): AppThemeContextValue | null {
  return useContext(AppThemeContext);
}

export interface ThemeProviderProps {
  settings: AppSettings | null;
  children: (theme: AppThemeContextValue) => ReactNode;
}

/**
 * Resolves the active App Theme from settings and system appearance, synchronizes the document
 * root tokens, and exposes the resolved roles to themed surfaces and canvas layers.
 */
export function ThemeProvider({ settings, children }: ThemeProviderProps) {
  const currentTheme = settings?.general.theme ?? "system";
  const systemPrefersDark = useSystemPrefersDark();
  const resolvedAppTheme = useMemo(
    () =>
      resolveAppTheme({
        preset: currentTheme,
        appearance: settings?.appearance,
        systemPrefersDark,
      }),
    [currentTheme, settings?.appearance, systemPrefersDark],
  );
  useSyncTheme(resolvedAppTheme.dataTheme);
  useThemeOverrides(resolvedAppTheme.overrides);

  const dimBookCoversInDarkMode =
    settings?.appearance.dimBookCoversInDarkMode ?? DEFAULT_IMAGE_DIMMING_PERCENT;
  const contextValue = useMemo<AppThemeContextValue>(
    () => ({
      currentTheme,
      systemPrefersDark,
      resolvedAppTheme,
      dimBookCoversInDarkMode,
    }),
    [currentTheme, systemPrefersDark, resolvedAppTheme, dimBookCoversInDarkMode],
  );

  return (
    <AppThemeContext.Provider value={contextValue}>
      {children(contextValue)}
    </AppThemeContext.Provider>
  );
}
