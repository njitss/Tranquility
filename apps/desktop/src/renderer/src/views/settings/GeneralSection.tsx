import {
  Accessibility,
  AlertCircle,
  AppWindow,
  AudioLines,
  Button,
  Card,
  CircleCheck,
  Clock,
  CollapsibleSection,
  Download,
  ExternalLink,
  Globe,
  Icon,
  LoaderCircle,
  type LucideIcon,
  Mic,
  Modal,
  Network,
  RefreshCw,
  Select,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Switch,
  Text,
  cn,
} from "@tranquility/design-system";
import {
  type AppSettings,
  type DesktopAppState,
  type DockMode,
  type McpServerStatus,
  type PartialAppSettings,
  type PermissionStatus,
  STOPPED_MCP_SERVER_STATUS,
  type UpdateStateSnapshot,
} from "@tranquility/shared";
import { useState } from "react";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import { copyTextToClipboard } from "../../components/TextSelectionPopover.js";
import { MCP_TRANSPORT_GUIDANCE, McpConnectHelp } from "./McpConnectHelp.js";
import { shouldShowRow } from "./search.js";

export const GLOBE_FN_GUIDANCE =
  "Set System Settings → Keyboard → Press 🌐/fn key to → Do Nothing.";
export const POST_EVENT_CAPTURE_GUIDANCE =
  "Option+S works without Input Monitoring, while selection capture requires Accessibility. The pasteboard copy fallback also requires PostEvent, which macOS grants under Accessibility.";
export const PRELOAD_READ_ALOUD_MODEL_DESCRIPTION =
  "Start loading the selected Speech Engine and Model when Tranquility opens so Read-Aloud starts faster. Uses extra memory; Models not yet downloaded begin downloading.";
export const MCP_SERVER_DESCRIPTION =
  "Let local AI apps like Claude Code, Cursor, VS Code, Codex, and Gemini CLI send text to Read-Aloud. Listens only on 127.0.0.1 and requires a bearer token. Tranquility must stay running.";
export const READ_ALOUD_SHORTCUT_FALLBACK_WARNING =
  "Option+Fn is unavailable. Using Option+S. Allow Input Monitoring and set Press 🌐/fn key to Do Nothing to use Option+Fn.";
export const MCP_SERVER_SECURITY_WARNING =
  "Anyone with this URL and token can trigger Read-Aloud on this device; keep it private.";
export const DICTATION_PERMISSIONS_CAVEAT =
  "In development builds, macOS may attribute permission prompts to your terminal or Electron instead of Tranquility. Packaged prompts for Tranquility itself. Restart Tranquility after changing permissions.";
export const ACCESSIBILITY_PASTE_HELPER_COPY =
  "Accessibility lets Tranquility paste dictated text into other apps.";

type PermissionKey = "microphone" | "speechRecognition" | "accessibility" | "inputMonitoring";
type PermissionAction = () => unknown;

