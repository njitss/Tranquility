import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";

import { TEST_LIBRARY_SEED } from "./helpers/library-fixtures.js";

import { createSqliteRepositoryHarness } from "./helpers/sqlite-library-repository-fixtures.js";

describe("SQLite Library repository Book metadata and covers", () => {
  const { createTempDir, openRepository, forgetRepository, cleanup } =
    createSqliteRepositoryHarness();

  afterEach(cleanup);

  it("updates Book metadata and cover blobs, cleaning up unreferenced old covers", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const { repo } = await openRepository({ userDataDir, blobStore, seed: TEST_LIBRARY_SEED });

    const firstCoverBase64 = Buffer.from("first-cover-bytes").toString("base64");
    const firstUpdated = await repo.updateBook("book-sample-1", {
      title: "  New Title  ",
      author: "  New Author  ",
      category: "  New Category  ",
      cover: { bytesBase64: firstCoverBase64, ext: ".PNG" },
    });
    expect(firstUpdated).toMatchObject({
      id: "book-sample-1",
      title: "New Title",
      author: "New Author",
      category: "New Category",
      coverExt: "png",
    });
    expect(firstUpdated.coverSha256).toMatch(/^[a-f0-9]{64}$/);
    const firstCoverPath = blobStore.getCoverPath(firstUpdated.coverSha256 ?? "", "png");
    expect(existsSync(firstCoverPath)).toBe(true);

    // Replacing the cover writes the new blob and deletes the now-unreferenced old cover.
    const secondCoverBase64 = Buffer.from("second-cover-bytes").toString("base64");
    const replaced = await repo.updateBook("book-sample-1", {
      cover: { bytesBase64: secondCoverBase64, ext: "jpg" },
    });
    expect(replaced.coverExt).toBe("jpg");
    expect(replaced.coverSha256).not.toBe(firstUpdated.coverSha256);
    expect(existsSync(firstCoverPath)).toBe(false);
    const secondCoverPath = blobStore.getCoverPath(replaced.coverSha256 ?? "", "jpg");
    expect(existsSync(secondCoverPath)).toBe(true);

    // Invalid cover payloads do not mutate the Book row.
    await expect(
      repo.updateBook("book-sample-1", {
        cover: { bytesBase64: "!!!", ext: "png" },
      }),
    ).rejects.toThrow();
    await expect(
      repo.updateBook("book-sample-1", {
        cover: { bytesBase64: "Y292ZXI=", ext: "exe" },
      }),
    ).rejects.toThrow();
    expect(await repo.getBook("book-sample-1")).toEqual(replaced);

    // Removing the cover clears metadata and removes the unreferenced blob.
    const removed = await repo.updateBook("book-sample-1", { cover: null });
    expect(removed.coverSha256).toBeNull();
    expect(removed.coverExt).toBeNull();
    expect(existsSync(secondCoverPath)).toBe(false);

    // Persisted changes survive reopening the database.
    repo.close();
    forgetRepository(repo);
    const { repo: reopened } = await openRepository({
      userDataDir,
      blobStore,
      seed: TEST_LIBRARY_SEED,
    });
    expect(await reopened.getBook("book-sample-1")).toMatchObject({
      title: "New Title",
      author: "New Author",
      category: "New Category",
      coverSha256: null,
      coverExt: null,
    });
  });

  it("replaces a Book cover with a large-ish JPEG, preserving metadata and tone and syncing new cover refs", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const baseBook = TEST_LIBRARY_SEED.books?.[0];
    if (!baseBook) {
      throw new Error("Expected fixture Book");
    }
    const epubBlob = blobStore.putEpubBytes(Buffer.from("large-cover-epub"));
    const { repo } = await openRepository({
      userDataDir,
      blobStore,
      seed: {
        ...TEST_LIBRARY_SEED,
        books: [
          {
            ...structuredClone(baseBook),
            id: "book-sample-1",
            epubSha256: epubBlob.sha256,
            coverSha256: null,
            coverExt: null,
            collectionIds: [],
            pendingBlobs: [],
          },
        ],
      },
    });
    const before = await repo.getBook("book-sample-1");
    if (!before) {
      throw new Error("Expected seeded book-sample-1");
    }

    const firstCover = Buffer.from("initial-cover-bytes");
    const firstUpdate = await repo.updateBook("book-sample-1", {
      cover: { bytesBase64: firstCover.toString("base64"), ext: "png" },
    });
    const firstCoverPath = blobStore.getCoverPath(firstUpdate.coverSha256 ?? "", "png");

    const largeCoverBytes = Buffer.alloc(3_500_000);
    largeCoverBytes[0] = 0xff;
    largeCoverBytes[1] = 0xd8;
    largeCoverBytes[2] = 0xff;
    largeCoverBytes[3] = 0xe0;
    for (let index = 4; index < largeCoverBytes.length; index += 1) {
      largeCoverBytes[index] = (index * 31 + 7) & 0xff;
    }
    const largeCoverSha = createHash("sha256").update(largeCoverBytes).digest("hex");
    const replaced = await repo.updateBook("book-sample-1", {
      title: "  Renamed With Large Cover  ",
      author: "  Preserved Author  ",
      category: "  Preserved Category  ",
      cover: { bytesBase64: largeCoverBytes.toString("base64"), ext: "jpg" },
    });

    expect(replaced).toMatchObject({
      id: "book-sample-1",
      title: "Renamed With Large Cover",
      author: "Preserved Author",
      category: "Preserved Category",
      coverTone: before.coverTone,
      coverSha256: largeCoverSha,
      coverExt: "jpg",
    });
    expect(existsSync(firstCoverPath)).toBe(false);
    const newCoverPath = blobStore.getCoverPath(largeCoverSha, "jpg");
    expect(existsSync(newCoverPath)).toBe(true);
    expect(readFileSync(newCoverPath).equals(largeCoverBytes)).toBe(true);

    const syncedBook = repo
      .exportSyncRecords()
      .books.find((record) => record.id === "book-sample-1");
    expect(syncedBook).toMatchObject({
      coverSha256: largeCoverSha,
      coverExt: "jpg",
    });
    expect(
      repo
        .readLibraryBackupSource()
        .blobs.some(
          (blob) =>
            blob.kind === "cover" &&
            blob.sha256 === largeCoverSha &&
            blob.ext === "jpg" &&
            blob.path === newCoverPath,
        ),
    ).toBe(true);

    repo.close();
    forgetRepository(repo);
    const { repo: reopened } = await openRepository({
      userDataDir,
      blobStore,
      seed: {
        ...TEST_LIBRARY_SEED,
        books: [
          {
            ...structuredClone(baseBook),
            id: "book-sample-1",
            epubSha256: epubBlob.sha256,
            coverSha256: null,
            coverExt: null,
            collectionIds: [],
            pendingBlobs: [],
          },
        ],
      },
    });
    expect(await reopened.getBook("book-sample-1")).toMatchObject({
      title: "Renamed With Large Cover",
      author: "Preserved Author",
      category: "Preserved Category",
      coverTone: before.coverTone,
      coverSha256: largeCoverSha,
      coverExt: "jpg",
      pendingBlobs: [],
    });
  });

  it("rolls back a failed cover update, cleans up the new blob, and keeps the old cover and metadata", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const { repo } = await openRepository({ userDataDir, blobStore, seed: TEST_LIBRARY_SEED });
    const existing = await repo.updateBook("book-sample-1", {
      cover: { bytesBase64: Buffer.from("existing-cover").toString("base64"), ext: "png" },
    });
    const existingPath = blobStore.getCoverPath(
      existing.coverSha256 ?? "",
      existing.coverExt ?? "",
    );
    const newCoverBytes = Buffer.from("failed-replacement-cover");
    const newCoverSha = createHash("sha256").update(newCoverBytes).digest("hex");
    const newCoverPath = blobStore.getCoverPath(newCoverSha, "jpg");

    const triggerDb = new Database(join(userDataDir, "library.db"));
    triggerDb.exec(`
      CREATE TRIGGER fail_book_update
      BEFORE UPDATE ON books
      BEGIN
        SELECT RAISE(ABORT, 'forced update failure');
      END;
    `);
    try {
      await expect(
        repo.updateBook("book-sample-1", {
          title: "Should Not Persist",
          cover: { bytesBase64: newCoverBytes.toString("base64"), ext: "jpg" },
        }),
      ).rejects.toThrow(/forced update failure/i);
    } finally {
      triggerDb.exec("DROP TRIGGER fail_book_update");
      triggerDb.close();
    }

    expect(existsSync(existingPath)).toBe(true);
    expect(existsSync(newCoverPath)).toBe(false);
    expect(await repo.getBook("book-sample-1")).toEqual(existing);
  });

  it("keeps an old cover blob when another Book still references it", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const { repo } = await openRepository({ userDataDir, blobStore, seed: TEST_LIBRARY_SEED });
    const sharedCover = Buffer.from("shared-cover-bytes").toString("base64");
    const first = await repo.updateBook("book-sample-1", {
      cover: { bytesBase64: sharedCover, ext: "png" },
    });
    await repo.updateBook("book-sample-2", {
      cover: { bytesBase64: sharedCover, ext: "png" },
    });
    const sharedPath = blobStore.getCoverPath(first.coverSha256 ?? "", "png");

    const replaced = await repo.updateBook("book-sample-1", {
      cover: { bytesBase64: Buffer.from("new-first-cover").toString("base64"), ext: "jpg" },
    });

    expect(replaced.coverSha256).not.toBe(first.coverSha256);
    expect(existsSync(sharedPath)).toBe(true);
    expect((await repo.getBook("book-sample-2"))?.coverSha256).toBe(first.coverSha256);
  });
});
