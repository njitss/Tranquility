import {
  AlertCircle,
  AppleICloudIcon,
  Badge,
  Button,
  Card,
  ChevronDown,
  ChevronRight,
  CloudCheck,
  CloudSync,
  FolderOpen,
  GoogleDriveIcon,
  Icon,
  LoaderCircle,
  Pause,
  RefreshCw,
  SectionHeader,
  cn,
} from "@tranquility/design-system";
import type {
  GoogleDriveConnectPhase,
  GoogleDriveConnectResult,
  LibraryBackupExportResult,
  LibraryBackupPreview,
  LibraryBackupRestoreConfirmResult,
  LibraryBackupRestorePrepareResult,
  RemoteBooksErrorReason,
  RemoteBooksResult,
  SyncConnectErrorReason,
  SyncConnectResult,
  SyncFolderCandidate,
  SyncFolderPickResult,
  SyncStateSnapshot,
} from "@tranquility/shared";
import { isICloudDriveFolderPath } from "@tranquility/shared";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import { ConnectedSyncPanel } from "./ConnectedSyncPanel.js";
import { LibraryBackupCard } from "./LibraryBackupCard.js";
import type { RemoteBooksState } from "./RemoteBooksPanel.js";
import { RestoreBackupDialog } from "./RestoreBackupDialog.js";
import { SyncProviderOptionCard } from "./SyncProviderOptionCard.js";
import {
  ANOTHER_FOLDER_OPTION_DESCRIPTION,
  BACKUP_EXPORT_FAILED_COPY,
  BACKUP_EXPORT_PENDING_COPY,
  BACKUP_SAVED_COPY,
  FOLDER_REMOTE_BOOKS_EMPTY_COPY,
  FOLDER_REMOTE_BOOKS_ERROR_COPY,
  GOOGLE_DRIVE_CANCELLED_COPY,
  GOOGLE_DRIVE_CONNECTING_COPY,
  GOOGLE_DRIVE_CONNECT_ERROR_COPY,
  GOOGLE_DRIVE_DENIED_COPY,
  GOOGLE_DRIVE_OPTION_DESCRIPTION,
  GOOGLE_DRIVE_REMOTE_BOOKS_EMPTY_COPY,
  GOOGLE_DRIVE_REMOTE_BOOKS_ERROR_COPY,
  GOOGLE_DRIVE_SYNC_ERROR_COPY,
  GOOGLE_DRIVE_TIMEOUT_COPY,
  GOOGLE_DRIVE_WAITING_COPY,
  ICLOUD_DRIVE_OPTION_DESCRIPTION,
  ICLOUD_DRIVE_REMOTE_BOOKS_EMPTY_COPY,
  ICLOUD_DRIVE_REMOTE_BOOKS_ERROR_COPY,
  ICLOUD_DRIVE_SYNC_ERROR_COPY,
  ICLOUD_DRIVE_UNAVAILABLE_GUIDANCE_COPY,
  LIBRARY_RESTORED_COPY,
  RESTORE_FAILED_COPY,
  RESTORE_NEWER_BACKUP_COPY,
  STORAGE_SYNC_TOOLTIP_COPY,
  SYNC_BACKUP_SUMMARY,
  SYNC_CONNECT_ERROR_COPY,
  SYNC_ERROR_COPY,
  formatLastSynced,
} from "./storageCopy.js";

export {
  ANOTHER_FOLDER_OPTION_DESCRIPTION,
  GOOGLE_DRIVE_CONNECT_ERROR_COPY,
  GOOGLE_DRIVE_OPTION_DESCRIPTION,
  ICLOUD_DRIVE_OPTION_DESCRIPTION,
  LIBRARY_BACKUP_DESCRIPTION,
  RESTORE_LIBRARY_BACKUP_WARNING,
  STORAGE_SYNC_TOOLTIP_COPY,
} from "./storageCopy.js";

