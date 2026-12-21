import type { LibraryBackupRecords, SyncRecords } from "@tranquility/shared";

export type LibraryBackupBlobKind = "epub" | "cover" | "voice";
export type LibraryBackupFormatVersion = 1 | 2 | 3 | 4 | 5 | 6;

export interface LibraryBackupRestoreOptions {
  /** Archive format version used to preserve voices when restoring older backups. */
  readonly formatVersion: LibraryBackupFormatVersion;
}

export interface LibraryBackupSourceBlob {
  readonly kind: LibraryBackupBlobKind;
  readonly sha256: string;
  readonly ext?: string;
  readonly path: string;
}

export interface LibraryBackupSource {
  readonly records: SyncRecords;
  readonly blobs: readonly LibraryBackupSourceBlob[];
}

export interface LibraryBackupStagedBlob {
  readonly kind: LibraryBackupBlobKind;
  readonly sha256: string;
  readonly ext?: string;
  readonly path: string;
}

/**
 * Main-process-only backup storage boundary. Raw records, tombstones, and local
 * blob paths stay here; never expose these methods through renderer IPC.
 */
export interface LibraryBackupStoragePort {
  readLibraryBackupSource(): LibraryBackupSource;
}

export interface LibraryBackupRestoreStoragePort extends LibraryBackupStoragePort {
  /** Copies one verified staged archive blob into the local content-addressed store. */
  stageLibraryRestoreBlob(blob: LibraryBackupStagedBlob): void;
  /** Replaces syncable Library state with the validated archive records in one transaction. */
  restoreLibraryBackup(records: LibraryBackupRecords, options: LibraryBackupRestoreOptions): void;
}
