import {
  Accessibility,
  AlertCircle,
  CircleCheck,
  Globe,
  Icon,
  ShieldCheck,
  Text,
} from "@tranquility/design-system";
import type { DesktopAppState, PermissionStatus } from "@tranquility/shared";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import { PermissionActionButton } from "./PermissionActionButton.js";
import { PermissionStatusIcon } from "./PermissionStatusIcon.js";

export type PermissionKey =
  | "microphone"
  | "speechRecognition"
  | "accessibility"
  | "inputMonitoring";
export type PermissionAction = () => unknown;
export interface PermissionErrorState {
  key: PermissionKey;
  message: string;
}

export interface ReadAloudShortcutCardProps {
  readAloudShortcut: DesktopAppState["readAloudShortcut"];
  permissions: DesktopAppState["permissions"];
  permissionBusy: Partial<Record<PermissionKey, boolean>>;
  permissionError: PermissionErrorState | null;
  globeFnGuidance: string;
  postEventCaptureGuidance: string;
  fallbackWarning: string;
  onRequestPermission: (
    key: PermissionKey,
    label: string,
    action: PermissionAction | undefined,
  ) => Promise<void> | void;
  onRequestAccessibilityPermission?: PermissionAction;
  onRequestInputMonitoringPermission?: PermissionAction;
}

export function ReadAloudShortcutCard({
  readAloudShortcut,
  permissions,
  permissionBusy,
  permissionError,
  globeFnGuidance,
  postEventCaptureGuidance,
  fallbackWarning,
  onRequestPermission,
  onRequestAccessibilityPermission,
  onRequestInputMonitoringPermission,
}: ReadAloudShortcutCardProps) {
  return (
    <div
      data-testid="read-aloud-shortcut-card"
      className="flex flex-col gap-2.5 border-t border-outline-variant/60 px-3 py-2"
    >
      <div className="inline-flex items-center gap-1.5 font-label text-label-md text-on-surface">
        <Icon icon={Globe} size="xs" className="text-on-surface-variant" />
        <span>Read-Aloud Shortcut</span>
        <InfoTooltip label="About Read-Aloud Shortcut">
          <span data-testid="read-aloud-shortcut-guidance">{globeFnGuidance}</span>
          <span data-testid="post-event-capture-guidance">{postEventCaptureGuidance}</span>
          {permissions.postEvent !== "granted" ? (
            <span data-testid="post-event-missing-guidance">
              PostEvent access is not granted yet. Enable Tranquility under System Settings →
              Privacy &amp; Security → Accessibility.
            </span>
          ) : null}
        </InfoTooltip>
      </div>

      <div data-testid="read-aloud-shortcut-status" data-shortcut-active={readAloudShortcut.active}>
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
            <Icon icon={AlertCircle} size="xs" className="mt-0.5 shrink-0 text-status-warn" />
            <Text variant="ui-md" className="text-status-warn">
              {fallbackWarning}
            </Text>
          </div>
        ) : (
          <div role="alert" className="flex items-start gap-1.5">
            <Icon icon={AlertCircle} size="xs" className="mt-0.5 shrink-0 text-status-err" />
            <Text variant="ui-md" className="text-status-err">
              Option+Fn is unavailable. No Read-Aloud shortcut is active.
            </Text>
          </div>
        )}
      </div>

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
          {permissions.accessibility !== "granted" || permissions.postEvent !== "granted" ? (
            <PermissionActionButton
              label="Accessibility"
              status={permissions.accessibility}
              busy={Boolean(permissionBusy.accessibility)}
              disabled={!onRequestAccessibilityPermission}
              forceOpen={permissions.accessibility === "granted"}
              onClick={() =>
                void onRequestPermission(
                  "accessibility",
                  "Accessibility",
                  onRequestAccessibilityPermission,
                )
              }
            />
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
            <PermissionActionButton
              label="Input Monitoring"
              status={permissions.inputMonitoring}
              busy={Boolean(permissionBusy.inputMonitoring)}
              disabled={!onRequestInputMonitoringPermission}
              onClick={() =>
                void onRequestPermission(
                  "inputMonitoring",
                  "Input Monitoring",
                  onRequestInputMonitoringPermission,
                )
              }
            />
          ) : null}
        </div>
        {permissionError?.key === "inputMonitoring" ? (
          <p role="alert" className="m-0 py-2 font-ui text-[11px] leading-snug text-status-err">
            {permissionError.message}
          </p>
        ) : null}
      </div>
    </div>
  );
}
