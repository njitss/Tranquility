import {
  Accessibility,
  AlertCircle,
  AppWindow,
  Button,
  Card,
  CircleCheck,
  Clock,
  CollapsibleSection,
  Globe,
  Icon,
  Mic,
  Select,
  ShieldCheck,
  SlidersHorizontal,
  Switch,
  Text,
} from "@tranquility/design-system";
import type {
  AppSettings,
  DesktopAppState,
  DockMode,
  PartialAppSettings,
  PermissionStatus,
} from "@tranquility/shared";
import { shouldShowRow } from "./search.js";

export const GLOBE_FN_GUIDANCE =
  "Set System Settings → Keyboard → Press 🌐/fn key to → Do Nothing.";
export const READ_ALOUD_SHORTCUT_FALLBACK_WARNING =
  "Option+Fn is unavailable. Using Option+S. Allow Input Monitoring and set Press 🌐/fn key to Do Nothing to use Option+Fn.";

export interface GeneralSectionProps {
  settings: AppSettings;
  permissions: DesktopAppState["permissions"];
  readAloudShortcut: DesktopAppState["readAloudShortcut"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  searchQuery: string;
  sectionMatches: boolean;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
  onRequestAccessibilityPermission?: () => void;
  onRequestInputMonitoringPermission?: () => void;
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
 * Collapsible General section with Window & Startup, Read-Aloud Shortcut, and System Permissions.
 */
export function GeneralSection({
  settings,
  permissions,
  readAloudShortcut,
  open,
  onOpenChange,
  searchQuery,
  sectionMatches,
  onUpdateSettings,
  onRequestAccessibilityPermission,
  onRequestInputMonitoringPermission,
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
  const showWindowStartup = showDock || showLaunch || showStartMinimized || showOverlay;

  const showMic = shouldShowRow(searchQuery, sectionMatches, "System Permissions", "Microphone");
  const showPermissions = showMic;

  const showShortcutCard = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Read-Aloud Shortcut",
    "Read Aloud Shortcut",
    "Option+Fn",
    "Option+S",
    "Option S",
    "Globe/Fn",
    "Globe",
    "Fn",
    "Input Monitoring",
    "Accessibility",
    "PostEvent",
    "Shortcut",
    "Capture",
  );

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

              {showLaunch || showStartMinimized || showOverlay ? (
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
                </div>
              ) : null}
            </Card>
          ) : null}

          {showShortcutCard ? (
            <Card
              as="div"
              variant="nested"
              data-testid="read-aloud-shortcut-card"
              className="flex flex-col gap-2.5"
            >
              <div className="inline-flex items-center gap-1.5 font-label text-label-md text-on-surface">
                <Icon icon={Globe} size="xs" className="text-on-surface-variant" />
                <span>Read-Aloud Shortcut</span>
              </div>

              <div
                data-testid="read-aloud-shortcut-status"
                data-shortcut-active={readAloudShortcut.active}
              >
                {readAloudShortcut.active === "Option+Fn" ? (
                  <output
                    aria-label="Active Read-Aloud shortcut: Option+Fn"
                    data-shortcut-status="option-fn"
                    className="inline-flex items-center gap-1.5 font-ui text-ui-md text-on-surface"
                  >
                    <Icon
                      icon={CircleCheck}
                      size="xs"
                      className="text-primary [&_circle]:fill-primary [&_path]:stroke-on-primary"
                    />
                    <span>Option+Fn is active.</span>
                  </output>
                ) : readAloudShortcut.active === "Option+S" ? (
                  <div
                    role="alert"
                    data-testid="read-aloud-shortcut-fallback-warning"
                    className="flex items-start gap-1.5"
                  >
                    <Icon
                      icon={AlertCircle}
                      size="xs"
                      className="mt-0.5 shrink-0 text-status-warn"
                    />
                    <Text variant="ui-md" className="text-status-warn">
                      {READ_ALOUD_SHORTCUT_FALLBACK_WARNING}
                    </Text>
                  </div>
                ) : (
                  <div role="alert" className="flex items-start gap-1.5">
                    <Icon
                      icon={AlertCircle}
                      size="xs"
                      className="mt-0.5 shrink-0 text-status-err"
                    />
                    <Text variant="ui-md" className="text-status-err">
                      Option+Fn is unavailable. No Read-Aloud shortcut is active.
                    </Text>
                  </div>
                )}
              </div>

              <Text variant="ui-md" tone="muted" data-testid="read-aloud-shortcut-guidance">
                {GLOBE_FN_GUIDANCE}
              </Text>

              <div className="flex flex-col divide-y divide-outline-variant/60 border-t border-outline-variant/60">
                <div
                  className="flex items-center justify-between gap-2 py-2"
                  data-testid="accessibility-permission-row"
                >
                  <span
                    className="inline-flex items-center gap-1.5 font-ui text-label-md text-on-surface-variant"
                    title={`Accessibility: ${permissions.accessibility}`}
                    aria-label={`Accessibility: ${permissions.accessibility}`}
                    data-permission-status={permissions.accessibility}
                  >
                    <Icon icon={Accessibility} size="xs" />
                    <span>Accessibility</span>
                    <PermissionStatusIcon status={permissions.accessibility} />
                  </span>
                  {permissions.accessibility !== "granted" ||
                  permissions.postEvent !== "granted" ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!onRequestAccessibilityPermission}
                      onClick={onRequestAccessibilityPermission}
                    >
                      {permissions.accessibility === "granted"
                        ? "Open Accessibility Settings"
                        : "Allow Accessibility"}
                    </Button>
                  ) : null}
                </div>

                <div
                  className="flex items-center justify-between gap-2 py-2"
                  data-testid="input-monitoring-permission-row"
                >
                  <span
                    className="inline-flex items-center gap-1.5 font-ui text-label-md text-on-surface-variant"
                    title={`Input Monitoring: ${permissions.inputMonitoring}`}
                    aria-label={`Input Monitoring: ${permissions.inputMonitoring}`}
                    data-permission-status={permissions.inputMonitoring}
                  >
                    <Icon icon={ShieldCheck} size="xs" />
                    <span>Input Monitoring</span>
                    <PermissionStatusIcon status={permissions.inputMonitoring} />
                  </span>
                  {permissions.inputMonitoring !== "granted" ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!onRequestInputMonitoringPermission}
                      onClick={onRequestInputMonitoringPermission}
                    >
                      Allow Input Monitoring
                    </Button>
                  ) : null}
                </div>
              </div>

              <Text variant="ui-md" tone="muted" data-testid="post-event-capture-guidance">
                Option+S works without Input Monitoring, while selection capture requires
                Accessibility. The pasteboard copy fallback also requires PostEvent, which macOS
                grants under Accessibility.
              </Text>
              {permissions.postEvent !== "granted" ? (
                <Text variant="ui-md" tone="muted" data-testid="post-event-missing-guidance">
                  PostEvent access is not granted yet. Enable Tranquility under System Settings →
                  Privacy &amp; Security → Accessibility.
                </Text>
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
              </div>
            </Card>
          ) : null}
        </div>
      </CollapsibleSection>
    </Card>
  );
}