export interface GeneralSectionProps {
  settings: AppSettings;
  permissions: DesktopAppState["permissions"];
  readAloudShortcut: DesktopAppState["readAloudShortcut"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  searchQuery: string;
  sectionMatches: boolean;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
  onRequestMicrophonePermission?: PermissionAction;
  onRequestSpeechRecognitionPermission?: PermissionAction;
  onRequestAccessibilityPermission?: PermissionAction;
  onRequestInputMonitoringPermission?: PermissionAction;
  mcpServerStatus?: McpServerStatus;
  mcpServerRetrying?: boolean;
  onRetryMcpServer?: () => void;
  mcpServerRegenerating?: boolean;
  onRegenerateMcpServerToken?: () => Promise<void> | void;
  updateState?: UpdateStateSnapshot;
  onCheckForUpdates?: () => Promise<void> | void;
  onOpenUpdateRelease?: () => Promise<void> | void;
}

interface UpdateStatusPresentation {
  icon: LucideIcon;
  label: string;
  tone: "primary" | "muted";
  checkTitle: string;
  checkDisabled: boolean;
  busy: boolean;
  announce: "status" | "none";
}

function updateStatusPresentation(state: UpdateStateSnapshot): UpdateStatusPresentation {
  switch (state.phase) {
    case "update-available": {
      const version = state.release?.version;
      return {
        icon: Sparkles,
        label: version ? `· v${version} available` : "",
        tone: "primary",
        checkTitle: "Check for updates",
        checkDisabled: false,
        busy: false,
        announce: "none",
      };
    }
    case "checking":
      return {
        icon: RefreshCw,
        label: "Checking…",
        tone: "primary",
        checkTitle: "Checking…",
        checkDisabled: true,
        busy: true,
        announce: "status",
      };
    case "up-to-date":
      return {
        icon: CircleCheck,
        label: "Up to date",
        tone: "primary",
        checkTitle: "Check for updates",
        checkDisabled: false,
        busy: false,
        announce: "none",
      };
    case "unavailable": {
      const reason = state.failure?.reason;
      const announce = state.failure?.trigger === "manual" ? "status" : "none";
      if (reason === "rate-limited") {
        return {
          icon: Clock,
          label: "· Rate limited",
          tone: "primary",
          checkTitle: "Try again",
          checkDisabled: false,
          busy: false,
          announce,
        };
      }
      return {
        icon: AlertCircle,
        label: reason === "network" || reason === "timeout" ? "· Offline" : "· Check failed",
        tone: "primary",
        checkTitle: "Retry",
        checkDisabled: false,
        busy: false,
        announce,
      };
    }
    case "disabled":
      return {
        icon: AlertCircle,
        label: "· Disabled",
        tone: "muted",
        checkTitle: "Unavailable",
        checkDisabled: true,
        busy: false,
        announce: "none",
      };
    default:
      return {
        icon: RefreshCw,
        label: "",
        tone: "primary",
        checkTitle: "Check for updates",
        checkDisabled: false,
        busy: false,
        announce: "none",
      };
  }
}

function formatMcpServerStatus(status: McpServerStatus): string {
  switch (status.status) {
    case "starting":
      return "Starting…";
    case "running":
      return `Running at ${status.url ?? ""}`;
    case "error":
      return `Error: ${status.error ?? "Unknown error"}`;
    default:
      return "Stopped";
  }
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
  onRequestMicrophonePermission,
  onRequestSpeechRecognitionPermission,
  onRequestAccessibilityPermission,
  onRequestInputMonitoringPermission,
  mcpServerStatus = STOPPED_MCP_SERVER_STATUS,
  mcpServerRetrying = false,
  onRetryMcpServer,
  mcpServerRegenerating = false,
  onRegenerateMcpServerToken,
  updateState,
  onCheckForUpdates,
  onOpenUpdateRelease,
}: GeneralSectionProps) {
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [tokenCopyFeedback, setTokenCopyFeedback] = useState<{
    token: string;
    message: string;
  } | null>(null);
  const [confirmingRegenerate, setConfirmingRegenerate] = useState(false);
  const [permissionBusy, setPermissionBusy] = useState<Partial<Record<PermissionKey, boolean>>>({});
  const [permissionError, setPermissionError] = useState<{
    key: PermissionKey;
    message: string;
  } | null>(null);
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
  const renderPermissionAction = (
    key: PermissionKey,
    label: string,
    status: PermissionStatus,
    action: PermissionAction | undefined,
    options: { forceOpen?: boolean } = {},
  ) => {
    if (status === "granted" && !options.forceOpen) {
      return null;
    }
    if (permissionBusy[key]) {
      return (
        <Button
          variant="secondary"
          size="sm"
          disabled
          aria-busy="true"
          className="gap-1 px-2 py-1 text-[11px]"
        >
          <Icon icon={LoaderCircle} size="xs" className="animate-spin" />
          <span>Requesting…</span>
        </Button>
      );
    }
    const actionLabel =
      status === "prompt" && !options.forceOpen ? `Allow ${label}` : `Open ${label} Settings`;
    return (
      <Button
        variant="secondary"
        size="sm"
        disabled={!action}
        onClick={() => void runPermissionAction(key, label, action)}
        className="gap-1 px-2 py-1 text-[11px]"
      >
        {actionLabel}
      </Button>
    );
  };
  const renderPermissionStatus = (label: string, icon: LucideIcon, status: PermissionStatus) => (
    <span
      className="inline-flex items-center gap-1"
      title={`${label}: ${status}`}
      aria-label={`${label}: ${status}`}
      data-permission-status={status}
    >
      <Icon icon={icon} size="xs" />
      <span>{label}</span>
      <PermissionStatusIcon status={status} />
    </span>
  );
  const mcpToken = mcpServerStatus.token ?? null;
  const mcpRunning = mcpServerStatus.status === "running";
  const tokenRevealed = Boolean(mcpToken && revealedToken === mcpToken);
  const copyFeedback =
    tokenCopyFeedback && tokenCopyFeedback.token === mcpToken ? tokenCopyFeedback.message : null;

  const handleCopyToken = async (): Promise<void> => {
    if (!mcpToken) {
      return;
    }
    const copied = await copyTextToClipboard(mcpToken);
    setTokenCopyFeedback({
      token: mcpToken,
      message: copied ? "Token copied." : "Clipboard unavailable.",
    });
  };

  const handleConfirmRegenerate = async (): Promise<void> => {
    if (!onRegenerateMcpServerToken || mcpServerRegenerating) {
      return;
    }
    await onRegenerateMcpServerToken();
    setConfirmingRegenerate(false);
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
  const showMcpServer = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Built-in MCP server",
    "MCP",
    "server",
    "Claude Code",
    "Cursor",
    "VS Code",
    "Copilot",
    "Codex",
    "Gemini",
    "Connect an AI client",
    "Streamable HTTP",
    "stdio",
    "tranquility-mcp",
    "token",
  );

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
  const updateStatus = resolvedUpdateState ? updateStatusPresentation(resolvedUpdateState) : null;
  const updateRelease =
    resolvedUpdateState?.phase === "update-available" ? resolvedUpdateState.release : null;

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
          {resolvedUpdateState && updateStatus && showUpdates ? (
            <div
              data-testid="updates-row"
              className="px-3 py-2 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                <Icon
                  icon={updateStatus.icon}
                  size="xs"
                  className={cn(
                    updateStatus.tone === "primary" ? "text-primary" : "text-on-surface-variant",
                    updateStatus.busy && "animate-spin",
                  )}
                />
                <span className="font-ui text-[13px] leading-snug text-on-surface">Updates</span>
                <span className="font-mono text-[11px] leading-none tabular-nums text-on-surface-variant">
                  v{resolvedUpdateState.currentVersion}
                </span>
                {updateStatus.label ? (
                  updateStatus.announce === "status" ? (
                    <output
                      aria-live="polite"
                      aria-busy={updateStatus.busy ? true : undefined}
                      data-testid="updates-status"
                      className="font-ui text-[12px] leading-snug text-primary"
                    >
                      {updateStatus.label}
                    </output>
                  ) : (
                    <span
                      data-testid="updates-status"
                      className={cn(
                        "font-ui text-[12px] leading-snug",
                        updateStatus.tone === "primary"
                          ? "text-primary"
                          : "text-on-surface-variant",
                      )}
                    >
                      {updateStatus.label}
                    </span>
                  )
                ) : null}
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                {updateRelease ? (
                  <>
                    <button
                      type="button"
                      data-testid="updates-download"
                      aria-label={`Download update v${updateRelease.version}`}
                      title={`Download update v${updateRelease.version}`}
                      onClick={() => void onOpenUpdateRelease?.()}
                      className="w-7 h-7 rounded-default inline-flex items-center justify-center text-primary hover:bg-surface-container shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <Icon icon={Download} size="sm" />
                    </button>
                    <button
                      type="button"
                      data-testid="updates-release-notes"
                      aria-label="View release notes"
                      title={`View v${updateRelease.version} release notes on GitHub`}
                      onClick={() => void onOpenUpdateRelease?.()}
                      className="w-7 h-7 rounded-default inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <Icon icon={ExternalLink} size="sm" />
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  data-testid="updates-check"
                  aria-label="Check for updates"
                  title={updateStatus.checkTitle}
                  aria-busy={updateStatus.busy ? true : undefined}
                  disabled={updateStatus.checkDisabled}
                  onClick={() => void onCheckForUpdates?.()}
                  className="w-7 h-7 rounded-default inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface disabled:opacity-55 disabled:cursor-not-allowed shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <Icon
                    icon={RefreshCw}
                    size="sm"
                    className={updateStatus.busy ? "animate-spin" : undefined}
                  />
                </button>
              </div>
            </div>
          ) : null}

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
                      labelAccessory={
                        <InfoTooltip label="About Preload Read-Aloud Model">
                          <span>{PRELOAD_READ_ALOUD_MODEL_DESCRIPTION}</span>
                        </InfoTooltip>
                      }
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
                <InfoTooltip label="About Read-Aloud Shortcut">
                  <span data-testid="read-aloud-shortcut-guidance">{GLOBE_FN_GUIDANCE}</span>
                  <span data-testid="post-event-capture-guidance">
                    {POST_EVENT_CAPTURE_GUIDANCE}
                  </span>
                  {permissions.postEvent !== "granted" ? (
                    <span data-testid="post-event-missing-guidance">
                      PostEvent access is not granted yet. Enable Tranquility under System Settings
                      → Privacy &amp; Security → Accessibility.
                    </span>
                  ) : null}
                </InfoTooltip>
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
                  {permissions.accessibility !== "granted" || permissions.postEvent !== "granted"
                    ? renderPermissionAction(
                        "accessibility",
                        "Accessibility",
                        permissions.accessibility,
                        onRequestAccessibilityPermission,
                        { forceOpen: permissions.accessibility === "granted" },
                      )
                    : null}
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
                  {permissions.inputMonitoring !== "granted"
                    ? renderPermissionAction(
                        "inputMonitoring",
                        "Input Monitoring",
                        permissions.inputMonitoring,
                        onRequestInputMonitoringPermission,
                      )
                    : null}
                </div>
                {permissionError?.key === "inputMonitoring" ? (
                  <p
                    role="alert"
                    className="m-0 py-2 font-ui text-[11px] leading-snug text-status-err"
                  >
                    {permissionError.message}
                  </p>
                ) : null}
              </div>
            </Card>
          ) : null}

          {showMcpServer ? (
            <Card
              as="div"
              variant="nested"
              data-testid="mcp-server-card"
              className="flex flex-col gap-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 font-label text-label-md text-on-surface">
                  <Icon icon={Network} size="xs" className="text-on-surface-variant" />
                  <span>Built-in MCP server</span>
                  <InfoTooltip label="About Built-in MCP server">
                    <span>{MCP_SERVER_DESCRIPTION}</span>
                    <span data-testid="mcp-server-guidance">{MCP_TRANSPORT_GUIDANCE}</span>
                  </InfoTooltip>
                </div>
                <Switch
                  id="general-mcp-server"
                  data-testid="general-mcp-server"
                  aria-label="Built-in MCP server"
                  checked={settings.general.mcpServerEnabled}
                  onCheckedChange={(checked) =>
                    void onUpdateSettings({ general: { mcpServerEnabled: checked } })
                  }
                />
              </div>
              <div className="flex items-center justify-between gap-2 font-ui text-label-md text-on-surface-variant">
                <output data-testid="mcp-server-status" className="font-ui text-label-md">
                  {formatMcpServerStatus(mcpServerStatus)}
                </output>
                {mcpServerStatus.status === "error" ? (
                  <Button
                    variant="utility"
                    size="sm"
                    disabled={mcpServerRetrying}
                    onClick={onRetryMcpServer}
                  >
                    {mcpServerRetrying ? "Retrying…" : "Retry"}
                  </Button>
                ) : null}
              </div>

              {mcpRunning ? (
                <div
                  data-testid="mcp-server-security-warning"
                  role="note"
                  className="flex items-start gap-1.5 rounded-control border border-status-warn/40 bg-status-warn/10 px-2.5 py-2 font-ui text-label-md text-on-surface"
                >
                  <Icon icon={AlertCircle} size="xs" className="mt-0.5 shrink-0 text-status-warn" />
                  <span>{MCP_SERVER_SECURITY_WARNING}</span>
                </div>
              ) : null}

              {mcpRunning && mcpToken ? (
                <div className="flex flex-col gap-1.5">
                  <span className="font-label text-label-md text-on-surface">Access token</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <code
                      data-testid="mcp-server-token"
                      className="min-w-0 flex-1 truncate rounded-control border border-outline-variant bg-surface-container-low px-2.5 py-1.5 font-mono text-mono-sm text-on-surface"
                    >
                      {tokenRevealed ? mcpToken : "•".repeat(24)}
                    </code>
                    <Button
                      variant="utility"
                      size="sm"
                      data-testid="mcp-token-reveal"
                      aria-pressed={tokenRevealed}
                      onClick={() => setRevealedToken(tokenRevealed ? null : mcpToken)}
                    >
                      {tokenRevealed ? "Hide" : "Reveal"}
                    </Button>
                    <Button
                      variant="utility"
                      size="sm"
                      data-testid="mcp-token-copy"
                      onClick={() => void handleCopyToken()}
                    >
                      Copy
                    </Button>
                  </div>
                  {copyFeedback ? (
                    <output className="font-ui text-label-md text-on-surface-variant">
                      {copyFeedback}
                    </output>
                  ) : null}
                  <div className="flex items-center gap-2">
                    <Button
                      variant="utility"
                      size="sm"
                      data-testid="mcp-token-regenerate"
                      disabled={mcpServerRegenerating}
                      onClick={() => setConfirmingRegenerate(true)}
                    >
                      Regenerate token
                    </Button>
                  </div>
                </div>
              ) : null}

              <McpConnectHelp
                url={mcpServerStatus.url}
                token={mcpToken}
                status={mcpServerStatus.status}
              />

              <Modal
                open={confirmingRegenerate}
                onOpenChange={(nextOpen) => {
                  if (!nextOpen && !mcpServerRegenerating) {
                    setConfirmingRegenerate(false);
                  }
                }}
                role="alertdialog"
                aria-labelledby="mcp-regenerate-title"
                className="max-w-md"
              >
                <div className="flex flex-col gap-gutter-xs">
                  <Text as="h2" id="mcp-regenerate-title" variant="title-md">
                    Regenerate token?
                  </Text>
                  <Text variant="ui-md" tone="muted">
                    This restarts the Built-in MCP server and immediately invalidates existing
                    client tokens. Update your AI clients with the new token.
                  </Text>
                </div>
                <div className="flex items-center justify-end gap-gutter-sm">
                  <Button
                    variant="tertiary"
                    disabled={mcpServerRegenerating}
                    onClick={() => setConfirmingRegenerate(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    data-testid="mcp-token-regenerate-confirm"
                    disabled={mcpServerRegenerating}
                    onClick={() => void handleConfirmRegenerate()}
                  >
                    {mcpServerRegenerating ? "Regenerating…" : "Confirm regenerate"}
                  </Button>
                </div>
              </Modal>
            </Card>
          ) : null}

          {showPermissions ? (
            <Card
              as="div"
              variant="nested"
              data-testid="system-permissions-row"
              className="flex flex-col gap-2"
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
                    {renderPermissionStatus("Microphone", Mic, permissions.microphone)}
                    {renderPermissionAction(
                      "microphone",
                      "Microphone",
                      permissions.microphone,
                      onRequestMicrophonePermission,
                    )}
                  </div>
                  <div className="inline-flex flex-wrap items-center gap-1.5">
                    {renderPermissionStatus("Speech Recognition", AudioLines, speechRecognition)}
                    {renderPermissionAction(
                      "speechRecognition",
                      "Speech Recognition",
                      speechRecognition,
                      onRequestSpeechRecognitionPermission,
                    )}
                  </div>
                  {permissions.accessibility !== "granted" ||
                  permissions.postEvent !== "granted" ? (
                    <div className="inline-flex flex-wrap items-center gap-1.5">
                      {renderPermissionStatus(
                        "Accessibility",
                        Accessibility,
                        permissions.accessibility,
                      )}
                      <InfoTooltip label="About Accessibility permission">
                        <span>{ACCESSIBILITY_PASTE_HELPER_COPY}</span>
                      </InfoTooltip>
                      {renderPermissionAction(
                        "accessibility",
                        "Accessibility",
                        permissions.accessibility,
                        onRequestAccessibilityPermission,
                        { forceOpen: permissions.accessibility === "granted" },
                      )}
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
            </Card>
          ) : null}
        </div>
      </CollapsibleSection>
    </Card>
  );
}
