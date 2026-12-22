import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { SyncBookRecord, SyncRecords } from "@tranquility/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  exportLibraryBackup,
  validateLibraryBackupArchive,
} from "../src/main/core/library-backup-archive.js";
import type {
  LibraryBackupSource,
  LibraryBackupStoragePort,
} from "../src/main/core/library-backup-storage-port.js";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const EPUB_BYTES = Buffer.from("export-flow-epub-bytes");
const COVER_BYTES = Buffer.from("export-flow-cover-bytes");
const EPUB_SHA = sha256(EPUB_BYTES);
const COVER_SHA = sha256(COVER_BYTES);

const makeBook = (overrides: Partial<SyncBookRecord> = {}): SyncBookRecord => ({
  id: "book-real",
  title: "Real Book",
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
  deviceId: "device-local",
  ...overrides,
});

const makeRecords = (books: SyncBookRecord[] = [makeBook()]): SyncRecords => ({
  books,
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

describe("Library backup export flow", () => {
  const tempDirs: string[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-backup-export-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      try {
        chmodSync(dir, 0o755);
      } catch {
        // Ignore chmod cleanup for removed dirs.
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const createSourceFiles = (
    root: string,
    options: { includeBlobs?: boolean } = {},
  ): { source: LibraryBackupSource; exportDir: string } => {
    const blobDir = join(root, "blobs");
    const exportDir = join(root, "exports");
    mkdirSync(blobDir, { recursive: true });
    mkdirSync(exportDir, { recursive: true });
    const epubPath = join(blobDir, `${EPUB_SHA}.epub`);
    const coverPath = join(blobDir, `${COVER_SHA}.png`);
    if (options.includeBlobs !== false) {
      writeFileSync(epubPath, EPUB_BYTES);
      writeFileSync(coverPath, COVER_BYTES);
    }
    return {
      exportDir,
      source: {
        records: makeRecords(),
        blobs: [
          { kind: "cover", sha256: COVER_SHA, ext: "png", path: coverPath },
          { kind: "epub", sha256: EPUB_SHA, path: epubPath },
        ],
      },
    };
  };

  const fakePort = (
    source: LibraryBackupSource | (() => LibraryBackupSource),
  ): LibraryBackupStoragePort => ({
    readLibraryBackupSource: () => (typeof source === "function" ? source() : source),
  });

  it("no-ops on cancel without reading source, holding sync, or creating files", async () => {
    const root = createTempDir();
    const documentsDir = join(root, "Documents");
    let sourceRead = false;
    let holdCalled = false;
    let pickerPath = "";

    const result = await exportLibraryBackup({
      source: {
        readLibraryBackupSource: () => {
          sourceRead = true;
          throw new Error("should not read source");
        },
      },
      documentsDir,
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      withSyncHold: async (task) => {
        holdCalled = true;
        return task();
      },
      pickSavePath: async ({ defaultPath, title, filters }) => {
        pickerPath = defaultPath;
        expect(title).toBe("Export Library Backup");
        expect(filters).toEqual([{ name: "Tranquility Library Backup", extensions: ["zip"] }]);
        return null;
      },
    });

    expect(result).toEqual({ status: "cancelled" });
    expect(pickerPath).toBe(join(documentsDir, "tranquility-library-backup-2026-12-20.zip"));
    expect(sourceRead).toBe(false);
    expect(holdCalled).toBe(false);
    expect(existsSync(pickerPath)).toBe(false);
  });

  it("appends .zip case-insensitively while preserving a supplied .ZIP target", async () => {
    const root = createTempDir();
    const { source, exportDir } = createSourceFiles(root);
    const basePath = join(exportDir, "chosen-without-extension");
    const result = await exportLibraryBackup({
      source: fakePort(source),
      documentsDir: join(root, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      pickSavePath: async () => basePath,
    });
    expect(result).toEqual({ status: "exported" });
    expect(existsSync(`${basePath}.zip`)).toBe(true);
    expect(existsSync(basePath)).toBe(false);
    await expect(validateLibraryBackupArchive(`${basePath}.zip`)).resolves.toMatchObject({
      status: "valid",
    });

    const upperPath = join(exportDir, "UPPER.ZIP");
    const upperResult = await exportLibraryBackup({
      source: fakePort(source),
      documentsDir: join(root, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      pickSavePath: async () => upperPath,
    });
    expect(upperResult).toEqual({ status: "exported" });
    expect(existsSync(upperPath)).toBe(true);
    expect(existsSync(`${upperPath}.zip`)).toBe(false);
  });

  it("aborts pending missing blobs cleanly, preserves an existing target, and leaves no temp output", async () => {
    const root = createTempDir();
    const { source, exportDir } = createSourceFiles(root, { includeBlobs: false });
    const targetPath = join(exportDir, "backup.zip");
    writeFileSync(targetPath, "older-valid-backup-bytes");
    let holdReleased = false;

    const result = await exportLibraryBackup({
      source: fakePort(source),
      documentsDir: join(root, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      withSyncHold: async (task) => {
        try {
          return await task();
        } finally {
          holdReleased = true;
        }
      },
      pickSavePath: async () => targetPath,
    });

    expect(result).toMatchObject({ status: "error", reason: "pending-blobs" });
    if (result.status !== "error") {
      throw new Error("Expected error result");
    }
    expect(result.message).toMatch(/still downloading/i);
    expect(holdReleased).toBe(true);
    expect(readFileSync(targetPath, "utf8")).toBe("older-valid-backup-bytes");
    expect(readdirSync(exportDir)).toEqual(["backup.zip"]);
  });

  it("returns a safe generic error, cleans temp output, and releases sync hold when writing fails", async () => {
    const root = createTempDir();
    const { source, exportDir } = createSourceFiles(root);
    const targetDirectory = join(exportDir, "target-is-a-directory.zip");
    mkdirSync(targetDirectory);
    let holdFinished = false;

    const result = await exportLibraryBackup({
      source: fakePort(source),
      documentsDir: join(root, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      withSyncHold: async (task) => {
        try {
          return await task();
        } finally {
          holdFinished = true;
        }
      },
      pickSavePath: async () => targetDirectory,
    });

    expect(result).toMatchObject({ status: "error", reason: "failed" });
    if (result.status !== "error") {
      throw new Error("Expected error result");
    }
    expect(result.message).not.toContain("book-real");
    expect(result.message).not.toContain(EPUB_SHA);
    expect(holdFinished).toBe(true);
    expect(readdirSync(exportDir)).toEqual([basename(targetDirectory)]);
    expect(existsSync(join(exportDir, `.${basename(targetDirectory)}.tmp`))).toBe(false);
  });

  it("returns failed rather than pending-blobs when the save target directory is missing or disappears", async () => {
    const root = createTempDir();
    const { source, exportDir } = createSourceFiles(root);
    const missingTarget = join(exportDir, "unmounted", "backup.zip");

    const missingResult = await exportLibraryBackup({
      source: fakePort(source),
      documentsDir: join(root, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      pickSavePath: async () => missingTarget,
    });
    expect(missingResult).toMatchObject({ status: "error", reason: "failed" });
    if (missingResult.status !== "error") {
      throw new Error("Expected error result");
    }
    expect(missingResult.message).not.toMatch(/still downloading/i);
    expect(existsSync(missingTarget)).toBe(false);

    const disappearingDir = join(exportDir, "disappearing");
    mkdirSync(disappearingDir);
    const disappearedResult = await exportLibraryBackup({
      source: fakePort(source),
      documentsDir: join(root, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      pickSavePath: async () => {
        rmSync(disappearingDir, { recursive: true, force: true });
        return join(disappearingDir, "backup.zip");
      },
    });
    expect(disappearedResult).toMatchObject({ status: "error", reason: "failed" });
    if (disappearedResult.status !== "error") {
      throw new Error("Expected error result");
    }
    expect(disappearedResult.message).not.toMatch(/still downloading/i);
    expect(readdirSync(exportDir)).toEqual([]);
  });

  it("returns failed without mutating an existing target when the directory is unwritable", async () => {
    const root = createTempDir();
    const { source, exportDir } = createSourceFiles(root);
    const targetPath = join(exportDir, "backup.zip");
    writeFileSync(targetPath, "existing-target");
    chmodSync(exportDir, 0o555);

    const result = await exportLibraryBackup({
      source: fakePort(source),
      documentsDir: join(root, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      pickSavePath: async () => targetPath,
    });

    chmodSync(exportDir, 0o755);
    expect(result).toMatchObject({ status: "error", reason: "failed" });
    expect(readFileSync(targetPath, "utf8")).toBe("existing-target");
    expect(readdirSync(exportDir)).toEqual(["backup.zip"]);
  });

  it("atomically replaces an existing target only after a successful export", async () => {
    const root = createTempDir();
    const { source, exportDir } = createSourceFiles(root);
    const targetPath = join(exportDir, "backup.zip");
    writeFileSync(targetPath, "old-backup");

    const result = await exportLibraryBackup({
      source: fakePort(source),
      documentsDir: join(root, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      pickSavePath: async () => targetPath,
    });

    expect(result).toEqual({ status: "exported" });
    expect(readFileSync(targetPath).subarray(0, 2).toString("utf8")).toBe("PK");
    await expect(validateLibraryBackupArchive(targetPath)).resolves.toMatchObject({
      status: "valid",
    });
    expect(readdirSync(exportDir)).toEqual(["backup.zip"]);
  });

  it("serializes concurrent exports through the injected sync hold and never exposes source error details", async () => {
    const root = createTempDir();
    const { source, exportDir } = createSourceFiles(root);
    const events: string[] = [];
    let active = 0;
    let maxActive = 0;
    let queue: Promise<void> = Promise.resolve();

    const withSyncHold = async <T>(task: () => Promise<T>): Promise<T> => {
      const previous = queue;
      let release!: () => void;
      queue = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      active += 1;
      maxActive = Math.max(maxActive, active);
      events.push("hold-start");
      try {
        return await task();
      } finally {
        events.push("hold-end");
        active -= 1;
        release();
      }
    };

    const first = exportLibraryBackup({
      source: fakePort(source),
      documentsDir: join(root, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      withSyncHold,
      pickSavePath: async () => {
        events.push("picked-1");
        return join(exportDir, "one.zip");
      },
    });
    const second = exportLibraryBackup({
      source: fakePort(source),
      documentsDir: join(root, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      withSyncHold,
      pickSavePath: async () => {
        events.push("picked-2");
        return join(exportDir, "two.zip");
      },
    });
    await expect(Promise.all([first, second])).resolves.toEqual([
      { status: "exported" },
      { status: "exported" },
    ]);
    expect(maxActive).toBe(1);
    expect(events.filter((event) => event === "hold-start")).toHaveLength(2);
    expect(events.filter((event) => event === "hold-end")).toHaveLength(2);

    const failed = await exportLibraryBackup({
      source: fakePort(() => {
        throw new Error("secret title inside failure");
      }),
      documentsDir: join(root, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      pickSavePath: async () => join(exportDir, "failed.zip"),
    });
    expect(failed).toMatchObject({ status: "error", reason: "failed" });
    if (failed.status !== "error") {
      throw new Error("Expected error result");
    }
    expect(failed.message).not.toContain("secret title");

    const hookFailed = await exportLibraryBackup({
      source: fakePort(source),
      documentsDir: join(root, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      withSyncHold: async () => {
        throw new Error("sync hold unavailable");
      },
      pickSavePath: async () => join(exportDir, "hook-failed.zip"),
    });
    expect(hookFailed).toMatchObject({ status: "error", reason: "failed" });
    expect(existsSync(join(exportDir, "hook-failed.zip"))).toBe(false);
  });

  it("orders records and blobs deterministically regardless of source array order", async () => {
    const root = createTempDir();
    const blobDir = join(root, "blobs");
    const exportDir = join(root, "exports");
    mkdirSync(blobDir, { recursive: true });
    mkdirSync(exportDir, { recursive: true });
    const secondEpub = Buffer.from("second-epub-bytes");
    const secondSha = sha256(secondEpub);
    const firstPath = join(blobDir, `${EPUB_SHA}.epub`);
    const secondPath = join(blobDir, `${secondSha}.epub`);
    const coverPath = join(blobDir, `${COVER_SHA}.png`);
    writeFileSync(firstPath, EPUB_BYTES);
    writeFileSync(secondPath, secondEpub);
    writeFileSync(coverPath, COVER_BYTES);

    const bookA = makeBook({ id: "book-a", title: "Alpha", epubSha256: EPUB_SHA });
    const bookB = makeBook({
      id: "book-b",
      title: "Beta",
      epubSha256: secondSha,
      coverSha256: null,
      coverExt: null,
    });
    const forward = {
      records: makeRecords([bookA, bookB]),
      blobs: [
        { kind: "cover" as const, sha256: COVER_SHA, ext: "png", path: coverPath },
        { kind: "epub" as const, sha256: EPUB_SHA, path: firstPath },
        { kind: "epub" as const, sha256: secondSha, path: secondPath },
      ],
    };
    const reversed = {
      records: {
        ...makeRecords([bookB, bookA]),
        books: [
          Object.fromEntries(Object.entries(bookB).reverse()) as unknown as SyncBookRecord,
          Object.fromEntries(Object.entries(bookA).reverse()) as unknown as SyncBookRecord,
        ],
      },
      blobs: [...forward.blobs].reverse(),
    };
    const targetOne = join(exportDir, "one.zip");
    const targetTwo = join(exportDir, "two.zip");

    await expect(
      exportLibraryBackup({
        source: fakePort(forward),
        documentsDir: join(root, "Documents"),
        appVersion: "0.1.0",
        now: () => new Date("2026-12-20T10:00:00.000Z"),
        pickSavePath: async () => targetOne,
      }),
    ).resolves.toEqual({ status: "exported" });
    await expect(
      exportLibraryBackup({
        source: fakePort(reversed),
        documentsDir: join(root, "Documents"),
        appVersion: "0.1.0",
        now: () => new Date("2026-12-20T10:00:00.000Z"),
        pickSavePath: async () => targetTwo,
      }),
    ).resolves.toEqual({ status: "exported" });

    const firstZip = readFileSync(targetOne);
    const secondZip = readFileSync(targetTwo);
    const validated = await validateLibraryBackupArchive(targetOne);
    const validatedTwo = await validateLibraryBackupArchive(targetTwo);
    expect(validated).toEqual(validatedTwo);
    expect(firstZip).toEqual(secondZip);
    if (validated.status !== "valid") {
      throw new Error("Expected valid backup");
    }
    expect(validated.records.books.map((book) => book.id)).toEqual(["book-a", "book-b"]);
    expect(validated.manifest.blobs.map((blob) => blob.path)).toEqual([
      `blobs/epubs/${[EPUB_SHA, secondSha].sort()[0]}.epub`,
      `blobs/epubs/${[EPUB_SHA, secondSha].sort()[1]}.epub`,
      `blobs/covers/${COVER_SHA}.png`,
    ]);
  });
});
