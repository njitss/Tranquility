export interface LibraryRestoreSyncHold {
  /** Releases the hold after a successful restore, resuming and triggering sync when active. */
  complete(): Promise<void>;
  /** Releases the hold after a cancelled or failed restore without triggering sync. */
  cancel(): Promise<void>;
}

/**
 * Main-process sync coordination boundary for Library restore. Implementations
 * cancel/await in-flight sync and prevent new runs without changing persisted pause.
 */
export interface LibraryRestoreSyncPort {
  beginRestoreHold(): Promise<LibraryRestoreSyncHold>;
}
