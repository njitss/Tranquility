import {
  Card,
  CardHeader,
  CardTitle,
  CollapsibleSection,
  Field,
  FieldLabel,
  Select,
  Switch,
} from "@tranquility/design-system";
import type { AppSettings, AppTheme, DockMode, PartialAppSettings } from "@tranquility/shared";
import { shouldShowRow } from "./search.js";

export interface GeneralSectionProps {
  settings: AppSettings;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  searchQuery: string;
  sectionMatches: boolean;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
}

/**
 * Collapsible General Preferences section for Dock visibility, theme, and startup switches.
 */
export function GeneralSection({
  settings,
  open,
  onOpenChange,
  searchQuery,
  sectionMatches,
  onUpdateSettings,
}: GeneralSectionProps) {
  return (
    <Card data-testid="general-section">
      <CollapsibleSection title="General Preferences" open={open} onOpenChange={onOpenChange}>
        <CardHeader className="sr-only">
          <CardTitle>General Preferences</CardTitle>
        </CardHeader>
        <div className="flex flex-col gap-gutter-md pt-gutter-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
            {shouldShowRow(
              searchQuery,
              sectionMatches,
              "Dock / Taskbar Visibility",
              "dock mode",
              "menu bar",
            ) && (
              <Field>
                <FieldLabel htmlFor="general-dock-mode">Dock / Taskbar Visibility</FieldLabel>
                <Select
                  id="general-dock-mode"
                  data-testid="general-dock-mode"
                  value={settings.general.dockMode}
                  onChange={(e) =>
                    void onUpdateSettings({
                      general: { dockMode: e.target.value as DockMode },
                    })
                  }
                >
                  <option value="menu-bar-only">Menu bar / tray only (Hide Dock icon)</option>
                  <option value="show-when-open">Show Dock icon when window is open</option>
                  <option value="always">Always show Dock / taskbar icon</option>
                </Select>
              </Field>
            )}

            {shouldShowRow(
              searchQuery,
              sectionMatches,
              "Appearance Theme",
              "light",
              "dark",
              "system",
            ) && (
              <Field>
                <FieldLabel htmlFor="general-theme-select">Appearance Theme</FieldLabel>
                <Select
                  id="general-theme-select"
                  data-testid="general-theme-select"
                  value={settings.general.theme}
                  onChange={(e) =>
                    void onUpdateSettings({
                      general: { theme: e.target.value as AppTheme },
                    })
                  }
                >
                  <option value="system">Match macOS / System</option>
                  <option value="light">Light (Daylight Reading Room)</option>
                  <option value="dark">Dark (Nocturnal Studio)</option>
                </Select>
              </Field>
            )}
          </div>

          <div className="flex flex-col gap-gutter-sm">
            {shouldShowRow(searchQuery, sectionMatches, "Start minimized to menu bar", "tray") && (
              <Switch
                id="general-start-minimized"
                data-testid="general-start-minimized"
                checked={settings.general.startMinimizedToTray}
                onCheckedChange={(checked) =>
                  void onUpdateSettings({
                    general: { startMinimizedToTray: checked },
                  })
                }
                label="Start minimized to menu bar"
              />
            )}

            {shouldShowRow(
              searchQuery,
              sectionMatches,
              "Show floating status overlay",
              "Overlay Pill",
            ) && (
              <Switch
                id="general-show-overlay"
                data-testid="general-show-overlay"
                checked={settings.general.showOverlay}
                onCheckedChange={(checked) =>
                  void onUpdateSettings({ general: { showOverlay: checked } })
                }
                label="Show floating status overlay"
              />
            )}

            {shouldShowRow(searchQuery, sectionMatches, "Launch at login") && (
              <Switch
                id="general-launch-login"
                data-testid="general-launch-login"
                checked={settings.general.launchAtLogin}
                onCheckedChange={(checked) =>
                  void onUpdateSettings({ general: { launchAtLogin: checked } })
                }
                label="Launch at login"
              />
            )}
          </div>
        </div>
      </CollapsibleSection>
    </Card>
  );
}
