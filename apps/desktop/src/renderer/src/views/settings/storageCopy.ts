import type {
  CloudSummaryErrorReason,
  GoogleDriveConnectErrorReason,
  LibraryBackupPreview,
  SyncConnectErrorReason,
  SyncStateSnapshot,
} from "@tranquility/shared";

export const STORAGE_SYNC_TOOLTIP_COPY =
  "Sync your Library across Macs using a folder in iCloud Drive, Google Drive, or another folder, or connect Google Drive directly. Tranquility creates the folder for you. Tranquility saves unencrypted Library data in the sync folder. Your cloud provider finishes uploading changes in the background, and anyone with access to the folder can see those files.";

export const SYNC_BACKUP_SUMMARY = "Keep your Library in a local or synced folder.";

export const LIBRARY_BACKUP_DESCRIPTION =
  "Save a portable copy of your Library, including Custom Voices, or restore a backup file. Restoring replaces your current Library.";

export const RESTORE_LIBRARY_BACKUP_WARNING =
  "This replaces your current Library on this Mac and cannot be undone. Open Reading Room windows will close. If sync is active, the restored Library will sync afterward.";

export const BACKUP_EXPORT_PENDING_COPY =
  "Some book or voice files are still downloading. Finish downloading them before backing up.";
export const BACKUP_EXPORT_FAILED_COPY = "Couldn’t save the Library backup. Try again.";
export const BACKUP_SAVED_COPY = "Library backup saved.";
export const RESTORE_NEWER_BACKUP_COPY =
  "This backup was made by a newer version of Tranquility. Update Tranquility to restore it.";
export const RESTORE_FAILED_COPY = "Couldn’t restore this backup. It may be damaged or incomplete.";
export const LIBRARY_RESTORED_COPY = "Library restored.";

export const ICLOUD_DRIVE_OPTION_DESCRIPTION =
  "Sync with a folder in iCloud Drive. Tranquility creates the folder for you.";
export const ICLOUD_DRIVE_UNAVAILABLE_GUIDANCE_COPY =
  "iCloud Drive isn’t available on this Mac. Turn on iCloud Drive in System Settings → Apple Account → iCloud, then check again.";

export const GOOGLE_DRIVE_OPTION_DESCRIPTION =
  "Sign in with Google to sync directly to Tranquility’s app data folder. No Google Drive for desktop required.";

export const ANOTHER_FOLDER_OPTION_DESCRIPTION =
  "Choose a local or synced folder on this Mac, such as Dropbox. Tranquility creates the folder for you.";

export const CLOUD_SUMMARY_LOADING_COPY = "Loading books and voices stored in the cloud…";
export const GOOGLE_DRIVE_CLOUD_SUMMARY_EMPTY_COPY =
  "No books or voices stored in the cloud yet. After Tranquility syncs with Google Drive, your Library books and Custom Voices are counted here.";
export const GOOGLE_DRIVE_CLOUD_SUMMARY_ERROR_COPY: Record<CloudSummaryErrorReason, string> = {
  disconnected:
    "Google Drive isn’t connected. Connect Google Drive to view books and voices stored in the cloud.",
  cancelled: "Loading books and voices stored in the cloud was cancelled. Try again.",
  auth: "Google Drive sign-in is no longer valid. Disconnect and reconnect Google Drive, then try again.",
  permission:
    "Tranquility can’t access Google Drive. Check that Google Drive access wasn’t revoked, then try again.",
  offline: "Can’t reach Google Drive right now. Check your internet connection and try again.",
  timeout: "Google Drive took too long to respond. Try again.",
  corrupt:
    "Books and voices stored in Google Drive couldn’t be read because the cloud data may be damaged. Try again.",
  error: "Couldn’t load books and voices stored in the cloud from Google Drive. Try again.",
};

export const ICLOUD_DRIVE_CLOUD_SUMMARY_EMPTY_COPY =
  "No books or voices stored in the cloud yet. After Tranquility syncs with iCloud Drive, your Library books and Custom Voices are counted here.";
