import {
  Badge,
  BookOpenText,
  Brush,
  Card,
  ChevronRight,
  Contrast,
  Icon,
  IconButton,
  Palette,
  PenLine,
  SectionHeader,
  SegmentedControl,
  Select,
  cn,
  useSystemPrefersDark,
} from "@tranquility/design-system";
import {
  type AppSettings,
  type AppTheme,
  type AppThemeLibrary,
  type CustomAppTheme,
  type CustomReaderTheme,
  DEFAULT_READER_FORMATTING,
  DEFAULT_THEME_SLOT_ID,
  InMemoryLibraryRepository,
  type PartialAppSettings,
  type PartialReaderFormatting,
  type ReaderFormatting,
  type ReaderThemeLibrary,
  type ThemeBaseMode,
  type ThemeSelectionMode,
  resolveActiveThemeSelection,
} from "@tranquility/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import { AppThemeModal } from "./AppThemeModal.js";
import {
  type HighlightColorsRepository,
  HighlightColorsSection,
} from "./HighlightColorsSection.js";
import { ReaderThemeModal } from "./ReaderThemeModal.js";
import { SettingsSubsectionHeader } from "./SettingsSubsectionHeader.js";
import { shouldShowRow } from "./search.js";

export interface AppearanceSectionProps {
  settings: AppSettings;
  searchQuery: string;
  sectionMatches: boolean;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
  repository?: HighlightColorsRepository;
  readerFormatting?: ReaderFormatting;
  onUpdateReaderFormatting?: (
    patch: PartialReaderFormatting,
  ) => Promise<ReaderFormatting | undefined> | ReaderFormatting | undefined;
}

const APP_APPEARANCE_SEARCH_TERMS = [
  "App Appearance",
  "App Theme",
  "app theme",
  "theme",
  "color",
  "contrast",
  "preview",
  "palette",
  "swatch",
  "custom theme",
  "theme pair",
  "pair",
  "Light Theme",
  "Dark Theme",
  "Single Theme",
  "Light & Dark",
  "Light",
  "Dark",
  "System",
  "Custom",
  "Default",
  "Default Theme",
  "Default Light",
  "Default Dark",
  "Built-in",
  "Built-in Theme",
] as const;

const READER_APPEARANCE_SEARCH_TERMS = [
  "E-Reader Appearance",
  "E-Reader Themes",
  "Reader Theme",
  "Reader Themes",
  "Reader Formatting",
  "Reader",
  "EPUB",
  "preset",
  "role",
  "page background",
  "page text",
  "muted text",
  "text selection",
  "theme",
  "color",
  "contrast",
  "preview",
  "custom theme",
  "theme pair",
  "pair",
  "Light Theme",
  "Dark Theme",
  "Single Theme",
  "Light & Dark",
  "Paper",
  "Warm",
  "Obsidian",
  "Match macOS",
  "Light",
  "Dark",
  "System",
  "Custom",
  "Default",
  "Default Theme",
  "Default Light",
  "Default Dark",
  "Built-in",
  "Built-in Theme",
] as const;

const HIGHLIGHT_COLORS_SEARCH_TERMS = [
  "Highlight Colors",
  "Highlight colors",
  "Highlight Palette",
  "Highlight palette",
  "highlight",
  "palette",
  "swatch",
  "swatches",
  "color",
  "colors",
  "Add color",
  "Edit color",
  "Recolor",
  "Delete color",
  "Reassign",
  "Reassignment",
  "contrast",
  "EPUB Reader",
] as const;

const APPEARANCE_MODE_LABELS: Record<string, string> = {
  light: "Light",
  dark: "Dark",
  system: "System",
  custom: "Custom",
};

const CUSTOM_THEME_MODE_OPTIONS: ReadonlyArray<{
  value: ThemeSelectionMode;
  label: string;
}> = [
  { value: "single", label: "Single Theme" },
  { value: "pair", label: "Light & Dark" },
];

const DEFAULT_LIGHT_THEME_LABEL = "Default Light";
const DEFAULT_DARK_THEME_LABEL = "Default Dark";

function defaultThemeIdForSlot<T extends { id: string; baseMode?: ThemeBaseMode }>(
  themes: readonly T[],
  slot: "light" | "dark",
): string | null {
  if (slot === "dark") {
    return (themes.find((theme) => theme.baseMode === "dark") ?? themes[0])?.id ?? null;
  }
  return (
    (
      themes.find((theme) => theme.baseMode === "light") ??
      themes.find((theme) => theme.baseMode === "standard") ??
      themes[0]
    )?.id ?? null
  );
}

