import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Book, SyncBookRecord, SyncRecords } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { createBookBlobPass } from "../src/main/core/book-blob-sync.js";
import type {
  BlobKind,
  BlobReadResult,
  BlobScanResult,
  BlobWriteResult,
  ConnectedFolderValidationResult,
  PutBlobRequest,
  ReadBlobRequest,
  RemoteBlobFile,
  SnapshotScanResult,
  SnapshotWriteResult,
  TransportOperationFailure,
} from "../src/main/core/connected-folder-transport.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";
import type { SyncBlobPassContext, SyncTransport } from "../src/main/core/sync-engine.js";
import type { SyncStoragePort } from "../src/main/core/sync-storage-port.js";
import { TEST_LIBRARY_SEED } from "./helpers/library-fixtures.js";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const makeBook = (
  id: string,
  epubSha256: string,
  cover: { sha256: string; ext: string } | null = null,
  overrides: Partial<SyncBookRecord> = {},
): SyncBookRecord => ({
  id,
  title: `Book ${id}`,
  author: "Clara Vance",
  category: "Essays",
  coverTone: "sage",
  epubSha256,
  coverSha256: cover?.sha256 ?? null,
  coverExt: cover?.ext ?? null,
  totalPages: 60,
  currentPage: 12,
  progressPercent: 20,
  currentChapterId: "chapter-1",
  currentCfi: "epubcfi(/6/4!/4/2/1:0)",
  chapters: [
    {
      id: "chapter-1",
      title: "I. Morning Light",
      order: 0,
      startPage: 1,
      endPage: 60,
      parentChapterId: null,
      pages: [
        {
          pageNumber: 1,
          cfi: "epubcfi(/6/2!/4/2/1:0)",
          paragraphs: ["Early light enters the room."],
        },
      ],
    },
  ],
  addedAt: "2026-11-16T08:00:00.000Z",
  lastOpenedAt: "2026-12-10T09:30:00.000Z",
  updatedAt: "2026-12-15T00:00:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
  ...overrides,
});

const emptyRecords = (): SyncRecords => ({
  books: [],
  collections: [],
  bookCollections: [],
  highlights: [],
  notes: [],
  bookmarks: [],
  highlightPalette: [],
  pronunciationEntries: [],
  narrationSettings: [],
  spokenPlaces: [],
  voices: [],
});

function createFakeStorage(books: SyncBookRecord[]) {
  const records: SyncRecords = { ...emptyRecords(), books };
  const mergeWrites: SyncRecords[] = [];
  const storage: SyncStoragePort = {
    deviceId: "device-local",
    exportSyncRecords: () => structuredClone(records),
    writeSyncMerge: (incoming) => {
      mergeWrites.push(incoming);
      throw new Error("Blob propagation must not write sync records.");
    },
  };
  return { storage, mergeWrites };
}

class FakeBlobTransport implements SyncTransport {
  readonly remoteEpubs = new Map<string, Uint8Array>();
  readonly remoteCovers = new Map<string, { ext: string; bytes: Uint8Array }>();
  readonly putCalls: PutBlobRequest[] = [];
  readonly readCalls: ReadBlobRequest[] = [];
  readonly scanCalls: BlobKind[] = [];
  scanFailure: TransportOperationFailure | null = null;
  readonly putFailures = new Map<string, TransportOperationFailure>();
  readOverride: ((request: ReadBlobRequest) => BlobReadResult | Promise<BlobReadResult>) | null =
    null;
  putOverride: ((request: PutBlobRequest) => BlobWriteResult | Promise<BlobWriteResult>) | null =
    null;

  private blobsFor(kind: BlobKind): RemoteBlobFile[] {
    if (kind === "epub") {
      return [...this.remoteEpubs.keys()].sort().map((digest) => ({
        kind,
        sha256: digest,
        ext: "epub",
        filename: `${digest}.epub`,
        path: `/sync/Tranquility/blobs/epubs/${digest}.epub`,
      }));
    }
    return [...this.remoteCovers.entries()]
      .map(([digest, value]) => ({ digest, ...value }))
      .sort((a, b) => a.digest.localeCompare(b.digest))
      .map(({ digest, ext }) => ({
        kind,
        sha256: digest,
        ext,
        filename: `${digest}.${ext}`,
        path: `/sync/Tranquility/blobs/covers/${digest}.${ext}`,
      }));
  }

