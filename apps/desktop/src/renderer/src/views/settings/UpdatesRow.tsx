import {
  AlertCircle,
  CircleCheck,
  Clock,
  Download,
  ExternalLink,
  Icon,
  IconButton,
  type LucideIcon,
  RefreshCw,
  Sparkles,
  cn,
} from "@tranquility/design-system";
import type { UpdateStateSnapshot } from "@tranquility/shared";

export interface UpdateStatusPresentation {
  icon: LucideIcon;
  label: string;
  tone: "primary" | "muted";
  checkTitle: string;
  checkDisabled: boolean;
  busy: boolean;
  announce: "status" | "none";
}

export function updateStatusPresentation(state: UpdateStateSnapshot): UpdateStatusPresentation {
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

export interface UpdatesRowProps {
  updateState: UpdateStateSnapshot;
  onCheckForUpdates?: () => Promise<void> | void;
  onOpenUpdateRelease?: () => Promise<void> | void;
}

export function UpdatesRow({
  updateState,
  onCheckForUpdates,
  onOpenUpdateRelease,
}: UpdatesRowProps) {
  const updateStatus = updateStatusPresentation(updateState);
  const updateRelease = updateState.phase === "update-available" ? updateState.release : null;
  return (
    <div
      data-testid="updates-row"
      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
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
        <span className="font-ui text-ui-sm leading-snug text-on-surface">Updates</span>
        <span className="font-mono text-mono-sm leading-none tabular-nums text-on-surface-variant">
          v{updateState.currentVersion}
        </span>
        {updateStatus.label ? (
          updateStatus.announce === "status" ? (
            <output
              aria-live="polite"
              aria-busy={updateStatus.busy ? true : undefined}
              data-testid="updates-status"
              className="font-ui text-ui-sm leading-snug text-primary"
            >
              {updateStatus.label}
            </output>
          ) : (
            <span
              data-testid="updates-status"
              className={cn(
                "font-ui text-ui-sm leading-snug",
                updateStatus.tone === "primary" ? "text-primary" : "text-on-surface-variant",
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
            <IconButton
              variant="ghost"
              size="md"
              type="button"
              data-testid="updates-download"
              aria-label={`Download update v${updateRelease.version}`}
              title={`Download update v${updateRelease.version}`}
              onClick={() => void onOpenUpdateRelease?.()}
              className="inline-flex items-center justify-center text-primary hover:bg-surface-container shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon icon={Download} size="sm" />
            </IconButton>
            <IconButton
              variant="ghost"
              size="md"
              type="button"
              data-testid="updates-release-notes"
              aria-label="View release notes"
              title={`View v${updateRelease.version} release notes on GitHub`}
              onClick={() => void onOpenUpdateRelease?.()}
              className="inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon icon={ExternalLink} size="sm" />
            </IconButton>
          </>
        ) : null}
        <IconButton
          variant="ghost"
          size="md"
          type="button"
          data-testid="updates-check"
          aria-label="Check for updates"
          title={updateStatus.checkTitle}
          aria-busy={updateStatus.busy ? true : undefined}
          disabled={updateStatus.checkDisabled}
          onClick={() => void onCheckForUpdates?.()}
          className="inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface disabled:opacity-55 disabled:cursor-not-allowed shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icon
            icon={RefreshCw}
            size="sm"
            className={updateStatus.busy ? "animate-spin" : undefined}
          />
        </IconButton>
      </div>
    </div>
  );
}
