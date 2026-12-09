import { useEffect } from "react";

export type ThemePreference = "system" | "light" | "dark";

/**
 * Apply the active theme preference to a document root (`data-theme`).
 */
export function applyDocumentTheme(
  theme: ThemePreference,
  targetDocument: Document | undefined = typeof document !== "undefined" ? document : undefined,
): void {
  if (!targetDocument?.documentElement) {
    return;
  }
  targetDocument.documentElement.dataset.theme = theme;
}

/**
 * Keep the host document's `data-theme` attribute synchronized with user settings.
 */
export function useSyncTheme(theme: ThemePreference): void {
  useEffect(() => {
    applyDocumentTheme(theme);
  }, [theme]);
}