function resolvePairSlotSelectValue<T extends { id: string; baseMode?: ThemeBaseMode }>(
  slotId: string | null | undefined,
  themes: readonly T[],
  slot: "light" | "dark",
): string {
  if (slotId === DEFAULT_THEME_SLOT_ID) {
    return DEFAULT_THEME_SLOT_ID;
  }
  if (slotId && themes.some((theme) => theme.id === slotId)) {
    return slotId;
  }
  return defaultThemeIdForSlot(themes, slot) ?? DEFAULT_THEME_SLOT_ID;
}

function resolvePairSelection<T extends { id: string; baseMode?: ThemeBaseMode }>(
  themes: readonly T[],
  current: { lightCustomThemeId?: string | null; darkCustomThemeId?: string | null },
  seedId?: string | null,
): { lightCustomThemeId: string | null; darkCustomThemeId: string | null } {
  const hasTheme = (id: string | null | undefined): id is string =>
    id === DEFAULT_THEME_SLOT_ID || Boolean(id && themes.some((theme) => theme.id === id));
  const seedTheme = seedId ? themes.find((theme) => theme.id === seedId) : undefined;
  const lightCustomThemeId = hasTheme(current.lightCustomThemeId)
    ? current.lightCustomThemeId
    : seedTheme && seedTheme.baseMode !== "dark"
      ? seedTheme.id
      : defaultThemeIdForSlot(themes, "light");
  const darkCustomThemeId = hasTheme(current.darkCustomThemeId)
    ? current.darkCustomThemeId
    : seedTheme && seedTheme.baseMode === "dark"
      ? seedTheme.id
      : defaultThemeIdForSlot(themes, "dark");
  return { lightCustomThemeId, darkCustomThemeId };
}

function clearAppThemeSelection(library: AppThemeLibrary): AppThemeLibrary {
  const cleared: AppThemeLibrary = { ...library, activeCustomThemeId: null };
  if (library.selectionMode === "pair" || "lightCustomThemeId" in library) {
    return { ...cleared, lightCustomThemeId: null, darkCustomThemeId: null };
  }
  return cleared;
}

function clearReaderThemeSelection(library: ReaderThemeLibrary): ReaderThemeLibrary {
  const cleared: ReaderThemeLibrary = { ...library, activeCustomThemeId: null };
  if (library.selectionMode === "pair" || "lightCustomThemeId" in library) {
    return { ...cleared, lightCustomThemeId: null, darkCustomThemeId: null };
  }
  return cleared;
}

function hasThemeSelection(library: {
  activeCustomThemeId: string | null;
  lightCustomThemeId?: string | null;
  darkCustomThemeId?: string | null;
}): boolean {
  return Boolean(
    library.activeCustomThemeId || library.lightCustomThemeId || library.darkCustomThemeId,
  );
}

function singleThemeIdForLibrary<T extends { id: string }>(
  themes: readonly T[],
  library: {
    activeCustomThemeId: string | null;
    lightCustomThemeId?: string | null;
    darkCustomThemeId?: string | null;
  },
): string | null {
  const has = (id: string | null | undefined): id is string =>
    Boolean(id && themes.some((theme) => theme.id === id));
  return (
    (has(library.activeCustomThemeId) ? library.activeCustomThemeId : null) ??
    (has(library.lightCustomThemeId) ? library.lightCustomThemeId : null) ??
    (has(library.darkCustomThemeId) ? library.darkCustomThemeId : null) ??
    themes[0]?.id ??
    null
  );
}

function toPairAppThemeLibrary(library: AppThemeLibrary): AppThemeLibrary {
  const pair = resolvePairSelection(library.customThemes, library, library.activeCustomThemeId);
  return {
    ...library,
    selectionMode: "pair",
    activeCustomThemeId: null,
    ...pair,
  };
}

function toSingleAppThemeLibrary(library: AppThemeLibrary): AppThemeLibrary {
  return {
    ...library,
    selectionMode: "single",
    activeCustomThemeId: singleThemeIdForLibrary(library.customThemes, library),
    lightCustomThemeId: null,
    darkCustomThemeId: null,
  };
}

function toPairReaderThemeLibrary(library: ReaderThemeLibrary): ReaderThemeLibrary {
  const pair = resolvePairSelection(library.customThemes, library, library.activeCustomThemeId);
  return {
    ...library,
    selectionMode: "pair",
    activeCustomThemeId: null,
    ...pair,
  };
}