export const ICLOUD_DRIVE_CLOUD_SUMMARY_ERROR_COPY: Record<CloudSummaryErrorReason, string> = {
  disconnected:
    "iCloud Drive isn’t connected. Connect iCloud Drive to view books and voices stored in the cloud.",
  cancelled: "Loading books and voices stored in the cloud was cancelled. Try again.",
  auth: "iCloud Drive needs to be reconnected. Disconnect and reconnect iCloud Drive, then try again.",
  permission:
    "Tranquility can’t access iCloud Drive. Check Files and Folders permission in System Settings, then try again.",
  offline:
    "iCloud Drive isn’t available right now. Check that iCloud Drive is turned on, then try again.",
  timeout: "iCloud Drive took too long to respond. Try again.",
  corrupt:
    "Books and voices stored in iCloud Drive couldn’t be read because the cloud data may be damaged. Try again.",
  error: "Couldn’t load books and voices stored in the cloud from iCloud Drive. Try again.",
};

export const FOLDER_CLOUD_SUMMARY_EMPTY_COPY =
  "No books or voices stored in the cloud yet. After Tranquility syncs with this folder, your Library books and Custom Voices are counted here.";
export const FOLDER_CLOUD_SUMMARY_ERROR_COPY: Record<CloudSummaryErrorReason, string> = {
  disconnected:
    "This folder isn’t connected. Connect a folder to view books and voices stored in the cloud.",
  cancelled: "Loading books and voices stored in the cloud was cancelled. Try again.",
  auth: "Reconnect this folder to view books and voices stored in the cloud.",
  permission:
    "Tranquility can’t access this folder. Check Files and Folders permission in System Settings, then try again.",
  offline:
    "This folder isn’t available right now. Check that the sync folder is available, then try again.",
  timeout: "Reading this folder took too long. Try again.",
  corrupt:
    "Books and voices stored in this folder couldn’t be read because the cloud data may be damaged. Try again.",
  error: "Couldn’t load books and voices stored in the cloud from this folder. Try again.",
};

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

export const GOOGLE_DRIVE_DENIED_COPY =
  "Google Drive access was denied. Tranquility needs access to its app data folder to sync. Try again if you change your mind.";
export const GOOGLE_DRIVE_CANCELLED_COPY =
  "Google Drive sign-in was cancelled. Try again when you’re ready.";
export const GOOGLE_DRIVE_TIMEOUT_COPY = "Google Drive sign-in timed out. Try again.";
export const GOOGLE_DRIVE_CONNECTING_COPY = "Connecting to Google Drive…";
export const GOOGLE_DRIVE_WAITING_COPY = "Waiting for you to finish signing in with your browser…";

export const SYNC_CONNECT_ERROR_COPY: Record<SyncConnectErrorReason, string> = {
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

export const SYNC_ERROR_COPY: Record<NonNullable<SyncStateSnapshot["errorReason"]>, string> = {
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

export const ICLOUD_DRIVE_SYNC_ERROR_COPY: Record<
  NonNullable<SyncStateSnapshot["errorReason"]>,
  string
> = {
  "folder-unavailable":
    "iCloud Drive isn’t available right now. Check that iCloud Drive is turned on in System Settings.",
  "provider-timeout":
    "iCloud Drive isn’t available right now. Check that iCloud Drive is turned on in System Settings.",
  "permission-denied":
    "Tranquility can’t access the iCloud Drive folder. Check Files and Folders permission in System Settings.",
  "newer-format":
    "This iCloud Drive sync folder was saved by a newer version of Tranquility. Update Tranquility before syncing.",
  "corrupt-remote":
    "Some files in the iCloud Drive folder couldn’t be read, so Tranquility skipped them. Your Library is safe on this Mac.",
  "write-failed":
    "Couldn’t save changes to the iCloud Drive folder. Your Library is safe on this Mac.",
};

export const GOOGLE_DRIVE_SYNC_ERROR_COPY: Record<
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

export function formatLastSynced(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function formatBackupCount(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function formatBackupCounts(summary: LibraryBackupPreview): string {
  return `${formatBackupCount(summary.books, "book", "books")} · ${formatBackupCount(summary.collections, "collection", "collections")} · ${formatBackupCount(summary.annotations, "annotation", "annotations")}`;
}
