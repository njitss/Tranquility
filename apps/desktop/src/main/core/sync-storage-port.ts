import type { SyncRecords } from "@tranquility/shared";

export interface SyncMergeWriteOptions {
  /** Invoked once after changes commit in the merge transaction, e.g. to broadcast LIBRARY_CHANGED. */
  readonly onCommitted?: () => void;
}

/**
 * Main-process-only sync storage boundary. Raw records, tombstones, and
 * device IDs stay here; never expose these methods through renderer IPC.
 */
export interface SyncStoragePort {
  readonly deviceId: string;
  exportSyncRecords(): SyncRecords;
  /** Returns true when at least one winning record was committed. */
  writeSyncMerge(records: SyncRecords, options?: SyncMergeWriteOptions): boolean;
}
