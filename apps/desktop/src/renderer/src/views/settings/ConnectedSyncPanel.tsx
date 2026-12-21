import {
  AppleICloudIcon,
  Button,
  FolderOpen,
  GoogleDriveIcon,
  Icon,
  IconButton,
  Link2Off,
  LoaderCircle,
  Pause,
  Play,
  RefreshCw,
  cn,
} from "@tranquility/design-system";
import type { RemoteBooksErrorReason, SyncStateSnapshot } from "@tranquility/shared";
import type { RefObject } from "react";
import { RemoteBooksPanel, type RemoteBooksState } from "./RemoteBooksPanel.js";

export interface SyncStatusPresentation {
  label: string;
  detail: string | null;
  busy: boolean;
}

export interface ConnectedSyncPanelProps {
  syncState: SyncStateSnapshot;
  status: SyncStatusPresentation;
  showPending: boolean;
  isSyncing: boolean;
  isPaused: boolean;
  syncNowEnabled: boolean;
  controlsDisabled: boolean;
  confirmingDisconnect: boolean;
  disconnecting: boolean;
  disconnectError: boolean;
  connectedFolderUsesICloud: boolean;
  disconnectTriggerRef: RefObject<HTMLButtonElement>;
  disconnectCancelWrapRef: RefObject<HTMLSpanElement>;
  disconnectConfirmId: string;
  onSyncNow: () => void;
  onPause: () => void;
  onResume: () => void;
  onOpenDisconnectConfirm: () => void;
  onCancelDisconnectConfirm: () => void;
  onConfirmDisconnect: () => void;
  showRemoteBooks: boolean;
  remoteBooksOpen: boolean;
  remoteBooksPanelId: string;
  remoteBooksState: RemoteBooksState;
  remoteBooksEmptyCopy: string;
  remoteBooksErrorCopy: Record<RemoteBooksErrorReason, string>;
  onToggleRemoteBooks: () => void;
  onRetryRemoteBooks: () => void;
  onOpenICloudSettings?: () => void;
}

