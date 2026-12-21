import { join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

import { createSqliteRepositoryHarness } from "./helpers/sqlite-library-repository-fixtures.js";

describe("SQLite Library repository initialization and persistence", () => {
  const { createTempDir, openRepository, cleanup } = createSqliteRepositoryHarness();

  afterEach(cleanup);

  it("initializes library.db in WAL mode with sync-ready columns on all synced tables", async () => {
    const userDataDir = createTempDir();
    await openRepository({ userDataDir });

    // Verify WAL mode and sync-ready columns on all synced tables
    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const journalMode = inspectDb.pragma("journal_mode", { simple: true });
      expect(journalMode).toBe("wal");

      for (const table of [
        "books",
        "collections",
        "book_collections",
        "highlights",
        "notes",
        "bookmarks",
        "highlight_palette",
        "custom_voices",
        "reader_formatting",
      ]) {
        const cols = inspectDb.prepare(`PRAGMA table_info(${table})`).all() as Array<{
          name: string;
        }>;
        const names = cols.map((c) => c.name);
        expect(names).toEqual(
          expect.arrayContaining(["id", "updated_at", "deleted_at", "device_id"]),
        );
      }
    } finally {
      inspectDb.close();
    }
  });

  it("persists Collection assignments, reading progress, and Reader formatting across restarts", async () => {
    const userDataDir = createTempDir();
    const { repo: repo1 } = await openRepository({ userDataDir });

    const col = await repo1.createCollection({ name: "Stoicism" });
    const books = await repo1.listBooks();
    const targetBook = books[0];
    if (!targetBook) {
      throw new Error("Expected at least one seeded book");
    }
    const firstChapterId = targetBook.chapters[0]?.id ?? "ch-1";

    await repo1.assignBookToCollection(targetBook.id, col.id);
    await repo1.updateReadingProgress(targetBook.id, {
      currentPage: 12,
      currentChapterId: firstChapterId,
      currentCfi: "epubcfi(/6/4!/4/2/1:0)",
    });
    await repo1.updateReaderFormatting({ fontSizePx: 22, surfaceTheme: "warm" });

    repo1.close();

    // Reopen from disk and verify state survived
    const { repo: repo2 } = await openRepository({ userDataDir });

    const reloadedBook = await repo2.getBook(targetBook.id);
    expect(reloadedBook?.currentPage).toBe(12);
    expect(reloadedBook?.collectionIds).toContain(col.id);
    expect((await repo2.getReaderFormatting()).fontSizePx).toBe(22);
    expect((await repo2.getReaderFormatting()).surfaceTheme).toBe("warm");

    const resetFmt = await repo2.resetReaderFormatting();
    expect(resetFmt.fontSizePx).toBe(18);
  });

  it("seeds starter catalog only once and never re-seeds after user deletes all books", async () => {
    const userDataDir = createTempDir();
    const { repo: repo1 } = await openRepository({ userDataDir, seed: null });

    const initialBooks = await repo1.listBooks();
    expect(initialBooks.map((b) => b.id)).toEqual(["book-welcome-to-tranquility"]);
    expect(await repo1.listCollections()).toEqual([]);
    expect(await repo1.listAnnotations("book-welcome-to-tranquility")).toEqual([]);

    for (const book of initialBooks) {
      await repo1.removeBook(book.id);
    }
    expect(await repo1.listBooks()).toEqual([]);
    repo1.close();

    // Reopen: catalog must remain empty
    const { repo: repo2 } = await openRepository({ userDataDir, seed: null });
    expect(await repo2.listBooks()).toEqual([]);
  });
});
