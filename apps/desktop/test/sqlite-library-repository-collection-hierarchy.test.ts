import { join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

import { TEST_LIBRARY_SEED } from "./helpers/library-fixtures.js";

import { createSqliteRepositoryHarness } from "./helpers/sqlite-library-repository-fixtures.js";

describe("SQLite Library repository Collection hierarchy", () => {
  const { createTempDir, openRepository, forgetRepository, cleanup } =
    createSqliteRepositoryHarness();

  afterEach(cleanup);

  it("persists nested Collections, cycle-free moves, same-parent no-ops, and reopen behavior", async () => {
    const userDataDir = createTempDir();
    const { repo: repo1 } = await openRepository({ userDataDir, seed: TEST_LIBRARY_SEED });

    const parent = await repo1.createCollection({ name: "Parent" });
    const otherRoot = await repo1.createCollection({ name: "Other Root", parentId: null });
    const child = await repo1.createCollection({ name: "Child", parentId: parent.id });
    const grandchild = await repo1.createCollection({ name: "Grandchild", parentId: child.id });
    expect(parent.parentId).toBeNull();
    expect(child.parentId).toBe(parent.id);
    expect(Object.keys(parent).sort()).toEqual(["createdAt", "icon", "id", "name", "parentId"]);

    await repo1.assignBookToCollection("book-sample-1", child.id);

    await expect(
      repo1.createCollection({ name: "Missing Parent Child", parentId: "missing-parent" }),
    ).rejects.toThrow(/Collection not found/i);
    await expect(repo1.moveCollection(child.id, { parentId: child.id })).rejects.toThrow(/itself/i);
    await expect(repo1.moveCollection(parent.id, { parentId: child.id })).rejects.toThrow(
      /descendant/i,
    );
    await expect(repo1.moveCollection("missing-col", { parentId: null })).rejects.toThrow(
      /Collection not found/i,
    );
    await expect(repo1.moveCollection(child.id, { parentId: "missing-parent" })).rejects.toThrow(
      /Collection not found/i,
    );
    const tombstonedParent = await repo1.createCollection({ name: "Tombstoned Parent" });
    await repo1.deleteCollection(tombstonedParent.id);
    await expect(
      repo1.createCollection({ name: "Tombstoned Parent Child", parentId: tombstonedParent.id }),
    ).rejects.toThrow(/Collection not found/i);
    await expect(repo1.moveCollection(child.id, { parentId: tombstonedParent.id })).rejects.toThrow(
      /Collection not found/i,
    );

    const inspectBeforeMove = new Database(join(userDataDir, "library.db"), { readonly: true });
    let childBefore: { parent_id: string | null; updated_at: string; device_id: string };
    try {
      childBefore = inspectBeforeMove
        .prepare("SELECT parent_id, updated_at, device_id FROM collections WHERE id = ?")
        .get(child.id) as { parent_id: string | null; updated_at: string; device_id: string };
      expect(childBefore.parent_id).toBe(parent.id);
    } finally {
      inspectBeforeMove.close();
    }

    const sameParent = await repo1.moveCollection(child.id, { parentId: parent.id });
    expect(sameParent.parentId).toBe(parent.id);
    const inspectAfterNoop = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const childNoop = inspectAfterNoop
        .prepare("SELECT parent_id, updated_at, device_id FROM collections WHERE id = ?")
        .get(child.id) as { parent_id: string | null; updated_at: string; device_id: string };
      expect(childNoop).toEqual(childBefore);
    } finally {
      inspectAfterNoop.close();
    }

    const moved = await repo1.moveCollection(child.id, { parentId: otherRoot.id });
    expect(moved.parentId).toBe(otherRoot.id);
    const toRoot = await repo1.moveCollection(grandchild.id, { parentId: null });
    expect(toRoot.parentId).toBeNull();
    expect((await repo1.getBook("book-sample-1"))?.collectionIds).toContain(child.id);
    expect(
      (await repo1.listBooks({ collectionId: child.id })).some(
        (book) => book.id === "book-sample-1",
      ),
    ).toBe(true);

    const inspectAfterMove = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const childAfter = inspectAfterMove
        .prepare("SELECT parent_id, updated_at, device_id FROM collections WHERE id = ?")
        .get(child.id) as { parent_id: string | null; updated_at: string; device_id: string };
      expect(childAfter.parent_id).toBe(otherRoot.id);
      expect(childAfter.device_id).toBe(repo1.deviceId);
      expect(Date.parse(childAfter.updated_at)).toBeGreaterThan(Date.parse(childBefore.updated_at));
    } finally {
      inspectAfterMove.close();
    }

    repo1.close();
    forgetRepository(repo1);

    const { repo: repo2 } = await openRepository({ userDataDir, seed: TEST_LIBRARY_SEED });
    const reopened = await repo2.listCollections();
    expect(reopened.find((c) => c.id === parent.id)?.parentId).toBeNull();
    expect(reopened.find((c) => c.id === child.id)?.parentId).toBe(otherRoot.id);
    expect(reopened.find((c) => c.id === grandchild.id)?.parentId).toBeNull();
    const createdOrder = reopened
      .filter((c) => [parent.id, otherRoot.id, child.id, grandchild.id].includes(c.id))
      .map((c) => c.id);
    expect(createdOrder).toEqual([parent.id, otherRoot.id, child.id, grandchild.id]);
  });

  it("limits Collection nesting to three levels while keeping existing deeper rows readable", async () => {
    const userDataDir = createTempDir();
    const { repo } = await openRepository({ userDataDir, seed: TEST_LIBRARY_SEED });

    const parent = await repo.createCollection({ name: "Parent" });
    const child = await repo.createCollection({ name: "Child", parentId: parent.id });
    const grandchild = await repo.createCollection({ name: "Grandchild", parentId: child.id });
    await expect(
      repo.createCollection({ name: "Too Deep", parentId: grandchild.id }),
    ).rejects.toThrow(/3 levels/i);

    const otherParent = await repo.createCollection({ name: "Other Parent" });
    const otherChild = await repo.createCollection({
      name: "Other Child",
      parentId: otherParent.id,
    });
    const otherGrandchild = await repo.createCollection({
      name: "Other Grandchild",
      parentId: otherChild.id,
    });
    await expect(repo.moveCollection(child.id, { parentId: otherChild.id })).rejects.toThrow(
      /3 levels/i,
    );
    const moved = await repo.moveCollection(child.id, { parentId: otherParent.id });
    expect(moved.parentId).toBe(otherParent.id);

    const rawDb = new Database(join(userDataDir, "library.db"));
    try {
      const now = "2026-01-01T00:00:00.000Z";
      const insert = rawDb.prepare(`
        INSERT INTO collections (id, name, parent_id, created_at, updated_at, deleted_at, device_id)
        VALUES (?, ?, ?, ?, ?, NULL, ?)
      `);
      insert.run("col-legacy-4", "Legacy 4", grandchild.id, now, now, repo.deviceId);
      insert.run("col-legacy-5", "Legacy 5", "col-legacy-4", now, now, repo.deviceId);
    } finally {
      rawDb.close();
    }

    const legacyCollections = await repo.listCollections();
    expect(legacyCollections.find((c) => c.id === "col-legacy-5")?.parentId).toBe("col-legacy-4");
    await expect(
      repo.createCollection({ name: "Legacy Child", parentId: "col-legacy-4" }),
    ).rejects.toThrow(/3 levels/i);
    await expect(
      repo.moveCollection("col-legacy-4", { parentId: otherGrandchild.id }),
    ).rejects.toThrow(/3 levels/i);
    const flattened = await repo.moveCollection("col-legacy-4", { parentId: null });
    expect(flattened.parentId).toBeNull();
  });

  it("promotes direct children on delete with fresh metadata and scoped tombstones", async () => {
    const userDataDir = createTempDir();
    const { repo } = await openRepository({ userDataDir, seed: TEST_LIBRARY_SEED });

    const parent = await repo.createCollection({ name: "Parent" });
    const child = await repo.createCollection({ name: "Child", parentId: parent.id });
    const grandchild = await repo.createCollection({ name: "Grandchild", parentId: child.id });
    await repo.assignBookToCollection("book-sample-1", parent.id);
    await repo.assignBookToCollection("book-sample-1", child.id);
    await repo.assignBookToCollection("book-sample-1", grandchild.id);
    const annotationsBefore = await repo.listAnnotations("book-sample-1");

    const rawDb = new Database(join(userDataDir, "library.db"));
    try {
      rawDb
        .prepare("UPDATE collections SET updated_at = ?, device_id = ? WHERE id = ?")
        .run("2000-01-01T00:00:00.000Z", "old-child-device", child.id);
      rawDb
        .prepare("UPDATE collections SET updated_at = ?, device_id = ? WHERE id = ?")
        .run("2000-01-01T00:00:00.000Z", "grand-device", grandchild.id);
    } finally {
      rawDb.close();
    }

    await repo.deleteCollection(parent.id);
    expect((await repo.listCollections()).some((c) => c.id === parent.id)).toBe(false);
    const afterDelete = await repo.listCollections();
    expect(afterDelete.find((c) => c.id === child.id)?.parentId).toBeNull();
    expect(afterDelete.find((c) => c.id === grandchild.id)?.parentId).toBe(child.id);
    expect((await repo.getBook("book-sample-1"))?.collectionIds).toEqual(
      expect.arrayContaining([child.id, grandchild.id]),
    );
    expect((await repo.getBook("book-sample-1"))?.collectionIds).not.toContain(parent.id);
    expect(await repo.listAnnotations("book-sample-1")).toEqual(annotationsBefore);

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const deletedRow = inspectDb
        .prepare("SELECT deleted_at, updated_at, device_id FROM collections WHERE id = ?")
        .get(parent.id) as { deleted_at: string | null; updated_at: string; device_id: string };
      expect(deletedRow.deleted_at).not.toBeNull();
      expect(deletedRow.device_id).toBe(repo.deviceId);

      const childRow = inspectDb
        .prepare("SELECT parent_id, updated_at, device_id FROM collections WHERE id = ?")
        .get(child.id) as { parent_id: string | null; updated_at: string; device_id: string };
      expect(childRow.parent_id).toBeNull();
      expect(childRow.device_id).toBe(repo.deviceId);
      expect(Date.parse(childRow.updated_at)).toBeGreaterThan(
        Date.parse("2000-01-01T00:00:00.000Z"),
      );

      const grandchildRow = inspectDb
        .prepare("SELECT parent_id, updated_at, device_id FROM collections WHERE id = ?")
        .get(grandchild.id) as { parent_id: string | null; updated_at: string; device_id: string };
      expect(grandchildRow).toEqual({
        parent_id: child.id,
        updated_at: "2000-01-01T00:00:00.000Z",
        device_id: "grand-device",
      });

      const parentActiveLinks = inspectDb
        .prepare(
          "SELECT COUNT(*) AS cnt FROM book_collections WHERE collection_id = ? AND deleted_at IS NULL",
        )
        .get(parent.id) as { cnt: number };
      expect(parentActiveLinks.cnt).toBe(0);
      const parentDeletedLinks = inspectDb
        .prepare(
          "SELECT COUNT(*) AS cnt FROM book_collections WHERE collection_id = ? AND deleted_at IS NOT NULL",
        )
        .get(parent.id) as { cnt: number };
      expect(parentDeletedLinks.cnt).toBe(1);
      for (const collection of [child, grandchild]) {
        const activeLinks = inspectDb
          .prepare(
            "SELECT COUNT(*) AS cnt FROM book_collections WHERE collection_id = ? AND deleted_at IS NULL",
          )
          .get(collection.id) as { cnt: number };
        expect(activeLinks.cnt).toBe(1);
      }
      const annotationsCount = inspectDb
        .prepare("SELECT COUNT(*) AS cnt FROM highlights WHERE book_id = ? AND deleted_at IS NULL")
        .get("book-sample-1") as { cnt: number };
      expect(annotationsCount.cnt).toBeGreaterThan(0);
    } finally {
      inspectDb.close();
    }

    // Deleting a Collection with an orphan stored parent promotes direct children to root.
    const orphanParent = await repo.createCollection({ name: "Orphan Parent" });
    const orphanChild = await repo.createCollection({
      name: "Orphan Child",
      parentId: orphanParent.id,
    });
    const mutateDb = new Database(join(userDataDir, "library.db"));
    try {
      mutateDb
        .prepare("UPDATE collections SET parent_id = ? WHERE id = ?")
        .run("ghost-parent", orphanParent.id);
    } finally {
      mutateDb.close();
    }
    await repo.deleteCollection(orphanParent.id);
    const afterOrphanDelete = await repo.listCollections();
    expect(afterOrphanDelete.find((c) => c.id === orphanChild.id)?.parentId).toBeNull();
  });

  it("projects missing, tombstoned, and cyclic stored parents without rewriting stored rows", async () => {
    const userDataDir = createTempDir();
    const { repo } = await openRepository({ userDataDir, seed: TEST_LIBRARY_SEED });

    const mutateDb = new Database(join(userDataDir, "library.db"));
    try {
      const insertCollection = mutateDb.prepare(`
        INSERT INTO collections (id, name, parent_id, created_at, updated_at, deleted_at, device_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      insertCollection.run(
        "col-cycle-a",
        "Cycle A",
        "col-cycle-b",
        "2026-02-01T00:00:00.000Z",
        "2026-02-01T00:00:00.000Z",
        null,
        repo.deviceId,
      );
      insertCollection.run(
        "col-cycle-b",
        "Cycle B",
        "col-cycle-c",
        "2026-02-02T00:00:00.000Z",
        "2026-02-02T00:00:00.000Z",
        null,
        repo.deviceId,
      );
      insertCollection.run(
        "col-cycle-c",
        "Cycle C",
        "col-cycle-a",
        "2026-02-03T00:00:00.000Z",
        "2026-02-03T00:00:00.000Z",
        null,
        repo.deviceId,
      );
      insertCollection.run(
        "col-orphan",
        "Orphan",
        "missing-parent",
        "2026-02-04T00:00:00.000Z",
        "2026-02-04T00:00:00.000Z",
        null,
        repo.deviceId,
      );
      insertCollection.run(
        "col-tombstoned-parent",
        "Tombstoned Parent",
        null,
        "2026-02-05T00:00:00.000Z",
        "2026-02-05T00:00:00.000Z",
        "2026-02-06T00:00:00.000Z",
        repo.deviceId,
      );
      insertCollection.run(
        "col-tombstoned-child",
        "Tombstoned Child",
        "col-tombstoned-parent",
        "2026-02-06T00:00:00.000Z",
        "2026-02-06T00:00:00.000Z",
        null,
        repo.deviceId,
      );
      insertCollection.run(
        "col-revive-parent",
        "Revive Parent",
        null,
        "2026-02-07T00:00:00.000Z",
        "2026-02-07T00:00:00.000Z",
        "2026-02-08T00:00:00.000Z",
        repo.deviceId,
      );
      insertCollection.run(
        "col-revive-child",
        "Revive Child",
        "col-revive-parent",
        "2026-02-08T00:00:00.000Z",
        "2026-02-08T00:00:00.000Z",
        null,
        repo.deviceId,
      );
    } finally {
      mutateDb.close();
    }

    const rawBefore = new Database(join(userDataDir, "library.db"), { readonly: true });
    let storedBefore: Array<{
      id: string;
      parent_id: string | null;
      updated_at: string;
      deleted_at: string | null;
    }>;
    try {
      storedBefore = rawBefore
        .prepare(
          "SELECT id, parent_id, updated_at, deleted_at FROM collections WHERE id LIKE 'col-%' ORDER BY id ASC",
        )
        .all() as typeof storedBefore;
    } finally {
      rawBefore.close();
    }

    const projected = await repo.listCollections();
    const byId = new Map(projected.map((collection) => [collection.id, collection]));
    expect(byId.get("col-cycle-a")?.parentId).toBeNull();
    expect(byId.get("col-cycle-b")?.parentId).toBe("col-cycle-c");
    expect(byId.get("col-cycle-c")?.parentId).toBe("col-cycle-a");
    expect(byId.get("col-orphan")?.parentId).toBeNull();
    expect(byId.get("col-tombstoned-parent")).toBeUndefined();
    expect(byId.get("col-tombstoned-child")?.parentId).toBeNull();
    expect(byId.get("col-revive-parent")).toBeUndefined();
    expect(byId.get("col-revive-child")?.parentId).toBeNull();

    const projectedCycleIds = projected
      .filter((collection) => collection.id.startsWith("col-cycle-"))
      .map((collection) => collection.id);
    expect(projectedCycleIds).toEqual(["col-cycle-a", "col-cycle-b", "col-cycle-c"]);

    const rawAfterRead = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const storedAfter = rawAfterRead
        .prepare(
          "SELECT id, parent_id, updated_at, deleted_at FROM collections WHERE id LIKE 'col-%' ORDER BY id ASC",
        )
        .all() as typeof storedBefore;
      expect(storedAfter).toEqual(storedBefore);
    } finally {
      rawAfterRead.close();
    }

    const reviveDb = new Database(join(userDataDir, "library.db"));
    try {
      reviveDb
        .prepare("UPDATE collections SET deleted_at = NULL WHERE id = ?")
        .run("col-revive-parent");
    } finally {
      reviveDb.close();
    }
    const afterRevive = await repo.listCollections();
    expect(afterRevive.find((c) => c.id === "col-revive-parent")?.parentId).toBeNull();
    expect(afterRevive.find((c) => c.id === "col-revive-child")?.parentId).toBe(
      "col-revive-parent",
    );

    const rawAfterRevive = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const reviveChildRow = rawAfterRevive
        .prepare("SELECT parent_id FROM collections WHERE id = ?")
        .get("col-revive-child") as { parent_id: string | null };
      expect(reviveChildRow.parent_id).toBe("col-revive-parent");
    } finally {
      rawAfterRevive.close();
    }
  });
});