  async validateFolder(): Promise<ConnectedFolderValidationResult> {
    throw new Error("Not used by blob propagation.");
  }

  async scanSnapshots(): Promise<SnapshotScanResult> {
    throw new Error("Not used by blob propagation.");
  }

  async readSnapshot(): Promise<never> {
    throw new Error("Not used by blob propagation.");
  }

  async writeSnapshot(): Promise<SnapshotWriteResult> {
    throw new Error("Not used by blob propagation.");
  }

  async scanBlobs(kind: BlobKind): Promise<BlobScanResult> {
    this.scanCalls.push(kind);
    if (this.scanFailure) {
      return this.scanFailure;
    }
    return { ok: true, kind, blobs: this.blobsFor(kind), ignored: [] };
  }

  async putBlob(request: PutBlobRequest): Promise<BlobWriteResult> {
    this.putCalls.push(request);
    const failure = this.putFailures.get(request.sha256);
    if (failure) {
      return failure;
    }
    if (this.putOverride) {
      return this.putOverride(request);
    }
    const ext = request.kind === "epub" ? "epub" : request.ext.toLowerCase();
    const actualHash = sha256(request.bytes);
    if (actualHash !== request.sha256) {
      return { ok: false, error: { kind: "corrupt", code: "EHASHMISMATCH" } };
    }
    const filename = `${request.sha256}.${ext}`;
    const path = `/sync/Tranquility/blobs/${request.kind === "epub" ? "epubs" : "covers"}/${filename}`;
    const exists =
      request.kind === "epub"
        ? this.remoteEpubs.has(request.sha256)
        : this.remoteCovers.has(request.sha256);
    if (exists) {
      return {
        ok: true,
        status: "skipped",
        reason: "already-exists",
        durableLocally: true,
        cloudUploadConfirmed: false,
        kind: request.kind,
        sha256: request.sha256,
        ext,
        filename,
        path,
      };
    }
    if (request.kind === "epub") {
      this.remoteEpubs.set(request.sha256, new Uint8Array(request.bytes));
    } else {
      this.remoteCovers.set(request.sha256, { ext, bytes: new Uint8Array(request.bytes) });
    }
    return {
      ok: true,
      status: "written",
      durableLocally: true,
      cloudUploadConfirmed: false,
      kind: request.kind,
      sha256: request.sha256,
      ext,
      filename,
      path,
    };
  }

  async readBlob(request: ReadBlobRequest): Promise<BlobReadResult> {
    this.readCalls.push(request);
    if (this.readOverride) {
      return this.readOverride(request);
    }
    const ext = request.kind === "epub" ? "epub" : request.ext;
    const filename = `${request.sha256}.${ext}`;
    const directory = request.kind === "epub" ? "epubs" : "covers";
    if (request.kind === "epub") {
      const bytes = this.remoteEpubs.get(request.sha256);
      if (!bytes) {
        return { ok: false, error: { kind: "pending", code: "ENOENT" } };
      }
      if (sha256(bytes) !== request.sha256) {
        return { ok: false, error: { kind: "corrupt", code: "EHASHMISMATCH" } };
      }
      return {
        ok: true,
        kind: "epub",
        sha256: request.sha256,
        ext: "epub",
        filename,
        path: `/sync/Tranquility/blobs/${directory}/${filename}`,
        bytes: new Uint8Array(bytes),
      };
    }
    const stored = this.remoteCovers.get(request.sha256);
    if (!stored) {
      return { ok: false, error: { kind: "pending", code: "ENOENT" } };
    }
    if (stored.ext !== request.ext) {
      return { ok: false, error: { kind: "pending", code: "ENOENT" } };
    }
    if (sha256(stored.bytes) !== request.sha256) {
      return { ok: false, error: { kind: "corrupt", code: "EHASHMISMATCH" } };
    }
    return {
      ok: true,
      kind: "cover",
      sha256: request.sha256,
      ext: request.ext,
      filename,
      path: `/sync/Tranquility/blobs/${directory}/${filename}`,
      bytes: new Uint8Array(stored.bytes),
    };
  }
}

