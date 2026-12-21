import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import type {
  LibraryBackupRecords,
  LibraryBackupRestoreConfirmResult,
  LibraryBackupRestorePrepareResult,
} from "@tranquility/shared";
import {
  type StagedLibraryBackupBlob,
  stageLibraryBackupArchive,
} from "./library-backup-archive.js";
import type {
  LibraryBackupFormatVersion,
  LibraryBackupRestoreStoragePort,
} from "./library-backup-storage-port.js";
import type {
  LibraryRestoreSyncHold,
  LibraryRestoreSyncPort,
} from "./library-restore-sync-port.js";

export interface LibraryBackupOpenFilter {
  readonly name: string;
  readonly extensions: readonly string[];
}

export interface LibraryBackupOpenPickerOptions {
  readonly title: string;
  readonly filters: readonly LibraryBackupOpenFilter[];
  readonly properties: readonly "openFile"[];
}

export type LibraryBackupOpenPicker = (
  options: LibraryBackupOpenPickerOptions,
) => Promise<string | null>;

export interface LibraryBackupRestoreServiceOptions {
  readonly storage: LibraryBackupRestoreStoragePort;
  readonly userDataDir: string;
  readonly pickArchivePath: LibraryBackupOpenPicker;
  readonly closeReadingRoomWindows: () => void | Promise<void>;
  readonly onLibraryChanged?: () => void;
  readonly reconcileCustomVoices?: () => void | Promise<void>;
  readonly sync?: LibraryRestoreSyncPort;
}

interface PendingRestore {
  readonly stagingDir: string;
  readonly formatVersion: LibraryBackupFormatVersion;
  readonly records: LibraryBackupRecords;
  readonly stagedBlobs: readonly StagedLibraryBackupBlob[];
  readonly syncHold: LibraryRestoreSyncHold | null;
}

const UNAVAILABLE_BACKUP_MESSAGE = "The backup file couldn't be opened.";
const RESTORE_FAILED_MESSAGE = "Couldn't restore this backup. Your Library was not changed.";
const RESTORE_INVALID_TOKEN_MESSAGE = "This restore is no longer available.";

function removeStagingDir(stagingDir: string): void {
  try {
    rmSync(stagingDir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup of restore staging files.
  }
}

/**
 * Main-process two-step Library restore seam: prepare validates and stages an
 * archive into an ephemeral staging directory under an injected picker, then
 * confirm closes Reading Room windows and commits the restore transaction.
 */
export class LibraryBackupRestoreService {
  private readonly options: LibraryBackupRestoreServiceOptions;
  private readonly pendingRestores = new Map<string, PendingRestore>();

  constructor(options: LibraryBackupRestoreServiceOptions) {
    this.options = options;
  }

  async prepareLibraryRestore(): Promise<LibraryBackupRestorePrepareResult> {
    let archivePath: string | null;
    try {
      archivePath = await this.options.pickArchivePath({
        title: "Restore Library Backup",
        filters: [
          { name: "Tranquility Library Backup", extensions: ["zip"] },
          { name: "All Files", extensions: ["*"] },
        ],
        properties: ["openFile"],
      });
    } catch {
      return {
        status: "error",
        reason: "unavailable",
        message: UNAVAILABLE_BACKUP_MESSAGE,
      };
    }
    if (archivePath === null) {
      return { status: "cancelled" };
    }

    let syncHold: LibraryRestoreSyncHold | null = null;
    let stagingDir: string | null = null;
    try {
      if (this.options.sync) {
        syncHold = await this.options.sync.beginRestoreHold();
      }
      stagingDir = mkdtempSync(join(this.options.userDataDir, ".restore-staging-"));
      const staged = await stageLibraryBackupArchive(archivePath, { stagingDir });
      if (staged.status !== "valid") {
        removeStagingDir(stagingDir);
        if (syncHold) {
          try {
            await syncHold.cancel();
          } catch {
            // Validation failure cleanup still reports the validation error.
          }
        }
        return {
          status: "error",
          reason: staged.status === "newer-format" ? "newer-format" : staged.status,
          message: staged.message,
        };
      }
      const restoreToken = randomUUID();
      const pending: PendingRestore = {
        stagingDir,
        formatVersion: staged.manifest.formatVersion,
        records: staged.records,
        stagedBlobs: staged.stagedBlobs,
        syncHold,
      };
      this.pendingRestores.set(restoreToken, pending);
      return {
        status: "ready",
        restoreToken,
        summary: staged.summary,
      };
    } catch {
      if (stagingDir) {
        removeStagingDir(stagingDir);
      }
      if (syncHold) {
        try {
          await syncHold.cancel();
        } catch {
          // Restore failure cleanup must still report the safe error.
        }
      }
      return {
        status: "error",
        reason: "unavailable",
        message: UNAVAILABLE_BACKUP_MESSAGE,
      };
    }
  }

  async cancelLibraryRestore(restoreToken: string): Promise<void> {
    const pending = this.pendingRestores.get(restoreToken);
    if (!pending) {
      return;
    }
    this.pendingRestores.delete(restoreToken);
    removeStagingDir(pending.stagingDir);
    if (pending.syncHold) {
      try {
        await pending.syncHold.cancel();
      } catch {
        // Cancelling a pending restore still discards all staging.
      }
    }
  }

  async confirmLibraryRestore(restoreToken: string): Promise<LibraryBackupRestoreConfirmResult> {
    const pending = this.pendingRestores.get(restoreToken);
    if (!pending) {
      return {
        status: "error",
        reason: "invalid-token",
        message: RESTORE_INVALID_TOKEN_MESSAGE,
      };
    }
    this.pendingRestores.delete(restoreToken);
    try {
      for (const blob of pending.stagedBlobs) {
        this.options.storage.stageLibraryRestoreBlob({
          kind: blob.kind,
          sha256: blob.sha256,
          ...(blob.ext ? { ext: blob.ext } : {}),
          path: blob.path,
        });
      }
      await this.options.closeReadingRoomWindows();
      this.options.storage.restoreLibraryBackup(pending.records, {
        formatVersion: pending.formatVersion,
      });
    } catch {
      await this.releaseFailedRestore(pending);
      return {
        status: "error",
        reason: "failed",
        message: RESTORE_FAILED_MESSAGE,
      };
    }

    try {
      await this.options.reconcileCustomVoices?.();
    } catch {
      // Custom Voice reconciliation is derived state; the restored Library stays committed.
    }
    removeStagingDir(pending.stagingDir);
    try {
      this.options.onLibraryChanged?.();
    } catch {
      // The restore is already committed; refresh broadcast is best-effort.
    }
    if (pending.syncHold) {
      try {
        await pending.syncHold.complete();
      } catch {
        // A post-restore sync trigger failure never rolls back the restored Library.
      }
    }
    return { status: "restored" };
  }

  private async releaseFailedRestore(pending: PendingRestore): Promise<void> {
    removeStagingDir(pending.stagingDir);
    if (!pending.syncHold) {
      return;
    }
    try {
      await pending.syncHold.cancel();
    } catch {
      // Failed restore cleanup still reports the safe restore error.
    }
  }
}
