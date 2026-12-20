import type { SyncRecords } from "@tranquility/shared";

export type LibraryBackupBlobKind = "epub" | "cover";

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

/**
 * Main-process-only backup storage boundary. Raw records, tombstones, and local
 * blob paths stay here; never expose these methods through renderer IPC.
 */
export interface LibraryBackupStoragePort {
  readLibraryBackupSource(): LibraryBackupSource;
}
