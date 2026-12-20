import { useEffect } from "react";
import {
  THEME_OVERRIDE_PROPERTY_ALLOWLIST,
  type ThemeOverrideMap,
  type ThemeOverrideProperty,
} from "./resolve-theme.js";

export type ThemePreference = "system" | "light" | "dark";

const ALLOWLIST_SET = new Set<string>(THEME_OVERRIDE_PROPERTY_ALLOWLIST);
const SAFE_THEME_VALUE_PATTERN =
  /^(?:#[0-9a-fA-F]{6}|rgba\(\d{1,3}, \d{1,3}, \d{1,3}, (?:0|1|0?\.\d+)\))$/;

const ownedProperties = new WeakMap<HTMLElement, Set<string>>();

function resolveTargetElement(
  target: HTMLElement | Document | null | undefined,
): HTMLElement | null {
  if (!target) {
    return null;
  }
  if (typeof Document !== "undefined" && target instanceof Document) {
    return target.documentElement;
  }
  return target as HTMLElement;
}

function isAllowlistedProperty(key: string): key is ThemeOverrideProperty {
  return ALLOWLIST_SET.has(key);
}

function isSafeThemeColorValue(value: unknown): value is string {
  return typeof value === "string" && SAFE_THEME_VALUE_PATTERN.test(value);
}

export function clearThemeOverrides(target: HTMLElement | Document | null | undefined): void {
  const element = resolveTargetElement(target);
  if (!element) {
    return;
  }
  const keys = ownedProperties.get(element);
  if (!keys) {
    return;
  }
  for (const key of keys) {
    element.style.removeProperty(key);
  }
  ownedProperties.delete(element);
}

/**
 * Replaces runtime `--tq-*` theme overrides on the target using CSSOM only. Non-allowlisted
 * properties and unsafe values are rejected; properties we previously owned are cleared with
 * `removeProperty` so switching to a preset restores generated baseline tokens.
 */
export function applyThemeOverrides(
  target: HTMLElement | Document | null | undefined,
  overrides: ThemeOverrideMap | null | undefined,
): void {
  const element = resolveTargetElement(target);
  if (!element) {
    return;
  }
  clearThemeOverrides(element);
  if (!overrides) {
    return;
  }

  const owned = new Set<string>();
  for (const [key, value] of Object.entries(overrides)) {
    if (!isAllowlistedProperty(key) || !isSafeThemeColorValue(value)) {
      continue;
    }
    element.style.setProperty(key, value);
    owned.add(key);
  }
  if (owned.size > 0) {
    ownedProperties.set(element, owned);
  }
}

export interface UseThemeOverridesOptions {
  target?: HTMLElement | null;
  targetDocument?: Document;
  enabled?: boolean;
}

/**
 * Applies runtime theme overrides when mounted/updated and clears owned properties on cleanup.
 * Defaults to the current document root; pass `target` for scoped surfaces like the Reading Room.
 */
export function useThemeOverrides(
  overrides: ThemeOverrideMap | null | undefined,
  options: UseThemeOverridesOptions = {},
): void {
  const { target, targetDocument, enabled = true } = options;
  const resolvedTarget =
    target ?? targetDocument ?? (typeof document !== "undefined" ? document : undefined);

  useEffect(() => {
    const element = resolveTargetElement(resolvedTarget);
    if (!enabled || !element) {
      return;
    }
    applyThemeOverrides(element, overrides ?? {});
    return () => {
      clearThemeOverrides(element);
    };
  }, [enabled, resolvedTarget, overrides]);
}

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
