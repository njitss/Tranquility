import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

import { TEST_LIBRARY_SEED } from "./helpers/library-fixtures.js";

import { createSqliteRepositoryHarness } from "./helpers/sqlite-library-repository-fixtures.js";

describe("SQLite Library repository Collections", () => {
  const { createTempDir, openRepository, forgetRepository, cleanup } =
    createSqliteRepositoryHarness();

  afterEach(cleanup);

  it("persists Collection icons across restarts and updates or clears them through one patch", async () => {
    const userDataDir = createTempDir();
    const { repo: repo1 } = await openRepository({ userDataDir, seed: TEST_LIBRARY_SEED });

    const lucide = await repo1.createCollection({
      name: "Lucide Icon",
      icon: { kind: "lucide", name: "book-open", color: "#3A7D44" },
    });
    expect(lucide.icon).toEqual({ kind: "lucide", name: "book-open", color: "#3a7d44" });

    const emoji = await repo1.createCollection({
      name: "Emoji Icon",
      icon: { kind: "emoji", emoji: "📚" },
    });
    expect(emoji.icon).toEqual({ kind: "emoji", emoji: "📚" });

    const renamed = await repo1.updateCollection(lucide.id, { name: "Renamed Icon" });
    expect(renamed.name).toBe("Renamed Icon");
    expect(renamed.icon).toEqual(lucide.icon);

    const cleared = await repo1.updateCollection(emoji.id, { icon: null });
    expect(cleared.icon).toBeNull();
    await expect(repo1.updateCollection(lucide.id, {})).rejects.toThrow();
    await expect(
      repo1.updateCollection(lucide.id, {
        icon: { kind: "lucide", name: "star", color: "not-a-color" },
      }),
    ).rejects.toThrow();

    const updated = await repo1.updateCollection(lucide.id, {
      icon: { kind: "lucide", name: "star", color: "#AA3344" },
    });
    expect(updated.icon).toEqual({ kind: "lucide", name: "star", color: "#aa3344" });

    const exported = repo1.exportSyncRecords();
    expect(exported.collections.find((collection) => collection.id === lucide.id)?.icon).toEqual({
      kind: "lucide",
      name: "star",
      color: "#aa3344",
    });
    expect(exported.collections.find((collection) => collection.id === emoji.id)?.icon).toBeNull();

    repo1.close();

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const row = inspectDb
        .prepare("SELECT icon_json FROM collections WHERE id = ?")
        .get(lucide.id) as { icon_json: string | null } | undefined;
      expect(JSON.parse(row?.icon_json ?? "null")).toEqual({
        kind: "lucide",
        name: "star",
        color: "#aa3344",
      });
    } finally {
      inspectDb.close();
    }

    const { repo: repo2 } = await openRepository({ userDataDir, seed: TEST_LIBRARY_SEED });
    const reloaded = await repo2.listCollections();
    expect(reloaded.find((collection) => collection.id === lucide.id)?.icon).toEqual({
      kind: "lucide",
      name: "star",
      color: "#aa3344",
    });
    expect(reloaded.find((collection) => collection.id === emoji.id)?.icon).toBeNull();
  });

  it("loads legacy plain-text emoji Collection icons as unset", async () => {
    const userDataDir = createTempDir();
    const { repo } = await openRepository({ userDataDir, seed: TEST_LIBRARY_SEED });
    const created = await repo.createCollection({ name: "Legacy Text Icon" });
    repo.close();

    const db = new Database(join(userDataDir, "library.db"));
    try {
      db.prepare("UPDATE collections SET icon_json = ? WHERE id = ?").run(
        JSON.stringify({ kind: "emoji", emoji: "a" }),
        created.id,
      );
    } finally {
      db.close();
    }

    const { repo: reopened } = await openRepository({
      userDataDir,
      seed: TEST_LIBRARY_SEED,
    });
    expect(
      (await reopened.listCollections()).find((item) => item.id === created.id)?.icon,
    ).toBeNull();
    expect(
      reopened.exportSyncRecords().collections.find((item) => item.id === created.id)?.icon,
    ).toBeNull();
  });

  it("renames, unassigns, and soft-deletes Collections with tombstones that persist across restarts", async () => {
    const userDataDir = createTempDir();
    const { repo: repo1 } = await openRepository({ userDataDir, seed: TEST_LIBRARY_SEED });

    const renamed = await repo1.updateCollection("col-beta", { name: "  Studio Craft  " });
    expect(renamed).toMatchObject({ id: "col-beta", name: "Studio Craft" });
    await expect(repo1.updateCollection("col-beta", { name: "   " })).rejects.toThrow();
    await expect(repo1.updateCollection("missing-col", { name: "Nope" })).rejects.toThrow(
      /Collection not found/i,
    );

    const beforeUnassign = await repo1.listBooks({ collectionId: "col-beta" });
    expect(beforeUnassign.some((book) => book.id === "book-sample-2")).toBe(true);
    await repo1.unassignBookFromCollection("book-sample-2", "col-beta");
    const unassigned = await repo1.getBook("book-sample-2");
    expect(unassigned?.collectionIds).not.toContain("col-beta");
    expect(
      (await repo1.listBooks({ collectionId: "col-beta" })).some((b) => b.id === "book-sample-2"),
    ).toBe(false);
    await repo1.unassignBookFromCollection("book-sample-2", "col-beta");
    await expect(repo1.unassignBookFromCollection("missing-book", "col-beta")).rejects.toThrow(
      /Book not found/i,
    );
    await expect(repo1.unassignBookFromCollection("book-sample-1", "missing-col")).rejects.toThrow(
      /Collection not found/i,
    );

    const sample1Annotations = await repo1.listAnnotations("book-sample-1");
    expect(sample1Annotations.length).toBeGreaterThan(0);
    await repo1.assignBookToCollection("book-sample-1", "col-beta");

    repo1.close();

    const inspectUnassign = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const unassignLink = inspectUnassign
        .prepare(
          "SELECT deleted_at, updated_at, device_id FROM book_collections WHERE book_id = ? AND collection_id = ?",
        )
        .get("book-sample-2", "col-beta") as {
        deleted_at: string | null;
        updated_at: string;
        device_id: string;
      };
      expect(unassignLink.deleted_at).not.toBeNull();
      expect(unassignLink.updated_at).toBeTruthy();
      expect(unassignLink.device_id).toBeTruthy();
    } finally {
      inspectUnassign.close();
    }

    const { repo: repo2 } = await openRepository({ userDataDir, seed: TEST_LIBRARY_SEED });
    expect((await repo2.listCollections()).find((c) => c.id === "col-beta")?.name).toBe(
      "Studio Craft",
    );
    expect((await repo2.getBook("book-sample-2"))?.collectionIds).not.toContain("col-beta");

    const reassigned = await repo2.assignBookToCollection("book-sample-2", "col-beta");
    expect(reassigned.collectionIds).toContain("col-beta");
    expect(
      (await repo2.listBooks({ collectionId: "col-beta" })).some((b) => b.id === "book-sample-2"),
    ).toBe(true);
    const inspectRevived = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const revivedLink = inspectRevived
        .prepare(
          "SELECT deleted_at, updated_at, device_id FROM book_collections WHERE book_id = ? AND collection_id = ?",
        )
        .get("book-sample-2", "col-beta") as {
        deleted_at: string | null;
        updated_at: string;
        device_id: string;
      };
      expect(revivedLink.deleted_at).toBeNull();
      expect(revivedLink.updated_at).toBeTruthy();
      expect(revivedLink.device_id).toBeTruthy();
    } finally {
      inspectRevived.close();
    }

    await repo2.deleteCollection("col-beta");
    expect((await repo2.listCollections()).some((c) => c.id === "col-beta")).toBe(false);
    expect(await repo2.listBooks({ collectionId: "col-beta" })).toEqual([]);
    const sample1AfterDelete = await repo2.getBook("book-sample-1");
    expect(sample1AfterDelete).not.toBeNull();
    expect(sample1AfterDelete?.collectionIds).not.toContain("col-beta");
    expect(await repo2.listAnnotations("book-sample-1")).toEqual(sample1Annotations);
    expect(await repo2.getBook("book-sample-3")).not.toBeNull();
    await expect(repo2.deleteCollection("col-beta")).rejects.toThrow(/Collection not found/i);
    await expect(repo2.updateCollection("col-beta", { name: "Ghost" })).rejects.toThrow(
      /Collection not found/i,
    );
    await expect(repo2.assignBookToCollection("book-sample-2", "col-beta")).rejects.toThrow(
      /Collection not found/i,
    );
    await expect(repo2.unassignBookFromCollection("book-sample-2", "col-beta")).rejects.toThrow(
      /Collection not found/i,
    );
    repo2.close();
    forgetRepository(repo2);

    const inspectDelete = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const collectionRow = inspectDelete
        .prepare("SELECT deleted_at, updated_at, device_id FROM collections WHERE id = ?")
        .get("col-beta") as {
        deleted_at: string | null;
        updated_at: string;
        device_id: string;
      };
      expect(collectionRow.deleted_at).not.toBeNull();
      expect(collectionRow.updated_at).toBeTruthy();
      expect(collectionRow.device_id).toBeTruthy();

      const activeLinks = inspectDelete
        .prepare(
          "SELECT COUNT(*) AS cnt FROM book_collections WHERE collection_id = ? AND deleted_at IS NULL",
        )
        .get("col-beta") as { cnt: number };
      expect(activeLinks.cnt).toBe(0);

      const deletedLinks = inspectDelete
        .prepare(
          "SELECT COUNT(*) AS cnt FROM book_collections WHERE collection_id = ? AND deleted_at IS NOT NULL",
        )
        .get("col-beta") as { cnt: number };
      expect(deletedLinks.cnt).toBeGreaterThanOrEqual(2);

      for (const bookId of ["book-sample-1", "book-sample-2", "book-sample-3"]) {
        const bookRow = inspectDelete
          .prepare("SELECT deleted_at FROM books WHERE id = ?")
          .get(bookId) as { deleted_at: string | null };
        expect(bookRow.deleted_at).toBeNull();
      }
      const activeAnnotations = inspectDelete
        .prepare("SELECT COUNT(*) AS cnt FROM highlights WHERE book_id = ? AND deleted_at IS NULL")
        .get("book-sample-1") as { cnt: number };
      expect(activeAnnotations.cnt).toBeGreaterThan(0);
    } finally {
      inspectDelete.close();
    }
  });

  it("assigns and unassigns book batches atomically in SQLite and rolls back on missing IDs", async () => {
    const userDataDir = createTempDir();
    const { repo } = await openRepository({ userDataDir, seed: TEST_LIBRARY_SEED });

    const collection = await repo.createCollection({ name: "Batch Reading" });
    const assigned = await repo.assignBooksToCollection(
      ["book-sample-1", "book-sample-2", "book-sample-1"],
      collection.id,
    );
    expect(assigned.map((book) => book.id)).toEqual(["book-sample-1", "book-sample-2"]);
    expect(assigned.every((book) => book.collectionIds.includes(collection.id))).toBe(true);
    expect((await repo.listBooks({ collectionId: collection.id })).map((book) => book.id)).toEqual([
      "book-sample-1",
      "book-sample-2",
    ]);

    await expect(
      repo.assignBooksToCollection(["book-sample-3", "missing-book"], collection.id),
    ).rejects.toThrow(/Book not found/i);
    expect((await repo.getBook("book-sample-3"))?.collectionIds).not.toContain(collection.id);
    await expect(repo.assignBooksToCollection(["book-sample-1"], "missing-col")).rejects.toThrow(
      /Collection not found/i,
    );

    await expect(
      repo.unassignBooksFromCollection(["book-sample-1", "missing-book"], collection.id),
    ).rejects.toThrow(/Book not found/i);
    expect((await repo.getBook("book-sample-1"))?.collectionIds).toContain(collection.id);
    expect((await repo.getBook("book-sample-2"))?.collectionIds).toContain(collection.id);

    const unassigned = await repo.unassignBooksFromCollection(
      ["book-sample-1", "book-sample-2", "book-sample-1"],
      collection.id,
    );
    expect(unassigned.map((book) => book.id)).toEqual(["book-sample-1", "book-sample-2"]);
    expect(unassigned.every((book) => !book.collectionIds.includes(collection.id))).toBe(true);
    expect(await repo.listBooks({ collectionId: collection.id })).toEqual([]);
  });

  it("rolls back earlier batch writes when a later write fails inside the SQLite transaction", async () => {
    const userDataDir = createTempDir();
    const { repo } = await openRepository({ userDataDir, seed: TEST_LIBRARY_SEED });

    const collection = await repo.createCollection({ name: "Rollback Reading" });
    const adminDb = new Database(join(userDataDir, "library.db"));
    try {
      adminDb.exec(`
        CREATE TRIGGER fail_batch_assign
        BEFORE INSERT ON book_collections
        WHEN NEW.book_id = 'book-sample-2' AND NEW.collection_id = '${collection.id}'
        BEGIN
          SELECT RAISE(ABORT, 'forced batch assign failure');
        END;
      `);
      await expect(
        repo.assignBooksToCollection(["book-sample-1", "book-sample-2"], collection.id),
      ).rejects.toThrow(/forced batch assign failure/i);
      expect((await repo.getBook("book-sample-1"))?.collectionIds).not.toContain(collection.id);
      expect(await repo.listBooks({ collectionId: collection.id })).toEqual([]);
      adminDb.exec("DROP TRIGGER fail_batch_assign");

      await repo.assignBooksToCollection(["book-sample-1", "book-sample-2"], collection.id);
      adminDb.exec(`
        CREATE TRIGGER fail_batch_unassign
        BEFORE UPDATE ON book_collections
        WHEN OLD.book_id = 'book-sample-2' AND OLD.collection_id = '${collection.id}'
        BEGIN
          SELECT RAISE(ABORT, 'forced batch unassign failure');
        END;
      `);
      await expect(
        repo.unassignBooksFromCollection(["book-sample-1", "book-sample-2"], collection.id),
      ).rejects.toThrow(/forced batch unassign failure/i);
      expect((await repo.getBook("book-sample-1"))?.collectionIds).toContain(collection.id);
      expect((await repo.getBook("book-sample-2"))?.collectionIds).toContain(collection.id);
      expect(
        (await repo.listBooks({ collectionId: collection.id })).map((book) => book.id).sort(),
      ).toEqual(["book-sample-1", "book-sample-2"]);
    } finally {
      adminDb.close();
    }
  });
});
