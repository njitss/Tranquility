import {
  type ResolvedAppTheme,
  resolveAppTheme,
  useSyncTheme,
  useSystemPrefersDark,
  useThemeOverrides,
} from "@tranquility/design-system";
import { type AppSettings, type AppTheme, resolveActiveThemeSelection } from "@tranquility/shared";
import { type ReactNode, createContext, useContext, useMemo } from "react";

export interface AppThemeContextValue {
  currentTheme: AppTheme;
  systemPrefersDark: boolean;
  customAppThemeActive: boolean;
  resolvedAppTheme: ResolvedAppTheme;
}

const AppThemeContext = createContext<AppThemeContextValue | null>(null);

export function useAppTheme(): AppThemeContextValue {
  const context = useContext(AppThemeContext);
  if (!context) {
    throw new Error("useAppTheme must be used within a ThemeProvider.");
  }
  return context;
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
  const customAppThemeActive = settings
    ? resolveActiveThemeSelection(settings.appearance.appTheme, { systemPrefersDark }).kind !==
      "none"
    : false;

  useSyncTheme(resolvedAppTheme.dataTheme);
  useThemeOverrides(resolvedAppTheme.overrides);

  const contextValue = useMemo<AppThemeContextValue>(
    () => ({
      currentTheme,
      systemPrefersDark,
      customAppThemeActive,
      resolvedAppTheme,
    }),
    [currentTheme, systemPrefersDark, customAppThemeActive, resolvedAppTheme],
  );

  return (
    <AppThemeContext.Provider value={contextValue}>
      {children(contextValue)}
    </AppThemeContext.Provider>
  );
}
