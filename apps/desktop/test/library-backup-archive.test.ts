import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Book, LibrarySeedData } from "@tranquility/shared";
import {
  LibraryBackupManifestSchema,
  LibraryBackupRecordsSchema,
  SyncRecordsSchema,
  pronunciationEntryId,
} from "@tranquility/shared";
import { afterEach, describe, expect, it } from "vitest";
import yauzl, { type Entry, type ZipFile } from "yauzl";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import {
  DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS,
  exportLibraryBackup,
  stageLibraryBackupArchive,
  validateLibraryBackupArchive,
} from "../src/main/core/library-backup-archive.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const makeBook = (id: string, sha: string, cover: { sha: string; ext: string } | null): Book => ({
  id,
  title: `Book ${id}`,
  author: "Clara Vance",
  category: "Essays",
  coverTone: "sage",
  epubSha256: sha,
  coverSha256: cover?.sha ?? null,
  coverExt: cover?.ext ?? null,
  collectionIds: [],
  totalPages: 60,
  currentPage: 12,
  progressPercent: 20,
  currentChapterId: "chapter-1",
  currentCfi: "epubcfi(/6/4!/4/2/1:0)",
  pendingBlobs: [],
  resumeQuote: "A quiet desk.",
  annotationCount: 0,
  addedAt: "2026-11-16T08:00:00.000Z",
  lastOpenedAt: "2026-12-10T09:30:00.000Z",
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
});

const readZipEntries = async (
  archivePath: string,
): Promise<Array<{ entry: Entry; bytes: Buffer }>> => {
  const zip = await new Promise<ZipFile>((resolve, reject) => {
    yauzl.open(archivePath, { lazyEntries: true }, (error, opened) => {
      if (error || !opened) {
        reject(error ?? new Error("Could not open zip"));
        return;
      }
      resolve(opened);
    });
  });
  const entries: Array<{ entry: Entry; bytes: Buffer }> = [];
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on("entry", (entry: Entry) => {
        zip.openReadStream(entry, (error, stream) => {
          if (error || !stream) {
            reject(error ?? new Error("Could not open entry stream"));
            return;
          }
          const chunks: Buffer[] = [];
          stream.on("data", (chunk: Buffer) => chunks.push(chunk));
          stream.on("end", () => {
            entries.push({ entry, bytes: Buffer.concat(chunks) });
            zip.readEntry();
          });
          stream.on("error", reject);
        });
      });
      zip.on("end", () => resolve());
      zip.on("error", reject);
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
  return entries;
};

