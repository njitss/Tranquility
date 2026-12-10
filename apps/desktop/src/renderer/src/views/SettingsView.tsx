import {
  Card,
  CardHeader,
  CardTitle,
  Checkbox,
  Field,
  FieldLabel,
  Select,
  Text,
} from "@tranquility/design-system";
import type {
  AppSettings,
  AppTheme,
  DockMode,
  PartialAppSettings,
  TranquilityBridge,
} from "@tranquility/shared";

export interface SettingsViewProps {
  bridge?: TranquilityBridge;
  settings: AppSettings;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
}

/**
 * Minimal Sprint 1 Settings view preserving General Preferences until dedicated tabs land.
 */
export function SettingsView({ settings, onUpdateSettings }: SettingsViewProps) {
  return (
    <section aria-label="Settings" className="max-w-4xl flex flex-col gap-gutter-lg">
      <div>
        <Text as="h1" variant="headline-md">
          Settings
        </Text>
        <Text variant="ui-md" tone="muted">
          General preferences, Dictation, and Read-Aloud configuration.
        </Text>
      </div>

      <Card data-testid="general-section">
        <CardHeader>
          <CardTitle>General Preferences</CardTitle>
        </CardHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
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

          <Checkbox
            id="general-start-minimized"
            data-testid="general-start-minimized"
            checked={settings.general.startMinimizedToTray}
            onChange={(e) =>
              void onUpdateSettings({
                general: { startMinimizedToTray: e.target.checked },
              })
            }
            label="Start minimized to menu bar"
          />

          <Checkbox
            id="general-show-overlay"
            data-testid="general-show-overlay"
            checked={settings.general.showOverlay}
            onChange={(e) => void onUpdateSettings({ general: { showOverlay: e.target.checked } })}
            label="Show floating status overlay"
          />

          <Checkbox
            id="general-launch-login"
            data-testid="general-launch-login"
            checked={settings.general.launchAtLogin}
            onChange={(e) =>
              void onUpdateSettings({ general: { launchAtLogin: e.target.checked } })
            }
            label="Launch at login"
          />
        </div>
      </Card>
    </section>
  );
}
