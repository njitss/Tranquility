import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { SyncBookRecord, SyncCustomVoiceRecord } from "@tranquility/shared";
import type { BookBlobStore } from "./book-blob-store.js";
import {
  type BlobKind,
  type BlobReadSuccess,
  COVER_BLOB_EXTENSIONS,
  type ProviderErrorInfo,
} from "./connected-folder-transport.js";
import { ProviderFsError } from "./provider-file-system.js";
import type { SyncBlobPassContext, SyncBlobPassHook, SyncBlobPassResult } from "./sync-engine.js";

const COVER_EXTENSION_SET = new Set<string>(COVER_BLOB_EXTENSIONS);

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isActiveRealBook(book: SyncBookRecord): boolean {
  return book.deletedAt === null && book.epubSha256 !== null;
}

function isActiveVoice(voice: SyncCustomVoiceRecord): boolean {
  return voice.deletedAt === null;
}

function voiceHasPendingBlob(voice: SyncCustomVoiceRecord, blobStore: BookBlobStore): boolean {
  try {
    return !blobStore.hasVoice(voice.audioSha256);
  } catch {
    return true;
  }
}

function bookHasPendingBlob(book: SyncBookRecord, blobStore: BookBlobStore): boolean {
  if (!isActiveRealBook(book)) {
    return false;
  }
  try {
    if (!blobStore.hasEpub(book.epubSha256)) {
      return true;
    }
  } catch {
    return true;
  }
  if (book.coverSha256 !== null) {
    if (book.coverExt === null) {
      return true;
    }
    try {
      if (!blobStore.hasCover(book.coverSha256, book.coverExt)) {
        return true;
      }
    } catch {
      return true;
    }
  }
  return false;
}

function throwForScanFailure(error: ProviderErrorInfo): never {
  throw new ProviderFsError(error.code || "EIO", `Sync folder blob scan failed (${error.kind}).`);
}

function readLocalFile(path: string): Uint8Array {
  return new Uint8Array(readFileSync(path));
}

function isValidReadResult(
  result: BlobReadSuccess,
  kind: BlobKind,
  sha256: string,
  ext: string,
  folderPath: string,
): boolean {
  if (kind === "cover" && !COVER_EXTENSION_SET.has(ext)) {
    return false;
  }
  if (result.kind !== kind || result.sha256 !== sha256 || result.ext !== ext) {
    return false;
  }
  const filename =
    kind === "epub" ? `${sha256}.epub` : kind === "voice" ? `${sha256}.wav` : `${sha256}.${ext}`;
  if (result.filename !== filename) {
    return false;
  }
  const folderName = kind === "epub" ? "epubs" : kind === "voice" ? "voices" : "covers";
  const expectedPath = resolve(folderPath, "Tranquility", "blobs", folderName, filename);
  return resolve(result.path) === expectedPath;
}

/**
 * Propagates referenced EPUB, cover, and Custom Voice audio blobs between the
 * local content-addressed store and the connected sync folder. Per-item blob
 * faults stay isolated as pending; only folder-level scan failures throw.
 */
