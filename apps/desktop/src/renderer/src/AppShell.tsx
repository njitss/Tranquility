import {
  Card,
  CardHeader,
  CardTitle,
  Checkbox,
  Field,
  FieldLabel,
  Select,
  Text,
  useSyncTheme,
} from "@tranquility/design-system";
import type { AppSettings, AppTheme, DockMode, PartialAppSettings } from "@tranquility/shared";
import { useEffect, useRef, useState } from "react";

export function AppShell() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const updateSeqRef = useRef(0);

  useSyncTheme(settings?.general.theme ?? "system");

  useEffect(() => {
    const bridge = window.tranquility;
    if (!bridge) {
      return;
    }

    let active = true;
    const seq = updateSeqRef.current;
    void bridge
      .getSettings()
      .then((nextSettings) => {
        if (active && updateSeqRef.current === seq) {
          setSettings(nextSettings);
        }
      })
      .catch(() => {});

    const unsubSettings = bridge.onSettingsChanged((next) => {
      updateSeqRef.current += 1;
      setSettings(next);
    });
    return () => {
      active = false;
      unsubSettings();
    };
  }, []);

  const handleUpdateSettings = async (patch: PartialAppSettings) => {
    if (!window.tranquility) {
      return;
    }
    const seq = ++updateSeqRef.current;
    try {
      const next = await window.tranquility.updateSettings(patch);
      if (updateSeqRef.current === seq) {
        setSettings(next);
      }
    } catch {
      // Main process remains authoritative via onSettingsChanged.
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-background text-on-surface">
      <main className="w-full max-w-4xl mx-auto px-gutter-lg pt-gutter-lg pb-gutter-xl flex flex-col gap-gutter-md">
        {!settings ? (
          <Card>
            <Text variant="ui-md" tone="muted">
              Connecting to Tranquility core...
            </Text>
          </Card>
        ) : (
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
                    void handleUpdateSettings({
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
                    void handleUpdateSettings({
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
                  void handleUpdateSettings({
                    general: { startMinimizedToTray: e.target.checked },
                  })
                }
                label="Start minimized to menu bar"
              />

              <Checkbox
                id="general-show-overlay"
                data-testid="general-show-overlay"
                checked={settings.general.showOverlay}
                onChange={(e) =>
                  void handleUpdateSettings({ general: { showOverlay: e.target.checked } })
                }
                label="Show floating status overlay"
              />

              <Checkbox
                id="general-launch-login"
                data-testid="general-launch-login"
                checked={settings.general.launchAtLogin}
                onChange={(e) =>
                  void handleUpdateSettings({ general: { launchAtLogin: e.target.checked } })
                }
                label="Launch at login"
              />
            </div>
          </Card>
        )}
      </main>
    </div>
  );
}