function toSingleReaderThemeLibrary(library: ReaderThemeLibrary): ReaderThemeLibrary {
  return {
    ...library,
    selectionMode: "single",
    activeCustomThemeId: singleThemeIdForLibrary(library.customThemes, library),
    lightCustomThemeId: null,
    darkCustomThemeId: null,
  };
}

/**
 * Flat Appearance Settings section with collapsed App Appearance, E-Reader Appearance, and Highlight Colors subsections.
 */
export function AppearanceSection({
  settings,
  searchQuery,
  sectionMatches,
  onUpdateSettings,
  repository,
  readerFormatting = DEFAULT_READER_FORMATTING,
  onUpdateReaderFormatting,
}: AppearanceSectionProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [startCreating, setStartCreating] = useState(false);
  const [readerModalOpen, setReaderModalOpen] = useState(false);
  const [readerStartCreating, setReaderStartCreating] = useState(false);
  const [appExpanded, setAppExpanded] = useState(false);
  const [readerExpanded, setReaderExpanded] = useState(false);
  const brushRef = useRef<HTMLButtonElement | null>(null);
  const readerBrushRef = useRef<HTMLButtonElement | null>(null);
  const wasModalOpenRef = useRef(false);
  const highlightRepository = useMemo(
    () => repository ?? new InMemoryLibraryRepository(),
    [repository],
  );
  const wasReaderModalOpenRef = useRef(false);

  const systemPrefersDark = useSystemPrefersDark();
  const appTheme = settings.appearance.appTheme;
  const appSelectionMode = appTheme.selectionMode ?? "single";
  const appSelection = resolveActiveThemeSelection(appTheme, { systemPrefersDark });
  const activeCustomTheme = appSelection.kind === "custom" ? appSelection.theme : null;
  const displayedMode = appSelection.kind !== "none" ? "custom" : settings.general.theme;

  const readerTheme = settings.appearance.readerTheme;
  const readerSelectionMode = readerTheme.selectionMode ?? "single";
  const readerSelection = resolveActiveThemeSelection(readerTheme, { systemPrefersDark });
  const activeCustomReaderTheme = readerSelection.kind === "custom" ? readerSelection.theme : null;
  const displayedReaderMode =
    readerSelection.kind !== "none"
      ? "custom"
      : readerFormatting.matchSystemTheme
        ? "system"
        : readerFormatting.surfaceTheme === "obsidian"
          ? "dark"
          : "light";
  const isSearching = searchQuery.trim().length > 0;
  const selectedCustomAppThemeId =
    (appSelectionMode === "single" ? activeCustomTheme?.id : null) ??
    singleThemeIdForLibrary(appTheme.customThemes, appTheme) ??
    "";
  const selectedAppLightThemeId = resolvePairSlotSelectValue(
    appTheme.lightCustomThemeId,
    appTheme.customThemes,
    "light",
  );
  const selectedAppDarkThemeId = resolvePairSlotSelectValue(
    appTheme.darkCustomThemeId,
    appTheme.customThemes,
    "dark",
  );
  const selectedCustomReaderThemeId =
    (readerSelectionMode === "single" ? activeCustomReaderTheme?.id : null) ??
    singleThemeIdForLibrary(readerTheme.customThemes, readerTheme) ??
    "";
  const selectedReaderLightThemeId = resolvePairSlotSelectValue(
    readerTheme.lightCustomThemeId,
    readerTheme.customThemes,
    "light",
  );
  const selectedReaderDarkThemeId = resolvePairSlotSelectValue(
    readerTheme.darkCustomThemeId,
    readerTheme.customThemes,
    "dark",
  );

  useEffect(() => {
    if (wasModalOpenRef.current && !modalOpen) {
      brushRef.current?.focus();
    }
    wasModalOpenRef.current = modalOpen;
  }, [modalOpen]);

  useEffect(() => {
    if (wasReaderModalOpenRef.current && !readerModalOpen) {
      readerBrushRef.current?.focus();
    }
    wasReaderModalOpenRef.current = readerModalOpen;
  }, [readerModalOpen]);

  const showAppAppearance = shouldShowRow(
    searchQuery,
    sectionMatches,
    ...APP_APPEARANCE_SEARCH_TERMS,
  );
  const showReaderAppearance = shouldShowRow(
    searchQuery,
    sectionMatches,
    ...READER_APPEARANCE_SEARCH_TERMS,
  );
  const showHighlightColors = shouldShowRow(
    searchQuery,
    sectionMatches,
    ...HIGHLIGHT_COLORS_SEARCH_TERMS,
  );
  const appSubsectionExpanded = appExpanded || (isSearching && showAppAppearance);
  const readerSubsectionExpanded = readerExpanded || (isSearching && showReaderAppearance);

  const updateSettingsFireAndForget = (patch: PartialAppSettings) => {
    try {
      const result = onUpdateSettings(patch);
      if (result && typeof result.catch === "function") {
        void result.catch(() => {});
      }
    } catch {
      // Fire-and-forget mode changes remain non-blocking; theme modal edits surface inline failures.
    }
  };

  const handleModeChange = (value: string) => {
    if (value === "custom") {
      if (appTheme.customThemes.length === 0) {
        setStartCreating(true);
        setModalOpen(true);
        return;
      }
      if (appSelectionMode === "pair") {
        const nextLibrary = toPairAppThemeLibrary(appTheme);
        if (
          appTheme.activeCustomThemeId !== null ||
          appTheme.lightCustomThemeId !== nextLibrary.lightCustomThemeId ||
          appTheme.darkCustomThemeId !== nextLibrary.darkCustomThemeId
        ) {
          updateSettingsFireAndForget({ appearance: { appTheme: nextLibrary } });
        }
        return;
      }
      const target = activeCustomTheme ?? appTheme.customThemes[0];
      if (!target) {
        return;
      }
      if (appTheme.activeCustomThemeId !== target.id) {
        updateSettingsFireAndForget({
          appearance: {
            appTheme: {
              ...appTheme,
              activeCustomThemeId: target.id,
            },
          },
        });
      }
      return;
    }

    const preset = value as AppTheme;
    const patch: PartialAppSettings = { general: { theme: preset } };
    if (hasThemeSelection(appTheme)) {
      patch.appearance = {
        appTheme: clearAppThemeSelection(appTheme),
      };
    }
    updateSettingsFireAndForget(patch);
  };

  const handleAppSelectionModeChange = (mode: ThemeSelectionMode) => {
    const nextLibrary =
      mode === "pair" ? toPairAppThemeLibrary(appTheme) : toSingleAppThemeLibrary(appTheme);
    updateSettingsFireAndForget({ appearance: { appTheme: nextLibrary } });
  };

  const handleSelectCustomAppTheme = (value: string) => {
    const target: CustomAppTheme | undefined = appTheme.customThemes.find(
      (theme) => theme.id === value,
    );
    if (!target || appTheme.activeCustomThemeId === target.id) {
      return;
    }
    updateSettingsFireAndForget({
      appearance: {
        appTheme: {
          ...appTheme,
          activeCustomThemeId: target.id,
        },
      },
    });
  };

  const handleSelectAppPairTheme = (slot: "light" | "dark", value: string) => {
    const key = slot === "light" ? "lightCustomThemeId" : "darkCustomThemeId";
    const nextId =
      value === DEFAULT_THEME_SLOT_ID
        ? DEFAULT_THEME_SLOT_ID
        : appTheme.customThemes.find((theme) => theme.id === value)?.id;
    if (!nextId || appTheme[key] === nextId) {
      return;
    }
    updateSettingsFireAndForget({
      appearance: {
        appTheme: {
          ...appTheme,
          selectionMode: "pair",
          activeCustomThemeId: null,
          [key]: nextId,
        },
      },
    });
  };

  const openThemeModal = () => {
    setStartCreating(false);
    setModalOpen(true);
  };

  const closeThemeModal = () => {
    setModalOpen(false);
    setStartCreating(false);
  };

  const handleSaveAppTheme = (nextLibrary: AppThemeLibrary) =>
    onUpdateSettings({ appearance: { appTheme: nextLibrary } });

  const handleDeleteAppTheme = (nextLibrary: AppThemeLibrary, fallbackToSystem: boolean) => {
    const patch: PartialAppSettings = { appearance: { appTheme: nextLibrary } };
    if (fallbackToSystem) {
      patch.general = { theme: "system" };
    }
    return onUpdateSettings(patch);
  };

  const updateReaderFormattingFireAndForget = (patch: PartialReaderFormatting) => {
    try {
      const result = onUpdateReaderFormatting?.(patch);
      if (result && typeof (result as { then?: unknown }).then === "function") {
        void Promise.resolve(result).catch(() => {});
      }
    } catch {
      // Reader mode changes remain non-blocking; theme modal edits surface inline failures.
    }
  };

  const handleReaderModeChange = (value: string) => {
    if (value === "custom") {
      if (readerTheme.customThemes.length === 0) {
        setReaderStartCreating(true);
        setReaderModalOpen(true);
        return;
      }
      if (readerSelectionMode === "pair") {
        const nextLibrary = toPairReaderThemeLibrary(readerTheme);
        if (
          readerTheme.activeCustomThemeId !== null ||
          readerTheme.lightCustomThemeId !== nextLibrary.lightCustomThemeId ||
          readerTheme.darkCustomThemeId !== nextLibrary.darkCustomThemeId
        ) {
          updateSettingsFireAndForget({ appearance: { readerTheme: nextLibrary } });
        }
        return;
      }
      const target = activeCustomReaderTheme ?? readerTheme.customThemes[0];
      if (!target) {
        return;
      }
      if (readerTheme.activeCustomThemeId !== target.id) {
        updateSettingsFireAndForget({
          appearance: {
            readerTheme: {
              ...readerTheme,
              activeCustomThemeId: target.id,
            },
          },
        });
      }
      return;
    }

    if (hasThemeSelection(readerTheme)) {
      updateSettingsFireAndForget({
        appearance: {
          readerTheme: clearReaderThemeSelection(readerTheme),
        },
      });
    }
    const formattingPatch: PartialReaderFormatting =
      value === "light"
        ? { surfaceTheme: "paper", matchSystemTheme: false }
        : value === "dark"
          ? { surfaceTheme: "obsidian", matchSystemTheme: false }
          : { matchSystemTheme: true };
    updateReaderFormattingFireAndForget(formattingPatch);
  };

  const handleReaderSelectionModeChange = (mode: ThemeSelectionMode) => {
    const nextLibrary =
      mode === "pair"
        ? toPairReaderThemeLibrary(readerTheme)
        : toSingleReaderThemeLibrary(readerTheme);
    updateSettingsFireAndForget({ appearance: { readerTheme: nextLibrary } });
  };

  const handleSelectCustomReaderTheme = (value: string) => {
    const target: CustomReaderTheme | undefined = readerTheme.customThemes.find(
      (theme) => theme.id === value,
    );
    if (!target || readerTheme.activeCustomThemeId === target.id) {
      return;
    }
    updateSettingsFireAndForget({
      appearance: {
        readerTheme: {
          ...readerTheme,
          activeCustomThemeId: target.id,
        },
      },
    });
  };

  const handleSelectReaderPairTheme = (slot: "light" | "dark", value: string) => {
    const key = slot === "light" ? "lightCustomThemeId" : "darkCustomThemeId";
    const nextId =
      value === DEFAULT_THEME_SLOT_ID
        ? DEFAULT_THEME_SLOT_ID
        : readerTheme.customThemes.find((theme) => theme.id === value)?.id;
    if (!nextId || readerTheme[key] === nextId) {
      return;
    }
    updateSettingsFireAndForget({
      appearance: {
        readerTheme: {
          ...readerTheme,
          selectionMode: "pair",
          activeCustomThemeId: null,
          [key]: nextId,
        },
      },
    });
  };

  const openReaderThemeModal = () => {
    setReaderStartCreating(false);
    setReaderModalOpen(true);
  };

  const closeReaderThemeModal = () => {
    setReaderModalOpen(false);
    setReaderStartCreating(false);
  };

  const handleSaveReaderTheme = (nextLibrary: ReaderThemeLibrary) =>
    onUpdateSettings({ appearance: { readerTheme: nextLibrary } });

  const handleDeleteReaderTheme = async (
    nextLibrary: ReaderThemeLibrary,
    fallbackToPaper: boolean,
  ) => {
    await onUpdateSettings({ appearance: { readerTheme: nextLibrary } });
    if (fallbackToPaper) {
      await onUpdateReaderFormatting?.({ surfaceTheme: "paper", matchSystemTheme: false });
    }
  };

  return (
    <Card variant="shell" data-testid="appearance-section">
      <div className="flex flex-col gap-gutter-sm">
        <SectionHeader
          title="Appearance"
          icon={Palette}
          className="px-1.5 py-1"
          trailing={
            <Badge
              data-testid="appearance-status-badge"
              aria-hidden="true"
              variant="status"
              tone="neutral"
              className="gap-1 px-2 py-0.5 font-mono text-mono-sm leading-tight text-on-surface"
            >
              <Icon icon={Contrast} size={12} className="text-primary" />
              <span>{APPEARANCE_MODE_LABELS[displayedMode] ?? "System"}</span>
            </Badge>
          }
        />

        <div className="flex flex-col gap-2.5">
          {showAppAppearance ? (
            <div
              data-testid="app-appearance-subsection"
              className="flex flex-col gap-2 px-2 py-1.5"
            >
              <SettingsSubsectionHeader
                title="App Appearance"
                icon={Palette}
                expanded={appSubsectionExpanded}
                panelId="app-appearance-panel"
                onToggle={() => setAppExpanded((prev) => !prev)}
                description="Set the window theme, custom presets, and interface colors."
                buttonTestId="app-appearance-disclosure"
                info={
                  <InfoTooltip label="About App Appearance">
                    <span>
                      Choose Light, Dark, System, or a custom app theme for Tranquility’s windows
                      and controls.
                    </span>
                  </InfoTooltip>
                }
              />

              <div
                id="app-appearance-panel"
                hidden={!appSubsectionExpanded}
                className="flex flex-col gap-2 pt-1"
              >
                <div
                  data-testid="app-appearance-row"
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <label
                    htmlFor="app-appearance-mode"
                    className="font-label text-label-md font-medium text-on-surface-variant truncate"
                  >
                    App Appearance
                  </label>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Select
                      id="app-appearance-mode"
                      data-testid="app-appearance-mode"
                      className="w-36 py-1 font-ui text-ui-md leading-snug"
                      value={displayedMode}
                      onChange={(event) => handleModeChange(event.target.value)}
                    >
                      <option value="light">Light</option>
                      <option value="dark">Dark</option>
                      <option value="system">System</option>
                      <option value="custom">Custom</option>
                    </Select>
                    <IconButton
                      variant="ghost"
                      size="md"
                      ref={brushRef}
                      type="button"
                      aria-label="Edit App Theme"
                      title="Edit App Theme"
                      onClick={openThemeModal}
                      className="inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <Icon icon={Brush} size="sm" />
                    </IconButton>
                  </div>
                </div>

                {displayedMode === "custom" ? (
                  <div data-testid="app-custom-theme-controls" className="flex flex-col gap-2">
                    <div
                      data-testid="app-custom-theme-mode-row"
                      className="flex flex-wrap items-center justify-between gap-2"
                    >
                      <span className="font-label text-label-md font-medium text-on-surface-variant">
                        Theme Mode
                      </span>
                      <SegmentedControl
                        aria-label="Custom App Theme Mode"
                        size="sm"
                        options={CUSTOM_THEME_MODE_OPTIONS}
                        value={appSelectionMode}
                        onChange={handleAppSelectionModeChange}
                        className="rounded-default"
                      />
                    </div>

                    {appSelectionMode === "pair" ? (
                      <>
                        <div
                          data-testid="app-custom-light-theme-row"
                          className="flex items-center justify-between gap-3"
                        >
                          <label
                            htmlFor="app-custom-light-theme-select"
                            className="font-label text-label-md font-medium text-on-surface-variant shrink-0"
                          >
                            Light Theme
                          </label>
                          <Select
                            id="app-custom-light-theme-select"
                            data-testid="app-custom-light-theme-select"
                            className="w-44 py-1 font-ui text-ui-sm leading-snug"
                            value={selectedAppLightThemeId}
                            onChange={(event) =>
                              handleSelectAppPairTheme("light", event.target.value)
                            }
                          >
                            <option value={DEFAULT_THEME_SLOT_ID}>
                              {DEFAULT_LIGHT_THEME_LABEL}
                            </option>
                            {appTheme.customThemes.map((theme) => (
                              <option key={theme.id} value={theme.id}>
                                {theme.name}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <div
                          data-testid="app-custom-dark-theme-row"
                          className="flex items-center justify-between gap-3"
                        >
                          <label
                            htmlFor="app-custom-dark-theme-select"
                            className="font-label text-label-md font-medium text-on-surface-variant shrink-0"
                          >
                            Dark Theme
                          </label>
                          <Select
                            id="app-custom-dark-theme-select"
                            data-testid="app-custom-dark-theme-select"
                            className="w-44 py-1 font-ui text-ui-sm leading-snug"
                            value={selectedAppDarkThemeId}
                            onChange={(event) =>
                              handleSelectAppPairTheme("dark", event.target.value)
                            }
                          >
                            <option value={DEFAULT_THEME_SLOT_ID}>
                              {DEFAULT_DARK_THEME_LABEL}
                            </option>
                            {appTheme.customThemes.map((theme) => (
                              <option key={theme.id} value={theme.id}>
                                {theme.name}
                              </option>
                            ))}
                          </Select>
                        </div>
                      </>
                    ) : (
                      <div
                        data-testid="app-custom-preset-row"
                        className="flex items-center justify-between gap-3"
                      >
                        <label
                          htmlFor="app-custom-preset-select"
                          className="font-label text-label-md font-medium text-on-surface-variant shrink-0"
                        >
                          Custom Theme
                        </label>
                        <div className="flex items-center gap-1 shrink-0">
                          <Select
                            id="app-custom-preset-select"
                            data-testid="app-custom-preset-select"
                            className="w-44 py-1 font-ui text-ui-sm leading-snug"
                            value={selectedCustomAppThemeId}
                            onChange={(event) => handleSelectCustomAppTheme(event.target.value)}
                          >
                            {appTheme.customThemes.map((theme) => (
                              <option key={theme.id} value={theme.id}>
                                {theme.name}
                              </option>
                            ))}
                          </Select>
                          <IconButton
                            variant="ghost"
                            size="md"
                            type="button"
                            aria-label="Edit selected app theme"
                            title="Edit selected app theme"
                            onClick={openThemeModal}
                            className="inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                          >
                            <Icon icon={PenLine} size="sm" />
                          </IconButton>
                        </div>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {showReaderAppearance ? (
            <div
              data-testid="reader-appearance-subsection"
              className="flex flex-col gap-2 border-t border-outline-variant/60 px-2 py-1.5"
            >
              <SettingsSubsectionHeader
                title="E-Reader Appearance"
                icon={BookOpenText}
                expanded={readerSubsectionExpanded}
                panelId="reader-appearance-panel"
                onToggle={() => setReaderExpanded((prev) => !prev)}
                description="Set the reading canvas theme, custom presets, and page contrast."
                buttonTestId="reader-appearance-disclosure"
                rowClassName="flex min-w-0 items-center gap-1 self-start"
                hoverClassName="hover:bg-surface-container-low/70"
                info={
                  <InfoTooltip label="About E-Reader Appearance">
                    <span>
                      Choose the default paper, night, or custom reading theme for EPUB chapters.
                    </span>
                  </InfoTooltip>
                }
              />

              {readerSubsectionExpanded ? (
                <div id="reader-appearance-panel" className="flex flex-col gap-2 pt-1">
                  <div
                    data-testid="reader-appearance-row"
                    className="flex items-center justify-between gap-3"
                  >
                    <label
                      htmlFor="reader-appearance-mode"
                      className="font-label text-label-md font-medium text-on-surface-variant shrink-0"
                    >
                      Mode
                    </label>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Select
                        id="reader-appearance-mode"
                        data-testid="reader-appearance-mode"
                        className="w-36 py-1 font-ui text-ui-md leading-snug"
                        value={displayedReaderMode}
                        onChange={(event) => handleReaderModeChange(event.target.value)}
                      >
                        <option value="light">Light</option>
                        <option value="dark">Dark</option>
                        <option value="system">System</option>
                        <option value="custom">Custom</option>
                      </Select>
                      <IconButton
                        variant="ghost"
                        size="md"
                        ref={readerBrushRef}
                        type="button"
                        aria-label="Manage E-Reader Themes"
                        title="Manage E-Reader Themes"
                        onClick={openReaderThemeModal}
                        className="inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        <Icon icon={Brush} size="sm" />
                      </IconButton>
                    </div>
                  </div>

                  {displayedReaderMode === "custom" ? (
                    <>
                      <div
                        data-testid="reader-custom-theme-mode-row"
                        className="flex flex-wrap items-center justify-between gap-2"
                      >
                        <span className="font-label text-label-md font-medium text-on-surface-variant">
                          Theme Mode
                        </span>
                        <SegmentedControl
                          aria-label="Custom Reader Theme Mode"
                          size="sm"
                          options={CUSTOM_THEME_MODE_OPTIONS}
                          value={readerSelectionMode}
                          onChange={handleReaderSelectionModeChange}
                          className="rounded-default"
                        />
                      </div>
                      {readerSelectionMode === "pair" ? (
                        <>
                          <div
                            data-testid="reader-custom-light-theme-row"
                            className="flex items-center justify-between gap-3"
                          >
                            <label
                              htmlFor="reader-custom-light-theme-select"
                              className="font-label text-label-md font-medium text-on-surface-variant shrink-0"
                            >
                              Light Theme
                            </label>
                            <Select
                              id="reader-custom-light-theme-select"
                              data-testid="reader-custom-light-theme-select"
                              className="w-44 py-1 font-ui text-ui-sm leading-snug"
                              value={selectedReaderLightThemeId}
                              onChange={(event) =>
                                handleSelectReaderPairTheme("light", event.target.value)
                              }
                            >
                              <option value={DEFAULT_THEME_SLOT_ID}>
                                {DEFAULT_LIGHT_THEME_LABEL}
                              </option>
                              {readerTheme.customThemes.map((theme) => (
                                <option key={theme.id} value={theme.id}>
                                  {theme.name}
                                </option>
                              ))}
                            </Select>
                          </div>
                          <div
                            data-testid="reader-custom-dark-theme-row"
                            className="flex items-center justify-between gap-3"
                          >
                            <label
                              htmlFor="reader-custom-dark-theme-select"
                              className="font-label text-label-md font-medium text-on-surface-variant shrink-0"
                            >
                              Dark Theme
                            </label>
                            <Select
                              id="reader-custom-dark-theme-select"
                              data-testid="reader-custom-dark-theme-select"
                              className="w-44 py-1 font-ui text-ui-sm leading-snug"
                              value={selectedReaderDarkThemeId}
                              onChange={(event) =>
                                handleSelectReaderPairTheme("dark", event.target.value)
                              }
                            >
                              <option value={DEFAULT_THEME_SLOT_ID}>
                                {DEFAULT_DARK_THEME_LABEL}
                              </option>
                              {readerTheme.customThemes.map((theme) => (
                                <option key={theme.id} value={theme.id}>
                                  {theme.name}
                                </option>
                              ))}
                            </Select>
                          </div>
                        </>
                      ) : (
                        <div
                          data-testid="reader-custom-preset-row"
                          className="flex items-center justify-between gap-3"
                        >
                          <label
                            htmlFor="reader-custom-preset-select"
                            className="font-label text-label-md font-medium text-on-surface-variant shrink-0"
                          >
                            Custom Theme
                          </label>
                          <div className="flex items-center gap-1 shrink-0">
                            <Select
                              id="reader-custom-preset-select"
                              data-testid="reader-custom-preset-select"
                              className="w-44 py-1 font-ui text-ui-sm leading-snug"
                              value={selectedCustomReaderThemeId}
                              onChange={(event) =>
                                handleSelectCustomReaderTheme(event.target.value)
                              }
                            >
                              {readerTheme.customThemes.map((theme) => (
                                <option key={theme.id} value={theme.id}>
                                  {theme.name}
                                </option>
                              ))}
                            </Select>
                            <IconButton
                              variant="ghost"
                              size="md"
                              type="button"
                              aria-label="Edit selected reader theme"
                              title="Edit selected reader theme"
                              onClick={openReaderThemeModal}
                              className="inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                            >
                              <Icon icon={PenLine} size="sm" />
                            </IconButton>
                          </div>
                        </div>
                      )}
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
          {showHighlightColors ? (
            <HighlightColorsSection
              repository={highlightRepository}
              lastHighlightColor={settings.general.lastHighlightColor}
              onUpdateLastHighlightColor={(colorId) =>
                updateSettingsFireAndForget({ general: { lastHighlightColor: colorId } })
              }
              searchActive={isSearching}
            />
          ) : null}
        </div>
      </div>
      <AppThemeModal
        open={modalOpen}
        startCreating={startCreating}
        library={appTheme}
        presetTheme={settings.general.theme}
        onClose={closeThemeModal}
        onSaveAppTheme={handleSaveAppTheme}
        onDeleteAppTheme={handleDeleteAppTheme}
      />
      <ReaderThemeModal
        open={readerModalOpen}
        startCreating={readerStartCreating}
        library={readerTheme}
        readerFormatting={readerFormatting}
        onClose={closeReaderThemeModal}
        onSaveReaderTheme={handleSaveReaderTheme}
        onDeleteReaderTheme={handleDeleteReaderTheme}
      />
    </Card>
  );
}
