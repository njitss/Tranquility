import {
  Accessibility,
  AppWindow,
  AudioLines,
  Card,
  Icon,
  Mic,
  Select,
  ShieldCheck,
  SlidersHorizontal,
  Switch,
  Text,
  cn,
} from "@tranquility/design-system";
import type {
  AppSettings,
  DesktopAppState,
  DockMode,
  PartialAppSettings,
  PermissionStatus,
  UpdateStateSnapshot,
} from "@tranquility/shared";
import { useState } from "react";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import { PermissionActionButton } from "./PermissionActionButton.js";
import { PermissionStatusLabel } from "./PermissionStatusLabel.js";
import {
  type PermissionAction,
  type PermissionErrorState,
  type PermissionKey,
  ReadAloudShortcutCard,
} from "./ReadAloudShortcutCard.js";
import { UpdatesRow } from "./UpdatesRow.js";
import { shouldShowRow } from "./search.js";

export const GLOBE_FN_GUIDANCE =
  "Set System Settings → Keyboard → Press 🌐/fn key to → Do Nothing.";
export const POST_EVENT_CAPTURE_GUIDANCE =
  "Option+S works without Input Monitoring, while selection capture requires Accessibility. The pasteboard copy fallback also requires PostEvent, which macOS grants under Accessibility.";
export const PRELOAD_READ_ALOUD_MODEL_DESCRIPTION =
  "Start loading the selected Speech Engine and Model when Tranquility opens so Read-Aloud starts faster. Uses extra memory; Models not yet downloaded begin downloading.";
export const DICTATION_PERMISSIONS_CAVEAT =
  "In development builds, macOS may attribute permission prompts to your terminal or Electron instead of Tranquility. Packaged prompts for Tranquility itself. Restart Tranquility after changing permissions.";
export const ACCESSIBILITY_PASTE_HELPER_COPY =
  "Accessibility lets Tranquility paste dictated text into other apps.";

export const READ_ALOUD_SHORTCUT_FALLBACK_WARNING =
  "Option+Fn is unavailable. Using Option+S. Allow Input Monitoring and set Press 🌐/fn key to Do Nothing to use Option+Fn.";

export interface GeneralSectionProps {
  settings: AppSettings;
  permissions: DesktopAppState["permissions"];
  readAloudShortcut: DesktopAppState["readAloudShortcut"];
  searchQuery: string;
  sectionMatches: boolean;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
  onRequestMicrophonePermission?: PermissionAction;
  onRequestSpeechRecognitionPermission?: PermissionAction;
  onRequestAccessibilityPermission?: PermissionAction;
  onRequestInputMonitoringPermission?: PermissionAction;
  updateState?: UpdateStateSnapshot;
  onCheckForUpdates?: () => Promise<void> | void;
  onOpenUpdateRelease?: () => Promise<void> | void;
}

/**
 * Flat General Settings section with Updates, Window & Startup, Read-Aloud Shortcut, and System Permissions.
 */