export function createBookBlobPass(blobStore: BookBlobStore): SyncBlobPassHook {
  return async (context: SyncBlobPassContext): Promise<SyncBlobPassResult> => {
    const { transport, storage, folderPath, signal } = context;
    const records = storage.exportSyncRecords();
    const activeBooks = records.books.filter(isActiveRealBook);
    const activeVoices = records.voices.filter(isActiveVoice);
    const failedUploadKeys = new Set<string>();
    const hasFailedUpload = (book: SyncBookRecord): boolean => {
      if (failedUploadKeys.has(`epub:${book.epubSha256}`)) {
        return true;
      }
      if (book.coverSha256 === null || book.coverExt === null) {
        return false;
      }
      return failedUploadKeys.has(`cover:${book.coverSha256}.${book.coverExt}`);
    };
    const hasFailedVoiceUpload = (voice: SyncCustomVoiceRecord): boolean =>
      failedUploadKeys.has(`voice:${voice.audioSha256}`);
    const countPending = (): number =>
      activeBooks.reduce(
        (count, book) =>
          count + (bookHasPendingBlob(book, blobStore) || hasFailedUpload(book) ? 1 : 0),
        0,
      ) +
      activeVoices.reduce(
        (count, voice) =>
          count + (voiceHasPendingBlob(voice, blobStore) || hasFailedVoiceUpload(voice) ? 1 : 0),
        0,
      );
    if (activeBooks.length === 0 && activeVoices.length === 0) {
      return { pendingCount: 0 };
    }
    if (!transport.scanBlobs || !transport.putBlob || !transport.readBlob) {
      return { pendingCount: countPending() };
    }
    if (signal.aborted) {
      return { pendingCount: countPending() };
    }

    const remoteEpubs = new Set<string>();
    const remoteCovers = new Set<string>();
    const remoteVoices = new Set<string>();
    if (activeBooks.length > 0) {
      const epubScan = await transport.scanBlobs("epub");
      if (!epubScan.ok) {
        throwForScanFailure(epubScan.error);
      }
      for (const blob of epubScan.blobs) {
        if (blob.kind === "epub") {
          remoteEpubs.add(blob.sha256);
        }
      }
      const hasReferencedCover = activeBooks.some(
        (book) => book.coverSha256 !== null && book.coverExt !== null,
      );
      if (hasReferencedCover) {
        const coverScan = await transport.scanBlobs("cover");
        if (!coverScan.ok) {
          throwForScanFailure(coverScan.error);
        }
        for (const blob of coverScan.blobs) {
          if (blob.kind === "cover") {
            remoteCovers.add(`${blob.sha256}.${blob.ext}`);
          }
        }
      }
    }
    if (activeVoices.length > 0) {
      const voiceScan = await transport.scanBlobs("voice");
      if (!voiceScan.ok) {
        throwForScanFailure(voiceScan.error);
      }
      for (const blob of voiceScan.blobs) {
        if (blob.kind === "voice") {
          remoteVoices.add(blob.sha256);
        }
      }
    }
    if (signal.aborted) {
      return { pendingCount: countPending() };
    }

    let copiedLocal = false;
    const copyRemoteToLocal = async (
      kind: BlobKind,
      sha256: string,
      ext: string,
    ): Promise<void> => {
      try {
        if (kind === "cover" && !COVER_EXTENSION_SET.has(ext)) {
          return;
        }
        const result = await transport.readBlob?.(
          kind === "epub"
            ? { kind: "epub", sha256 }
            : kind === "voice"
              ? { kind: "voice", sha256 }
              : { kind: "cover", sha256, ext },
        );
        if (!result || signal.aborted || !result.ok) {
          return;
        }
        if (!isValidReadResult(result, kind, sha256, ext, folderPath)) {
          return;
        }
        if (sha256Hex(result.bytes) !== sha256) {
          return;
        }
        if (kind === "epub") {
          const stored = blobStore.putEpubBytes(result.bytes);
          if (stored.sha256 !== sha256) {
            return;
          }
        } else if (kind === "voice") {
          const stored = blobStore.putVoiceBytes(result.bytes);
          if (stored.sha256 !== sha256) {
            return;
          }
        } else {
          const stored = blobStore.putCover(result.bytes, ext);
          if (stored.sha256 !== sha256 || stored.ext !== ext) {
            return;
          }
        }
        copiedLocal = true;
      } catch {
        // Per-item failure stays pending and retries on a later sync trigger.
      }
    };

    for (const book of activeBooks) {
      if (signal.aborted) {
        break;
      }
      const epubKey = `epub:${book.epubSha256}`;
      try {
        const localExists = blobStore.hasEpub(book.epubSha256);
        if (localExists) {
          if (!remoteEpubs.has(book.epubSha256)) {
            const bytes = readLocalFile(blobStore.getEpubPath(book.epubSha256));
            const result = await transport.putBlob?.({
              kind: "epub",
              sha256: book.epubSha256,
              bytes,
            });
            if (!result?.ok) {
              failedUploadKeys.add(epubKey);
            }
          }
        } else if (remoteEpubs.has(book.epubSha256)) {
          await copyRemoteToLocal("epub", book.epubSha256, "epub");
        }
      } catch {
        failedUploadKeys.add(epubKey);
      }
      if (signal.aborted) {
        break;
      }
      if (book.coverSha256 !== null && book.coverExt !== null) {
        const coverKey = `${book.coverSha256}.${book.coverExt}`;
        const coverUploadKey = `cover:${coverKey}`;
        try {
          const localExists = blobStore.hasCover(book.coverSha256, book.coverExt);
          if (localExists) {
            if (!remoteCovers.has(coverKey)) {
              const bytes = readLocalFile(blobStore.getCoverPath(book.coverSha256, book.coverExt));
              const result = await transport.putBlob?.({
                kind: "cover",
                sha256: book.coverSha256,
                ext: book.coverExt,
                bytes,
              });
              if (!result?.ok) {
                failedUploadKeys.add(coverUploadKey);
              }
            }
          } else if (remoteCovers.has(coverKey)) {
            await copyRemoteToLocal("cover", book.coverSha256, book.coverExt);
          }
        } catch {
          failedUploadKeys.add(coverUploadKey);
        }
      }
    }

    for (const voice of activeVoices) {
      if (signal.aborted) {
        break;
      }
      const voiceKey = `voice:${voice.audioSha256}`;
      try {
        const localExists = blobStore.hasVoice(voice.audioSha256);
        if (localExists) {
          if (!remoteVoices.has(voice.audioSha256)) {
            const bytes = readLocalFile(blobStore.getVoicePath(voice.audioSha256));
            const result = await transport.putBlob?.({
              kind: "voice",
              sha256: voice.audioSha256,
              bytes,
            });
            if (!result?.ok) {
              failedUploadKeys.add(voiceKey);
            }
          }
        } else if (remoteVoices.has(voice.audioSha256)) {
          await copyRemoteToLocal("voice", voice.audioSha256, "wav");
        }
      } catch {
        failedUploadKeys.add(voiceKey);
      }
    }

    if (copiedLocal) {
      context.onLibraryChanged();
    }
    return { pendingCount: countPending() };
  };
}