describe("Library backup archive core", () => {
  const tempDirs: string[] = [];
  const repos: SqliteLibraryRepository[] = [];

  const createTempDir = (prefix = "tranquility-backup-archive-"): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    while (repos.length > 0) {
      repos.pop()?.close();
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const createSeededRepository = async () => {
    const userDataDir = createTempDir();
    const sourceDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);

    const epubReal = Buffer.from("real-epub-bytes-byte-identical");
    const coverReal = Buffer.from("real-cover-bytes-byte-identical");
    const epubTombstone = Buffer.from("tombstone-epub-bytes");
    const coverTombstone = Buffer.from("tombstone-cover-bytes");
    const writeSource = (name: string, bytes: Buffer): string => {
      const filePath = join(sourceDir, name);
      writeFileSync(filePath, bytes);
      return filePath;
    };
    const epubRealSha = blobStore.putEpubFromFile(writeSource("real.epub", epubReal)).sha256;
    const coverRealRecord = blobStore.putCover(coverReal, "png");
    const epubTombstoneSha = blobStore.putEpubFromFile(
      writeSource("tombstone.epub", epubTombstone),
    ).sha256;
    const coverTombstoneRecord = blobStore.putCover(coverTombstone, "jpg");

    const seed: LibrarySeedData = {
      books: [
        makeBook("book-real", epubRealSha, {
          sha: coverRealRecord.sha256,
          ext: coverRealRecord.ext,
        }),
        makeBook("book-tombstone", epubTombstoneSha, {
          sha: coverTombstoneRecord.sha256,
          ext: coverTombstoneRecord.ext,
        }),
        { ...makeBook("book-local-seed", "f".repeat(64), null), epubSha256: null },
      ],
      collections: [
        {
          id: "col-real",
          name: "Field Notes",
          parentId: null,
          createdAt: "2026-11-15T10:00:00.000Z",
        },
      ],
      highlights: [
        {
          id: "hl-real",
          type: "highlight",
          bookId: "book-real",
          color: "botanical-sage",
          anchor: {
            cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
            chapterId: "chapter-1",
            pageNumber: 1,
            quote: "Early light",
          },
          createdAt: "2026-12-09T19:10:00.000Z",
          updatedAt: "2026-12-09T19:10:00.000Z",
        },
      ],
      notes: [
        {
          id: "note-real",
          type: "note",
          bookId: "book-real",
          highlightId: "hl-real",
          body: "Opening image.",
          createdAt: "2026-12-09T19:12:00.000Z",
          updatedAt: "2026-12-09T19:12:00.000Z",
        },
      ],
      bookmarks: [
        {
          id: "bm-real",
          type: "bookmark",
          bookId: "book-real",
          anchor: {
            cfi: "epubcfi(/6/4!/4/2/1:0)",
            chapterId: "chapter-1",
            pageNumber: 12,
          },
          label: "Chapter stop",
          createdAt: "2026-12-10T09:30:00.000Z",
        },
      ],
    };
    const repo = await SqliteLibraryRepository.open({ userDataDir, blobStore, seed });
    repos.push(repo);
    await repo.updateNarrationSettings("book-tombstone", { speed: 0.75 });
    await repo.saveSpokenPlace("book-tombstone", {
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      quote: "Tombstoned book spoken place.",
      sectionIndex: 1,
    });
    await repo.removeBook("book-tombstone");
    await repo.deleteBookmark("bm-real");
    await repo.updateNarrationSettings("book-real", { speed: 1.25, voiceId: "af_heart" });
    await repo.updateNarrationSettings("book-local-seed", { speed: 1.5 });
    await repo.createPronunciationEntry({ phrase: "Siobhan", respelling: "Shiv-awn" });
    await repo.createPronunciationEntry({
      phrase: "Kokoro",
      respelling: "ko-KO-ro",
      bookId: "book-real",
    });
    await repo.createPronunciationEntry({
      phrase: "Seedword",
      respelling: "Seed-word",
      bookId: "book-local-seed",
    });
    await repo.createPronunciationEntry({ phrase: "Retired", respelling: "Re-tired" });
    await repo.deletePronunciationEntry(pronunciationEntryId(null, "Retired"));
    await repo.saveSpokenPlace("book-real", {
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      quote: "A quiet desk.",
      sectionIndex: 2,
    });
    await repo.saveSpokenPlace("book-local-seed", {
      cfi: "epubcfi(/6/2!/4/2/1:0)",
      quote: "Seed sentence.",
      sectionIndex: 1,
    });
    return {
      repo,
      blobStore,
      userDataDir,
      epubReal,
      coverReal,
      epubRealSha,
      coverRealSha: coverRealRecord.sha256,
    };
  };

  it("exports a deterministic archive and validates or stages it without mutating local data", async () => {
    const { repo, epubReal, coverReal, epubRealSha, coverRealSha } = await createSeededRepository();
    const exportDir = createTempDir();
    const documentsDir = join(exportDir, "Documents");
    mkdirSync(documentsDir, { recursive: true });
    const archivePath = join(exportDir, "roundtrip.zip");

    let pickerDefaultPath = "";
    const result = await exportLibraryBackup({
      source: repo,
      documentsDir,
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      pickSavePath: async ({ defaultPath }) => {
        pickerDefaultPath = defaultPath;
        return archivePath;
      },
    });
    expect(result).toEqual({ status: "exported" });
    expect(pickerDefaultPath).toBe(join(documentsDir, "tranquility-library-backup-2026-12-20.zip"));

    const entries = await readZipEntries(archivePath);
    expect(entries.map(({ entry }) => entry.fileName)).toEqual([
      "manifest.json",
      "records.json",
      `blobs/epubs/${epubRealSha}.epub`,
      `blobs/covers/${coverRealSha}.png`,
    ]);

    const manifestBytes = entries[0]?.bytes;
    const recordsBytes = entries[1]?.bytes;
    const epubOut = entries[2]?.bytes;
    const coverOut = entries[3]?.bytes;
    if (!manifestBytes || !recordsBytes || !epubOut || !coverOut) {
      throw new Error("Expected archive entries");
    }
    const manifest = LibraryBackupManifestSchema.parse(JSON.parse(manifestBytes.toString("utf8")));
    expect(manifest).toMatchObject({
      format: "tranquility-library-backup",
      formatVersion: 5,
      createdAt: "2026-12-20T10:00:00.000Z",
      appVersion: "0.1.0",
      records: {
        path: "records.json",
        bytes: recordsBytes.length,
        sha256: sha256(recordsBytes),
      },
    });
    expect(manifest.blobs).toEqual([
      {
        kind: "epub",
        path: `blobs/epubs/${epubRealSha}.epub`,
        sha256: epubRealSha,
        bytes: epubReal.length,
      },
      {
        kind: "cover",
        path: `blobs/covers/${coverRealSha}.png`,
        sha256: coverRealSha,
        bytes: coverReal.length,
        ext: "png",
      },
    ]);
    expect(epubOut).toEqual(epubReal);
    expect(coverOut).toEqual(coverReal);

    const records = LibraryBackupRecordsSchema.parse(JSON.parse(recordsBytes.toString("utf8")));
    const repoRecords = SyncRecordsSchema.parse(repo.exportSyncRecords());
    // Format 5 backups predate Custom Voice records; format 6 adds them in its own change.
    expect(repoRecords.voices).toEqual([]);
    const { voices: _voices, ...repoRecordsWithoutVoices } = repoRecords;
    expect(records).toEqual(repoRecordsWithoutVoices);
    expect(records.highlightPalette.map((record) => record.id)).toEqual([
      "botanical-sage",
      "cerulean",
      "coral-rose",
      "iris-plum",
      "seafoam-teal",
    ]);
    expect(records.books.map((book) => book.id)).toEqual(["book-real", "book-tombstone"]);
    expect(records.books.find((book) => book.id === "book-tombstone")?.deletedAt).not.toBeNull();
    expect(records.bookmarks[0]?.deletedAt).not.toBeNull();
    expect(records.narrationSettings.map((record) => record.id)).toEqual([
      "book-real",
      "book-tombstone",
    ]);
    expect(
      records.narrationSettings.find((record) => record.id === "book-tombstone")?.deletedAt,
    ).not.toBeNull();
    expect(records.pronunciationEntries.some((record) => record.bookId === null)).toBe(true);
    expect(records.pronunciationEntries.some((record) => record.bookId === "book-real")).toBe(true);
    expect(
      records.pronunciationEntries.find(
        (record) => record.id === pronunciationEntryId(null, "Retired"),
      )?.deletedAt,
    ).not.toBeNull();
    expect(records.spokenPlaces.map((record) => record.id)).toEqual([
      "book-real",
      "book-tombstone",
    ]);
    expect(
      records.spokenPlaces.find((record) => record.id === "book-tombstone")?.deletedAt,
    ).not.toBeNull();
    expect(recordsBytes.toString("utf8")).not.toContain("book-local-seed");
    expect(recordsBytes.toString("utf8")).not.toContain("reader_formatting");
    expect(recordsBytes.toString("utf8")).not.toContain("pendingBlobs");
    expect(recordsBytes.toString("utf8")).toContain('"highlightPalette"');
    expect(recordsBytes.toString("utf8")).toContain('"pronunciationEntries"');
    expect(recordsBytes.toString("utf8")).toContain('"narrationSettings"');
    expect(recordsBytes.toString("utf8")).toContain('"spokenPlaces"');

    // Exporting again with the same clock produces identical entry order/content.
    const secondPath = join(exportDir, "second.zip");
    await expect(
      exportLibraryBackup({
        source: repo,
        documentsDir,
        appVersion: "0.1.0",
        now: () => new Date("2026-12-20T10:00:00.000Z"),
        pickSavePath: async () => secondPath,
      }),
    ).resolves.toEqual({ status: "exported" });
    const secondEntries = await readZipEntries(secondPath);
    expect(secondEntries.map(({ entry, bytes }) => ({ name: entry.fileName, bytes }))).toEqual(
      entries.map(({ entry, bytes }) => ({ name: entry.fileName, bytes })),
    );

    const validated = await validateLibraryBackupArchive(archivePath);
    expect(validated.status).toBe("valid");
    if (validated.status !== "valid") {
      throw new Error("Expected valid archive");
    }
    expect(validated.manifest).toEqual(manifest);
    expect(validated.records).toEqual(records);
    expect(validated.summary).toEqual({
      createdAt: "2026-12-20T10:00:00.000Z",
      books: 1,
      collections: 1,
      annotations: 2,
    });

    const stagingDir = join(exportDir, "staging");
    mkdirSync(stagingDir);
    const staged = await stageLibraryBackupArchive(archivePath, { stagingDir });
    expect(staged.status).toBe("valid");
    if (staged.status !== "valid") {
      throw new Error("Expected staged archive");
    }
    expect(staged.records).toEqual(records);
    expect(staged.stagedBlobs).toEqual([
      {
        kind: "epub",
        sha256: epubRealSha,
        bytes: epubReal.length,
        path: join(stagingDir, "blobs", "epubs", `${epubRealSha}.epub`),
      },
      {
        kind: "cover",
        sha256: coverRealSha,
        ext: "png",
        bytes: coverReal.length,
        path: join(stagingDir, "blobs", "covers", `${coverRealSha}.png`),
      },
    ]);
    const [stagedEpub, stagedCover] = staged.stagedBlobs;
    if (!stagedEpub || !stagedCover) {
      throw new Error("Expected staged blobs");
    }
    expect(readFileSync(stagedEpub.path)).toEqual(epubReal);
    expect(readFileSync(stagedCover.path)).toEqual(coverReal);
    expect(readdirSync(stagingDir).sort()).toEqual(["blobs"]);
    expect(DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxManifestBytes).toBeGreaterThanOrEqual(
      1024 * 1024,
    );
  });

  it("round-trips v5 nullable Collection parentId, Collection icons, and Highlight palette active/tombstone records", async () => {
    const { repo } = await createSeededRepository();
    const parent = await repo.createCollection({
      name: "Parent Collection",
      icon: { kind: "lucide", name: "book-heart", color: "#3A7D44" },
    });
    const child = await repo.createCollection({
      name: "Child Collection",
      parentId: parent.id,
      icon: { kind: "emoji", emoji: "📚" },
    });
    await repo.createCollection({ name: "Grandchild Collection", parentId: child.id });
    await repo.deleteCollection(child.id);
    const customPalette = await repo.createHighlightPaletteEntry({
      name: "Backup Blue",
      color: "#224466",
    });
    await repo.deleteHighlightPaletteEntry(customPalette.id);

    const exportDir = createTempDir();
    const archivePath = join(exportDir, "nested-collections.zip");
    await expect(
      exportLibraryBackup({
        source: repo,
        documentsDir: join(exportDir, "Documents"),
        appVersion: "0.1.0",
        now: () => new Date("2026-12-20T10:00:00.000Z"),
        pickSavePath: async () => archivePath,
      }),
    ).resolves.toEqual({ status: "exported" });

    const validated = await validateLibraryBackupArchive(archivePath);
    expect(validated.status).toBe("valid");
    if (validated.status !== "valid") {
      throw new Error("Expected valid archive");
    }
    expect(validated.manifest.formatVersion).toBe(5);
    const exportedRecords = repo.exportSyncRecords();
    expect(validated.records.collections).toEqual(exportedRecords.collections);
    expect(validated.records.highlightPalette).toEqual(exportedRecords.highlightPalette);
    expect(validated.records.highlightPalette).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: customPalette.id,
          name: "Backup Blue",
          color: "#224466",
          deletedAt: expect.any(String),
        }),
      ]),
    );
    const restoredParent = validated.records.collections.find((item) => item.id === parent.id);
    const restoredChild = validated.records.collections.find((item) => item.id === child.id);
    expect(restoredParent).toMatchObject({
      parentId: null,
      deletedAt: null,
      icon: { kind: "lucide", name: "book-heart", color: "#3a7d44" },
    });
    expect(restoredChild).toMatchObject({
      parentId: parent.id,
      icon: { kind: "emoji", emoji: "📚" },
    });
    expect(restoredChild?.deletedAt).not.toBeNull();
    const restoredGrandchild = validated.records.collections.find(
      (item) => item.name === "Grandchild Collection",
    );
    expect(restoredGrandchild).toMatchObject({ parentId: parent.id, deletedAt: null });
  });

  it("aborts export with pending-blobs when an active book's local blob is missing", async () => {
    const { repo, blobStore, epubRealSha } = await createSeededRepository();
    const exportDir = createTempDir();
    rmSync(blobStore.getEpubPath(epubRealSha));

    const targetPath = join(exportDir, "missing-blob.zip");
    const result = await exportLibraryBackup({
      source: repo,
      documentsDir: join(exportDir, "Documents"),
      appVersion: "0.1.0",
      now: () => new Date("2026-12-20T10:00:00.000Z"),
      pickSavePath: async () => targetPath,
    });

    expect(result).toMatchObject({ status: "error", reason: "pending-blobs" });
    expect(existsSync(targetPath)).toBe(false);
    expect(readdirSync(exportDir)).toEqual([]);
  });

  it("resolves the yazl writer through a production desktop dependency", async () => {
    const yazlModule = await import("yazl");
    expect(typeof yazlModule.ZipFile).toBe("function");
    const packageJson = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    expect(packageJson.dependencies?.yazl).toBeTruthy();
    expect(packageJson.devDependencies?.yazl).toBeUndefined();
  });
});
