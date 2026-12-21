import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LibraryRpcRequestSchema } from "@tranquility/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { dispatchLibraryRpc } from "../src/main/core/library-ipc.js";
import {
  CURRENT_SCHEMA_VERSION,
  SqliteLibraryRepository,
} from "../src/main/core/sqlite-library-repository.js";
import { createIpcLibraryRepository } from "../src/renderer/src/lib/ipc-library-repository.js";
import {
  createFrozenV5LibraryDatabase,
  insertLegacyBook,
} from "./helpers/legacy-library-fixture.js";
import { TEST_LIBRARY_SEED } from "./helpers/library-fixtures.js";

const SAMPLE_PLACE = {
  cfi: "epubcfi(/6/6!/4/2/1:0)",
  quote: "Inhabited space transcends geometrical space.",
  sectionIndex: 2,
};

describe("Spoken Place SQLite migration, repository, and IPC seams", () => {
  const tempDirs: string[] = [];
  const openRepos: SqliteLibraryRepository[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-spoken-place-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    while (openRepos.length > 0) {
      openRepos.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  const openRepo = async (userDataDir = createTempDir()) => {
    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore: new BookBlobStore(userDataDir),
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);
    return { repo, userDataDir };
  };

  it("appends the spoken_places migration after frozen v5 with a verified pre-migration backup", async () => {
    const userDataDir = createTempDir();
    createFrozenV5LibraryDatabase({
      userDataDir,
      deviceId: "legacy-v5-device",
      populate: (db) => {
        insertLegacyBook(db, {
          id: "legacy-v5-book",
          title: "Legacy V5 Book",
          deviceId: "legacy-v5-device",
        });
        db.prepare(`
          INSERT INTO narration_settings (
            id, book_id, provider_id, model_id, voice_id, speed, expressiveness,
            created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
        `).run(
          "legacy-v5-book",
          "legacy-v5-book",
          "kokoro-tts",
          "mlx-community/Kokoro-82M-bf16",
          "af_heart",
          1.25,
          0.4,
          "2025-01-03T00:00:00.000Z",
          "2025-01-04T00:00:00.000Z",
          "legacy-v5-device",
        );
      },
    });

    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore: new BookBlobStore(userDataDir),
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);

    expect((await repo.listBooks()).map((book) => book.id)).toEqual(["legacy-v5-book"]);
    expect(await repo.getNarrationSettings("legacy-v5-book")).toMatchObject({
      speed: 1.25,
      voiceId: "af_heart",
      expressiveness: 0.4,
    });

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(inspectDb.pragma("user_version", { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
      expect(CURRENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(6);
      const columns = (
        inspectDb.prepare("PRAGMA table_info(spoken_places)").all() as Array<{ name: string }>
      ).map((column) => column.name);
      expect(columns).toEqual(
        expect.arrayContaining([
          "id",
          "book_id",
          "cfi",
          "quote",
          "section_index",
          "created_at",
          "updated_at",
          "deleted_at",
          "device_id",
        ]),
      );
      const indexes = (
        inspectDb
          .prepare(
            "SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'spoken_places'",
          )
          .all() as Array<{ name: string }>
      ).map((index) => index.name);
      expect(indexes).toContain("idx_spoken_places_book");
      expect(
        inspectDb
          .prepare("SELECT speed, voice_id FROM narration_settings WHERE id = ?")
          .get("legacy-v5-book"),
      ).toEqual({ speed: 1.25, voice_id: "af_heart" });
    } finally {
      inspectDb.close();
    }

    const backupsDir = join(userDataDir, "backups");
    expect(existsSync(backupsDir)).toBe(true);
    const backups = readdirSync(backupsDir);
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatch(
      new RegExp(
        `^library-pre-v5-to-v${CURRENT_SCHEMA_VERSION}-\\d{8}T\\d{9}Z(?:-[0-9a-f]+)?\\.db$`,
      ),
    );
    const backupDb = new Database(join(backupsDir, backups[0] ?? ""), { readonly: true });
    try {
      expect(backupDb.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(backupDb.pragma("user_version", { simple: true })).toBe(5);
      expect(
        backupDb
          .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
          .get("spoken_places"),
      ).toBeUndefined();
      expect(
        backupDb
          .prepare("SELECT speed, voice_id FROM narration_settings WHERE id = ?")
          .get("legacy-v5-book"),
      ).toEqual({ speed: 1.25, voice_id: "af_heart" });
    } finally {
      backupDb.close();
    }
  });

  it("persists, updates, revives, and clears clean one-per-book records without raw sync metadata", async () => {
    const { repo, userDataDir } = await openRepo();
    const bookId = "book-sample-1";

    await expect(repo.getSpokenPlace(bookId)).resolves.toBeNull();

    const created = await repo.getSpokenPlace(bookId);
    expect(created).toBeNull();

    const saved = await repo.saveSpokenPlace(bookId, SAMPLE_PLACE);
    expect(saved).toEqual({ id: bookId, bookId, ...SAMPLE_PLACE });
    expect(Object.keys(saved).sort()).toEqual(["bookId", "cfi", "id", "quote", "sectionIndex"]);
    expect("createdAt" in saved).toBe(false);
    expect("updatedAt" in saved).toBe(false);
    expect("deletedAt" in saved).toBe(false);
    expect("deviceId" in saved).toBe(false);

    const inspectCreated = new Database(join(userDataDir, "library.db"), { readonly: true });
    let createdAt = "";
    try {
      const row = inspectCreated
        .prepare("SELECT * FROM spoken_places WHERE id = ?")
        .get(bookId) as Record<string, unknown>;
      expect(row).toMatchObject({
        id: bookId,
        book_id: bookId,
        cfi: SAMPLE_PLACE.cfi,
        quote: SAMPLE_PLACE.quote,
        section_index: SAMPLE_PLACE.sectionIndex,
        deleted_at: null,
      });
      expect(row.created_at).toBeTruthy();
      expect(row.updated_at).toBeTruthy();
      expect(row.device_id).toBe(repo.deviceId);
      createdAt = String(row.created_at);
    } finally {
      inspectCreated.close();
    }

    await expect(repo.getSpokenPlace(bookId)).resolves.toEqual({
      id: bookId,
      bookId,
      ...SAMPLE_PLACE,
    });

    const updated = await repo.saveSpokenPlace(bookId, {
      cfi: "epubcfi(/6/8!/4/2/1:0)",
      quote: "The house shelters daydreaming.",
      sectionIndex: 3,
    });
    expect(updated).toEqual({
      id: bookId,
      bookId,
      cfi: "epubcfi(/6/8!/4/2/1:0)",
      quote: "The house shelters daydreaming.",
      sectionIndex: 3,
    });

    const inspectUpdated = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const row = inspectUpdated
        .prepare("SELECT created_at, updated_at, device_id FROM spoken_places WHERE id = ?")
        .get(bookId) as { created_at: string; updated_at: string; device_id: string };
      expect(row.created_at).toBe(createdAt);
      expect(Date.parse(row.updated_at)).toBeGreaterThan(Date.parse(createdAt));
      expect(row.device_id).toBe(repo.deviceId);
    } finally {
      inspectUpdated.close();
    }

    await repo.clearSpokenPlace(bookId);
    await expect(repo.getSpokenPlace(bookId)).resolves.toBeNull();
    const inspectCleared = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const row = inspectCleared
        .prepare("SELECT deleted_at, updated_at FROM spoken_places WHERE id = ?")
        .get(bookId) as { deleted_at: string | null; updated_at: string };
      expect(row.deleted_at).not.toBeNull();
      expect(row.updated_at).toBe(row.deleted_at);
    } finally {
      inspectCleared.close();
    }

    const revived = await repo.saveSpokenPlace(bookId, SAMPLE_PLACE);
    expect(revived).toEqual({ id: bookId, bookId, ...SAMPLE_PLACE });
    const inspectRevived = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const row = inspectRevived
        .prepare("SELECT created_at, deleted_at FROM spoken_places WHERE id = ?")
        .get(bookId) as { created_at: string; deleted_at: string | null };
      expect(row.created_at).toBe(createdAt);
      expect(row.deleted_at).toBeNull();
    } finally {
      inspectRevived.close();
    }

    await expect(repo.saveSpokenPlace("missing-book", SAMPLE_PLACE)).rejects.toThrow(
      /book not found/i,
    );
    await expect(repo.clearSpokenPlace("missing-book")).rejects.toThrow(/book not found/i);
    await expect(repo.saveSpokenPlace(bookId, { ...SAMPLE_PLACE, cfi: "bad" })).rejects.toThrow();
  });

  it("cascades tombstones on book delete, hides orphan rows, and keeps seed-book places local", async () => {
    const { repo, userDataDir } = await openRepo();
    const bookId = "book-sample-1";
    await repo.saveSpokenPlace(bookId, SAMPLE_PLACE);

    const seedBook = (await repo.listBooks()).find((book) => book.epubSha256 === null);
    expect(seedBook).toBeTruthy();
    if (!seedBook) {
      throw new Error("Expected seeded book");
    }
    await repo.saveSpokenPlace(seedBook.id, {
      cfi: "epubcfi(/6/2!/4/2/1:0)",
      quote: "Seed book sentence.",
      sectionIndex: 0,
    });
    expect(await repo.getSpokenPlace(seedBook.id)).toMatchObject({
      quote: "Seed book sentence.",
    });

    const exported = repo.exportSyncRecords();
    expect("spokenPlaces" in exported).toBe(true);
    expect(exported.spokenPlaces.some((record) => record.bookId === seedBook.id)).toBe(false);
    expect(JSON.stringify(exported)).not.toContain("Seed book sentence.");
    expect(JSON.stringify(exported)).not.toContain(seedBook.id);

    await repo.removeBook(bookId);
    const inspectCascade = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const row = inspectCascade
        .prepare("SELECT deleted_at, updated_at, device_id FROM spoken_places WHERE id = ?")
        .get(bookId) as { deleted_at: string | null; updated_at: string; device_id: string };
      expect(row.deleted_at).not.toBeNull();
      expect(row.updated_at).toBe(row.deleted_at);
      expect(row.device_id).toBe(repo.deviceId);
    } finally {
      inspectCascade.close();
    }
    await expect(repo.getSpokenPlace(bookId)).resolves.toBeNull();

    const raw = new Database(join(userDataDir, "library.db"));
    try {
      raw
        .prepare(`
          INSERT INTO spoken_places (
            id, book_id, cfi, quote, section_index, created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
        `)
        .run(
          "orphan-book",
          "orphan-book",
          "epubcfi(/6/10!/4/2/1:0)",
          "Orphan quote.",
          4,
          "2026-12-10T10:00:00.000Z",
          "2026-12-10T10:00:00.000Z",
          "remote-device",
        );
      raw
        .prepare(`
          INSERT INTO spoken_places (
            id, book_id, cfi, quote, section_index, created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
        `)
        .run(
          "deleted-parent-book",
          "deleted-parent-book",
          "epubcfi(/6/12!/4/2/1:0)",
          "Deleted parent quote.",
          5,
          "2026-12-10T10:00:00.000Z",
          "2026-12-10T10:00:00.000Z",
          "remote-device",
        );
      insertLegacyBook(raw, { id: "deleted-parent-book", title: "Deleted Parent" });
      raw
        .prepare("UPDATE books SET deleted_at = ?, updated_at = ? WHERE id = ?")
        .run("2026-12-11T10:00:00.000Z", "2026-12-11T10:00:00.000Z", "deleted-parent-book");
    } finally {
      raw.close();
    }

    await expect(repo.getSpokenPlace("orphan-book")).resolves.toBeNull();
    await expect(repo.getSpokenPlace("deleted-parent-book")).resolves.toBeNull();

    const rawRestore = new Database(join(userDataDir, "library.db"));
    try {
      insertLegacyBook(rawRestore, { id: "orphan-book", title: "Restored Parent" });
      rawRestore
        .prepare("UPDATE books SET deleted_at = NULL WHERE id = ?")
        .run("deleted-parent-book");
    } finally {
      rawRestore.close();
    }
    await expect(repo.getSpokenPlace("orphan-book")).resolves.toEqual({
      id: "orphan-book",
      bookId: "orphan-book",
      cfi: "epubcfi(/6/10!/4/2/1:0)",
      quote: "Orphan quote.",
      sectionIndex: 4,
    });
    await expect(repo.getSpokenPlace("deleted-parent-book")).resolves.toMatchObject({
      quote: "Deleted parent quote.",
    });
  });

  it("initializes the monotonic clock from spoken_places timestamps on reopen", async () => {
    const userDataDir = createTempDir();
    const first = await openRepo(userDataDir);
    const bookId = "book-sample-1";
    await first.repo.saveSpokenPlace(bookId, SAMPLE_PLACE);
    const futureUpdatedAt = "2099-08-01T00:00:00.000Z";
    const raw = new Database(join(userDataDir, "library.db"));
    try {
      raw
        .prepare("UPDATE spoken_places SET created_at = ?, updated_at = ? WHERE id = ?")
        .run(futureUpdatedAt, futureUpdatedAt, bookId);
    } finally {
      raw.close();
    }
    first.repo.close();
    openRepos.splice(openRepos.indexOf(first.repo), 1);

    const second = await openRepo(userDataDir);
    await second.repo.saveSpokenPlace(bookId, {
      ...SAMPLE_PLACE,
      quote: "Updated after reopen.",
    });
    const inspect = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const row = inspect
        .prepare("SELECT updated_at, device_id FROM spoken_places WHERE id = ?")
        .get(bookId) as { updated_at: string; device_id: string };
      expect(Date.parse(row.updated_at)).toBeGreaterThan(Date.parse(futureUpdatedAt));
      expect(row.device_id).toBe(second.repo.deviceId);
    } finally {
      inspect.close();
    }
  });

  it("dispatches spoken-place RPC methods over the IPC LibraryRepository adapter with change events", async () => {
    const { repo: hostRepo } = await openRepo();
    const emitted: unknown[] = [];
    const libraryCall = vi.fn((request: unknown) =>
      dispatchLibraryRpc(hostRepo, request, (event) => {
        emitted.push(event);
      }),
    );
    const repo = createIpcLibraryRepository({ libraryCall });
    const bookId = "book-sample-2";

    expect(LibraryRpcRequestSchema.parse({ method: "getSpokenPlace", bookId })).toEqual({
      method: "getSpokenPlace",
      bookId,
    });
    expect(
      LibraryRpcRequestSchema.parse({
        method: "saveSpokenPlace",
        bookId,
        input: SAMPLE_PLACE,
      }),
    ).toEqual({ method: "saveSpokenPlace", bookId, input: SAMPLE_PLACE });
    expect(LibraryRpcRequestSchema.parse({ method: "clearSpokenPlace", bookId })).toEqual({
      method: "clearSpokenPlace",
      bookId,
    });

    await expect(repo.getSpokenPlace(bookId)).resolves.toBeNull();
    const saved = await repo.saveSpokenPlace(bookId, SAMPLE_PLACE);
    expect(saved).toEqual({ id: bookId, bookId, ...SAMPLE_PLACE });
    expect(Object.keys(saved).sort()).toEqual(["bookId", "cfi", "id", "quote", "sectionIndex"]);
    await expect(repo.getSpokenPlace(bookId)).resolves.toEqual(saved);
    await repo.clearSpokenPlace(bookId);
    await expect(repo.getSpokenPlace(bookId)).resolves.toBeNull();

    expect(emitted).toEqual([
      { kind: "spokenPlace", bookId },
      { kind: "spokenPlace", bookId },
    ]);
  });
});
