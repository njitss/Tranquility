import {
  BookOpenText,
  Brush,
  Card,
  CollapsibleSection,
  Icon,
  Palette,
  Select,
} from "@tranquility/design-system";
import {
  type AppSettings,
  type AppTheme,
  type AppThemeLibrary,
  DEFAULT_READER_FORMATTING,
  type PartialAppSettings,
  type PartialReaderFormatting,
  type ReaderFormatting,
  type ReaderThemeLibrary,
  resolveActiveCustomTheme,
} from "@tranquility/shared";
import { useEffect, useRef, useState } from "react";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import { AppThemeModal } from "./AppThemeModal.js";
import { ReaderThemeModal } from "./ReaderThemeModal.js";
import { shouldShowRow } from "./search.js";

export interface AppearanceSectionProps {
  settings: AppSettings;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  searchQuery: string;
  sectionMatches: boolean;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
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
  "Light",
  "Dark",
  "System",
  "Custom",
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
  "Paper",
  "Warm",
  "Obsidian",
  "Match macOS",
  "Light",
  "Dark",
  "System",
  "Custom",
] as const;

/**
 * Top-level Appearance section with the compact App Appearance mode row and App Theme editor modal.
 */
export function AppearanceSection({
  settings,
  open,
  onOpenChange,
  searchQuery,
  sectionMatches,
  onUpdateSettings,
  readerFormatting = DEFAULT_READER_FORMATTING,
  onUpdateReaderFormatting,
}: AppearanceSectionProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [startCreating, setStartCreating] = useState(false);
  const [readerModalOpen, setReaderModalOpen] = useState(false);
  const [readerStartCreating, setReaderStartCreating] = useState(false);
  const brushRef = useRef<HTMLButtonElement | null>(null);
  const readerBrushRef = useRef<HTMLButtonElement | null>(null);
  const wasModalOpenRef = useRef(false);
  const wasReaderModalOpenRef = useRef(false);

  const appTheme = settings.appearance.appTheme;
  const activeCustomTheme = resolveActiveCustomTheme(appTheme);
  const displayedMode = activeCustomTheme ? "custom" : settings.general.theme;

  const readerTheme = settings.appearance.readerTheme;
  const activeCustomReaderTheme = resolveActiveCustomTheme(readerTheme);
  const displayedReaderMode = activeCustomReaderTheme
    ? "custom"
    : readerFormatting.matchSystemTheme
      ? "system"
      : readerFormatting.surfaceTheme === "obsidian"
        ? "dark"
        : "light";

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
    if (appTheme.activeCustomThemeId !== null) {
      patch.appearance = {
        appTheme: {
          ...appTheme,
          activeCustomThemeId: null,
        },
      };
    }
    updateSettingsFireAndForget(patch);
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

    if (readerTheme.activeCustomThemeId !== null) {
      updateSettingsFireAndForget({
        appearance: {
          readerTheme: {
            ...readerTheme,
            activeCustomThemeId: null,
          },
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
      <CollapsibleSection title="Appearance" icon={Palette} open={open} onOpenChange={onOpenChange}>
        <div className="flex flex-col gap-gutter-sm pt-gutter-xs">
          {showAppAppearance ? (
            <div
              data-testid="app-appearance-row"
              className="px-2 py-1.5 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <Icon icon={Palette} size="xs" className="text-on-surface-variant" />
                <label
                  htmlFor="app-appearance-mode"
                  className="font-label text-label-md font-semibold text-on-surface truncate"
                >
                  App Appearance
                </label>
                <InfoTooltip label="About App Appearance">
                  <span>
                    Choose Light, Dark, System, or a custom app theme for Tranquility’s windows and
                    controls.
                  </span>
                </InfoTooltip>
              </div>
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
                <button
                  ref={brushRef}
                  type="button"
                  aria-label="Edit App Theme"
                  title="Edit App Theme"
                  onClick={openThemeModal}
                  className="w-7 h-7 rounded-default inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <Icon icon={Brush} size="sm" />
                </button>
              </div>
            </div>
          ) : null}
          {showReaderAppearance ? (
            <div
              data-testid="reader-appearance-row"
              className="px-2 py-1.5 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <Icon icon={BookOpenText} size="xs" className="text-on-surface-variant" />
                <label
                  htmlFor="reader-appearance-mode"
                  className="font-label text-label-md font-semibold text-on-surface truncate"
                >
                  E-Reader Appearance
                </label>
                <InfoTooltip label="About E-Reader Appearance">
                  <span>
                    Choose the default paper, night, or custom reading theme for EPUB chapters.
                  </span>
                </InfoTooltip>
              </div>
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
                <button
                  ref={readerBrushRef}
                  type="button"
                  aria-label="Manage E-Reader Themes"
                  title="Manage E-Reader Themes"
                  onClick={openReaderThemeModal}
                  className="w-7 h-7 rounded-default inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <Icon icon={Brush} size="sm" />
                </button>
              </div>
            </div>
          ) : null}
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
        </div>
      </CollapsibleSection>
    </Card>
  );
}
