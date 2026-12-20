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
  Download,
  Eye,
  FolderOpen,
  GoogleDriveIcon,
  History,
  Icon,
  Link2Off,
  LoaderCircle,
  Modal,
  Pause,
  Play,
  RefreshCw,
  X,
  cn,
} from "@tranquility/design-system";
import type {
  GoogleDriveConnectErrorReason,
  GoogleDriveConnectPhase,
  GoogleDriveConnectResult,
  GoogleDriveRemoteFile,
  GoogleDriveRemoteFilesErrorReason,
  GoogleDriveRemoteFilesResult,
  LibraryBackupExportResult,
  LibraryBackupPreview,
  LibraryBackupRestoreConfirmResult,
  LibraryBackupRestorePrepareResult,
  SyncConnectErrorReason,
  SyncConnectResult,
  SyncFolderCandidate,
  SyncFolderPickResult,
  SyncStateSnapshot,
} from "@tranquility/shared";
import { useEffect, useId, useRef, useState } from "react";
import { InfoTooltip } from "../../components/InfoTooltip.js";

export const STORAGE_SYNC_TOOLTIP_COPY =
  "Sync your Library across Macs using a folder in iCloud Drive, Google Drive, or another folder, or connect Google Drive directly. Tranquility creates the folder for you. Tranquility saves unencrypted Library data in the sync folder. Your cloud provider finishes uploading changes in the background, and anyone with access to the folder can see those files.";

export const SYNC_BACKUP_SUMMARY = "Keep your Library in a local or synced folder.";

export const LIBRARY_BACKUP_DESCRIPTION =
  "Save a portable copy of your Library, or restore a backup file. Restoring replaces your current Library.";

export const RESTORE_LIBRARY_BACKUP_WARNING =
  "This replaces your current Library on this Mac and cannot be undone. Open Reading Room windows will close. If sync is active, the restored Library will sync afterward.";

const BACKUP_EXPORT_PENDING_COPY =
  "Some book files are still downloading. Finish downloading them before backing up.";
const BACKUP_EXPORT_FAILED_COPY = "Couldn’t save the Library backup. Try again.";
const BACKUP_SAVED_COPY = "Library backup saved.";
const RESTORE_NEWER_BACKUP_COPY =
  "This backup was made by a newer version of Tranquility. Update Tranquility to restore it.";
const RESTORE_FAILED_COPY = "Couldn’t restore this backup. It may be damaged or incomplete.";
const LIBRARY_RESTORED_COPY = "Library restored.";

export const ICLOUD_DRIVE_OPTION_DESCRIPTION =
  "Sync with a folder in iCloud Drive. Tranquility creates the folder for you.";

export const GOOGLE_DRIVE_OPTION_DESCRIPTION =
  "Sign in with Google to sync directly to Tranquility’s app data folder. No Google Drive for desktop required.";

export const ANOTHER_FOLDER_OPTION_DESCRIPTION =
  "Choose a local or synced folder on this Mac, such as Dropbox. Tranquility creates the folder for you.";

export const GOOGLE_DRIVE_REMOTE_FILES_DESCRIPTION =
  "Read-only list of Library snapshots and book files Tranquility saved in Google Drive’s hidden app data folder.";
export const GOOGLE_DRIVE_REMOTE_FILES_LOADING_COPY = "Loading remote files…";
export const GOOGLE_DRIVE_REMOTE_FILES_EMPTY_COPY =
  "No remote files yet. After Tranquility syncs, your Library snapshots and book files appear here from Google Drive’s hidden app data folder.";
export const GOOGLE_DRIVE_REMOTE_FILES_ERROR_COPY: Record<
  GoogleDriveRemoteFilesErrorReason,
  string
> = {
  disconnected: "Google Drive isn’t connected. Connect Google Drive to view remote files.",
  cancelled: "Loading remote files was cancelled. Try again.",
  auth: "Google Drive sign-in is no longer valid. Disconnect and reconnect Google Drive, then try again.",
  permission:
    "Tranquility can’t access Google Drive. Check that Google Drive access wasn’t revoked, then try again.",
  offline: "Can’t reach Google Drive right now. Check your internet connection and try again.",
  timeout: "Google Drive took too long to respond. Try again.",
  error: "Couldn’t load remote files from Google Drive. Try again.",
};

