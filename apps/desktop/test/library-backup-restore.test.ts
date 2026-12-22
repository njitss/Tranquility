import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AppSettings,
  Book,
  PartialAppSettings,
  SyncBookRecord,
  SyncCollectionRecord,
  SyncRecords,
  SyncStateSnapshot,
} from "@tranquility/shared";
import {
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
  PartialAppSettingsSchema,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { exportLibraryBackup } from "../src/main/core/library-backup-archive.js";
import {
  LibraryBackupRestoreService,
  type LibraryBackupRestoreServiceOptions,
} from "../src/main/core/library-backup-restore.js";
import type { LibraryBackupRestoreStoragePort } from "../src/main/core/library-backup-storage-port.js";
import type {
  LibraryRestoreSyncHold,
  LibraryRestoreSyncPort,
} from "../src/main/core/library-restore-sync-port.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";
import {
  SyncEngine,
  type SyncTransport,
  type SyncTransportContext,
  type SyncTransportFactory,
} from "../src/main/core/sync-engine.js";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const EPUB_BYTES = Buffer.from("restore-fixture-epub-bytes");
const COVER_BYTES = Buffer.from("restore-fixture-cover-bytes");
const EPUB_SHA = sha256(EPUB_BYTES);
const COVER_SHA = sha256(COVER_BYTES);

const makeBook = (overrides: Partial<SyncBookRecord> = {}): SyncBookRecord => ({
  id: "book-archive",
  title: "Archive Book",
  author: "Clara Vance",
  category: "Essays",
  coverTone: "sage",
  epubSha256: EPUB_SHA,
  coverSha256: COVER_SHA,
  coverExt: "png",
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
  updatedAt: "2026-12-10T09:30:00.000Z",
  deletedAt: null,
  deviceId: "archive-device",
  ...overrides,
});

const makeCollection = (overrides: Partial<SyncCollectionRecord> = {}): SyncCollectionRecord => ({
  id: "col-archive",
  name: "Archive Collection",
  parentId: null,
  createdAt: "2026-11-15T10:00:00.000Z",
  updatedAt: "2026-11-15T10:00:00.000Z",
  deletedAt: null,
  deviceId: "archive-device",
  ...overrides,
});

const makeRecords = (overrides: Partial<SyncRecords> = {}): SyncRecords => ({
  books: [makeBook()],
  collections: [makeCollection()],
  bookCollections: [
    {
      id: "book-archive::col-archive",
      bookId: "book-archive",
      collectionId: "col-archive",
      createdAt: "2026-11-15T10:00:00.000Z",
      updatedAt: "2026-11-15T10:00:00.000Z",
      deletedAt: null,
      deviceId: "archive-device",
    },
  ],
  highlights: [
    {
      id: "hl-archive",
      bookId: "book-archive",
      color: "botanical-sage",
      anchor: {
        cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
        chapterId: "chapter-1",
        pageNumber: 1,
        quote: "Early light",
      },
      createdAt: "2026-12-09T19:10:00.000Z",
      updatedAt: "2026-12-09T19:10:00.000Z",
      deletedAt: null,
      deviceId: "archive-device",
    },
  ],
  notes: [],
  bookmarks: [],
  highlightPalette: [],
  pronunciationEntries: [],
  narrationSettings: [],
  spokenPlaces: [],
  voices: [],
  ...overrides,
});

const fakeStorage = (): LibraryBackupRestoreStoragePort => ({
  readLibraryBackupSource: () => ({ records: makeRecords(), blobs: [] }),
  stageLibraryRestoreBlob: vi.fn(),
  restoreLibraryBackup: vi.fn(),
});

const fakeSync = () => {
  const hold: LibraryRestoreSyncHold = {
    complete: vi.fn(async () => {}),
    cancel: vi.fn(async () => {}),
  };
  const port: LibraryRestoreSyncPort = {
    beginRestoreHold: vi.fn(async () => hold),
  };
  return { port, hold };
};

const seedBookFromSyncRecord = (record: SyncBookRecord): Book => ({
  id: record.id,
  title: record.title,
  author: record.author,
  category: record.category,
  coverTone: record.coverTone,
  epubSha256: record.epubSha256,
  coverSha256: record.coverSha256,
  coverExt: record.coverExt,
  collectionIds: [],
  totalPages: record.totalPages,
  currentPage: record.currentPage,
  progressPercent: record.progressPercent,
  currentChapterId: record.currentChapterId,
  currentCfi: record.currentCfi,
  ...(record.resumeQuote ? { resumeQuote: record.resumeQuote } : {}),
  pendingBlobs: [],
  annotationCount: 0,
  chapters: record.chapters,
  addedAt: record.addedAt,
  lastOpenedAt: record.lastOpenedAt,
});

const repositories: SqliteLibraryRepository[] = [];
const engines: SyncEngine[] = [];

function createRestoreSettingsStore(initial: AppSettings["storage"][]) {
  let settings = AppSettingsSchema.parse({
    ...DEFAULT_APP_SETTINGS,
    storage: { ...DEFAULT_APP_SETTINGS.storage, ...initial[0] },
  });
  const store = {
    get: () => structuredClone(settings),
    update: (patch: PartialAppSettings) => {
      const parsed = PartialAppSettingsSchema.parse(patch);
      settings = AppSettingsSchema.parse({
        ...settings,
        storage: { ...settings.storage, ...(parsed.storage ?? {}) },
      });
      return structuredClone(settings);
    },
  };
  return { store, get: () => structuredClone(settings) };
}

function createSyncWorld() {
  const folderPath = "/Users/tester/restore-drive";
  const world = {
    validateCalls: 0,
    failValidation: false,
    factory: ((_folderPath: string, context: SyncTransportContext) => {
      const transport: SyncTransport = {
        async validateFolder() {
          world.validateCalls += 1;
          if (world.failValidation) {
            return { ok: false, reason: "unavailable" };
          }
          return {
            ok: true,
            canonicalPath: folderPath,
            tranquilityPath: `${folderPath}/Tranquility`,
            devicesPath: `${folderPath}/Tranquility/devices`,
            blobsPath: `${folderPath}/Tranquility/blobs`,
            epubsPath: `${folderPath}/Tranquility/blobs/epubs`,
            coversPath: `${folderPath}/Tranquility/blobs/covers`,
          };
        },
        async scanSnapshots() {
          return { ok: true, snapshots: [], ignored: [] };
        },
        async readSnapshot() {
          return { ok: false, error: { kind: "pending", code: "ENOENT" } };
        },
        async writeSnapshot(deviceId: string) {
          return {
            ok: true,
            status: "written",
            durableLocally: true,
            cloudUploadConfirmed: false,
            path: `${folderPath}/Tranquility/devices/${deviceId}.json`,
            filename: `${deviceId}.json`,
          };
        },
        dispose() {
          void context;
        },
      };
      return transport;
    }) as SyncTransportFactory,
  };
  return { folderPath, world, factory: world.factory };
}

function waitForSyncState(
  engine: SyncEngine,
  predicate: (state: SyncStateSnapshot) => boolean,
): Promise<SyncStateSnapshot> {
  if (predicate(engine.getSyncState())) {
    return Promise.resolve(engine.getSyncState());
  }
  return new Promise((resolve) => {
    const unsubscribe = engine.onSyncStateChanged((state) => {
      if (predicate(state)) {
        unsubscribe();
        resolve(state);
      }
    });
  });
}

describe("Library backup restore service", () => {
  const tempDirs: string[] = [];

  const createTempDir = (prefix = "tranquility-restore-"): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(async () => {
    while (engines.length > 0) {
      await engines.pop()?.dispose();
    }
    while (repositories.length > 0) {
      repositories.pop()?.close();
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const createArchive = async (
    root: string,
    options: { records?: SyncRecords; includeBlobs?: boolean } = {},
  ): Promise<string> => {
    const exportDir = join(root, "archives");
    const records = options.records ?? makeRecords();
    const blobDir = join(root, "source-blobs");
    mkdirSync(exportDir, { recursive: true });
    mkdirSync(blobDir, { recursive: true });
    const epubPath = join(blobDir, `${EPUB_SHA}.epub`);
    const coverPath = join(blobDir, `${COVER_SHA}.png`);
    if (options.includeBlobs !== false) {
      writeFileSync(epubPath, EPUB_BYTES);
      writeFileSync(coverPath, COVER_BYTES);
    }
    const archivePath = join(exportDir, "backup.zip");
    const result = await exportLibraryBackup({
      source: {
        readLibraryBackupSource: () => ({
          records,
          blobs:
            options.includeBlobs === false
              ? []
              : [
                  { kind: "epub", sha256: EPUB_SHA, path: epubPath },
                  { kind: "cover", sha256: COVER_SHA, ext: "png", path: coverPath },
                ],
        }),
      },
      pickSavePath: async () => archivePath,
      documentsDir: join(root, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
    });
    expect(result).toEqual({ status: "exported" });
    return archivePath;
  };

  const createService = (
    options: Partial<LibraryBackupRestoreServiceOptions> & {
      pickArchivePath: LibraryBackupRestoreServiceOptions["pickArchivePath"];
    },
  ) => {
    const userDataDir = options.userDataDir ?? createTempDir();
    const storage = options.storage ?? fakeStorage();
    const sync = fakeSync();
    const closeReadingRoomWindows = options.closeReadingRoomWindows ?? vi.fn();
    const onLibraryChanged = options.onLibraryChanged ?? vi.fn();
    const service = new LibraryBackupRestoreService({
      storage,
      userDataDir,
      sync: options.sync ?? sync.port,
      closeReadingRoomWindows,
      onLibraryChanged,
      pickArchivePath: options.pickArchivePath,
    });
    return {
      service,
      userDataDir,
      storage,
      sync,
      closeReadingRoomWindows,
      onLibraryChanged,
    };
  };

  it("returns cancelled without staging, holding sync, or touching the Library when the picker is cancelled", async () => {
    const userDataDir = createTempDir();
    const pickArchivePath = vi.fn(async () => null);
    const { service, storage, sync, closeReadingRoomWindows, onLibraryChanged } = createService({
      userDataDir,
      pickArchivePath,
    });

    await expect(service.prepareLibraryRestore()).resolves.toEqual({ status: "cancelled" });

    expect(pickArchivePath).toHaveBeenCalledTimes(1);
    expect(pickArchivePath.mock.calls[0]?.[0]).toMatchObject({
      title: "Restore Library Backup",
      properties: ["openFile"],
    });
    expect(sync.port.beginRestoreHold).not.toHaveBeenCalled();
    expect(storage.stageLibraryRestoreBlob).not.toHaveBeenCalled();
    expect(storage.restoreLibraryBackup).not.toHaveBeenCalled();
    expect(closeReadingRoomWindows).not.toHaveBeenCalled();
    expect(onLibraryChanged).not.toHaveBeenCalled();
    expect(readdirSync(userDataDir)).toEqual([]);
  });

  it("stages a valid archive and returns a ready token and summary, then cancel discards staged files and releases sync", async () => {
    const userDataDir = createTempDir();
    const archiveRoot = createTempDir();
    const archivePath = await createArchive(archiveRoot);
    const { service, storage, sync, closeReadingRoomWindows, onLibraryChanged } = createService({
      userDataDir,
      pickArchivePath: async () => archivePath,
    });

    const result = await service.prepareLibraryRestore();

    expect(sync.port.beginRestoreHold).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("ready");
    if (result.status !== "ready") {
      throw new Error("Expected ready restore");
    }
    expect(result.restoreToken).toEqual(expect.any(String));
    expect(result.summary).toEqual({
      createdAt: "2026-12-20T10:00:00.000Z",
      books: 1,
      collections: 1,
      annotations: 1,
    });
    expect(storage.restoreLibraryBackup).not.toHaveBeenCalled();
    expect(storage.stageLibraryRestoreBlob).not.toHaveBeenCalled();
    expect(closeReadingRoomWindows).not.toHaveBeenCalled();
    expect(onLibraryChanged).not.toHaveBeenCalled();
    expect(readdirSync(userDataDir).length).toBeGreaterThan(0);

    await service.cancelLibraryRestore(result.restoreToken);

    expect(sync.hold.cancel).toHaveBeenCalledTimes(1);
    expect(sync.hold.complete).not.toHaveBeenCalled();
    expect(readdirSync(userDataDir)).toEqual([]);

    await expect(service.confirmLibraryRestore(result.restoreToken)).resolves.toMatchObject({
      status: "error",
      reason: "invalid-token",
    });
    expect(storage.restoreLibraryBackup).not.toHaveBeenCalled();
  });

  it("maps validation failures to safe errors, releases sync, and leaves no staging leftovers", async () => {
    const archiveRoot = createTempDir();
    const missingPath = join(archiveRoot, "missing.zip");
    const missing = createService({ pickArchivePath: async () => missingPath });
    const missingResult = await missing.service.prepareLibraryRestore();
    expect(missingResult).toMatchObject({ status: "error", reason: "unavailable" });
    if (missingResult.status === "error") {
      expect(missingResult.message).not.toContain(missingPath);
    }
    expect(missing.sync.port.beginRestoreHold).toHaveBeenCalledTimes(1);
    expect(missing.sync.hold.cancel).toHaveBeenCalledTimes(1);
    expect(readdirSync(missing.userDataDir)).toEqual([]);

    const corruptPath = join(archiveRoot, "corrupt.zip");
    writeFileSync(corruptPath, "not a zip archive with secret contents");
    const corrupt = createService({ pickArchivePath: async () => corruptPath });
    const corruptResult = await corrupt.service.prepareLibraryRestore();
    expect(corruptResult).toMatchObject({ status: "error", reason: "invalid" });
    if (corruptResult.status === "error") {
      expect(corruptResult.message).not.toContain("secret contents");
    }
    expect(corrupt.sync.hold.cancel).toHaveBeenCalledTimes(1);
    expect(corrupt.sync.hold.complete).not.toHaveBeenCalled();
    expect(readdirSync(corrupt.userDataDir)).toEqual([]);

    const pickerError = createService({
      pickArchivePath: async () => {
        throw new Error("picker crashed with /secret/path");
      },
    });
    const pickerResult = await pickerError.service.prepareLibraryRestore();
    expect(pickerResult).toMatchObject({ status: "error", reason: "unavailable" });
    if (pickerResult.status === "error") {
      expect(pickerResult.message).not.toContain("/secret/path");
    }
    expect(pickerError.sync.port.beginRestoreHold).not.toHaveBeenCalled();
    expect(readdirSync(pickerError.userDataDir)).toEqual([]);
  });

  it("confirms restoration by staging blobs, closing Reading Room windows before commit, broadcasting after commit, and completing sync", async () => {
    const userDataDir = createTempDir();
    const archiveRoot = createTempDir();
    const archivePath = await createArchive(archiveRoot);
    const events: string[] = [];
    const stagedBlobs: Array<{ kind: string; sha256: string; ext?: string; path: string }> = [];
    const storage: LibraryBackupRestoreStoragePort = {
      readLibraryBackupSource: () => ({ records: makeRecords(), blobs: [] }),
      stageLibraryRestoreBlob: vi.fn((blob) => {
        events.push(`stage:${blob.kind}`);
        expect(existsSync(blob.path)).toBe(true);
        stagedBlobs.push({ ...blob });
      }),
      restoreLibraryBackup: vi.fn((records) => {
        events.push("commit");
        expect(records.books.map((book) => book.id)).toEqual(["book-archive"]);
      }),
    };
    const sync = fakeSync();
    sync.hold.complete = vi.fn(async () => {
      events.push("sync-complete");
    });
    sync.hold.cancel = vi.fn(async () => {
      events.push("sync-cancel");
    });
    const service = new LibraryBackupRestoreService({
      storage,
      userDataDir,
      pickArchivePath: async () => archivePath,
      closeReadingRoomWindows: () => {
        events.push("close-windows");
      },
      onLibraryChanged: () => {
        events.push("broadcast");
      },
      sync: sync.port,
    });

    const prepared = await service.prepareLibraryRestore();
    if (prepared.status !== "ready") {
      throw new Error("Expected ready restore");
    }
    const confirmed = await service.confirmLibraryRestore(prepared.restoreToken);

    expect(confirmed).toEqual({ status: "restored" });
    expect(stagedBlobs.map((blob) => ({ kind: blob.kind, sha256: blob.sha256 }))).toEqual([
      { kind: "epub", sha256: EPUB_SHA },
      { kind: "cover", sha256: COVER_SHA },
    ]);
    expect(events.indexOf("close-windows")).toBeLessThan(events.indexOf("commit"));
    expect(events.indexOf("commit")).toBeLessThan(events.indexOf("broadcast"));
    expect(events.indexOf("broadcast")).toBeLessThan(events.indexOf("sync-complete"));
    expect(sync.hold.complete).toHaveBeenCalledTimes(1);
    expect(sync.hold.cancel).not.toHaveBeenCalled();
    expect(readdirSync(userDataDir)).toEqual([]);
  });

  it("leaves Library, blobs, windows, and broadcast untouched when staging blobs fails and releases sync", async () => {
    const userDataDir = createTempDir();
    const archiveRoot = createTempDir();
    const archivePath = await createArchive(archiveRoot);
    const storage: LibraryBackupRestoreStoragePort = {
      readLibraryBackupSource: () => ({ records: makeRecords(), blobs: [] }),
      stageLibraryRestoreBlob: vi.fn(() => {
        throw new Error("staging copy failed");
      }),
      restoreLibraryBackup: vi.fn(),
    };
    const service = new LibraryBackupRestoreService({
      storage,
      userDataDir,
      pickArchivePath: async () => archivePath,
      closeReadingRoomWindows: vi.fn(),
      onLibraryChanged: vi.fn(),
      sync: fakeSync().port,
    });
    const prepared = await service.prepareLibraryRestore();
    if (prepared.status !== "ready") {
      throw new Error("Expected ready restore");
    }

    await expect(service.confirmLibraryRestore(prepared.restoreToken)).resolves.toMatchObject({
      status: "error",
      reason: "failed",
    });
    expect(storage.restoreLibraryBackup).not.toHaveBeenCalled();
    expect(readdirSync(userDataDir)).toEqual([]);
  });

  it("returns a failed error, releases sync, cleans staging, and does not broadcast when the commit fails", async () => {
    const userDataDir = createTempDir();
    const archiveRoot = createTempDir();
    const archivePath = await createArchive(archiveRoot);
    const events: string[] = [];
    const storage: LibraryBackupRestoreStoragePort = {
      readLibraryBackupSource: () => ({ records: makeRecords(), blobs: [] }),
      stageLibraryRestoreBlob: vi.fn(),
      restoreLibraryBackup: vi.fn(() => {
        events.push("commit-failed");
        throw new Error("sqlite busy");
      }),
    };
    const sync = fakeSync();
    sync.hold.cancel = vi.fn(async () => {
      events.push("sync-cancel");
    });
    const service = new LibraryBackupRestoreService({
      storage,
      userDataDir,
      pickArchivePath: async () => archivePath,
      closeReadingRoomWindows: () => {
        events.push("close-windows");
      },
      onLibraryChanged: () => {
        events.push("broadcast");
      },
      sync: sync.port,
    });
    const prepared = await service.prepareLibraryRestore();
    if (prepared.status !== "ready") {
      throw new Error("Expected ready restore");
    }

    const confirmed = await service.confirmLibraryRestore(prepared.restoreToken);

    expect(confirmed).toMatchObject({ status: "error", reason: "failed" });
    if (confirmed.status === "error") {
      expect(confirmed.message).not.toContain("sqlite busy");
    }
    expect(events).toEqual(["close-windows", "commit-failed", "sync-cancel"]);
    expect(sync.hold.complete).not.toHaveBeenCalled();
    expect(readdirSync(userDataDir)).toEqual([]);
  });

  it("keeps a committed restore successful even if sync completion or broadcast throws", async () => {
    const userDataDir = createTempDir();
    const archiveRoot = createTempDir();
    const archivePath = await createArchive(archiveRoot);
    const storage: LibraryBackupRestoreStoragePort = {
      readLibraryBackupSource: () => ({ records: makeRecords(), blobs: [] }),
      stageLibraryRestoreBlob: vi.fn(),
      restoreLibraryBackup: vi.fn(),
    };
    const sync = fakeSync();
    sync.hold.complete = vi.fn(async () => {
      throw new Error("sync unavailable after restore");
    });
    const service = new LibraryBackupRestoreService({
      storage,
      userDataDir,
      pickArchivePath: async () => archivePath,
      closeReadingRoomWindows: vi.fn(),
      onLibraryChanged: () => {
        throw new Error("broadcast failed");
      },
      reconcileCustomVoices: () => {
        throw new Error("projection failed");
      },
      sync: sync.port,
    });
    const prepared = await service.prepareLibraryRestore();
    if (prepared.status !== "ready") {
      throw new Error("Expected ready restore");
    }

    await expect(service.confirmLibraryRestore(prepared.restoreToken)).resolves.toEqual({
      status: "restored",
    });
    expect(storage.restoreLibraryBackup).toHaveBeenCalledTimes(1);
    expect(readdirSync(userDataDir)).toEqual([]);
  });

  it("awaits async Custom Voice reconciliation before broadcasting or completing the sync hold", async () => {
    const userDataDir = createTempDir();
    const archiveRoot = createTempDir();
    const archivePath = await createArchive(archiveRoot);
    const storage: LibraryBackupRestoreStoragePort = {
      readLibraryBackupSource: () => ({ records: makeRecords(), blobs: [] }),
      stageLibraryRestoreBlob: vi.fn(),
      restoreLibraryBackup: vi.fn(),
    };
    const events: string[] = [];
    let finishReconcile: (() => void) | null = null;
    const reconcileGate = new Promise<void>((resolve) => {
      finishReconcile = resolve;
    });
    const sync = fakeSync();
    sync.hold.complete = vi.fn(async () => {
      events.push("sync-complete");
    });
    const service = new LibraryBackupRestoreService({
      storage,
      userDataDir,
      pickArchivePath: async () => archivePath,
      closeReadingRoomWindows: vi.fn(),
      onLibraryChanged: () => {
        events.push("broadcast");
      },
      reconcileCustomVoices: async () => {
        events.push("reconcile-start");
        await reconcileGate;
        events.push("reconcile-end");
      },
      sync: sync.port,
    });
    const prepared = await service.prepareLibraryRestore();
    if (prepared.status !== "ready") {
      throw new Error("Expected ready restore");
    }

    const confirmPromise = service.confirmLibraryRestore(prepared.restoreToken);
    await vi.waitFor(() => {
      expect(events).toContain("reconcile-start");
    });
    expect(events).toEqual(["reconcile-start"]);
    expect(sync.hold.complete).not.toHaveBeenCalled();

    finishReconcile?.();
    await expect(confirmPromise).resolves.toEqual({ status: "restored" });
    expect(events).toEqual(["reconcile-start", "reconcile-end", "broadcast", "sync-complete"]);
  });

  it("maps newer-format archives to a newer-format restore error without leftovers", async () => {
    const userDataDir = createTempDir();
    const archiveRoot = createTempDir();
    const archivePath = join(archiveRoot, "newer.zip");
    const { createZipBuffer } = await import("./helpers/zip-test-helper.js");

    writeFileSync(
      archivePath,
      createZipBuffer([
        {
          name: "manifest.json",
          data: JSON.stringify({
            format: "tranquility-library-backup",
            formatVersion: 7,
            createdAt: "2026-12-20T10:00:00.000Z",
            appVersion: "9.0.0",
            records: { path: "records.json", bytes: 1, sha256: "a".repeat(64) },
            blobs: [],
          }),
        },
      ]),
    );
    const { service, sync } = createService({
      userDataDir,
      pickArchivePath: async () => archivePath,
    });

    const result = await service.prepareLibraryRestore();

    expect(result).toMatchObject({ status: "error", reason: "newer-format" });
    if (result.status === "error") {
      expect(result.message).toMatch(/newer version/i);
    }
    expect(sync.hold.cancel).toHaveBeenCalledTimes(1);
    expect(readdirSync(userDataDir)).toEqual([]);
  });

  it("leaves Library, blobs, and sync state unchanged on validation failure with a real repository and resumes sync triggers", async () => {
    const userDataDir = createTempDir();
    const archiveRoot = createTempDir();
    const missingPath = join(archiveRoot, "missing.zip");
    const blobStore = new BookBlobStore(userDataDir);
    const oldBytes = Buffer.from("old-local-epub-for-validation");
    const oldSha = blobStore.putEpubBytes(oldBytes).sha256;
    const seedBook = seedBookFromSyncRecord(
      makeBook({
        id: "book-local-old",
        title: "Local Old Book",
        epubSha256: oldSha,
        coverSha256: null,
        coverExt: null,
        deviceId: "local-device",
      }),
    );
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: { books: [seedBook], collections: [], highlights: [], notes: [], bookmarks: [] },
    });
    repositories.push(repo);
    const syncWorld = createSyncWorld();
    const settings = createRestoreSettingsStore([
      { syncFolderPath: syncWorld.folderPath, syncPaused: false, lastSyncedAt: null },
    ]);
    const engine = new SyncEngine({
      settingsStore: settings.store,
      storage: repo,
      appVersion: "0.1.0",
      createTransport: syncWorld.factory,
      clock: () => new Date("2026-12-20T05:00:00.000Z"),
    });
    engines.push(engine);
    engine.start();
    await waitForSyncState(engine, (state) => state.phase === "synced");
    const validationsBefore = syncWorld.world.validateCalls;
    const beforeRecords = repo.exportSyncRecords();

    const service = new LibraryBackupRestoreService({
      storage: repo,
      userDataDir,
      pickArchivePath: async () => missingPath,
      closeReadingRoomWindows: vi.fn(),
      onLibraryChanged: vi.fn(),
      sync: engine,
    });

    await expect(service.prepareLibraryRestore()).resolves.toMatchObject({
      status: "error",
      reason: "unavailable",
    });

    expect(repo.exportSyncRecords()).toEqual(beforeRecords);
    expect(blobStore.hasEpub(oldSha)).toBe(true);
    expect(engine.getSyncState()).toMatchObject({
      phase: "synced",
      connectedFolderPath: syncWorld.folderPath,
    });
    expect(settings.get().storage.syncPaused).toBe(false);
    expect(readdirSync(userDataDir).filter((name) => name.startsWith(".restore-staging-"))).toEqual(
      [],
    );

    await engine.syncNow();
    expect(syncWorld.world.validateCalls).toBeGreaterThan(validationsBefore);
  });

  it("confirms a real restore with staged blobs, closes windows, broadcasts, and keeps the restored Library when post-restore sync fails", async () => {
    const userDataDir = createTempDir();
    const archiveRoot = createTempDir();
    const archivePath = await createArchive(archiveRoot);
    const blobStore = new BookBlobStore(userDataDir);
    const oldBytes = Buffer.from("old-local-epub-for-restore");
    const oldSha = blobStore.putEpubBytes(oldBytes).sha256;
    const seedBook = seedBookFromSyncRecord(
      makeBook({
        id: "book-local-old",
        title: "Local Old Book",
        epubSha256: oldSha,
        coverSha256: null,
        coverExt: null,
        deviceId: "local-device",
      }),
    );
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: { books: [seedBook], collections: [], highlights: [], notes: [], bookmarks: [] },
    });
    repositories.push(repo);
    const syncWorld = createSyncWorld();
    const settings = createRestoreSettingsStore([
      { syncFolderPath: syncWorld.folderPath, syncPaused: false, lastSyncedAt: null },
    ]);
    const engine = new SyncEngine({
      settingsStore: settings.store,
      storage: repo,
      appVersion: "0.1.0",
      createTransport: syncWorld.factory,
      clock: () => new Date("2026-12-20T05:00:00.000Z"),
    });
    engines.push(engine);
    engine.start();
    await waitForSyncState(engine, (state) => state.phase === "synced");
    const validateBeforeRestore = syncWorld.world.validateCalls;
    const events: string[] = [];
    const service = new LibraryBackupRestoreService({
      storage: repo,
      userDataDir,
      pickArchivePath: async () => archivePath,
      closeReadingRoomWindows: () => {
        events.push("close-windows");
      },
      onLibraryChanged: () => {
        events.push("broadcast");
      },
      sync: engine,
    });

    const prepared = await service.prepareLibraryRestore();
    if (prepared.status !== "ready") {
      throw new Error("Expected ready restore");
    }
    expect(syncWorld.world.validateCalls).toBe(validateBeforeRestore);
    engine.notifyLibraryChanged();
    await Promise.resolve();
    expect(syncWorld.world.validateCalls).toBe(validateBeforeRestore);

    syncWorld.world.failValidation = true;
    const confirmed = await service.confirmLibraryRestore(prepared.restoreToken);

    expect(confirmed).toEqual({ status: "restored" });
    expect(events).toEqual(["close-windows", "broadcast"]);
    expect(syncWorld.world.validateCalls).toBe(validateBeforeRestore + 1);
    const failedState = await waitForSyncState(engine, (state) => state.phase === "error");
    expect(failedState).toMatchObject({
      connectedFolderPath: syncWorld.folderPath,
      errorReason: "folder-unavailable",
    });
    expect(settings.get().storage.syncPaused).toBe(false);
    const restoredBook = await repo.getBook("book-archive");
    expect(restoredBook).toMatchObject({ title: "Archive Book" });
    expect(await repo.getBook("book-local-old")).toBeNull();
    expect(blobStore.hasEpub(oldSha)).toBe(false);
    expect(blobStore.hasEpub(EPUB_SHA)).toBe(true);
    expect(blobStore.hasCover(COVER_SHA, "png")).toBe(true);
    expect(readdirSync(userDataDir).filter((name) => name.startsWith(".restore-staging-"))).toEqual(
      [],
    );
  });
});
