import { Badge, Button, Card, CollapsibleSection, Text } from "@tranquility/design-system";
import type { ActiveSlotStatus, DesktopAppState } from "@tranquility/shared";
import { shouldShowRow } from "./search.js";
import { modelStateTone, permissionTone } from "./status.js";

export interface WorkerStatusSectionProps {
  state: DesktopAppState;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  searchQuery: string;
  sectionMatches: boolean;
  refreshing: boolean;
  onRefreshWorker: () => void;
}

function formatSlotSummary(slot?: ActiveSlotStatus | null): string {
  if (!slot || (!slot.provider_id && !slot.model_id)) {
    return "None";
  }
  return `${slot.provider_id ?? "—"} / ${slot.model_id ?? "—"}`;
}

/**
 * Collapsible telemetry section showing inference worker health, active slots, and OS permissions.
 */
export function WorkerStatusSection({
  state,
  open,
  onOpenChange,
  searchQuery,
  sectionMatches,
  refreshing,
  onRefreshWorker,
}: WorkerStatusSectionProps) {
  const health = state.workerHealth;
  const isConnected = state.workerConnected && health?.status === "ok";

  const showHealthControls = shouldShowRow(searchQuery, sectionMatches, "Refresh Worker", "health");
  const showPid = shouldShowRow(searchQuery, sectionMatches, "Worker PID");
  const showRuntimeMode = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Runtime Mode",
    "mock",
    "live",
  );
  const showActiveStt = shouldShowRow(searchQuery, sectionMatches, "Active STT");
  const showActiveTts = shouldShowRow(searchQuery, sectionMatches, "Active TTS");
  const showMic = shouldShowRow(searchQuery, sectionMatches, "Microphone", "Permissions");
  const showAccessibility = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Accessibility",
    "Permissions",
  );

  return (
    <Card>
      <CollapsibleSection
        title="Inference Worker & System Status"
        open={open}
        onOpenChange={onOpenChange}
        trailing={
          <Badge variant="status" tone={isConnected ? "ok" : "err"}>
            {isConnected ? "Connected" : "Disconnected"}
          </Badge>
        }
      >
        <div className="flex flex-col gap-gutter-md pt-gutter-xs">
          {showHealthControls ? (
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <Text variant="ui-md" tone="muted">
                {isConnected
                  ? `Worker v${health?.version ?? "0.1.0"} responding normally.`
                  : "Inference worker is currently unreachable."}
              </Text>
              <Button variant="secondary" size="sm" disabled={refreshing} onClick={onRefreshWorker}>
                {refreshing ? "Refreshing…" : "Refresh Worker"}
              </Button>
            </div>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
            {showPid ? (
              <div className="flex items-center justify-between rounded-default border border-outline-variant bg-surface-container px-gutter-sm py-2">
                <Text as="span" variant="label-md" tone="muted">
                  Worker PID
                </Text>
                <Text as="span" variant="mono-md">
                  {health?.pid ?? "—"}
                </Text>
              </div>
            ) : null}

            {showRuntimeMode ? (
              <div className="flex items-center justify-between rounded-default border border-outline-variant bg-surface-container px-gutter-sm py-2">
                <Text as="span" variant="label-md" tone="muted">
                  Runtime Mode
                </Text>
                <Badge variant="status" tone={health?.mock_mode ? "warn" : "neutral"}>
                  {health ? (health.mock_mode ? "Mock" : "Live") : "—"}
                </Badge>
              </div>
            ) : null}

            {showActiveStt ? (
              <div className="flex items-center justify-between gap-gutter-sm rounded-default border border-outline-variant bg-surface-container px-gutter-sm py-2">
                <div className="min-w-0">
                  <Text as="p" variant="label-md" tone="muted">
                    Active STT
                  </Text>
                  <Text as="p" variant="mono-sm" className="truncate">
                    {formatSlotSummary(health?.active_stt)}
                  </Text>
                </div>
                <Badge
                  variant="status"
                  tone={modelStateTone(health?.active_stt.state ?? "unloaded")}
                >
                  {health?.active_stt.state ?? "unloaded"}
                </Badge>
              </div>
            ) : null}

            {showActiveTts ? (
              <div className="flex items-center justify-between gap-gutter-sm rounded-default border border-outline-variant bg-surface-container px-gutter-sm py-2">
                <div className="min-w-0">
                  <Text as="p" variant="label-md" tone="muted">
                    Active TTS
                  </Text>
                  <Text as="p" variant="mono-sm" className="truncate">
                    {formatSlotSummary(health?.active_tts)}
                  </Text>
                </div>
                <Badge
                  variant="status"
                  tone={modelStateTone(health?.active_tts.state ?? "unloaded")}
                >
                  {health?.active_tts.state ?? "unloaded"}
                </Badge>
              </div>
            ) : null}

            {showMic ? (
              <div className="flex items-center justify-between rounded-default border border-outline-variant bg-surface-container px-gutter-sm py-2">
                <Text as="span" variant="label-md" tone="muted">
                  Microphone
                </Text>
                <Badge variant="status" tone={permissionTone(state.permissions.microphone)}>
                  {state.permissions.microphone}
                </Badge>
              </div>
            ) : null}

            {showAccessibility ? (
              <div className="flex items-center justify-between rounded-default border border-outline-variant bg-surface-container px-gutter-sm py-2">
                <Text as="span" variant="label-md" tone="muted">
                  Accessibility
                </Text>
                <Badge variant="status" tone={permissionTone(state.permissions.accessibility)}>
                  {state.permissions.accessibility}
                </Badge>
              </div>
            ) : null}
          </div>
        </div>
      </CollapsibleSection>
    </Card>
  );
}
