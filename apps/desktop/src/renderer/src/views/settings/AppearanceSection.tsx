import { Brush, Card, CollapsibleSection, Icon, Palette, Select } from "@tranquility/design-system";
import {
  type AppSettings,
  type AppTheme,
  type AppThemeLibrary,
  InMemoryLibraryRepository,
  type PartialAppSettings,
  resolveActiveCustomTheme,
} from "@tranquility/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import { AppThemeModal } from "./AppThemeModal.js";
import {
  type HighlightColorsRepository,
  HighlightColorsSection,
} from "./HighlightColorsSection.js";
import { shouldShowRow } from "./search.js";

export interface AppearanceSectionProps {
  settings: AppSettings;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  searchQuery: string;
  sectionMatches: boolean;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
  repository?: HighlightColorsRepository;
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
  repository,
}: AppearanceSectionProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [startCreating, setStartCreating] = useState(false);
  const brushRef = useRef<HTMLButtonElement | null>(null);
  const wasModalOpenRef = useRef(false);
  const highlightRepository = useMemo(
    () => repository ?? new InMemoryLibraryRepository(),
    [repository],
  );

  const appTheme = settings.appearance.appTheme;
  const activeCustomTheme = resolveActiveCustomTheme(appTheme);
  const displayedMode = activeCustomTheme ? "custom" : settings.general.theme;

  useEffect(() => {
    if (wasModalOpenRef.current && !modalOpen) {
      brushRef.current?.focus();
    }
    wasModalOpenRef.current = modalOpen;
  }, [modalOpen]);

  const showAppAppearance = shouldShowRow(
    searchQuery,
    sectionMatches,
    ...APP_APPEARANCE_SEARCH_TERMS,
  );
  const showHighlightColors = shouldShowRow(
    searchQuery,
    sectionMatches,
    ...HIGHLIGHT_COLORS_SEARCH_TERMS,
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
          <AppThemeModal
            open={modalOpen}
            startCreating={startCreating}
            library={appTheme}
            presetTheme={settings.general.theme}
            onClose={closeThemeModal}
            onSaveAppTheme={handleSaveAppTheme}
            onDeleteAppTheme={handleDeleteAppTheme}
          />
          {showHighlightColors ? (
            <HighlightColorsSection
              repository={highlightRepository}
              lastHighlightColor={settings.general.lastHighlightColor}
              onUpdateLastHighlightColor={(colorId) =>
                updateSettingsFireAndForget({ general: { lastHighlightColor: colorId } })
              }
              searchActive={searchQuery.trim().length > 0}
            />
          ) : null}
        </div>
      </CollapsibleSection>
    </Card>
  );
}