type RemoteFilesState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "listed"; files: GoogleDriveRemoteFile[] }
  | { status: "error"; reason: GoogleDriveRemoteFilesErrorReason };

interface RemoteFileGroup {
  folder: string;
  label: string;
  count: number;
  files: string[];
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function formatRemoteFileCount(count: number): string {
  return count === 1 ? "1 file" : `${count} files`;
}

function remoteFilesFolderLabel(folder: string): string {
  switch (folder) {
    case "Tranquility/devices":
      return "Snapshots";
    case "Tranquility/blobs/epubs":
      return "EPUB blobs";
    case "Tranquility/blobs/covers":
      return "Cover blobs";
    default:
      return folder.length > 0 ? folder : "Files";
  }
}

function groupRemoteFiles(files: readonly GoogleDriveRemoteFile[]): RemoteFileGroup[] {
  const grouped = new Map<string, string[]>();
  for (const file of files) {
    const slash = file.path.lastIndexOf("/");
    const folder = slash >= 0 ? file.path.slice(0, slash) : "";
    const name = slash >= 0 ? file.path.slice(slash + 1) : file.path;
    const names = grouped.get(folder);
    if (names) {
      if (!names.includes(name)) {
        names.push(name);
      }
    } else {
      grouped.set(folder, [name]);
    }
  }
  return [...grouped.entries()]
    .sort(([a], [b]) => compareText(a, b))
    .map(([folder, names]) => ({
      folder,
      label: remoteFilesFolderLabel(folder),
      count: names.length,
      files: [...names].sort(compareText),
    }));
}

export const GOOGLE_DRIVE_CONNECT_ERROR_COPY: Record<GoogleDriveConnectErrorReason, string> = {
  "browser-open-failed": "Couldn’t open your browser for Google Drive sign-in. Try again.",
  "state-mismatch": "Google Drive sign-in couldn’t be verified. Try again.",
  "authorization-failed": "Couldn’t connect to Google Drive. Try again.",
  offline: "Can’t reach Google Drive right now. Check your internet connection and try again.",
  "token-storage-failed": "Couldn’t store Google Drive sign-in securely in Keychain. Try again.",
  "folder-unavailable":
    "Can’t reach Google Drive right now. Check your internet connection and try again.",
  "permission-denied":
    "Tranquility can’t access Google Drive. Check that Google Drive access wasn’t revoked, then try again.",
  "newer-format":
    "This Google Drive sync data was saved by a newer version of Tranquility. Update Tranquility before syncing.",
  "corrupt-remote": "Some files in Google Drive couldn’t be read. Try again.",
  "write-failed": "Couldn’t save changes to Google Drive. Your Library is safe on this Mac.",
  "sync-failed": "Google Drive isn’t connected. Couldn’t finish setting up sync. Try again.",
};

const GOOGLE_DRIVE_DENIED_COPY =
  "Google Drive access was denied. Tranquility needs access to its app data folder to sync. Try again if you change your mind.";
const GOOGLE_DRIVE_CANCELLED_COPY =
  "Google Drive sign-in was cancelled. Try again when you’re ready.";
const GOOGLE_DRIVE_TIMEOUT_COPY = "Google Drive sign-in timed out. Try again.";
const GOOGLE_DRIVE_CONNECTING_COPY = "Connecting to Google Drive…";
const GOOGLE_DRIVE_WAITING_COPY = "Waiting for you to finish signing in with your browser…";

const SYNC_CONNECT_ERROR_COPY: Record<SyncConnectErrorReason, string> = {
  "invalid-folder": "That folder can’t be used for sync. Choose another folder.",
  "permission-denied":
    "Tranquility can’t access that folder. Check Files and Folders permission in System Settings or choose another folder.",
  "folder-unavailable": "Can’t use that folder right now. Choose another folder.",
  "provider-timeout": "Can’t use that folder right now. Choose another folder.",
  "newer-format":
    "This folder was saved by a newer version of Tranquility. Update Tranquility before syncing.",
  "corrupt-remote": "Can’t use that folder right now. Choose another folder.",
  "write-failed": "Can’t use that folder right now. Choose another folder.",
};

const SYNC_ERROR_COPY: Record<NonNullable<SyncStateSnapshot["errorReason"]>, string> = {
  "folder-unavailable": "Can’t reach the sync folder right now. Your Library is safe on this Mac.",
  "provider-timeout": "Can’t reach the sync folder right now. Your Library is safe on this Mac.",
  "permission-denied":
    "Tranquility can’t access the sync folder. Check Files and Folders permission in System Settings or choose another folder.",
  "newer-format":
    "This folder was saved by a newer version of Tranquility. Update Tranquility before syncing.",
  "corrupt-remote":
    "Some files in the sync folder couldn’t be read, so Tranquility skipped them. Your Library is safe on this Mac.",
  "write-failed": "Couldn’t save changes to the sync folder. Your Library is safe on this Mac.",
};

const GOOGLE_DRIVE_SYNC_ERROR_COPY: Record<
  NonNullable<SyncStateSnapshot["errorReason"]>,
  string
> = {
  "folder-unavailable": "Can’t reach Google Drive right now. Your Library is safe on this Mac.",
  "provider-timeout": "Can’t reach Google Drive right now. Your Library is safe on this Mac.",
  "permission-denied":
    "Tranquility can’t access Google Drive. Disconnect and reconnect Google Drive, or try again.",
  "newer-format":
    "This Google Drive sync data was saved by a newer version of Tranquility. Update Tranquility before syncing.",
  "corrupt-remote":
    "Some files in Google Drive couldn’t be read, so Tranquility skipped them. Your Library is safe on this Mac.",
  "write-failed": "Couldn’t save changes to Google Drive. Your Library is safe on this Mac.",
};

const ICON_ACTION_CLASS =
  "w-7 h-7 rounded-default inline-flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface disabled:opacity-55 disabled:cursor-not-allowed shrink-0 transition-colors duration-state-change cursor-pointer focus-visible:outline-2 focus-visible:outline-primary";

function formatLastSynced(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatBackupCount(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function formatBackupCounts(summary: LibraryBackupPreview): string {
  return `${formatBackupCount(summary.books, "book", "books")} · ${formatBackupCount(summary.collections, "collection", "collections")} · ${formatBackupCount(summary.annotations, "annotation", "annotations")}`;
}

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
  onListGoogleDriveRemoteFiles?: () => Promise<GoogleDriveRemoteFilesResult>;
  searchQuery?: string;
}

interface StatusPresentation {
  label: string;
  detail: string | null;
  busy: boolean;
}

function resolveStatus(syncState: SyncStateSnapshot, connecting: boolean): StatusPresentation {
  if (connecting) {
    return { label: "Connecting…", detail: null, busy: true };
  }
  const errorCopy =
    syncState.connectedProvider === "google-drive" ? GOOGLE_DRIVE_SYNC_ERROR_COPY : SYNC_ERROR_COPY;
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
  onListGoogleDriveRemoteFiles,
  searchQuery = "",
}: StorageSectionProps) {
  const [pickerBusy, setPickerBusy] = useState(false);
  const [connectingPath, setConnectingPath] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [localConnectError, setLocalConnectError] = useState<SyncConnectErrorReason | null>(null);
  const [googleDriveConnecting, setGoogleDriveConnecting] = useState(false);
  const [googleDriveOutcomeState, setGoogleDriveOutcome] =
    useState<GoogleDriveConnectResult | null>(null);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectError, setDisconnectError] = useState(false);
  const [syncBackupOpen, setSyncBackupOpen] = useState(false);
  const [libraryBackupOpen, setLibraryBackupOpen] = useState(false);
  const [remoteFilesOpen, setRemoteFilesOpen] = useState(false);
  const [remoteFilesState, setRemoteFilesState] = useState<RemoteFilesState>({ status: "idle" });
  const remoteFilesRequestSeq = useRef(0);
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
  const restoreTitleId = useId();
  const restoreDescriptionId = useId();
  const disconnectConfirmId = useId();
  const syncBackupPanelId = useId();
  const libraryBackupPanelId = useId();
  const remoteFilesPanelId = useId();
  const disconnectTriggerRef = useRef<HTMLButtonElement | null>(null);
  const disconnectCancelWrapRef = useRef<HTMLSpanElement | null>(null);