export interface StorageSectionProps {
  syncState: SyncStateSnapshot;
  candidates: readonly SyncFolderCandidate[];
  connecting?: boolean;
  connectError?: SyncConnectErrorReason | null;
  onClearConnectError?: () => void;
  onPickFolder: () => Promise<SyncFolderPickResult>;
  onConnectFolder: (path: string) => Promise<SyncConnectResult>;
  googleDriveConnectPhase?: GoogleDriveConnectPhase | null;
  onConnectGoogleDrive?: () => Promise<GoogleDriveConnectResult>;
  onCancelGoogleDriveConnect?: () => Promise<void>;
  onSyncNow: () => unknown;
  onPause: () => unknown;
  onResume: () => unknown;
  onDisconnect: () => unknown;
  onExportBackup: () => Promise<LibraryBackupExportResult>;
  onPrepareRestore: () => Promise<LibraryBackupRestorePrepareResult>;
  onConfirmRestore: (restoreToken: string) => Promise<LibraryBackupRestoreConfirmResult>;
  onCancelRestore: (restoreToken: string) => Promise<void>;
  onListRemoteBooks?: () => Promise<RemoteBooksResult>;
  onOpenICloudSettings?: () => Promise<void> | void;
  onDetectSyncFolders?: () => Promise<SyncFolderCandidate[]>;
  searchQuery?: string;
  isMacOS?: boolean;
}

interface StatusPresentation {
  label: string;
  detail: string | null;
  busy: boolean;
}

type RemoteBooksProvider = "google-drive" | "icloud-drive" | "another-folder";

const REMOTE_BOOKS_COPY: Record<
  RemoteBooksProvider,
  { emptyCopy: string; errorCopy: Record<RemoteBooksErrorReason, string> }
> = {
  "google-drive": {
    emptyCopy: GOOGLE_DRIVE_REMOTE_BOOKS_EMPTY_COPY,
    errorCopy: GOOGLE_DRIVE_REMOTE_BOOKS_ERROR_COPY,
  },
  "icloud-drive": {
    emptyCopy: ICLOUD_DRIVE_REMOTE_BOOKS_EMPTY_COPY,
    errorCopy: ICLOUD_DRIVE_REMOTE_BOOKS_ERROR_COPY,
  },
  "another-folder": {
    emptyCopy: FOLDER_REMOTE_BOOKS_EMPTY_COPY,
    errorCopy: FOLDER_REMOTE_BOOKS_ERROR_COPY,
  },
};

function resolveStatus(
  syncState: SyncStateSnapshot,
  connecting: boolean,
  connectedFolderUsesICloud: boolean,
): StatusPresentation {
  if (connecting) {
    return { label: "Connecting…", detail: null, busy: true };
  }
  const errorCopy =
    syncState.connectedProvider === "google-drive"
      ? GOOGLE_DRIVE_SYNC_ERROR_COPY
      : connectedFolderUsesICloud
        ? ICLOUD_DRIVE_SYNC_ERROR_COPY
        : SYNC_ERROR_COPY;
  switch (syncState.phase) {
    case "not-connected":
      return { label: "Not connected", detail: null, busy: false };
    case "syncing":
      return { label: "Syncing…", detail: null, busy: true };
    case "paused":
      return { label: "Paused", detail: "Sync is paused on this Mac.", busy: false };
    case "error":
      return {
        label: "Couldn’t sync",
        detail:
          syncState.errorReason !== null
            ? errorCopy[syncState.errorReason]
            : errorCopy["write-failed"],
        busy: false,
      };
    case "synced":
      return {
        label: "Synced",
        detail: syncState.lastSyncedAt
          ? `Last synced at ${formatLastSynced(syncState.lastSyncedAt)}`
          : null,
        busy: false,
      };
  }
}

/**
 * Presentational Storage Settings section with the compact Sync & Backup card.
 */
