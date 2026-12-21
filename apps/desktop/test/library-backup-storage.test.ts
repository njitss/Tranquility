import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Book, LibrarySeedData } from "@tranquility/shared";
import { SyncRecordsSchema } from "@tranquility/shared";
import { afterEach, describe, expect, it } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { CustomVoiceStore } from "../src/main/core/custom-voice-store.js";
import { SqliteLibraryRepository } from "../src/main/core/sqlite-library-repository.js";
import { createTestVoiceWav } from "./helpers/custom-voice-fixtures.js";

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

describe("SQLite Library backup storage source", () => {
  const tempDirs: string[] = [];
  const repos: SqliteLibraryRepository[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-backup-source-"));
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

  it("reads syncable records and only active referenced blobs inside the repository port", async () => {
    const userDataDir = createTempDir();
    const sourceDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);

    const epubA = Buffer.from("epub-a-bytes");
    const epubB = Buffer.from("epub-b-bytes");
    const epubTombstone = Buffer.from("epub-tombstone-bytes");
    const coverShared = Buffer.from("shared-cover-bytes");
    const coverTombstone = Buffer.from("tombstone-cover-bytes");
    const writeBlobFile = (name: string, bytes: Buffer): string => {
      const filePath = join(sourceDir, name);
      writeFileSync(filePath, bytes);
      return filePath;
    };
    const epubASha = blobStore.putEpubFromFile(writeBlobFile("a.epub", epubA)).sha256;
    const epubBSha = blobStore.putEpubFromFile(writeBlobFile("b.epub", epubB)).sha256;
    const epubTombstoneSha = blobStore.putEpubFromFile(
      writeBlobFile("t.epub", epubTombstone),
    ).sha256;
    const coverSharedRecord = blobStore.putCover(coverShared, "png");
    const coverTombstoneRecord = blobStore.putCover(coverTombstone, "jpg");

    const seedBook = { ...makeBook("book-local-seed", "f".repeat(64), null), epubSha256: null };
    const seed: LibrarySeedData = {
      books: [
        makeBook("book-a", epubASha, {
          sha: coverSharedRecord.sha256,
          ext: coverSharedRecord.ext,
        }),
        makeBook("book-b", epubBSha, {
          sha: coverSharedRecord.sha256,
          ext: coverSharedRecord.ext,
        }),
        makeBook("book-tombstone", epubTombstoneSha, {
          sha: coverTombstoneRecord.sha256,
          ext: coverTombstoneRecord.ext,
        }),
        seedBook,
      ],
      collections: [
        { id: "col-a", name: "Field Notes", parentId: null, createdAt: "2026-11-15T10:00:00.000Z" },
      ],
      highlights: [],
      notes: [],
      bookmarks: [],
    };
    const repo = await SqliteLibraryRepository.open({ userDataDir, blobStore, seed });
    repos.push(repo);

    await repo.removeBook("book-tombstone");

    const source = repo.readLibraryBackupSource();
    const records = SyncRecordsSchema.parse(source.records);
    expect(records.books.map((book) => book.id)).toEqual(["book-a", "book-b", "book-tombstone"]);
    expect(records.books.find((book) => book.id === "book-tombstone")?.deletedAt).not.toBeNull();
    expect(records.books.some((book) => book.id === "book-local-seed")).toBe(false);

    const expectedEpubShas = [epubASha, epubBSha].sort((a, b) => a.localeCompare(b));
    expect(
      source.blobs.map((blob) => ({ kind: blob.kind, sha256: blob.sha256, ext: blob.ext })),
    ).toEqual([
      ...expectedEpubShas.map((sha256) => ({ kind: "epub", sha256, ext: undefined })),
      {
        kind: "cover",
        sha256: coverSharedRecord.sha256,
        ext: coverSharedRecord.ext,
      },
    ]);
    expect(source.blobs.map((blob) => blob.path)).toEqual([
      ...expectedEpubShas.map((sha256) => blobStore.getEpubPath(sha256)),
      blobStore.getCoverPath(coverSharedRecord.sha256, coverSharedRecord.ext),
    ]);
    expect(JSON.stringify(source.records)).not.toContain("book-local-seed");
    expect(JSON.stringify(source.blobs)).not.toContain(coverTombstoneRecord.sha256);
    expect(sha256(epubA)).toBe(epubASha);
  });

  it("includes active Custom Voice audio blobs once per shared hash and excludes tombstoned voices", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore,
      seed: { books: [], collections: [], highlights: [], notes: [], bookmarks: [] },
    });
    repos.push(repo);
    const voiceStore = new CustomVoiceStore({
      voicesDir: join(userDataDir, "voices"),
      repository: repo,
    });
    const sharedWav = createTestVoiceWav({ durationSec: 4, noise: true });
    const sharedSha = sha256(sharedWav);
    const first = voiceStore.create({
      name: "First Voice",
      language: "en",
      source: "designed",
      wavBytes: sharedWav,
    });
    const second = voiceStore.create({
      name: "Second Voice",
      language: "en",
      source: "cloned",
      wavBytes: sharedWav,
    });
    const retiredWav = createTestVoiceWav({ durationSec: 5, noise: true });
    const retiredSha = sha256(retiredWav);
    const retired = voiceStore.create({
      name: "Retired Voice",
      language: "en",
      source: "cloned",
      wavBytes: retiredWav,
    });
    expect(voiceStore.delete(retired.id)).toBe(true);
    blobStore.putVoiceBytes(retiredWav);

    const source = repo.readLibraryBackupSource();
    const records = SyncRecordsSchema.parse(source.records);
    expect(records.voices.map((voice) => voice.id).sort()).toEqual(
      [first.id, second.id, retired.id].sort(),
    );
    expect(records.voices.find((voice) => voice.id === retired.id)?.deletedAt).not.toBeNull();
    expect(
      source.blobs
        .filter((blob) => blob.kind === "voice")
        .map((blob) => ({ kind: blob.kind, sha256: blob.sha256, path: blob.path })),
    ).toEqual([{ kind: "voice", sha256: sharedSha, path: blobStore.getVoicePath(sharedSha) }]);
    expect(source.blobs.some((blob) => blob.sha256 === retiredSha)).toBe(false);
  });
});