export function GeneralSection({
  settings,
  permissions,
  readAloudShortcut,
  searchQuery,
  sectionMatches,
  onUpdateSettings,
  onRequestMicrophonePermission,
  onRequestSpeechRecognitionPermission,
  onRequestAccessibilityPermission,
  onRequestInputMonitoringPermission,
  updateState,
  onCheckForUpdates,
  onOpenUpdateRelease,
}: GeneralSectionProps) {
  const [permissionBusy, setPermissionBusy] = useState<Partial<Record<PermissionKey, boolean>>>({});
  const [permissionError, setPermissionError] = useState<PermissionErrorState | null>(null);
  const speechRecognition = permissions.speechRecognition ?? "prompt";
  const runPermissionAction = async (
    key: PermissionKey,
    label: string,
    action: PermissionAction | undefined,
  ): Promise<void> => {
    if (!action || permissionBusy[key]) {
      return;
    }
    setPermissionBusy((prev) => ({ ...prev, [key]: true }));
    setPermissionError((prev) => (prev?.key === key ? null : prev));
    try {
      const result = await action();
      if (result === "denied") {
        setPermissionError({
          key,
          message: `${label} access wasn’t granted. Open System Settings to allow it.`,
        });
      }
    } catch {
      setPermissionError({ key, message: `Couldn’t request ${label} access.` });
    } finally {
      setPermissionBusy((prev) => ({ ...prev, [key]: false }));
    }
  };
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

  const resolvedUpdateState =
    updateState && updateState.currentVersion.trim().length > 0 ? updateState : null;
  const showUpdates =
    resolvedUpdateState !== null &&
    shouldShowRow(
      searchQuery,
      sectionMatches,
      "Updates",
      "Update",
      "Version",
      "Release notes",
      "GitHub",
      "Check for updates",
    );

  const showPermissions = shouldShowRow(
    searchQuery,
    sectionMatches,
    "System Permissions",
    "Permission",
    "Permissions",
    "Microphone",
    "Speech Recognition",
    "Accessibility",
    "Allow Microphone",
    "Open Microphone Settings",
    "Allow Speech Recognition",
    "Open Speech Recognition Settings",
    "Allow Accessibility",
    "Open Accessibility Settings",
    "About Dictation permissions",
  );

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
      <div className="flex flex-col gap-gutter-sm">
        <div className="flex items-center gap-2 px-1.5 py-1">
          <Icon icon={SlidersHorizontal} size="sm" className="shrink-0 text-on-surface-variant" />
          <h2 className="m-0 truncate font-label text-[13px] font-semibold leading-snug text-on-surface">
            General
          </h2>
        </div>

        <div className="flex flex-col gap-2.5">
          {resolvedUpdateState && showUpdates ? (
            <UpdatesRow
              updateState={resolvedUpdateState}
              onCheckForUpdates={onCheckForUpdates}
              onOpenUpdateRelease={onOpenUpdateRelease}
            />
          ) : null}

          {showWindowStartup ? (
            <div className="flex flex-col gap-1 px-3 py-2">
              <div className="inline-flex items-center gap-1.5 px-0.5 py-1 font-label text-label-md text-on-surface">
                <Icon icon={AppWindow} size="xs" className="text-on-surface-variant" />
                <span>Window &amp; Startup</span>
              </div>

              {showDock ? (
                <div className="flex items-center justify-between gap-3 py-1">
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

              <div className="flex flex-col divide-y divide-outline-variant/60">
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
                    className="py-2"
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
                    labelAccessory={
                      <InfoTooltip label="About Preload Read-Aloud Model">
                        <span>{PRELOAD_READ_ALOUD_MODEL_DESCRIPTION}</span>
                      </InfoTooltip>
                    }
                  />
                ) : null}
              </div>
            </div>
          ) : null}

          {showShortcutCard ? (
            <ReadAloudShortcutCard
              readAloudShortcut={readAloudShortcut}
              permissions={permissions}
              permissionBusy={permissionBusy}
              permissionError={permissionError}
              globeFnGuidance={GLOBE_FN_GUIDANCE}
              postEventCaptureGuidance={POST_EVENT_CAPTURE_GUIDANCE}
              fallbackWarning={READ_ALOUD_SHORTCUT_FALLBACK_WARNING}
              onRequestPermission={runPermissionAction}
              onRequestAccessibilityPermission={onRequestAccessibilityPermission}
              onRequestInputMonitoringPermission={onRequestInputMonitoringPermission}
            />
          ) : null}

          {showPermissions ? (
            <div
              data-testid="system-permissions-row"
              className="flex flex-col gap-2 border-t border-outline-variant/60 px-3 py-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 font-label text-label-md text-on-surface">
                  <Icon icon={ShieldCheck} size="xs" className="text-primary" />
                  <span>System Permissions</span>
                  <InfoTooltip label="About Dictation permissions">
                    <span>{DICTATION_PERMISSIONS_CAVEAT}</span>
                  </InfoTooltip>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 font-ui text-label-md text-on-surface-variant">
                  <div className="inline-flex flex-wrap items-center gap-1.5">
                    <PermissionStatusLabel
                      label="Microphone"
                      icon={Mic}
                      status={permissions.microphone}
                    />
                    <PermissionActionButton
                      label="Microphone"
                      status={permissions.microphone}
                      busy={Boolean(permissionBusy.microphone)}
                      disabled={!onRequestMicrophonePermission}
                      onClick={() =>
                        void runPermissionAction(
                          "microphone",
                          "Microphone",
                          onRequestMicrophonePermission,
                        )
                      }
                    />
                  </div>
                  <div className="inline-flex flex-wrap items-center gap-1.5">
                    <PermissionStatusLabel
                      label="Speech Recognition"
                      icon={AudioLines}
                      status={speechRecognition}
                    />
                    <PermissionActionButton
                      label="Speech Recognition"
                      status={speechRecognition}
                      busy={Boolean(permissionBusy.speechRecognition)}
                      disabled={!onRequestSpeechRecognitionPermission}
                      onClick={() =>
                        void runPermissionAction(
                          "speechRecognition",
                          "Speech Recognition",
                          onRequestSpeechRecognitionPermission,
                        )
                      }
                    />
                  </div>
                  {permissions.accessibility !== "granted" ||
                  permissions.postEvent !== "granted" ? (
                    <div className="inline-flex flex-wrap items-center gap-1.5">
                      <PermissionStatusLabel
                        label="Accessibility"
                        icon={Accessibility}
                        status={permissions.accessibility}
                      />
                      <InfoTooltip label="About Accessibility permission">
                        <span>{ACCESSIBILITY_PASTE_HELPER_COPY}</span>
                      </InfoTooltip>
                      <PermissionActionButton
                        label="Accessibility"
                        status={permissions.accessibility}
                        busy={Boolean(permissionBusy.accessibility)}
                        disabled={!onRequestAccessibilityPermission}
                        forceOpen={permissions.accessibility === "granted"}
                        onClick={() =>
                          void runPermissionAction(
                            "accessibility",
                            "Accessibility",
                            onRequestAccessibilityPermission,
                          )
                        }
                      />
                    </div>
                  ) : null}
                </div>
              </div>
              {permissionError?.key === "microphone" ||
              permissionError?.key === "speechRecognition" ||
              permissionError?.key === "accessibility" ? (
                <p role="alert" className="m-0 font-ui text-[11px] leading-snug text-status-err">
                  {permissionError.message}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
