import {
  Accessibility,
  AlertCircle,
  AppWindow,
  Button,
  Card,
  CircleCheck,
  Clock,
  CollapsibleSection,
  Icon,
  Mic,
  Network,
  Select,
  ShieldCheck,
  SlidersHorizontal,
  Switch,
} from "@tranquility/design-system";
import {
  type AppSettings,
  type DesktopAppState,
  type DockMode,
  type McpServerStatus,
  type PartialAppSettings,
  type PermissionStatus,
  STOPPED_MCP_SERVER_STATUS,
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
  mcpServerStatus?: McpServerStatus;
  mcpServerRetrying?: boolean;
  onRetryMcpServer?: () => void;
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
  mcpServerStatus = STOPPED_MCP_SERVER_STATUS,
  mcpServerRetrying = false,
  onRetryMcpServer,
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
  const showMcpServer = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Built-in MCP server",
    "MCP",
    "server",
    "Claude Code",
    "Cursor",
    "Codex",
    "Gemini",
  );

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

          {showMcpServer ? (
            <Card
              as="div"
              variant="nested"
              data-testid="mcp-server-card"
              className="flex flex-col gap-2.5"
            >
              <div className="inline-flex items-center gap-1.5 font-label text-label-md text-on-surface">
                <Icon icon={Network} size="xs" className="text-on-surface-variant" />
                <span>Built-in MCP server</span>
              </div>
              <Switch
                id="general-mcp-server"
                data-testid="general-mcp-server"
                checked={settings.general.mcpServerEnabled}
                onCheckedChange={(checked) =>
                  void onUpdateSettings({ general: { mcpServerEnabled: checked } })
                }
                label="Built-in MCP server"
                description="Let local AI apps like Claude Code, Cursor, VS Code, Codex, and Gemini CLI send text to Read-Aloud. Listens only on 127.0.0.1 and requires a bearer token. Tranquility must stay running."
              />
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
