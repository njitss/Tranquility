import type { RemoteBook } from "@tranquility/shared";
import { type SyncMergeRecordSet, mergeSyncRecords } from "./sync-merge.js";

export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareRemoteBooks(a: RemoteBook, b: RemoteBook): number {
  const byTitle = compareStrings(a.title.toLowerCase(), b.title.toLowerCase());
  if (byTitle !== 0) {
    return byTitle;
  }
  const byAuthor = compareStrings(a.author.toLowerCase(), b.author.toLowerCase());
  if (byAuthor !== 0) {
    return byAuthor;
  }
  const byExactTitle = compareStrings(a.title, b.title);
  return byExactTitle !== 0 ? byExactTitle : compareStrings(a.author, b.author);
}

/**
 * Merges remote snapshot record sets deterministically and projects only
 * active, deduplicated `Title — Author` rows for the Remote Books surface.
 */
export function activeRemoteBooks(recordSets: readonly SyncMergeRecordSet[]): RemoteBook[] {
  const merged = mergeSyncRecords(recordSets);
  const books: RemoteBook[] = [];
  const seen = new Set<string>();
  for (const book of merged.books) {
    if (book.deletedAt !== null) {
      continue;
    }
    const key = JSON.stringify([book.title, book.author]);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    books.push({ title: book.title, author: book.author });
  }
  return books.sort(compareRemoteBooks);
}