export function ConnectedSyncPanel({
  syncState,
  status,
  showPending,
  isSyncing,
  isPaused,
  syncNowEnabled,
  controlsDisabled,
  confirmingDisconnect,
  disconnecting,
  disconnectError,
  connectedFolderUsesICloud,
  disconnectTriggerRef,
  disconnectCancelWrapRef,
  disconnectConfirmId,
  onSyncNow,
  onPause,
  onResume,
  onOpenDisconnectConfirm,
  onCancelDisconnectConfirm,
  onConfirmDisconnect,
  showRemoteBooks,
  remoteBooksOpen,
  remoteBooksPanelId,
  remoteBooksState,
  remoteBooksEmptyCopy,
  remoteBooksErrorCopy,
  onToggleRemoteBooks,
  onRetryRemoteBooks,
  onOpenICloudSettings,
}: ConnectedSyncPanelProps) {
  const iCloudUnavailable =
    connectedFolderUsesICloud &&
    syncState.phase === "error" &&
    (syncState.errorReason === "folder-unavailable" ||
      syncState.errorReason === "provider-timeout");
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5 min-w-0 flex-1">
          {syncState.connectedProvider === "google-drive" ? (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Icon icon={GoogleDriveIcon} size="xs" className="shrink-0 text-on-surface-variant" />
              <span
                title="Google Drive app data folder"
                aria-label="Sync provider: Google Drive"
                className="font-mono text-mono-sm leading-snug text-on-surface-variant truncate"
              >
                Sync provider: Google Drive
              </span>
            </span>
          ) : syncState.connectedFolderPath ? (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Icon
                icon={connectedFolderUsesICloud ? AppleICloudIcon : FolderOpen}
                size="xs"
                className="shrink-0 text-on-surface-variant"
              />
              <span
                title={syncState.connectedFolderPath}
                aria-label={
                  connectedFolderUsesICloud
                    ? `iCloud Drive sync folder: ${syncState.connectedFolderPath}`
                    : `Sync folder: ${syncState.connectedFolderPath}`
                }
                className="font-mono text-mono-sm leading-snug text-on-surface-variant truncate"
              >
                {connectedFolderUsesICloud
                  ? `iCloud Drive: ${syncState.connectedFolderPath}`
                  : `Sync folder: ${syncState.connectedFolderPath}`}
              </span>
            </span>
          ) : null}
          <div className="flex flex-col gap-0.5">
            <output
              aria-live="polite"
              aria-busy={status.busy ? true : undefined}
              className="flex flex-col gap-0.5"
            >
              <span
                className={cn(
                  "font-ui text-label-md",
                  syncState.phase === "error" ? "text-status-err" : "text-on-surface",
                )}
              >
                {status.label}
              </span>
              {status.detail && syncState.phase !== "error" ? (
                <span className="font-ui text-ui-sm leading-snug text-on-surface-variant">
                  {status.detail}
                </span>
              ) : null}
              {showPending ? (
                <span className="font-ui text-ui-sm leading-snug text-on-surface-variant">
                  {syncState.pendingCount === 1
                    ? "1 item still downloading"
                    : `${syncState.pendingCount} items still downloading`}
                </span>
              ) : null}
            </output>
            {status.detail && syncState.phase === "error" ? (
              <div className="flex flex-col items-start gap-1.5">
                <p role="alert" className="m-0 font-ui text-ui-sm leading-snug text-status-err">
                  {status.detail}
                </p>
                {iCloudUnavailable ? (
                  <Button variant="secondary" size="sm" onClick={onOpenICloudSettings}>
                    Open iCloud Settings
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <IconButton
            variant="ghost"
            size="md"
            aria-label={isSyncing ? "Syncing…" : "Sync now"}
            title={isSyncing ? "Syncing…" : "Sync now"}
            aria-busy={isSyncing ? true : undefined}
            disabled={!syncNowEnabled}
            onClick={onSyncNow}
          >
            <Icon
              icon={isSyncing ? LoaderCircle : RefreshCw}
              size="sm"
              className={isSyncing ? "animate-spin" : undefined}
            />
          </IconButton>
          {isPaused ? (
            <IconButton
              variant="ghost"
              size="md"
              aria-label="Resume"
              title="Resume"
              disabled={controlsDisabled}
              onClick={onResume}
            >
              <Icon icon={Play} size="sm" />
            </IconButton>
          ) : (
            <IconButton
              variant="ghost"
              size="md"
              aria-label="Pause"
              title="Pause"
              disabled={controlsDisabled}
              onClick={onPause}
            >
              <Icon icon={Pause} size="sm" />
            </IconButton>
          )}
          <IconButton
            variant="danger"
            size="md"
            ref={disconnectTriggerRef}
            aria-label="Disconnect"
            title="Disconnect"
            aria-expanded={confirmingDisconnect}
            aria-controls={disconnectConfirmId}
            disabled={controlsDisabled}
            onClick={onOpenDisconnectConfirm}
          >
            <Icon icon={Link2Off} size="sm" />
          </IconButton>
        </div>
      </div>

      {confirmingDisconnect ? (
        <fieldset
          id={disconnectConfirmId}
          aria-label="Disconnect confirmation"
          data-testid="disconnect-confirm"
          className="m-0 min-w-0 rounded-default p-2.5 bg-error-container/40 border border-error/30 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="font-ui text-label-md text-on-surface">
            {syncState.connectedProvider === "google-drive"
              ? "Disconnect Google Drive? Local books stay on this Mac. Data in Google Drive won’t be deleted."
              : "Stop syncing with this folder? Local books stay on this Mac."}
          </span>
          <div className="flex flex-col items-end gap-1 shrink-0">
            <div className="flex items-center gap-1.5">
              <span ref={disconnectCancelWrapRef}>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={disconnecting}
                  onClick={onCancelDisconnectConfirm}
                >
                  Cancel
                </Button>
              </span>
              <Button
                variant="danger"
                size="sm"
                disabled={disconnecting}
                aria-busy={disconnecting ? true : undefined}
                onClick={onConfirmDisconnect}
              >
                Disconnect
              </Button>
            </div>
            {disconnectError ? (
              <p role="alert" className="m-0 font-ui text-ui-sm text-status-err">
                Couldn’t disconnect. Try again.
              </p>
            ) : null}
          </div>
        </fieldset>
      ) : null}

      {showRemoteBooks ? (
        <RemoteBooksPanel
          open={remoteBooksOpen}
          panelId={remoteBooksPanelId}
          state={remoteBooksState}
          emptyCopy={remoteBooksEmptyCopy}
          errorCopy={remoteBooksErrorCopy}
          onToggle={onToggleRemoteBooks}
          onRetry={onRetryRemoteBooks}
        />
      ) : null}
    </div>
  );
}