describe("Book blob propagation", () => {
  const tempDirs: string[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-blob-sync-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const writeLocalEpub = (blobStore: BookBlobStore, bytes: Buffer): string => {
    const filePath = join(createTempDir(), "source.epub");
    writeFileSync(filePath, bytes);
    return blobStore.putEpubFromFile(filePath).sha256;
  };

  const createPassContext = (
    blobStore: BookBlobStore,
    storage: SyncStoragePort,
    transport: FakeBlobTransport,
  ): { context: SyncBlobPassContext; onLibraryChanged: ReturnType<typeof vi.fn> } => {
    const onLibraryChanged = vi.fn();
    return {
      onLibraryChanged,
      context: {
        transport,
        storage,
        folderPath: "/sync",
        signal: new AbortController().signal,
        onLibraryChanged,
      },
    };
  };

  it("copies only referenced blobs of active real books into the shared folder and counts pending active books once", async () => {
    const blobStore = new BookBlobStore(createTempDir());
    const activeEpub = Buffer.from("active-epub-bytes");
    const activeCover = Buffer.from("active-cover-bytes");
    const secondEpub = Buffer.from("second-epub-bytes");
    const tombstoneEpub = Buffer.from("tombstone-epub-bytes");
    const tombstoneCover = Buffer.from("tombstone-cover-bytes");
    const activeEpubSha = writeLocalEpub(blobStore, activeEpub);
    const activeCoverBlob = blobStore.putCover(activeCover, "png");
    const secondEpubSha = writeLocalEpub(blobStore, secondEpub);
    const tombstoneEpubSha = writeLocalEpub(blobStore, tombstoneEpub);
    const tombstoneCoverBlob = blobStore.putCover(tombstoneCover, "jpg");

    const books = [
      makeBook("book-active", activeEpubSha, {
        sha256: activeCoverBlob.sha256,
        ext: activeCoverBlob.ext,
      }),
      makeBook("book-second", secondEpubSha),
      makeBook(
        "book-tombstone",
        tombstoneEpubSha,
        { sha256: tombstoneCoverBlob.sha256, ext: tombstoneCoverBlob.ext },
        { deletedAt: "2026-12-18T00:00:00.000Z" },
      ),
      makeBook("book-pending", "b".repeat(64), { sha256: "c".repeat(64), ext: "png" }),
    ];
    const { storage, mergeWrites } = createFakeStorage(books);
    const transport = new FakeBlobTransport();
    const { context, onLibraryChanged } = createPassContext(blobStore, storage, transport);

    const result = await createBookBlobPass(blobStore)(context);

    expect(result).toEqual({ pendingCount: 1 });
    expect(transport.scanCalls).toEqual(["epub", "cover"]);
    expect(
      transport.putCalls.map((request) => ({
        kind: request.kind,
        sha256: request.sha256,
        ext: request.kind === "cover" ? request.ext : "epub",
        bytes: Buffer.from(request.bytes),
      })),
    ).toEqual([
      { kind: "epub", sha256: activeEpubSha, ext: "epub", bytes: activeEpub },
      { kind: "cover", sha256: activeCoverBlob.sha256, ext: "png", bytes: activeCover },
      { kind: "epub", sha256: secondEpubSha, ext: "epub", bytes: secondEpub },
    ]);
    expect(transport.remoteEpubs.has(tombstoneEpubSha)).toBe(false);
    expect(transport.remoteCovers.has(tombstoneCoverBlob.sha256)).toBe(false);
    expect(transport.remoteEpubs.get(activeEpubSha)).toEqual(new Uint8Array(activeEpub));
    expect(transport.remoteCovers.get(activeCoverBlob.sha256)).toEqual({
      ext: "png",
      bytes: new Uint8Array(activeCover),
    });
    expect(mergeWrites).toEqual([]);
    expect(onLibraryChanged).not.toHaveBeenCalled();
  });

  it("skips existing shared destinations even as dataless placeholders and never overwrites or deletes shared or local blobs", async () => {
    const blobStore = new BookBlobStore(createTempDir());
    const activeEpub = Buffer.from("active-epub-update");
    const activeCover = Buffer.from("active-cover-update");
    const activeEpubSha = writeLocalEpub(blobStore, activeEpub);
    const activeCoverBlob = blobStore.putCover(activeCover, "png");
    const tombstoneEpub = Buffer.from("tombstone-epub-existing");
    const tombstoneEpubSha = writeLocalEpub(blobStore, tombstoneEpub);
    const activeBook = makeBook("book-active", activeEpubSha, {
      sha256: activeCoverBlob.sha256,
      ext: activeCoverBlob.ext,
    });
    const tombstoneBook = makeBook("book-tombstone", tombstoneEpubSha, null, {
      deletedAt: "2026-12-18T00:00:00.000Z",
    });
    const { storage } = createFakeStorage([activeBook, tombstoneBook]);
    const transport = new FakeBlobTransport();
    const placeholderEpub = new Uint8Array([9, 9, 9]);
    const placeholderCover = new Uint8Array([8, 8]);
    const remoteTombstone = new Uint8Array([7]);
    transport.remoteEpubs.set(activeEpubSha, placeholderEpub);
    transport.remoteCovers.set(activeCoverBlob.sha256, {
      ext: activeCoverBlob.ext,
      bytes: placeholderCover,
    });
    transport.remoteEpubs.set(tombstoneEpubSha, remoteTombstone);
    const { context } = createPassContext(blobStore, storage, transport);

    const result = await createBookBlobPass(blobStore)(context);

    expect(result).toEqual({ pendingCount: 0 });
    expect(transport.putCalls).toEqual([]);
    expect(transport.remoteEpubs.get(activeEpubSha)).toBe(placeholderEpub);
    expect(transport.remoteCovers.get(activeCoverBlob.sha256)?.bytes).toBe(placeholderCover);
    expect(transport.remoteEpubs.get(tombstoneEpubSha)).toBe(remoteTombstone);
    expect(blobStore.hasEpub(activeEpubSha)).toBe(true);
    expect(blobStore.hasCover(activeCoverBlob.sha256, activeCoverBlob.ext)).toBe(true);
    expect(blobStore.hasEpub(tombstoneEpubSha)).toBe(true);
  });

  it("copies verified remote blobs into the local content-addressed store and broadcasts LIBRARY_CHANGED on success", async () => {
    const blobStore = new BookBlobStore(createTempDir());
    const remoteEpub = Buffer.from("remote-epub-bytes");
    const remoteCover = Buffer.from("remote-cover-bytes");
    const remoteEpubSha = sha256(remoteEpub);
    const remoteCoverSha = sha256(remoteCover);
    const missingEpubSha = "d".repeat(64);
    const missingCoverSha = "e".repeat(64);
    const books = [
      makeBook("book-remote", remoteEpubSha, { sha256: remoteCoverSha, ext: "webp" }),
      makeBook("book-missing", missingEpubSha, { sha256: missingCoverSha, ext: "png" }),
    ];
    const { storage, mergeWrites } = createFakeStorage(books);
    const transport = new FakeBlobTransport();
    transport.remoteEpubs.set(remoteEpubSha, new Uint8Array(remoteEpub));
    transport.remoteCovers.set(remoteCoverSha, {
      ext: "webp",
      bytes: new Uint8Array(remoteCover),
    });
    const { context, onLibraryChanged } = createPassContext(blobStore, storage, transport);

    const result = await createBookBlobPass(blobStore)(context);

    expect(result).toEqual({ pendingCount: 1 });
    expect(transport.readCalls).toEqual([
      { kind: "epub", sha256: remoteEpubSha },
      { kind: "cover", sha256: remoteCoverSha, ext: "webp" },
    ]);
    expect(readFileSync(blobStore.getEpubPath(remoteEpubSha))).toEqual(remoteEpub);
    expect(readFileSync(blobStore.getCoverPath(remoteCoverSha, "webp"))).toEqual(remoteCover);
    expect(existsSync(blobStore.getEpubPath(missingEpubSha))).toBe(false);
    expect(existsSync(blobStore.getCoverPath(missingCoverSha, "png"))).toBe(false);
    expect(mergeWrites).toEqual([]);
    expect(onLibraryChanged).toHaveBeenCalledTimes(1);
    expect(readdirSync(blobStore.epubsDir).sort()).toEqual([`${remoteEpubSha}.epub`]);
    expect(readdirSync(blobStore.coversDir)).toEqual([`${remoteCoverSha}.webp`]);

    onLibraryChanged.mockClear();
    transport.readCalls.length = 0;
    const secondResult = await createBookBlobPass(blobStore)(context);
    expect(secondResult).toEqual({ pendingCount: 1 });
    expect(transport.readCalls).toEqual([]);
    expect(onLibraryChanged).not.toHaveBeenCalled();
  });

  it("isolates missing, corrupt, hash-mismatched, truncated, timed-out, unreadable, and invalid-cover remote blobs per item and retries later", async () => {
    const blobStore = new BookBlobStore(createTempDir());
    const goodEpub = Buffer.from("good-remote-epub");
    const goodSha = sha256(goodEpub);
    const missingEpub = Buffer.from("missing-epub-retry");
    const missingSha = sha256(missingEpub);
    const corruptEpub = Buffer.from("corrupt-epub-retry");
    const corruptSha = sha256(corruptEpub);
    const hashMismatchSha = sha256(Buffer.from("hash-mismatch-expected"));
    const truncatedSha = sha256(Buffer.from("truncated-expected"));
    const timeoutSha = "1".repeat(64);
    const unreadableSha = "2".repeat(64);
    const coverExtBytes = Buffer.from("cover-ext-bytes");
    const coverExtSha = sha256(coverExtBytes);
    const coverPathBytes = Buffer.from("cover-path-bytes");
    const coverPathSha = sha256(coverPathBytes);
    const coverExtEpubSha = writeLocalEpub(blobStore, Buffer.from("cover-ext-local-epub"));
    const coverPathEpubSha = writeLocalEpub(blobStore, Buffer.from("cover-path-local-epub"));
    const books = [
      makeBook("book-good", goodSha),
      makeBook("book-missing", missingSha),
      makeBook("book-corrupt", corruptSha),
      makeBook("book-hash-mismatch", hashMismatchSha),
      makeBook("book-truncated", truncatedSha),
      makeBook("book-timeout", timeoutSha),
      makeBook("book-unreadable", unreadableSha),
      makeBook("book-cover-ext", coverExtEpubSha, { sha256: coverExtSha, ext: "png" }),
      makeBook("book-cover-path", coverPathEpubSha, { sha256: coverPathSha, ext: "png" }),
    ];
    const { storage, mergeWrites } = createFakeStorage(books);
    const transport = new FakeBlobTransport();
    transport.remoteEpubs.set(goodSha, new Uint8Array(goodEpub));
    transport.remoteEpubs.set(corruptSha, new Uint8Array([1, 2, 3]));
    transport.remoteEpubs.set(hashMismatchSha, new Uint8Array([4, 5]));
    transport.remoteEpubs.set(truncatedSha, new Uint8Array([6]));
    transport.remoteEpubs.set(timeoutSha, new Uint8Array([7]));
    transport.remoteEpubs.set(unreadableSha, new Uint8Array([8]));
    transport.remoteCovers.set(coverExtSha, { ext: "png", bytes: new Uint8Array([9]) });
    transport.remoteCovers.set(coverPathSha, { ext: "png", bytes: new Uint8Array([10]) });
    const readSuccess = (
      kind: BlobKind,
      sha: string,
      ext: string,
      bytes: Uint8Array,
      overrides: { ext?: string; filename?: string; path?: string } = {},
    ): BlobReadResult => {
      const resultExt = overrides.ext ?? ext;
      const filename =
        overrides.filename ?? (kind === "epub" ? `${sha}.epub` : `${sha}.${resultExt}`);
      return {
        ok: true,
        kind,
        sha256: sha,
        ext: resultExt,
        filename,
        path:
          overrides.path ??
          `/sync/Tranquility/blobs/${kind === "epub" ? "epubs" : "covers"}/${filename}`,
        bytes,
      };
    };
    transport.readOverride = (request) => {
      if (request.kind === "epub") {
        switch (request.sha256) {
          case goodSha:
            return readSuccess("epub", goodSha, "epub", new Uint8Array(goodEpub));
          case corruptSha:
            return { ok: false, error: { kind: "corrupt", code: "EHASHMISMATCH" } };
          case hashMismatchSha:
            return readSuccess("epub", hashMismatchSha, "epub", new Uint8Array([99, 98]));
          case truncatedSha:
            return readSuccess(
              "epub",
              truncatedSha,
              "epub",
              new Uint8Array(Buffer.from("truncated-expected").subarray(0, 4)),
            );
          case timeoutSha:
            return { ok: false, error: { kind: "timeout", code: "ETIMEDOUT" } };
          case unreadableSha:
            return { ok: false, error: { kind: "unavailable", code: "EIO" } };
          default:
            return { ok: false, error: { kind: "pending", code: "ENOENT" } };
        }
      }
      if (request.sha256 === coverExtSha) {
        return readSuccess("cover", coverExtSha, "png", new Uint8Array(coverExtBytes), {
          ext: "jpg",
        });
      }
      if (request.sha256 === coverPathSha) {
        return readSuccess("cover", coverPathSha, "png", new Uint8Array(coverPathBytes), {
          path: `/sync/evil/${coverPathSha}.png`,
        });
      }
      return { ok: false, error: { kind: "pending", code: "ENOENT" } };
    };
    const { context, onLibraryChanged } = createPassContext(blobStore, storage, transport);

    const firstResult = await createBookBlobPass(blobStore)(context);

    expect(firstResult).toEqual({ pendingCount: 8 });
    expect(readFileSync(blobStore.getEpubPath(goodSha))).toEqual(goodEpub);
    for (const failedSha of [
      missingSha,
      corruptSha,
      hashMismatchSha,
      truncatedSha,
      timeoutSha,
      unreadableSha,
    ]) {
      expect(existsSync(blobStore.getEpubPath(failedSha))).toBe(false);
    }
    expect(existsSync(blobStore.getCoverPath(coverExtSha, "png"))).toBe(false);
    expect(existsSync(blobStore.getCoverPath(coverPathSha, "png"))).toBe(false);
    expect(readdirSync(blobStore.coversDir)).toEqual([]);
    expect(readdirSync(blobStore.epubsDir).filter((name) => name.includes(".tmp"))).toEqual([]);
    expect(mergeWrites).toEqual([]);
    expect(onLibraryChanged).toHaveBeenCalledTimes(1);

    transport.readOverride = null;
    transport.remoteEpubs.set(missingSha, new Uint8Array(missingEpub));
    transport.remoteEpubs.set(corruptSha, new Uint8Array(corruptEpub));
    onLibraryChanged.mockClear();
    const retryResult = await createBookBlobPass(blobStore)(context);

    expect(retryResult).toEqual({ pendingCount: 6 });
    expect(readFileSync(blobStore.getEpubPath(missingSha))).toEqual(missingEpub);
    expect(readFileSync(blobStore.getEpubPath(corruptSha))).toEqual(corruptEpub);
    expect(onLibraryChanged).toHaveBeenCalledTimes(1);
    expect(mergeWrites).toEqual([]);
  });

  it("isolates local-to-shared upload failures per item and retries on a later trigger", async () => {
    const blobStore = new BookBlobStore(createTempDir());
    const firstEpub = Buffer.from("first-local-epub");
    const secondEpub = Buffer.from("second-local-epub");
    const firstSha = writeLocalEpub(blobStore, firstEpub);
    const secondSha = writeLocalEpub(blobStore, secondEpub);
    const { storage } = createFakeStorage([
      makeBook("book-first", firstSha),
      makeBook("book-second", secondSha),
    ]);
    const transport = new FakeBlobTransport();
    transport.putFailures.set(firstSha, {
      ok: false,
      error: { kind: "timeout", code: "ETIMEDOUT" },
    });
    const { context, onLibraryChanged } = createPassContext(blobStore, storage, transport);

    const firstResult = await createBookBlobPass(blobStore)(context);

    expect(firstResult).toEqual({ pendingCount: 1 });
    expect(transport.remoteEpubs.has(firstSha)).toBe(false);
    expect(transport.remoteEpubs.get(secondSha)).toEqual(new Uint8Array(secondEpub));
    expect(blobStore.hasEpub(firstSha)).toBe(true);
    expect(onLibraryChanged).not.toHaveBeenCalled();

    transport.putFailures.delete(firstSha);
    const retryResult = await createBookBlobPass(blobStore)(context);
    expect(retryResult).toEqual({ pendingCount: 0 });
    expect(transport.remoteEpubs.get(firstSha)).toEqual(new Uint8Array(firstEpub));
  });

  it("throws a provider error for folder-level blob scan failures without touching blobs or records", async () => {
    const blobStore = new BookBlobStore(createTempDir());
    const epubBytes = Buffer.from("local-epub-for-scan-failure");
    const sha = writeLocalEpub(blobStore, epubBytes);
    const { storage, mergeWrites } = createFakeStorage([makeBook("book-local", sha)]);
    const transport = new FakeBlobTransport();
    transport.scanFailure = { ok: false, error: { kind: "permission", code: "EACCES" } };
    const { context, onLibraryChanged } = createPassContext(blobStore, storage, transport);

    await expect(createBookBlobPass(blobStore)(context)).rejects.toMatchObject({
      name: "ProviderFsError",
      code: "EACCES",
    });
    expect(transport.putCalls).toEqual([]);
    expect(transport.readCalls).toEqual([]);
    expect(blobStore.hasEpub(sha)).toBe(true);
    expect(mergeWrites).toEqual([]);
    expect(onLibraryChanged).not.toHaveBeenCalled();
  });

  it("clears derived pending state in Library read models after copying missing remote blobs", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const remoteEpub = Buffer.from("repo-remote-epub");
    const remoteCover = Buffer.from("repo-remote-cover");
    const epubSha = sha256(remoteEpub);
    const coverSha = sha256(remoteCover);
    const baseBook = TEST_LIBRARY_SEED.books?.[0];
    if (!baseBook) {
      throw new Error("Expected fixture book");
    }
    const book: Book = {
      ...structuredClone(baseBook),
      id: "book-pending-integration",
      epubSha256: epubSha,
      coverSha256: coverSha,
      coverExt: "png",
      collectionIds: [],
      pendingBlobs: [],
    };
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: { ...TEST_LIBRARY_SEED, books: [book] },
    });
    try {
      expect((await repo.listBooks())[0]?.pendingBlobs).toEqual(["epub", "cover"]);
      const transport = new FakeBlobTransport();
      transport.remoteEpubs.set(epubSha, new Uint8Array(remoteEpub));
      transport.remoteCovers.set(coverSha, { ext: "png", bytes: new Uint8Array(remoteCover) });
      const { context, onLibraryChanged } = createPassContext(blobStore, repo, transport);

      const result = await createBookBlobPass(blobStore)(context);

      expect(result).toEqual({ pendingCount: 0 });
      expect(onLibraryChanged).toHaveBeenCalledTimes(1);
      expect((await repo.getBook(book.id))?.pendingBlobs).toEqual([]);
      expect((await repo.listBooks())[0]?.pendingBlobs).toEqual([]);
      expect(readFileSync(blobStore.getEpubPath(epubSha))).toEqual(remoteEpub);
      expect(readFileSync(blobStore.getCoverPath(coverSha, "png"))).toEqual(remoteCover);
    } finally {
      repo.close();
    }
  });
  it("short-circuits empty, missing-transport, aborted, and failing local-store states", async () => {
    const blobStore = new BookBlobStore(createTempDir());
    const emptyStorage = createFakeStorage([]).storage;
    const transport = new FakeBlobTransport();
    const empty = createPassContext(blobStore, emptyStorage, transport);
    await expect(createBookBlobPass(blobStore)(empty.context)).resolves.toEqual({
      pendingCount: 0,
    });
    expect(transport.scanCalls).toEqual([]);

    const activeBook = makeBook("book-half", "a".repeat(64), {
      sha256: "b".repeat(64),
      ext: "png",
    });
    const { storage } = createFakeStorage([activeBook]);
    const incompleteTransport = {
      ...transport,
      scanBlobs: undefined,
    } as unknown as FakeBlobTransport;
    const incomplete = createPassContext(blobStore, storage, incompleteTransport);
    await expect(createBookBlobPass(blobStore)(incomplete.context)).resolves.toEqual({
      pendingCount: 1,
    });

    const controller = new AbortController();
    controller.abort();
    const preAborted = createPassContext(blobStore, storage, transport);
    const preAbortedResult = await createBookBlobPass(blobStore)({
      ...preAborted.context,
      signal: controller.signal,
    });
    expect(preAbortedResult).toEqual({ pendingCount: 1 });
    expect(transport.scanCalls).toEqual([]);

    const abortingTransport = new FakeBlobTransport();
    const abortController = new AbortController();
    const originalScan = abortingTransport.scanBlobs.bind(abortingTransport);
    abortingTransport.scanBlobs = async (kind) => {
      const result = await originalScan(kind);
      if (kind === "epub") {
        abortController.abort();
      }
      return result;
    };
    const noCoverStorage = createFakeStorage([makeBook("book-no-cover", "a".repeat(64))]).storage;
    const afterScan = createPassContext(blobStore, noCoverStorage, abortingTransport);
    const afterScanResult = await createBookBlobPass(blobStore)({
      ...afterScan.context,
      signal: abortController.signal,
    });
    expect(afterScanResult).toEqual({ pendingCount: 1 });
    expect(abortingTransport.scanCalls).toEqual(["epub"]);

    const throwingStore = {
      hasEpub: () => {
        throw new Error("epub probe failed");
      },
      hasCover: () => {
        throw new Error("cover probe failed");
      },
    } as unknown as BookBlobStore;
    const throwingTransport = new FakeBlobTransport();
    const noScanTransport = {
      ...throwingTransport,
      scanBlobs: undefined,
    } as unknown as FakeBlobTransport;
    const throwingContext = createPassContext(blobStore, storage, noScanTransport);
    const throwingResult = await createBookBlobPass(throwingStore)(throwingContext.context);
    expect(throwingResult).toEqual({ pendingCount: 1 });

    const failingCoverStore = {
      hasEpub: () => true,
      hasCover: () => {
        throw new Error("cover probe failed");
      },
    } as unknown as BookBlobStore;
    const failingCoverContext = createPassContext(blobStore, storage, noScanTransport);
    await expect(
      createBookBlobPass(failingCoverStore)(failingCoverContext.context),
    ).resolves.toEqual({ pendingCount: 1 });

    const coverMissingExt = makeBook(
      "book-cover-ext",
      "a".repeat(64),
      {
        sha256: "b".repeat(64),
        ext: "png",
      },
      { coverExt: null },
    );
    const coverMissingStorage = createFakeStorage([coverMissingExt]).storage;
    const existingEpubStore = {
      hasEpub: () => true,
      hasCover: () => false,
    } as unknown as BookBlobStore;
    const noCoverExtResult = await createBookBlobPass(existingEpubStore)(
      createPassContext(blobStore, coverMissingStorage, noScanTransport).context,
    );
    expect(noCoverExtResult).toEqual({ pendingCount: 1 });
  });
});