export function StorageSection({
  syncState,
  candidates,
  connecting = false,
  connectError = null,
  onClearConnectError,
  onPickFolder,
  onConnectFolder,
  googleDriveConnectPhase = null,
  onConnectGoogleDrive,
  onCancelGoogleDriveConnect,
  onSyncNow,
  onPause,
  onResume,
  onDisconnect,
  onExportBackup,
  onPrepareRestore,
  onConfirmRestore,
  onCancelRestore,
  onListRemoteBooks,
  onOpenICloudSettings,
  onDetectSyncFolders,
  searchQuery = "",
  isMacOS = false,
}: StorageSectionProps) {
  const [pickerBusy, setPickerBusy] = useState(false);
  const [connectingPath, setConnectingPath] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const connectInFlightRef = useRef(false);
  const checkingICloudRef = useRef(false);
  const [iCloudGuidanceOpen, setICloudGuidanceOpen] = useState(false);
  const [checkingICloud, setCheckingICloud] = useState(false);
  const [localConnectError, setLocalConnectError] = useState<SyncConnectErrorReason | null>(null);
  const [googleDriveConnecting, setGoogleDriveConnecting] = useState(false);
  const [googleDriveOutcomeState, setGoogleDriveOutcome] =
    useState<GoogleDriveConnectResult | null>(null);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectError, setDisconnectError] = useState(false);
  const [syncBackupOpen, setSyncBackupOpen] = useState(false);
  const [libraryBackupOpen, setLibraryBackupOpen] = useState(false);
  const [remoteBooksOpen, setRemoteBooksOpen] = useState(false);
  const [remoteBooksState, setRemoteBooksState] = useState<RemoteBooksState>({ status: "idle" });
  const remoteBooksRequestSeq = useRef(0);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [preparingRestore, setPreparingRestore] = useState(false);
  const [confirmingRestore, setConfirmingRestore] = useState(false);
  const [restoreSession, setRestoreSession] = useState<{
    token: string;
    summary: LibraryBackupPreview;
  } | null>(null);
  const [backupFeedback, setBackupFeedback] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const disconnectConfirmId = useId();
  const syncBackupPanelId = useId();
  const libraryBackupPanelId = useId();
  const remoteBooksPanelId = useId();
  const disconnectTriggerRef = useRef<HTMLButtonElement | null>(null);
  const disconnectCancelWrapRef = useRef<HTMLSpanElement | null>(null);

  const effectiveConnecting = connecting || submitting;
  const googleDriveBusy = googleDriveConnecting;
  const connectFlowBusy = effectiveConnecting || pickerBusy || googleDriveBusy || checkingICloud;
  const effectiveGoogleDrivePhase = googleDriveBusy
    ? (googleDriveConnectPhase ?? "connecting")
    : null;
  const effectiveConnectError = connectError ?? localConnectError;
  const isConnected = syncState.phase !== "not-connected";
  const googleDriveConnected = isConnected && syncState.connectedProvider === "google-drive";
  const findICloudCandidate = (list: readonly SyncFolderCandidate[]): SyncFolderCandidate | null =>
    list.find((candidate) => candidate.label.trim().toLowerCase() === "icloud drive") ?? null;
  const iCloudCandidate = findICloudCandidate(candidates);
  const connectedFolderUsesICloud =
    isICloudDriveFolderPath(syncState.connectedFolderPath) ||
    (iCloudCandidate !== null && syncState.connectedFolderPath === iCloudCandidate.path);
  const status = resolveStatus(
    syncState,
    effectiveConnecting || googleDriveBusy,
    connectedFolderUsesICloud,
  );
  const iCloudConnecting =
    effectiveConnecting &&
    (connectingPath === iCloudCandidate?.path || isICloudDriveFolderPath(connectingPath));
  const remoteBooksProvider: RemoteBooksProvider | null = !isConnected
    ? null
    : googleDriveConnected
      ? "google-drive"
      : connectedFolderUsesICloud
        ? "icloud-drive"
        : "another-folder";
  const remoteBooksConnectionKey = !isConnected
    ? null
    : googleDriveConnected
      ? "google-drive"
      : `local-folder:${syncState.connectedFolderPath ?? ""}`;
  const remoteBooksCopy = REMOTE_BOOKS_COPY[remoteBooksProvider ?? "another-folder"];
  const googleDriveOutcome = googleDriveConnecting || isConnected ? null : googleDriveOutcomeState;
  const statusBadgeIcon = status.busy
    ? LoaderCircle
    : syncState.phase === "synced"
      ? CloudCheck
      : syncState.phase === "paused"
        ? Pause
        : syncState.phase === "error"
          ? AlertCircle
          : CloudSync;
  const controlsDisabled = effectiveConnecting;
  const isPaused = syncState.phase === "paused";
  const isSyncing = syncState.phase === "syncing" || effectiveConnecting;
  const syncNowEnabled =
    !effectiveConnecting && (syncState.phase === "synced" || syncState.phase === "error");
  const showPending = isConnected && syncState.pendingCount > 0;

  useEffect(() => {
    if (!isConnected) {
      setConfirmingDisconnect(false);
    } else {
      setLocalConnectError(null);
      setGoogleDriveOutcome(null);
      setICloudGuidanceOpen(false);
    }
  }, [isConnected]);

  useEffect(() => {
    remoteBooksRequestSeq.current += 1;
    setRemoteBooksOpen(false);
    setRemoteBooksState({ status: "idle" });
  }, [remoteBooksConnectionKey]);

  useEffect(
    () => () => {
      remoteBooksRequestSeq.current += 1;
    },
    [],
  );

  const loadRemoteBooks = async () => {
    const requestId = remoteBooksRequestSeq.current + 1;
    remoteBooksRequestSeq.current = requestId;
    setRemoteBooksState({ status: "loading" });
    let result: RemoteBooksResult;
    try {
      result = onListRemoteBooks ? await onListRemoteBooks() : { status: "error", reason: "error" };
    } catch {
      result = { status: "error", reason: "error" };
    }
    if (requestId !== remoteBooksRequestSeq.current) {
      return;
    }
    if (result.status === "listed") {
      setRemoteBooksState({ status: "listed", books: result.books });
    } else {
      setRemoteBooksState({ status: "error", reason: result.reason });
    }
  };

  const handleToggleRemoteBooks = () => {
    if (remoteBooksOpen) {
      remoteBooksRequestSeq.current += 1;
      setRemoteBooksOpen(false);
      return;
    }
    setRemoteBooksOpen(true);
    void loadRemoteBooks();
  };

  useEffect(() => {
    if (!confirmingDisconnect) {
      return;
    }
    const cancelButton =
      disconnectCancelWrapRef.current?.querySelector<HTMLButtonElement>("button") ?? null;
    cancelButton?.focus();
  }, [confirmingDisconnect]);

  useEffect(() => {
    if (!confirmingDisconnect) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      event.stopPropagation();
      if (disconnecting) {
        return;
      }
      setConfirmingDisconnect(false);
      disconnectTriggerRef.current?.focus();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [confirmingDisconnect, disconnecting]);

  const openDisconnectConfirm = () => {
    if (controlsDisabled) {
      return;
    }
    setDisconnectError(false);
    setConfirmingDisconnect(true);
  };

  const cancelDisconnectConfirm = () => {
    if (disconnecting) {
      return;
    }
    setConfirmingDisconnect(false);
    disconnectTriggerRef.current?.focus();
  };

  const handleConfirmDisconnect = async () => {
    if (disconnecting) {
      return;
    }
    setDisconnecting(true);
    setDisconnectError(false);
    try {
      await onDisconnect();
      setConfirmingDisconnect(false);
    } catch {
      setDisconnectError(true);
    } finally {
      setDisconnecting(false);
    }
  };

  const clearConnectError = useCallback(() => {
    setLocalConnectError(null);
    setGoogleDriveOutcome(null);
    onClearConnectError?.();
  }, [onClearConnectError]);

  const connectPath = useCallback(
    async (path: string) => {
      if (connectInFlightRef.current || connecting || googleDriveConnecting || isConnected) {
        return;
      }
      connectInFlightRef.current = true;
      setSubmitting(true);
      setConnectingPath(path);
      clearConnectError();
      try {
        const result = await onConnectFolder(path);
        if (result.status === "connected") {
          setLocalConnectError(null);
        } else {
          setLocalConnectError(result.reason);
        }
      } catch {
        setLocalConnectError("folder-unavailable");
      } finally {
        connectInFlightRef.current = false;
        setSubmitting(false);
        setConnectingPath(null);
      }
    },
    [clearConnectError, connecting, googleDriveConnecting, isConnected, onConnectFolder],
  );

  const handleConnectIcloudDrive = () => {
    if (connectFlowBusy || isConnected) {
      return;
    }
    if (!iCloudCandidate) {
      if (isMacOS) {
        clearConnectError();
        setICloudGuidanceOpen(true);
      }
      return;
    }
    setICloudGuidanceOpen(false);
    void connectPath(iCloudCandidate.path);
  };

  const handleOpenICloudSettings = () => {
    try {
      void Promise.resolve(onOpenICloudSettings?.()).catch(() => {});
    } catch {
      // Opening System Settings is best-effort; guidance remains available.
    }
  };

  const handleCheckICloudAgain = async () => {
    if (checkingICloudRef.current || connectFlowBusy || isConnected) {
      return;
    }
    checkingICloudRef.current = true;
    setCheckingICloud(true);
    clearConnectError();
    try {
      const detected = onDetectSyncFolders ? await onDetectSyncFolders() : candidates;
      const candidate = findICloudCandidate(detected);
      if (candidate) {
        setICloudGuidanceOpen(false);
        await connectPath(candidate.path);
      }
    } catch {
      // Keep the calm guidance visible if re-checking fails.
    } finally {
      checkingICloudRef.current = false;
      setCheckingICloud(false);
    }
  };

  useEffect(() => {
    if (!iCloudGuidanceOpen || !iCloudCandidate || isConnected || connectFlowBusy) {
      return;
    }
    setICloudGuidanceOpen(false);
    void connectPath(iCloudCandidate.path);
  }, [iCloudGuidanceOpen, iCloudCandidate, isConnected, connectFlowBusy, connectPath]);

  const handleConnectGoogleDrive = async () => {
    if (connectFlowBusy || isConnected) {
      return;
    }
    setGoogleDriveConnecting(true);
    setGoogleDriveOutcome(null);
    clearConnectError();
    try {
      const result: GoogleDriveConnectResult = onConnectGoogleDrive
        ? await onConnectGoogleDrive()
        : { status: "error", reason: "authorization-failed" };
      if (result.status === "connected") {
        setLocalConnectError(null);
        setGoogleDriveOutcome(null);
      } else {
        setGoogleDriveOutcome(result);
      }
    } catch {
      setGoogleDriveOutcome({ status: "error", reason: "authorization-failed" });
    } finally {
      setGoogleDriveConnecting(false);
    }
  };

  const handleCancelGoogleDriveConnect = async () => {
    if (!googleDriveConnecting) {
      return;
    }
    try {
      await onCancelGoogleDriveConnect?.();
    } catch {
      // Cancelling the pending Google Drive sign-in is best-effort.
    }
  };

  const handleChooseAnotherFolder = async () => {
    if (connectFlowBusy || isConnected) {
      return;
    }
    setPickerBusy(true);
    clearConnectError();
    try {
      const result = await onPickFolder();
      if (result.status === "picked") {
        await connectPath(result.path);
      }
    } catch {
      setLocalConnectError("folder-unavailable");
    } finally {
      setPickerBusy(false);
    }
  };

  const restoringBackup = preparingRestore || confirmingRestore;
  const backupBusy = exportingBackup || restoringBackup;
  const forceNestedOpen = searchQuery.trim().length > 0;
  const syncBackupExpanded = syncBackupOpen || forceNestedOpen;
  const libraryBackupExpanded = libraryBackupOpen || forceNestedOpen;

  const handleExportBackup = async () => {
    if (backupBusy) {
      return;
    }
    setExportingBackup(true);
    setBackupFeedback(null);
    try {
      const result = await onExportBackup();
      if (result.status === "exported") {
        setBackupFeedback({ tone: "success", message: BACKUP_SAVED_COPY });
      } else if (result.status === "cancelled") {
        setBackupFeedback(null);
      } else {
        setBackupFeedback({
          tone: "error",
          message:
            result.reason === "pending-blobs"
              ? BACKUP_EXPORT_PENDING_COPY
              : BACKUP_EXPORT_FAILED_COPY,
        });
      }
    } catch {
      setBackupFeedback({ tone: "error", message: BACKUP_EXPORT_FAILED_COPY });
    } finally {
      setExportingBackup(false);
    }
  };

  const handlePrepareRestore = async () => {
    if (backupBusy) {
      return;
    }
    setPreparingRestore(true);
    setBackupFeedback(null);
    try {
      const result = await onPrepareRestore();
      if (result.status === "ready") {
        setRestoreSession({ token: result.restoreToken, summary: result.summary });
      } else if (result.status === "cancelled") {
        setBackupFeedback(null);
      } else {
        setBackupFeedback({
          tone: "error",
          message:
            result.reason === "newer-format" ? RESTORE_NEWER_BACKUP_COPY : RESTORE_FAILED_COPY,
        });
      }
    } catch {
      setBackupFeedback({ tone: "error", message: RESTORE_FAILED_COPY });
    } finally {
      setPreparingRestore(false);
    }
  };

  const dismissRestoreModal = () => {
    if (confirmingRestore) {
      return;
    }
    const session = restoreSession;
    setRestoreSession(null);
    if (session) {
      try {
        void Promise.resolve(onCancelRestore(session.token)).catch(() => {});
      } catch {
        // Cancelling a dismissed restore is best-effort; staged files never change the Library.
      }
    }
  };

  const handleConfirmRestore = async () => {
    const session = restoreSession;
    if (!session || confirmingRestore) {
      return;
    }
    setConfirmingRestore(true);
    setBackupFeedback(null);
    try {
      const result = await onConfirmRestore(session.token);
      setRestoreSession(null);
      if (result.status === "restored") {
        setBackupFeedback({ tone: "success", message: LIBRARY_RESTORED_COPY });
      } else {
        setBackupFeedback({ tone: "error", message: RESTORE_FAILED_COPY });
      }
    } catch {
      setRestoreSession(null);
      setBackupFeedback({ tone: "error", message: RESTORE_FAILED_COPY });
    } finally {
      setConfirmingRestore(false);
    }
  };

  return (
    <Card variant="shell" data-testid="storage-section">
      <div className="flex flex-col gap-gutter-sm">
        <SectionHeader
          title="Storage"
          icon={CloudSync}
          className="px-1.5 py-1"
          trailing={
            <Badge
              data-testid="storage-status-badge"
              aria-hidden="true"
              variant="status"
              tone="neutral"
              className="gap-1 px-2 py-0.5 font-mono text-mono-sm leading-tight text-on-surface"
            >
              <Icon
                icon={statusBadgeIcon}
                size="xs"
                className={cn("text-primary", status.busy && "animate-spin")}
              />
              <span>{status.label}</span>
            </Badge>
          }
        />

        <div className="flex flex-col gap-gutter-sm">
          <div data-testid="sync-backup-card" className="flex flex-col gap-2.5 px-2 py-1.5">
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 min-w-0">
                  <Button
                    size="unstyled"
                    variant="utility"
                    type="button"
                    aria-expanded={syncBackupExpanded}
                    aria-controls={syncBackupPanelId}
                    onClick={() => setSyncBackupOpen((current) => !current)}
                    className="-ml-1.5 inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-default px-1.5 py-1 text-left hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <Icon icon={RefreshCw} size="xs" className="text-on-surface-variant" />
                    <h3 className="truncate font-label text-label-md text-on-surface">
                      Sync &amp; Backup
                    </h3>
                    <Icon
                      icon={syncBackupExpanded ? ChevronDown : ChevronRight}
                      size="xs"
                      className="text-on-surface-variant"
                    />
                  </Button>
                  <InfoTooltip label="About Sync and Backup">
                    <span>{STORAGE_SYNC_TOOLTIP_COPY}</span>
                  </InfoTooltip>
                </div>
              </div>
              <p className="m-0 font-ui text-ui-sm leading-snug text-on-surface-variant">
                {SYNC_BACKUP_SUMMARY}
              </p>
            </div>

            <div
              id={syncBackupPanelId}
              data-testid="sync-backup-panel"
              hidden={!syncBackupExpanded}
              className="flex flex-col gap-2"
            >
              {!isConnected ? (
                <>
                  {!googleDriveBusy ? (
                    <output
                      aria-live="polite"
                      aria-busy={status.busy ? true : undefined}
                      className="font-ui text-label-md text-on-surface"
                    >
                      {status.label}
                    </output>
                  ) : null}
                  <ul
                    aria-label="Sync providers"
                    className="m-0 flex list-none flex-col gap-1.5 p-0"
                  >
                    {iCloudCandidate || isMacOS ? (
                      <li>
                        <SyncProviderOptionCard
                          ariaLabel="iCloud Drive sync option"
                          icon={AppleICloudIcon}
                          title="iCloud Drive"
                          description={ICLOUD_DRIVE_OPTION_DESCRIPTION}
                          action={
                            <Button
                              variant="secondary"
                              size="sm"
                              aria-label={
                                iCloudConnecting
                                  ? "Connecting to iCloud Drive…"
                                  : "Connect iCloud Drive"
                              }
                              disabled={connectFlowBusy}
                              aria-busy={iCloudConnecting ? true : undefined}
                              onClick={handleConnectIcloudDrive}
                            >
                              {iCloudConnecting ? "Connecting…" : "Connect"}
                            </Button>
                          }
                        >
                          {iCloudGuidanceOpen && !iCloudCandidate ? (
                            <div className="flex flex-col gap-1.5 rounded-default border border-outline-variant bg-surface-container-low px-2.5 py-2">
                              <p className="m-0 font-ui text-ui-sm leading-snug text-on-surface-variant">
                                {ICLOUD_DRIVE_UNAVAILABLE_GUIDANCE_COPY}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={handleOpenICloudSettings}
                                >
                                  Open iCloud Settings
                                </Button>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={checkingICloud || effectiveConnecting}
                                  aria-busy={checkingICloud ? true : undefined}
                                  onClick={() => void handleCheckICloudAgain()}
                                >
                                  {checkingICloud ? "Checking…" : "Check again"}
                                </Button>
                              </div>
                            </div>
                          ) : null}
                        </SyncProviderOptionCard>
                      </li>
                    ) : null}
                    <li>
                      <SyncProviderOptionCard
                        ariaLabel="Google Drive sync option"
                        icon={GoogleDriveIcon}
                        title="Google Drive"
                        description={GOOGLE_DRIVE_OPTION_DESCRIPTION}
                        action={
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={connectFlowBusy}
                            aria-busy={googleDriveBusy ? true : undefined}
                            onClick={() => void handleConnectGoogleDrive()}
                          >
                            {googleDriveBusy
                              ? effectiveGoogleDrivePhase === "waiting"
                                ? "Waiting for browser…"
                                : "Connecting…"
                              : "Connect Google Drive…"}
                          </Button>
                        }
                      >
                        {googleDriveBusy ? (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <output
                              aria-live="polite"
                              aria-busy="true"
                              className="font-ui text-label-md text-on-surface"
                            >
                              {effectiveGoogleDrivePhase === "waiting"
                                ? GOOGLE_DRIVE_WAITING_COPY
                                : GOOGLE_DRIVE_CONNECTING_COPY}
                            </output>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => void handleCancelGoogleDriveConnect()}
                            >
                              Cancel
                            </Button>
                          </div>
                        ) : googleDriveOutcome?.status === "cancelled" ? (
                          <output
                            aria-live="polite"
                            className="font-ui text-label-md text-on-surface-variant"
                          >
                            {GOOGLE_DRIVE_CANCELLED_COPY}
                          </output>
                        ) : googleDriveOutcome?.status === "denied" ? (
                          <p role="alert" className="m-0 font-ui text-label-md text-error">
                            {GOOGLE_DRIVE_DENIED_COPY}
                          </p>
                        ) : googleDriveOutcome?.status === "timeout" ? (
                          <p role="alert" className="m-0 font-ui text-label-md text-error">
                            {GOOGLE_DRIVE_TIMEOUT_COPY}
                          </p>
                        ) : googleDriveOutcome?.status === "error" ? (
                          <p role="alert" className="m-0 font-ui text-label-md text-error">
                            {GOOGLE_DRIVE_CONNECT_ERROR_COPY[googleDriveOutcome.reason]}
                          </p>
                        ) : null}
                      </SyncProviderOptionCard>
                    </li>
                    <li>
                      <SyncProviderOptionCard
                        ariaLabel="Another folder sync option"
                        icon={FolderOpen}
                        iconMuted
                        title="Another Folder"
                        description={ANOTHER_FOLDER_OPTION_DESCRIPTION}
                        action={
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={connectFlowBusy}
                            aria-busy={pickerBusy ? true : undefined}
                            onClick={() => void handleChooseAnotherFolder()}
                          >
                            {pickerBusy ? "Choosing…" : "Choose Another Folder…"}
                          </Button>
                        }
                      />
                    </li>
                  </ul>
                  {effectiveConnectError ? (
                    <p role="alert" className="m-0 font-ui text-label-md text-error">
                      {SYNC_CONNECT_ERROR_COPY[effectiveConnectError]}
                    </p>
                  ) : null}
                </>
              ) : (
                <ConnectedSyncPanel
                  syncState={syncState}
                  status={status}
                  showPending={showPending}
                  isSyncing={isSyncing}
                  isPaused={isPaused}
                  syncNowEnabled={syncNowEnabled}
                  controlsDisabled={controlsDisabled}
                  confirmingDisconnect={confirmingDisconnect}
                  disconnecting={disconnecting}
                  disconnectError={disconnectError}
                  connectedFolderUsesICloud={connectedFolderUsesICloud}
                  disconnectTriggerRef={disconnectTriggerRef}
                  disconnectCancelWrapRef={disconnectCancelWrapRef}
                  disconnectConfirmId={disconnectConfirmId}
                  onSyncNow={() => void onSyncNow()}
                  onPause={() => void onPause()}
                  onResume={() => void onResume()}
                  onOpenDisconnectConfirm={openDisconnectConfirm}
                  onCancelDisconnectConfirm={cancelDisconnectConfirm}
                  onConfirmDisconnect={() => void handleConfirmDisconnect()}
                  showRemoteBooks={remoteBooksProvider !== null}
                  remoteBooksOpen={remoteBooksOpen}
                  remoteBooksPanelId={remoteBooksPanelId}
                  remoteBooksState={remoteBooksState}
                  remoteBooksEmptyCopy={remoteBooksCopy.emptyCopy}
                  remoteBooksErrorCopy={remoteBooksCopy.errorCopy}
                  onToggleRemoteBooks={handleToggleRemoteBooks}
                  onRetryRemoteBooks={() => void loadRemoteBooks()}
                  onOpenICloudSettings={handleOpenICloudSettings}
                />
              )}
            </div>
          </div>

          <LibraryBackupCard
            expanded={libraryBackupExpanded}
            panelId={libraryBackupPanelId}
            backupBusy={backupBusy}
            exportingBackup={exportingBackup}
            restoringBackup={restoringBackup}
            feedback={backupFeedback}
            onToggle={() => setLibraryBackupOpen((current) => !current)}
            onExport={() => void handleExportBackup()}
            onPrepareRestore={() => void handlePrepareRestore()}
          />
        </div>

        <RestoreBackupDialog
          restoreSession={restoreSession}
          confirmingRestore={confirmingRestore}
          onDismiss={dismissRestoreModal}
          onConfirm={() => void handleConfirmRestore()}
        />
      </div>
    </Card>
  );
}
