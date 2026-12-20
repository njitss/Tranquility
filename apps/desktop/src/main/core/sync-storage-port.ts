import type { SyncRecords } from "@tranquility/shared";

export interface SyncMergeWriteOptions {
  /** Invoked once after the merge transaction commits, e.g. to broadcast LIBRARY_CHANGED. */
  readonly onCommitted?: () => void;
}

/**
 * Main-process-only sync storage boundary. Raw records, tombstones, and
 * device IDs stay here; never expose these methods through renderer IPC.
 */
export interface SyncStoragePort {
  readonly deviceId: string;
  exportSyncRecords(): SyncRecords;
  writeSyncMerge(records: SyncRecords, options?: SyncMergeWriteOptions): void;
}
