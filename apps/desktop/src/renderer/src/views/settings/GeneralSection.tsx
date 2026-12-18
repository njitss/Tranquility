import {
  Accessibility,
  AlertCircle,
  AppWindow,
  Card,
  CircleCheck,
  Clock,
  CollapsibleSection,
  Icon,
  Mic,
  Select,
  ShieldCheck,
  SlidersHorizontal,
  Switch,
} from "@tranquility/design-system";
import type {
  AppSettings,
  DesktopAppState,
  DockMode,
  PartialAppSettings,
  PermissionStatus,
} from "@tranquility/shared";
import { shouldShowRow } from "./search.js";

export interface GeneralSectionProps {
  settings: AppSettings;
  permissions: DesktopAppState["permissions"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  searchQuery: string;
  sectionMatches: boolean;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
}

function PermissionStatusIcon({ status }: { status: PermissionStatus }) {
  if (status === "granted") {
    return (
      <Icon
        icon={CircleCheck}
        size="xs"
        className="text-primary [&_circle]:fill-primary [&_path]:stroke-on-primary"
      />
    );
  }
  if (status === "denied") {
    return <Icon icon={AlertCircle} size="xs" className="text-status-err" />;
  }
  return <Icon icon={Clock} size="xs" className="text-status-warn" />;
}

/**
 * Collapsible General section with Window & Startup preferences and System Permissions.
 */
export function GeneralSection({
  settings,
  permissions,
  open,
  onOpenChange,
  searchQuery,
  sectionMatches,
  onUpdateSettings,
}: GeneralSectionProps) {
  const showDock = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Window & Startup",
    "Dock & Menu Bar",
    "dock mode",
    "menu bar",
  );
  const showLaunch = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Window & Startup",
    "Launch at login",
  );
  const showStartMinimized = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Window & Startup",
    "Start minimized to menu bar",
    "tray",
  );
  const showOverlay = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Window & Startup",
    "Floating status overlay",
    "Overlay Pill",
  );
  const showPreloadReadAloud = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Window & Startup",
    "Preload Read-Aloud Model",
    "preload",
    "Model",
    "memory",
    "Read-Aloud",
    "Speech Engine",
  );
  const showWindowStartup =
    showDock || showLaunch || showStartMinimized || showOverlay || showPreloadReadAloud;

  const showMic = shouldShowRow(searchQuery, sectionMatches, "System Permissions", "Microphone");
  const showAccessibility = shouldShowRow(
    searchQuery,
    sectionMatches,
    "System Permissions",
    "Accessibility",
  );
  const showPermissions = showMic || showAccessibility;

  return (
    <Card variant="shell" data-testid="general-section">
      <CollapsibleSection
        title="General"
        icon={SlidersHorizontal}
        open={open}
        onOpenChange={onOpenChange}
      >
        <div className="flex flex-col gap-gutter-sm pt-gutter-xs">
          {showWindowStartup ? (
            <Card as="div" variant="nested" className="flex flex-col gap-2.5">
              <div className="inline-flex items-center gap-1.5 font-label text-label-md text-on-surface">
                <Icon icon={AppWindow} size="xs" className="text-on-surface-variant" />
                <span>Window &amp; Startup</span>
              </div>

              {showDock ? (
                <div className="flex items-center justify-between gap-3">
                  <label
                    htmlFor="general-dock-mode"
                    className="font-ui text-ui-md text-on-surface shrink-0"
                  >
                    Dock &amp; Menu Bar
                  </label>
                  <Select
                    id="general-dock-mode"
                    data-testid="general-dock-mode"
                    className="w-56 py-1.5"
                    value={settings.general.dockMode}
                    onChange={(e) =>
                      void onUpdateSettings({
                        general: { dockMode: e.target.value as DockMode },
                      })
                    }
                  >
                    <option value="menu-bar-only">Menu bar only</option>
                    <option value="show-when-open">Show Dock icon when open</option>
                    <option value="always">Always show Dock icon</option>
                  </Select>
                </div>
              ) : null}

              {showLaunch || showStartMinimized || showOverlay || showPreloadReadAloud ? (
                <div className="flex flex-col divide-y divide-outline-variant/60 border-t border-outline-variant/60">
                  {showLaunch ? (
                    <Switch
                      id="general-launch-login"
                      data-testid="general-launch-login"
                      className="py-2"
                      checked={settings.general.launchAtLogin}
                      onCheckedChange={(checked) =>
                        void onUpdateSettings({ general: { launchAtLogin: checked } })
                      }
                      label="Launch at login"
                    />
                  ) : null}

                  {showStartMinimized ? (
                    <Switch
                      id="general-start-minimized"
                      data-testid="general-start-minimized"
                      className="py-2"
                      checked={settings.general.startMinimizedToTray}
                      onCheckedChange={(checked) =>
                        void onUpdateSettings({
                          general: { startMinimizedToTray: checked },
                        })
                      }
                      label="Start minimized to menu bar"
                    />
                  ) : null}

                  {showOverlay ? (
                    <Switch
                      id="general-show-overlay"
                      data-testid="general-show-overlay"
                      className="pt-2"
                      checked={settings.general.showOverlay}
                      onCheckedChange={(checked) =>
                        void onUpdateSettings({ general: { showOverlay: checked } })
                      }
                      label="Floating status overlay"
                    />
                  ) : null}

                  {showPreloadReadAloud ? (
                    <Switch
                      id="general-preload-read-aloud-model"
                      data-testid="general-preload-read-aloud-model"
                      className="py-2"
                      checked={settings.general.preloadReadAloudModel}
                      onCheckedChange={(checked) =>
                        void onUpdateSettings({
                          general: { preloadReadAloudModel: checked },
                        })
                      }
                      label="Preload Read-Aloud Model"
                      description="Start loading the selected Speech Engine and Model when Tranquility opens so Read-Aloud starts faster. Uses extra memory; Models not yet downloaded begin downloading."
                    />
                  ) : null}
                </div>
              ) : null}
            </Card>
          ) : null}

          {showPermissions ? (
            <Card
              as="div"
              variant="nested"
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <div className="inline-flex items-center gap-1.5 font-label text-label-md text-on-surface">
                <Icon icon={ShieldCheck} size="xs" className="text-primary" />
                <span>System Permissions</span>
              </div>
              <div className="flex items-center gap-gutter-md font-ui text-label-md text-on-surface-variant">
                {showMic ? (
                  <span
                    className="inline-flex items-center gap-1.5"
                    title={`Microphone: ${permissions.microphone}`}
                    aria-label={`Microphone: ${permissions.microphone}`}
                    data-permission-status={permissions.microphone}
                  >
                    <Icon icon={Mic} size="xs" />
                    <span>Microphone</span>
                    <PermissionStatusIcon status={permissions.microphone} />
                  </span>
                ) : null}
                {showAccessibility ? (
                  <span
                    className="inline-flex items-center gap-1.5"
                    title={`Accessibility: ${permissions.accessibility}`}
                    aria-label={`Accessibility: ${permissions.accessibility}`}
                    data-permission-status={permissions.accessibility}
                  >
                    <Icon icon={Accessibility} size="xs" />
                    <span>Accessibility</span>
                    <PermissionStatusIcon status={permissions.accessibility} />
                  </span>
                ) : null}
              </div>
            </Card>
          ) : null}
        </div>
      </CollapsibleSection>
    </Card>
  );
}
