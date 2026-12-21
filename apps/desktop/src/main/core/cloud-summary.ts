import type { CloudSummary } from "@tranquility/shared";
import { type SyncMergeRecordSet, mergeSyncRecords } from "./sync-merge.js";

/**
 * Merges remote snapshot record sets deterministically and counts only active
 * books and Custom Voices for the read-only Cloud Summary. Tombstones and
 * unreferenced blobs never contribute to the totals.
 */
export function summarizeRemoteRecords(recordSets: readonly SyncMergeRecordSet[]): CloudSummary {
  const merged = mergeSyncRecords(recordSets);
  return {
    books: merged.books.filter((book) => book.deletedAt === null).length,
    voices: merged.voices.filter((voice) => voice.deletedAt === null).length,
  };
}
