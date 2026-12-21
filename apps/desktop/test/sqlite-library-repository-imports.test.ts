import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { parseEpubFile } from "../src/main/core/epub-parser.js";

import { writeExplodedEpubDirectory } from "./helpers/exploded-epub-helper.js";

import {
  createExplodedEpubEntries,
  createMinimalEpubBuffer,
  createSqliteRepositoryHarness,
} from "./helpers/sqlite-library-repository-fixtures.js";

describe("SQLite Library repository EPUB imports", () => {
  const { createTempDir, openRepository, cleanup } = createSqliteRepositoryHarness();

  afterEach(cleanup);

  it("imports valid EPUBs, deduplicates active imports, restores soft-deleted ones, and rejects invalid files atomically", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    let pickedPaths: string[] | null = null;
    const { repo } = await openRepository({
      userDataDir,
      blobStore,
      seed: null,
      pickEpubFiles: async () => pickedPaths,
    });

    // 1. Cancelled picker
    expect(await repo.importEpub()).toMatchObject({ status: "cancelled" });

    // 2. Invalid file -> error, no DB/blob changes
    const badPath = join(userDataDir, "bad.epub");
    writeFileSync(badPath, "not-an-epub");
    const beforeCount = (await repo.listBooks()).length;
    const errRes = await repo.importEpub(badPath);
    expect(errRes.status).toBe("error");
    expect((await repo.listBooks()).length).toBe(beforeCount);

    // 3. Valid EPUB import via picker
    const validPath = join(userDataDir, "stoic.epub");
    writeFileSync(validPath, createMinimalEpubBuffer("Discourses", "Epictetus", "Philosophy"));
    pickedPaths = [validPath];
    const imported = await repo.importEpub();
    expect(imported.status).toBe("imported");
    if (imported.status !== "imported") {
      throw new Error("Expected imported");
    }
    expect(imported.book.title).toBe("Discourses");
    expect(imported.book.author).toBe("Epictetus");
    expect(imported.book.category).toBe("Philosophy");
    if (!imported.book.epubSha256) {
      throw new Error("Expected epubSha256");
    }
    expect(blobStore.hasEpub(imported.book.epubSha256)).toBe(true);

    // 4. Active duplicate -> returns existing book without duplicating
    const dup = await repo.importEpub(validPath);
    expect(dup.status).toBe("duplicate");
    if (dup.status !== "duplicate") {
      throw new Error("Expected duplicate");
    }
    expect(dup.book.id).toBe(imported.book.id);

    // 5. Soft-delete then re-import -> restored
    await repo.removeBook(imported.book.id);
    expect(await repo.getBook(imported.book.id)).toBeNull();
    const restored = await repo.importEpub(validPath);
    expect(restored.status).toBe("restored");
    if (restored.status !== "restored") {
      throw new Error("Expected restored");
    }
    expect(restored.book.id).toBe(imported.book.id);
    expect(await repo.getBook(imported.book.id)).not.toBeNull();
  });

  it("imports multiple selected EPUBs in order with per-file restore, duplicate, and error outcomes without aborting", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    let pickedPaths: string[] | null = null;
    const pickEpubFiles = vi.fn(async () => pickedPaths);
    const { repo } = await openRepository({
      userDataDir,
      blobStore,
      seed: null,
      pickEpubFiles,
    });

    const restorePath = join(userDataDir, "revive.epub");
    const activePath = join(userDataDir, "active.epub");
    const newPath = join(userDataDir, "new.epub");
    const badPath = join(userDataDir, "bad.epub");
    writeFileSync(restorePath, createMinimalEpubBuffer("Revive", "Author A", "Fiction"));
    writeFileSync(activePath, createMinimalEpubBuffer("Active Dup", "Author B", "History"));
    writeFileSync(newPath, createMinimalEpubBuffer("Batch New", "Author C", "Science"));
    writeFileSync(badPath, "not-an-epub");

    const restoreSeed = await repo.importEpub(restorePath);
    const activeSeed = await repo.importEpub(activePath);
    if (restoreSeed.status !== "imported" || activeSeed.status !== "imported") {
      throw new Error("Expected seeded imports to succeed");
    }
    await repo.removeBook(restoreSeed.book.id);
    const countBeforeBatch = (await repo.listBooks()).length;

    pickedPaths = [restorePath, badPath, activePath, newPath];
    const batch = await repo.importEpubs();

    expect(pickEpubFiles).toHaveBeenCalledTimes(1);
    expect(batch.status).toBe("completed");
    if (batch.status !== "completed") {
      throw new Error("Expected completed batch");
    }
    expect(batch.results.map((result) => result.status)).toEqual([
      "restored",
      "error",
      "duplicate",
      "imported",
    ]);
    expect(batch.results.map((result) => result.filePath)).toEqual([
      restorePath,
      badPath,
      activePath,
      newPath,
    ]);
    expect(batch.results[0]).toMatchObject({
      status: "restored",
      book: { id: restoreSeed.book.id, title: "Revive" },
    });
    expect(batch.results[1]).toMatchObject({
      status: "error",
      filePath: badPath,
      message: expect.stringContaining("Invalid EPUB archive"),
    });
    expect(batch.results[2]).toMatchObject({
      status: "duplicate",
      book: { id: activeSeed.book.id, title: "Active Dup" },
    });
    const imported = batch.results[3];
    if (!imported || imported.status !== "imported") {
      throw new Error("Expected imported result");
    }
    expect(imported.book.title).toBe("Batch New");
    if (!imported.book.epubSha256) {
      throw new Error("Expected epubSha256");
    }
    expect(blobStore.hasEpub(imported.book.epubSha256)).toBe(true);

    const booksAfterBatch = await repo.listBooks();
    expect(booksAfterBatch.length).toBe(countBeforeBatch + 2);
    expect(booksAfterBatch.map((book) => book.title)).toEqual(
      expect.arrayContaining(["Active Dup", "Batch New", "Revive"]),
    );
    expect(await repo.getBook(restoreSeed.book.id)).not.toBeNull();

    // Explicit paths do not reopen the picker and an empty/array cancel no-ops.
    pickEpubFiles.mockClear();
    const explicit = await repo.importEpubs([badPath]);
    expect(pickEpubFiles).not.toHaveBeenCalled();
    expect(explicit).toMatchObject({
      status: "completed",
      results: [{ status: "error", filePath: badPath }],
    });

    pickedPaths = null;
    await expect(repo.importEpubs()).resolves.toMatchObject({ status: "cancelled" });
    pickedPaths = [];
    await expect(repo.importEpubs()).resolves.toMatchObject({ status: "cancelled" });
    await expect(repo.importEpubs([])).resolves.toMatchObject({ status: "cancelled" });
  });

  it("imports an exploded EPUB package directory into a deterministic stored EPUB blob and deduplicates reimports", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const { repo } = await openRepository({ userDataDir, blobStore, seed: null });
    const coverBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const explodedDir = writeExplodedEpubDirectory(
      userDataDir,
      "The Hobbit.epub",
      createExplodedEpubEntries("The Hobbit", "J. R. R. Tolkien", "Fantasy", coverBytes),
    );

    const imported = await repo.importEpub(explodedDir);
    expect(imported.status).toBe("imported");
    if (imported.status !== "imported") {
      throw new Error("Expected imported");
    }
    expect(imported.filePath).toBe(explodedDir);
    expect(imported.book).toMatchObject({
      title: "The Hobbit",
      author: "J. R. R. Tolkien",
      category: "Fantasy",
    });
    if (!imported.book.epubSha256 || !imported.book.coverSha256) {
      throw new Error("Expected EPUB and cover digests");
    }
    const storedPath = blobStore.getEpubPath(imported.book.epubSha256);
    expect(existsSync(storedPath)).toBe(true);
    const storedBytes = readFileSync(storedPath);
    expect(createHash("sha256").update(storedBytes).digest("hex")).toBe(imported.book.epubSha256);
    expect(blobStore.hasCover(imported.book.coverSha256, "png")).toBe(true);

    const storedParsed = await parseEpubFile(storedPath);
    expect(storedParsed).toMatchObject({
      title: "The Hobbit",
      author: "J. R. R. Tolkien",
      category: "Fantasy",
      language: "en",
    });
    expect(storedParsed.cover).not.toBeNull();
    expect(Buffer.from(storedParsed.cover?.bytes ?? []).equals(Buffer.from(coverBytes))).toBe(true);

    const duplicate = await repo.importEpub(explodedDir);
    expect(duplicate).toMatchObject({
      status: "duplicate",
      filePath: explodedDir,
      book: { id: imported.book.id, epubSha256: imported.book.epubSha256 },
    });
    expect((await repo.listBooks()).filter((book) => book.title === "The Hobbit")).toHaveLength(1);

    await repo.removeBook(imported.book.id);
    const restored = await repo.importEpub(explodedDir);
    expect(restored).toMatchObject({
      status: "restored",
      filePath: explodedDir,
      book: { id: imported.book.id, epubSha256: imported.book.epubSha256 },
    });
    expect(await repo.getBook(imported.book.id)).not.toBeNull();
  });

  it("imports mixed batches of zip EPUBs, exploded EPUB directories, duplicates, and malformed directories in order", async () => {
    const userDataDir = createTempDir();
    const blobStore = new BookBlobStore(userDataDir);
    const { repo } = await openRepository({ userDataDir, blobStore, seed: null });
    const coverBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

    const regularPath = join(userDataDir, "regular.epub");
    writeFileSync(regularPath, createMinimalEpubBuffer("Regular Zip", "Author A", "Fiction"));
    const explodedDir = writeExplodedEpubDirectory(
      userDataDir,
      "Exploded Book.epub",
      createExplodedEpubEntries("Exploded Book", "Author B", "History", coverBytes),
    );
    const restoreDir = writeExplodedEpubDirectory(
      userDataDir,
      "Restore Book.epub",
      createExplodedEpubEntries("Restore Book", "Author C", "Science", coverBytes),
    );
    const malformedDir = writeExplodedEpubDirectory(userDataDir, "Malformed.epub", [
      { name: "notes.txt", data: "not an EPUB package" },
    ]);
    const badPath = join(userDataDir, "bad.epub");
    writeFileSync(badPath, "not-an-epub");

    const regularSeed = await repo.importEpub(regularPath);
    const restoreSeed = await repo.importEpub(restoreDir);
    if (regularSeed.status !== "imported" || restoreSeed.status !== "imported") {
      throw new Error("Expected seeded imports to succeed");
    }
    await repo.removeBook(restoreSeed.book.id);
    const countBeforeBatch = (await repo.listBooks()).length;

    const batch = await repo.importEpubs([
      explodedDir,
      malformedDir,
      regularPath,
      restoreDir,
      explodedDir,
      badPath,
    ]);

    expect(batch.status).toBe("completed");
    if (batch.status !== "completed") {
      throw new Error("Expected completed batch");
    }
    expect(batch.results.map((result) => result.status)).toEqual([
      "imported",
      "error",
      "duplicate",
      "restored",
      "duplicate",
      "error",
    ]);
    expect(batch.results.map((result) => result.filePath)).toEqual([
      explodedDir,
      malformedDir,
      regularPath,
      restoreDir,
      explodedDir,
      badPath,
    ]);
    const imported = batch.results[0];
    if (!imported || imported.status !== "imported") {
      throw new Error("Expected imported result");
    }
    expect(imported.book).toMatchObject({
      title: "Exploded Book",
      author: "Author B",
      category: "History",
    });
    if (!imported.book.epubSha256) {
      throw new Error("Expected epubSha256");
    }
    expect(blobStore.hasEpub(imported.book.epubSha256)).toBe(true);
    expect(batch.results[1]).toMatchObject({
      status: "error",
      filePath: malformedDir,
      message: expect.stringMatching(/missing META-INF\/container\.xml/i),
    });
    expect(batch.results[1]?.message).not.toMatch(/EISDIR/);
    expect(batch.results[2]).toMatchObject({
      status: "duplicate",
      book: { id: regularSeed.book.id, title: "Regular Zip" },
    });
    expect(batch.results[3]).toMatchObject({
      status: "restored",
      book: { id: restoreSeed.book.id, title: "Restore Book" },
    });
    expect(batch.results[4]).toMatchObject({
      status: "duplicate",
      book: { id: imported.book.id, title: "Exploded Book" },
    });
    expect(batch.results[5]).toMatchObject({
      status: "error",
      filePath: badPath,
      message: expect.stringContaining("Invalid EPUB archive"),
    });

    const booksAfterBatch = await repo.listBooks();
    expect(booksAfterBatch).toHaveLength(countBeforeBatch + 2);
    expect(booksAfterBatch.map((book) => book.title)).toEqual(
      expect.arrayContaining(["Regular Zip", "Exploded Book", "Restore Book"]),
    );
    expect(await repo.getBook(restoreSeed.book.id)).not.toBeNull();
  });
});