  const effectiveConnecting = connecting || submitting;
  const googleDriveBusy = googleDriveConnecting;
  const connectFlowBusy = effectiveConnecting || pickerBusy || googleDriveBusy;
  const effectiveGoogleDrivePhase = googleDriveBusy
    ? (googleDriveConnectPhase ?? "connecting")
    : null;
  const effectiveConnectError = connectError ?? localConnectError;
  const isConnected = syncState.phase !== "not-connected";
  const googleDriveConnected = isConnected && syncState.connectedProvider === "google-drive";
  const status = resolveStatus(syncState, effectiveConnecting || googleDriveBusy);
  const iCloudCandidate =
    candidates.find((candidate) => candidate.label.trim().toLowerCase() === "icloud drive") ?? null;
  const iCloudConnecting = effectiveConnecting && connectingPath === iCloudCandidate?.path;
  const connectedFolderUsesICloud =
    iCloudCandidate !== null && syncState.connectedFolderPath === iCloudCandidate.path;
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
    }
  }, [isConnected]);

  useEffect(() => {
    if (!googleDriveConnected) {
      remoteFilesRequestSeq.current += 1;
      setRemoteFilesOpen(false);
      setRemoteFilesState({ status: "idle" });
    }
  }, [googleDriveConnected]);

  useEffect(
    () => () => {
      remoteFilesRequestSeq.current += 1;
    },
    [],
  );

  const loadRemoteFiles = async () => {
    const requestId = remoteFilesRequestSeq.current + 1;
    remoteFilesRequestSeq.current = requestId;
    setRemoteFilesState({ status: "loading" });
    let result: GoogleDriveRemoteFilesResult;
    try {
      result = onListGoogleDriveRemoteFiles
        ? await onListGoogleDriveRemoteFiles()
        : { status: "error", reason: "error" };
    } catch {
      result = { status: "error", reason: "error" };
    }
    if (requestId !== remoteFilesRequestSeq.current) {
      return;
    }
    if (result.status === "listed") {
      setRemoteFilesState({ status: "listed", files: result.files });
    } else {
      setRemoteFilesState({ status: "error", reason: result.reason });
    }
  };

  const handleToggleRemoteFiles = () => {
    if (remoteFilesOpen) {
      remoteFilesRequestSeq.current += 1;
      setRemoteFilesOpen(false);
      return;
    }
    setRemoteFilesOpen(true);
    void loadRemoteFiles();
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

  const clearConnectError = () => {
    setLocalConnectError(null);
    setGoogleDriveOutcome(null);
    onClearConnectError?.();
  };

  const connectPath = async (path: string) => {
    if (submitting || connecting || googleDriveConnecting || isConnected) {
      return;
    }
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
      setSubmitting(false);
      setConnectingPath(null);
    }
  };

  const handleConnectIcloudDrive = () => {
    if (!iCloudCandidate || connectFlowBusy || isConnected) {
      return;
    }
    void connectPath(iCloudCandidate.path);
  };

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
        <div className="flex items-center justify-between gap-2 px-1.5 py-1">
          <div className="flex min-w-0 items-center gap-2">
            <Icon icon={CloudSync} size="sm" className="shrink-0 text-on-surface-variant" />
            <h2 className="m-0 truncate font-label text-[13px] font-semibold leading-snug text-on-surface">
              Storage
            </h2>
            <Badge
              data-testid="storage-status-badge"
              aria-hidden="true"
              variant="status"
              tone="neutral"
              className="gap-1 px-2 py-0.5 font-mono text-[11px] leading-tight text-on-surface"
            >
              <Icon
                icon={statusBadgeIcon}
                size={12}
                className={cn("text-primary", status.busy && "animate-spin")}
              />
              <span>{status.label}</span>
            </Badge>
          </div>
        </div>

        <div className="flex flex-col gap-gutter-sm">
          <div data-testid="sync-backup-card" className="flex flex-col gap-2.5 px-2 py-1.5">
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 min-w-0">
                  <button
                    type="button"
                    aria-expanded={syncBackupExpanded}
                    aria-controls={syncBackupPanelId}
                    onClick={() => setSyncBackupOpen((current) => !current)}
                    className="-ml-1.5 inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-left hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-primary"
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
                  </button>
                  <InfoTooltip label="About Sync and Backup">
                    <span>{STORAGE_SYNC_TOOLTIP_COPY}</span>
                  </InfoTooltip>
                </div>
              </div>
              <p className="m-0 font-ui text-[11px] leading-snug text-on-surface-variant">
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
                    {iCloudCandidate ? (
                      <li>
                        <section
                          aria-label="iCloud Drive sync option"
                          className="flex flex-col gap-2 rounded-default bg-surface-container-low border border-outline-variant px-2.5 py-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <span
                                aria-hidden="true"
                                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-default bg-surface-container text-on-surface"
                              >
                                <Icon icon={AppleICloudIcon} size="md" />
                              </span>
                              <div className="flex min-w-0 flex-col gap-0.5">
                                <span className="font-label text-label-md font-semibold text-on-surface">
                                  iCloud Drive
                                </span>
                                <span className="font-ui text-[11px] leading-snug text-on-surface-variant">
                                  {ICLOUD_DRIVE_OPTION_DESCRIPTION}
                                </span>
                              </div>
                            </div>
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
                          </div>
                        </section>
                      </li>
                    ) : null}
                    <li>
                      <section
                        aria-label="Google Drive sync option"
                        className="flex flex-col gap-2 rounded-default bg-surface-container-low border border-outline-variant px-2.5 py-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <span
                              aria-hidden="true"
                              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-default bg-surface-container text-on-surface"
                            >
                              <Icon icon={GoogleDriveIcon} size="md" />
                            </span>
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <span className="font-label text-label-md font-semibold text-on-surface">
                                Google Drive
                              </span>
                              <span className="font-ui text-[11px] leading-snug text-on-surface-variant">
                                {GOOGLE_DRIVE_OPTION_DESCRIPTION}
                              </span>
                            </div>
                          </div>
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
                        </div>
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
                      </section>
                    </li>
                    <li>
                      <section
                        aria-label="Another folder sync option"
                        className="flex flex-col gap-2 rounded-default bg-surface-container-low border border-outline-variant px-2.5 py-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <span
                              aria-hidden="true"
                              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-default bg-surface-container text-on-surface-variant"
                            >
                              <Icon icon={FolderOpen} size="md" />
                            </span>
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <span className="font-label text-label-md font-semibold text-on-surface">
                                Another Folder
                              </span>
                              <span className="font-ui text-[11px] leading-snug text-on-surface-variant">
                                {ANOTHER_FOLDER_OPTION_DESCRIPTION}
                              </span>
                            </div>
                          </div>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={connectFlowBusy}
                            aria-busy={pickerBusy ? true : undefined}
                            onClick={() => void handleChooseAnotherFolder()}
                          >
                            {pickerBusy ? "Choosing…" : "Choose Another Folder…"}
                          </Button>
                        </div>
                      </section>
                    </li>
                  </ul>
                  {effectiveConnectError ? (
                    <p role="alert" className="m-0 font-ui text-label-md text-error">
                      {SYNC_CONNECT_ERROR_COPY[effectiveConnectError]}
                    </p>
                  ) : null}
                </>
              ) : (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                      {syncState.connectedProvider === "google-drive" ? (
                        <span className="inline-flex min-w-0 items-center gap-1.5">
                          <Icon
                            icon={GoogleDriveIcon}
                            size="xs"
                            className="shrink-0 text-on-surface-variant"
                          />
                          <span
                            title="Google Drive app data folder"
                            aria-label="Sync provider: Google Drive"
                            className="font-mono text-[11px] leading-snug text-on-surface-variant truncate"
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
                            aria-label={`Sync folder: ${syncState.connectedFolderPath}`}
                            className="font-mono text-[11px] leading-snug text-on-surface-variant truncate"
                          >
                            Sync folder: {syncState.connectedFolderPath}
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
                            <span className="font-ui text-[11px] leading-snug text-on-surface-variant">
                              {status.detail}
                            </span>
                          ) : null}
                          {showPending ? (
                            <span className="font-ui text-[11px] leading-snug text-on-surface-variant">
                              {syncState.pendingCount === 1
                                ? "1 item still downloading"
                                : `${syncState.pendingCount} items still downloading`}
                            </span>
                          ) : null}
                        </output>
                        {status.detail && syncState.phase === "error" ? (
                          <p
                            role="alert"
                            className="m-0 font-ui text-[11px] leading-snug text-status-err"
                          >
                            {status.detail}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        aria-label={isSyncing ? "Syncing…" : "Sync now"}
                        title={isSyncing ? "Syncing…" : "Sync now"}
                        aria-busy={isSyncing ? true : undefined}
                        disabled={!syncNowEnabled}
                        onClick={() => void onSyncNow()}
                        className={ICON_ACTION_CLASS}
                      >
                        <Icon
                          icon={isSyncing ? LoaderCircle : RefreshCw}
                          size="sm"
                          className={isSyncing ? "animate-spin" : undefined}
                        />
                      </button>
                      {isPaused ? (
                        <button
                          type="button"
                          aria-label="Resume"
                          title="Resume"
                          disabled={controlsDisabled}
                          onClick={() => void onResume()}
                          className={ICON_ACTION_CLASS}
                        >
                          <Icon icon={Play} size="sm" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          aria-label="Pause"
                          title="Pause"
                          disabled={controlsDisabled}
                          onClick={() => void onPause()}
                          className={ICON_ACTION_CLASS}
                        >
                          <Icon icon={Pause} size="sm" />
                        </button>
                      )}
                      <button
                        ref={disconnectTriggerRef}
                        type="button"
                        aria-label="Disconnect"
                        title="Disconnect"
                        aria-expanded={confirmingDisconnect}
                        aria-controls={disconnectConfirmId}
                        disabled={controlsDisabled}
                        onClick={openDisconnectConfirm}
                        className={cn(
                          ICON_ACTION_CLASS,
                          "hover:bg-error-container/40 hover:text-error",
                        )}
                      >
                        <Icon icon={Link2Off} size="sm" />
                      </button>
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
                              onClick={cancelDisconnectConfirm}
                            >
                              Cancel
                            </Button>
                          </span>
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={disconnecting}
                            aria-busy={disconnecting ? true : undefined}
                            onClick={() => void handleConfirmDisconnect()}
                          >
                            Disconnect
                          </Button>
                        </div>
                        {disconnectError ? (
                          <p role="alert" className="m-0 font-ui text-[11px] text-status-err">
                            Couldn’t disconnect. Try again.
                          </p>
                        ) : null}
                      </div>
                    </fieldset>
                  ) : null}

                  {googleDriveConnected ? (
                    <div
                      data-testid="google-drive-remote-files"
                      className="flex flex-col gap-2 border-t border-outline-variant/60 pt-2"
                    >
                      <div className="flex flex-col gap-0.5">
                        <button
                          type="button"
                          aria-expanded={remoteFilesOpen}
                          aria-controls={remoteFilesPanelId}
                          aria-label={remoteFilesOpen ? "Hide remote files" : "View remote files"}
                          onClick={handleToggleRemoteFiles}
                          className="-ml-1.5 inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-left hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-primary"
                        >
                          <Icon icon={Eye} size="xs" className="text-on-surface-variant" />
                          <span className="font-label text-label-md text-on-surface">
                            Remote files
                          </span>
                          <Icon
                            icon={remoteFilesOpen ? ChevronDown : ChevronRight}
                            size="xs"
                            className="text-on-surface-variant"
                          />
                        </button>
                        <p className="m-0 pl-4 font-ui text-[11px] leading-snug text-on-surface-variant">
                          {GOOGLE_DRIVE_REMOTE_FILES_DESCRIPTION}
                        </p>
                      </div>
                      <div
                        id={remoteFilesPanelId}
                        data-testid="google-drive-remote-files-panel"
                        hidden={!remoteFilesOpen}
                        className="flex flex-col gap-2"
                      >
                        {remoteFilesOpen &&
                        (remoteFilesState.status === "idle" ||
                          remoteFilesState.status === "loading") ? (
                          <output
                            aria-live="polite"
                            aria-busy="true"
                            className="flex items-center gap-1.5 font-ui text-[11px] leading-snug text-on-surface-variant"
                          >
                            <Icon icon={LoaderCircle} size="sm" className="animate-spin" />
                            <span>{GOOGLE_DRIVE_REMOTE_FILES_LOADING_COPY}</span>
                          </output>
                        ) : remoteFilesOpen &&
                          remoteFilesState.status === "listed" &&
                          remoteFilesState.files.length === 0 ? (
                          <p className="m-0 font-ui text-[11px] leading-snug text-on-surface-variant">
                            {GOOGLE_DRIVE_REMOTE_FILES_EMPTY_COPY}
                          </p>
                        ) : remoteFilesOpen && remoteFilesState.status === "listed" ? (
                          <div className="flex flex-col gap-1.5">
                            <p className="m-0 font-ui text-[11px] leading-snug text-on-surface-variant">
                              {`${formatRemoteFileCount(remoteFilesState.files.length)} in Google Drive’s hidden app data folder.`}
                            </p>
                            {groupRemoteFiles(remoteFilesState.files).map((group) => (
                              <section
                                key={group.folder}
                                aria-label={`${group.label}: ${group.folder}`}
                                data-testid="google-drive-remote-files-group"
                                className="flex flex-col gap-1 rounded-default border border-outline-variant bg-surface-container-low px-2.5 py-2"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <h4 className="m-0 font-label text-label-md font-semibold text-on-surface">
                                    {group.label}
                                  </h4>
                                  <span className="font-mono text-[11px] leading-snug text-on-surface-variant">
                                    {formatRemoteFileCount(group.count)}
                                  </span>
                                </div>
                                {group.folder ? (
                                  <span className="font-mono text-[11px] leading-snug text-on-surface-variant">
                                    {group.folder}
                                  </span>
                                ) : null}
                                <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                                  {group.files.map((name) => (
                                    <li
                                      key={name}
                                      className="break-all font-mono text-[11px] leading-snug text-on-surface"
                                    >
                                      {name}
                                    </li>
                                  ))}
                                </ul>
                              </section>
                            ))}
                          </div>
                        ) : remoteFilesOpen && remoteFilesState.status === "error" ? (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p
                              role={
                                remoteFilesState.reason === "cancelled" ||
                                remoteFilesState.reason === "disconnected"
                                  ? "status"
                                  : "alert"
                              }
                              className={cn(
                                "m-0 font-ui text-[11px] leading-snug",
                                remoteFilesState.reason === "cancelled" ||
                                  remoteFilesState.reason === "disconnected"
                                  ? "text-on-surface-variant"
                                  : "text-status-err",
                              )}
                            >
                              {GOOGLE_DRIVE_REMOTE_FILES_ERROR_COPY[remoteFilesState.reason]}
                            </p>
                            {remoteFilesState.reason !== "disconnected" ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => void loadRemoteFiles()}
                              >
                                Retry
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          <div
            data-testid="library-backup-card"
            aria-busy={backupBusy ? true : undefined}
            className="flex flex-col gap-2.5 border-t border-outline-variant/60 px-2 py-1.5"
          >
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex min-w-0 items-center gap-1.5">
                  <button
                    type="button"
                    aria-expanded={libraryBackupExpanded}
                    aria-controls={libraryBackupPanelId}
                    onClick={() => setLibraryBackupOpen((current) => !current)}
                    className="-ml-1.5 inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-left hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <Icon icon={Download} size="xs" className="text-on-surface-variant" />
                    <h3 className="truncate font-label text-label-md text-on-surface">
                      Library Backup
                    </h3>
                    <Icon
                      icon={libraryBackupExpanded ? ChevronDown : ChevronRight}
                      size="xs"
                      className="text-on-surface-variant"
                    />
                  </button>
                  <InfoTooltip label="About Library Backup">
                    <span>{LIBRARY_BACKUP_DESCRIPTION}</span>
                  </InfoTooltip>
                </div>
              </div>
              <p className="m-0 font-ui text-[11px] leading-snug text-on-surface-variant">
                {LIBRARY_BACKUP_DESCRIPTION}
              </p>
            </div>

            <div
              id={libraryBackupPanelId}
              data-testid="library-backup-panel"
              hidden={!libraryBackupExpanded}
              className="flex flex-col gap-2"
            >
              {backupFeedback?.tone === "success" ? (
                <output className="font-ui text-label-md text-primary">
                  {backupFeedback.message}
                </output>
              ) : backupFeedback?.tone === "error" ? (
                <p role="alert" className="m-0 font-ui text-label-md text-status-err">
                  {backupFeedback.message}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center justify-end gap-1">
                <button
                  type="button"
                  disabled={backupBusy}
                  aria-busy={exportingBackup ? true : undefined}
                  onClick={() => void handleExportBackup()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-default px-2 py-1 font-label text-label-md font-medium text-on-surface-variant transition-colors duration-state-change hover:bg-surface-container hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-55"
                >
                  <Icon icon={Download} size="xs" />
                  <span>{exportingBackup ? "Backing up…" : "Back Up Now…"}</span>
                </button>
                <button
                  type="button"
                  disabled={backupBusy}
                  aria-busy={restoringBackup ? true : undefined}
                  onClick={() => void handlePrepareRestore()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-default px-2 py-1 font-label text-label-md font-medium text-on-surface-variant transition-colors duration-state-change hover:bg-surface-container hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-55"
                >
                  <Icon icon={History} size="xs" />
                  <span>{restoringBackup ? "Restoring…" : "Restore…"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <Modal
          open={restoreSession !== null}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) {
              dismissRestoreModal();
            }
          }}
          aria-labelledby={restoreTitleId}
          aria-describedby={restoreDescriptionId}
          aria-busy={confirmingRestore ? true : undefined}
          closeOnEscape={!confirmingRestore}
          closeOnBackdropClick={!confirmingRestore}
          className="max-w-[440px]"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-outline-variant/60">
            <div className="flex items-center gap-2">
              <Icon icon={History} size="sm" className="text-primary" />
              <h2
                id={restoreTitleId}
                className="m-0 font-label text-label-md font-semibold text-on-surface"
              >
                Restore Library Backup?
              </h2>
            </div>
            <button
              type="button"
              aria-label="Close Restore Library Backup"
              title="Close Restore Library Backup"
              disabled={confirmingRestore}
              onClick={dismissRestoreModal}
              className={ICON_ACTION_CLASS}
            >
              <Icon icon={X} size="sm" />
            </button>
          </div>

          {restoreSession ? (
            <>
              <div className="flex flex-col gap-1">
                <span className="font-label text-label-md font-medium text-on-surface-variant">
                  Snapshot
                </span>
                <div className="flex flex-col gap-0.5 rounded-default border border-outline-variant bg-surface-container-low px-2.5 py-1.5">
                  <p className="m-0 font-ui text-ui-md text-on-surface">
                    Backup from {formatLastSynced(restoreSession.summary.createdAt)}
                  </p>
                  <p className="m-0 font-mono text-[11px] text-on-surface-variant">
                    {formatBackupCounts(restoreSession.summary)}
                  </p>
                </div>
              </div>
              <p
                id={restoreDescriptionId}
                className="m-0 font-ui text-ui-md leading-relaxed text-on-surface-variant"
              >
                {RESTORE_LIBRARY_BACKUP_WARNING}
              </p>
              <div className="pt-2 flex items-center justify-end gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={confirmingRestore}
                  onClick={dismissRestoreModal}
                >
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={confirmingRestore}
                  aria-busy={confirmingRestore ? true : undefined}
                  onClick={() => void handleConfirmRestore()}
                >
                  {confirmingRestore ? "Restoring…" : "Restore Backup"}
                </Button>
              </div>
            </>
          ) : null}
        </Modal>
      </div>
    </Card>
  );
}
