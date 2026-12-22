import {
  Badge,
  BookOpenText,
  Brush,
  Card,
  Contrast,
  Icon,
  IconButton,
  Palette,
  PenLine,
  SectionHeader,
  SegmentedControl,
  Select,
  Slider,
} from "@tranquility/design-system";
import {
  type AppSettings,
  type AppTheme,
  type AppThemeLibrary,
  type CustomAppTheme,
  type CustomReaderTheme,
  DEFAULT_READER_FORMATTING,
  DEFAULT_THEME_SLOT_ID,
  IMAGE_DIMMING_STEP_PERCENT,
  InMemoryLibraryRepository,
  MAX_IMAGE_DIMMING_PERCENT,
  MIN_IMAGE_DIMMING_PERCENT,
  type PartialAppSettings,
  type PartialReaderFormatting,
  type ReaderFormatting,
  type ReaderThemeLibrary,
  type ThemeBaseMode,
  type ThemeSelectionMode,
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
  "Dim book covers in Dark mode",
  "Dim book covers",
  "book covers",
  "book cover",
  "cover",
  "covers",
  "dim",
  "dimming",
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
  "EPUB images",
  "Dim images in Dark mode",
  "dim images",
  "image dimming",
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
const DEFAULT_READER_LIGHT_THEME_LABEL = "Paper";
const DEFAULT_READER_DARK_THEME_LABEL = "Obsidian";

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
): string {
  if (slotId && themes.some((theme) => theme.id === slotId)) {
    return slotId;
  }
  return DEFAULT_THEME_SLOT_ID;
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

function hasThemeEditor(library: AppThemeLibrary | ReaderThemeLibrary): boolean {
  return (
    library.customThemes.length > 0 ||
    library.selectionMode === "pair" ||
    "lightCustomThemeId" in library ||
    "darkCustomThemeId" in library
  );
}

function hasSingleThemeOverride(library: {
  activeCustomThemeId: string | null;
  customThemes: readonly { id: string }[];
  selectionMode?: ThemeSelectionMode;
}): boolean {
  return (
    (library.selectionMode ?? "single") === "single" &&
    Boolean(
      library.activeCustomThemeId &&
        library.customThemes.some((theme) => theme.id === library.activeCustomThemeId),
    )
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

function activeSingleThemeIdForLibrary(library: {
  activeCustomThemeId: string | null;
  customThemes: readonly { id: string }[];
  selectionMode?: ThemeSelectionMode;
}): string {
  if ((library.selectionMode ?? "single") !== "single") {
    return "";
  }
  const activeId = library.activeCustomThemeId;
  return activeId && library.customThemes.some((theme) => theme.id === activeId) ? activeId : "";
}

function toPairAppThemeLibrary(library: AppThemeLibrary): AppThemeLibrary {
  const pair = resolvePairSelection(library.customThemes, library, library.activeCustomThemeId);
  return {
    ...library,
    selectionMode: "pair",
    ...pair,
  };
}

function toSingleAppThemeLibrary(library: AppThemeLibrary): AppThemeLibrary {
  return {
    ...library,
    selectionMode: "single",
    activeCustomThemeId: singleThemeIdForLibrary(library.customThemes, library),
  };
}

function toPairReaderThemeLibrary(library: ReaderThemeLibrary): ReaderThemeLibrary {
  const pair = resolvePairSelection(library.customThemes, library, library.activeCustomThemeId);
  return {
    ...library,
    selectionMode: "pair",
    ...pair,
  };
}

function toSingleReaderThemeLibrary(library: ReaderThemeLibrary): ReaderThemeLibrary {
  return {
    ...library,
    selectionMode: "single",
    activeCustomThemeId: singleThemeIdForLibrary(library.customThemes, library),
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

  const appTheme = settings.appearance.appTheme;
  const appSelectionMode = appTheme.selectionMode ?? "single";
  const displayedMode = settings.general.theme;
  const showAppThemeEditor = hasThemeEditor(appTheme);
  const singleAppOverride = hasSingleThemeOverride(appTheme);

  const readerTheme = settings.appearance.readerTheme;
  const readerSelectionMode = readerTheme.selectionMode ?? "single";
  const readerWarmOverride =
    !readerFormatting.matchSystemTheme && readerFormatting.surfaceTheme === "warm";
  const displayedReaderMode = readerFormatting.matchSystemTheme
    ? "system"
    : readerFormatting.surfaceTheme === "obsidian"
      ? "dark"
      : "light";
  const showReaderThemeEditor = hasThemeEditor(readerTheme);
  const singleReaderOverride = hasSingleThemeOverride(readerTheme);
  const isSearching = searchQuery.trim().length > 0;
  const selectedCustomAppThemeId = activeSingleThemeIdForLibrary(appTheme);
  const selectedAppLightThemeId = resolvePairSlotSelectValue(
    appTheme.lightCustomThemeId,
    appTheme.customThemes,
  );
  const selectedAppDarkThemeId = resolvePairSlotSelectValue(
    appTheme.darkCustomThemeId,
    appTheme.customThemes,
  );
  const selectedCustomReaderThemeId = activeSingleThemeIdForLibrary(readerTheme);
  const selectedReaderLightThemeId = resolvePairSlotSelectValue(
    readerTheme.lightCustomThemeId,
    readerTheme.customThemes,
  );
  const selectedReaderDarkThemeId = resolvePairSlotSelectValue(
    readerTheme.darkCustomThemeId,
    readerTheme.customThemes,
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
    if (value !== "light" && value !== "dark" && value !== "system") {
      return;
    }
    if (settings.general.theme === value) {
      return;
    }
    updateSettingsFireAndForget({ general: { theme: value as AppTheme } });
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

  const handleDeleteAppTheme = (nextLibrary: AppThemeLibrary) =>
    onUpdateSettings({ appearance: { appTheme: nextLibrary } });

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
    if (value !== "light" && value !== "dark" && value !== "system") {
      return;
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

  const handleDeleteReaderTheme = (nextLibrary: ReaderThemeLibrary) =>
    onUpdateSettings({ appearance: { readerTheme: nextLibrary } });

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
              <Icon icon={Contrast} size="xs" className="text-primary" />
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
                      Choose Light, Dark, or System. Light and Dark use your Light Theme and Dark
                      Theme slots; System follows macOS.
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

                {showAppThemeEditor ? (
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
                    {singleAppOverride ? (
                      <p
                        data-testid="app-single-theme-override-note"
                        className="m-0 font-ui text-label-md text-on-surface-variant"
                      >
                        Single Theme overrides Light, Dark, and System.
                      </p>
                    ) : null}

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
                            {selectedCustomAppThemeId === "" ? (
                              <option value="" disabled>
                                Select a theme
                              </option>
                            ) : null}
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

                <Slider
                  id="app-cover-dimming"
                  label="Dim book covers in Dark mode"
                  aria-label="Dim book covers in Dark mode"
                  min={MIN_IMAGE_DIMMING_PERCENT}
                  max={MAX_IMAGE_DIMMING_PERCENT}
                  step={IMAGE_DIMMING_STEP_PERCENT}
                  value={settings.appearance.dimBookCoversInDarkMode}
                  displayValue={`${settings.appearance.dimBookCoversInDarkMode}%`}
                  onChange={(event) =>
                    updateSettingsFireAndForget({
                      appearance: { dimBookCoversInDarkMode: Number(event.target.value) },
                    })
                  }
                />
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
                      Choose Light, Dark, or System. Light and Dark use your Light Theme and Dark
                      Theme slots; System follows macOS. Warm is a built-in reading override.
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
                      {readerWarmOverride ? (
                        <Badge
                          data-testid="reader-warm-override-badge"
                          variant="status"
                          tone="neutral"
                        >
                          Warm override
                        </Badge>
                      ) : null}
                      <Select
                        id="reader-appearance-mode"
                        data-testid="reader-appearance-mode"
                        className="w-36 py-1 font-ui text-ui-md leading-snug"
                        value={readerWarmOverride ? "" : displayedReaderMode}
                        onChange={(event) => handleReaderModeChange(event.target.value)}
                      >
                        {readerWarmOverride ? (
                          <option value="" disabled>
                            Choose mode
                          </option>
                        ) : null}
                        <option value="light">Light</option>
                        <option value="dark">Dark</option>
                        <option value="system">System</option>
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

                  {readerWarmOverride ? (
                    <p
                      data-testid="reader-warm-override-note"
                      className="m-0 font-ui text-label-md text-on-surface-variant"
                    >
                      Warm overrides your Reader Theme slots and Single Theme. Choose Light, Dark,
                      or System to leave Warm.
                    </p>
                  ) : null}
                  {singleReaderOverride ? (
                    <p
                      data-testid="reader-single-theme-override-note"
                      className="m-0 font-ui text-label-md text-on-surface-variant"
                    >
                      Single Theme overrides Light, Dark, and System.
                    </p>
                  ) : null}

                  {showReaderThemeEditor ? (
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
                                {DEFAULT_READER_LIGHT_THEME_LABEL}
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
                                {DEFAULT_READER_DARK_THEME_LABEL}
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
                              {selectedCustomReaderThemeId === "" ? (
                                <option value="" disabled>
                                  Select a theme
                                </option>
                              ) : null}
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
                  <Slider
                    id="reader-dim-images-dark-mode"
                    label="Dim images in Dark mode"
                    aria-label="Dim images in Dark mode"
                    min={MIN_IMAGE_DIMMING_PERCENT}
                    max={MAX_IMAGE_DIMMING_PERCENT}
                    step={IMAGE_DIMMING_STEP_PERCENT}
                    value={readerFormatting.dimImagesInDarkMode}
                    displayValue={`${readerFormatting.dimImagesInDarkMode}%`}
                    onChange={(event) =>
                      updateReaderFormattingFireAndForget({
                        dimImagesInDarkMode: Number(event.target.value),
                      })
                    }
                  />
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
