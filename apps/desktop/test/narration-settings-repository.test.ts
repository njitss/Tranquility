import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LibraryRpcRequestSchema, type NarrationSettings } from "@tranquility/shared";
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
  createFrozenV4LibraryDatabase,
  createLegacyLibraryDatabase,
  insertLegacyBook,
} from "./helpers/legacy-library-fixture.js";
import { TEST_LIBRARY_SEED } from "./helpers/library-fixtures.js";

describe("Narration Settings SQLite migration, repository, and IPC seams", () => {
  const tempDirs: string[] = [];
  const openRepos: SqliteLibraryRepository[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-narration-settings-"));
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

  it("appends the narration_settings migration with verified backup for frozen v1 libraries and preserves data", async () => {
    const userDataDir = createTempDir();
    createLegacyLibraryDatabase({
      userDataDir,
      userVersion: 1,
      seeded: true,
      deviceId: "legacy-v1-device",
      populate: (db) => {
        insertLegacyBook(db, { id: "legacy-v1-book", title: "Legacy V1 Book" });
      },
    });

    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore: new BookBlobStore(userDataDir),
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);

    expect((await repo.listBooks()).map((book) => book.id)).toEqual(["legacy-v1-book"]);

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(inspectDb.pragma("user_version", { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
      const columns = (
        inspectDb.prepare("PRAGMA table_info(narration_settings)").all() as Array<{ name: string }>
      ).map((column) => column.name);
      expect(columns).toEqual(
        expect.arrayContaining([
          "id",
          "book_id",
          "provider_id",
          "model_id",
          "voice_id",
          "speed",
          "expressiveness",
          "created_at",
          "updated_at",
          "deleted_at",
          "device_id",
        ]),
      );
      const indexes = (
        inspectDb
          .prepare(
            "SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'narration_settings'",
          )
          .all() as Array<{ name: string }>
      ).map((index) => index.name);
      expect(indexes).toContain("idx_narration_settings_book");
    } finally {
      inspectDb.close();
    }

    const backupsDir = join(userDataDir, "backups");
    expect(existsSync(backupsDir)).toBe(true);
    const backups = readdirSync(backupsDir);
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatch(
      new RegExp(
        `^library-pre-v1-to-v${CURRENT_SCHEMA_VERSION}-\\d{8}T\\d{9}Z(?:-[0-9a-f]+)?\\.db$`,
      ),
    );
    const backupDb = new Database(join(backupsDir, backups[0] ?? ""), { readonly: true });
    try {
      expect(backupDb.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(backupDb.pragma("user_version", { simple: true })).toBe(1);
      expect(
        (
          backupDb.prepare("SELECT title FROM books WHERE id = ?").get("legacy-v1-book") as {
            title: string;
          }
        ).title,
      ).toBe("Legacy V1 Book");
    } finally {
      backupDb.close();
    }
  });

  it("backs up a frozen v4 library before appending narration_settings as v5 and preserves v4 data", async () => {
    const userDataDir = createTempDir();
    createFrozenV4LibraryDatabase({
      userDataDir,
      deviceId: "legacy-v4-device",
      populate: (db) => {
        insertLegacyBook(db, {
          id: "legacy-v4-book",
          title: "Legacy V4 Book",
          deviceId: "legacy-v4-device",
        });
        db.prepare(`
          INSERT INTO highlight_palette (
            id, name, color, sort_order, created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
        `).run(
          "legacy-palette-entry",
          "Legacy Palette",
          "#445566",
          1,
          "2025-01-03T00:00:00.000Z",
          "2025-01-04T00:00:00.000Z",
          "legacy-v4-device",
        );
        db.prepare(`
          INSERT INTO pronunciation_entries (
            id, book_id, phrase, respelling, created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
        `).run(
          "pronunciation::global::kjell",
          null,
          "Kjell",
          "shell",
          "2025-01-05T00:00:00.000Z",
          "2025-01-06T00:00:00.000Z",
          "legacy-v4-device",
        );
      },
    });

    const repo = await SqliteLibraryRepository.open({
      userDataDir,
      blobStore: new BookBlobStore(userDataDir),
      seed: TEST_LIBRARY_SEED,
    });
    openRepos.push(repo);

    expect((await repo.listBooks()).map((book) => book.id)).toEqual(["legacy-v4-book"]);
    expect(await repo.listPronunciationEntries()).toEqual([
      expect.objectContaining({
        id: "pronunciation::global::kjell",
        bookId: null,
        phrase: "Kjell",
        respelling: "shell",
      }),
    ]);

    const inspectDb = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      expect(inspectDb.pragma("user_version", { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
      const columns = (
        inspectDb.prepare("PRAGMA table_info(narration_settings)").all() as Array<{ name: string }>
      ).map((column) => column.name);
      expect(columns).toEqual(
        expect.arrayContaining([
          "id",
          "book_id",
          "provider_id",
          "model_id",
          "voice_id",
          "speed",
          "expressiveness",
          "created_at",
          "updated_at",
          "deleted_at",
          "device_id",
        ]),
      );
      const indexes = (
        inspectDb
          .prepare(
            "SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'narration_settings'",
          )
          .all() as Array<{ name: string }>
      ).map((index) => index.name);
      expect(indexes).toContain("idx_narration_settings_book");
      expect(
        inspectDb
          .prepare("SELECT phrase, respelling FROM pronunciation_entries WHERE id = ?")
          .get("pronunciation::global::kjell"),
      ).toEqual({ phrase: "Kjell", respelling: "shell" });
      expect(
        inspectDb
          .prepare("SELECT name, color, sort_order FROM highlight_palette WHERE id = ?")
          .get("legacy-palette-entry"),
      ).toEqual({ name: "Legacy Palette", color: "#445566", sort_order: 1 });
    } finally {
      inspectDb.close();
    }

    const backupsDir = join(userDataDir, "backups");
    expect(existsSync(backupsDir)).toBe(true);
    const backups = readdirSync(backupsDir);
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatch(
      new RegExp(
        `^library-pre-v4-to-v${CURRENT_SCHEMA_VERSION}-\\d{8}T\\d{9}Z(?:-[0-9a-f]+)?\\.db$`,
      ),
    );
    const backupDb = new Database(join(backupsDir, backups[0] ?? ""), { readonly: true });
    try {
      expect(backupDb.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(backupDb.pragma("user_version", { simple: true })).toBe(4);
      const narrationTable = backupDb
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
        .get("narration_settings");
      expect(narrationTable).toBeUndefined();
      expect(
        backupDb
          .prepare("SELECT phrase FROM pronunciation_entries WHERE id = ?")
          .get("pronunciation::global::kjell"),
      ).toEqual({ phrase: "Kjell" });
    } finally {
      backupDb.close();
    }
  });

  it("persists per-book overrides, clears one field, resets to global, and never exposes raw sync metadata", async () => {
    const { repo, userDataDir } = await openRepo();
    const bookId = "book-sample-1";

    await expect(repo.getNarrationSettings(bookId)).resolves.toBeNull();

    const created = await repo.updateNarrationSettings(bookId, {
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
      speed: 1.5,
      expressiveness: 0.6,
    });
    expect(created).toEqual({
      id: bookId,
      bookId,
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
      speed: 1.5,
      expressiveness: 0.6,
    });
    expect(created && Object.keys(created).sort()).toEqual([
      "bookId",
      "expressiveness",
      "id",
      "modelId",
      "providerId",
      "speed",
      "voiceId",
    ]);
    expect(created && "updatedAt" in created).toBe(false);
    expect(created && "deletedAt" in created).toBe(false);
    expect(created && "deviceId" in created).toBe(false);

    const clearedVoice = await repo.clearNarrationSetting(bookId, "voice");
    expect(clearedVoice).toMatchObject({
      id: bookId,
      providerId: "kokoro-tts",
      voiceId: null,
      speed: 1.5,
      expressiveness: 0.6,
    });
    const clearedEngine = await repo.updateNarrationSettings(bookId, {
      providerId: null,
      modelId: null,
    });
    expect(clearedEngine).toMatchObject({ providerId: null, modelId: null, speed: 1.5 });

    const inspectActive = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const row = inspectActive
        .prepare("SELECT * FROM narration_settings WHERE id = ?")
        .get(bookId) as Record<string, unknown>;
      expect(row.id).toBe(bookId);
      expect(row.book_id).toBe(bookId);
      expect(row.created_at).toBeTruthy();
      expect(row.updated_at).toBeTruthy();
      expect(row.deleted_at).toBeNull();
      expect(row.device_id).toBeTruthy();
    } finally {
      inspectActive.close();
    }

    await repo.resetNarrationSettings(bookId);
    await expect(repo.getNarrationSettings(bookId)).resolves.toBeNull();

    const inspectReset = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const row = inspectReset
        .prepare("SELECT * FROM narration_settings WHERE id = ?")
        .get(bookId) as Record<string, unknown>;
      expect(row.deleted_at).not.toBeNull();
      expect(row.provider_id).toBeNull();
      expect(row.model_id).toBeNull();
      expect(row.voice_id).toBeNull();
      expect(row.speed).toBeNull();
      expect(row.expressiveness).toBeNull();
    } finally {
      inspectReset.close();
    }

    // Clearing the final remaining override tombstones the record, and all-null updates create no row.
    await repo.updateNarrationSettings(bookId, { speed: 2.0 });
    await expect(repo.updateNarrationSettings(bookId, { speed: null })).resolves.toBeNull();
    await expect(repo.getNarrationSettings(bookId)).resolves.toBeNull();
    await expect(repo.updateNarrationSettings(bookId, { voiceId: null })).resolves.toBeNull();
    await expect(repo.updateNarrationSettings("missing-book", { speed: 1.5 })).rejects.toThrow(
      /book not found/i,
    );
    await expect(repo.resetNarrationSettings("missing-book")).rejects.toThrow(/book not found/i);
  });

  it("persists across reopen and supports synthetic seed books locally", async () => {
    const userDataDir = createTempDir();
    const first = await openRepo(userDataDir);
    const seedBook = (await first.repo.listBooks())[0];
    expect(seedBook?.epubSha256).toBeNull();
    if (!seedBook) {
      throw new Error("Expected seeded book");
    }
    await first.repo.updateNarrationSettings(seedBook.id, {
      voiceId: "custom-voice",
      expressiveness: 0.8,
    });
    first.repo.close();
    openRepos.splice(openRepos.indexOf(first.repo), 1);

    const second = await openRepo(userDataDir);
    expect(await second.repo.getNarrationSettings(seedBook.id)).toEqual({
      id: seedBook.id,
      bookId: seedBook.id,
      providerId: null,
      modelId: null,
      voiceId: "custom-voice",
      speed: null,
      expressiveness: 0.8,
    });
  });

  it("initializes the monotonic clock from narration_settings timestamps on reopen", async () => {
    const userDataDir = createTempDir();
    const first = await openRepo(userDataDir);
    const bookId = "book-sample-1";
    await first.repo.updateNarrationSettings(bookId, { speed: 1.25 });
    const futureUpdatedAt = "2099-07-01T00:00:00.000Z";
    const raw = new Database(join(userDataDir, "library.db"));
    try {
      raw
        .prepare("UPDATE narration_settings SET created_at = ?, updated_at = ? WHERE id = ?")
        .run(futureUpdatedAt, futureUpdatedAt, bookId);
    } finally {
      raw.close();
    }
    first.repo.close();
    openRepos.splice(openRepos.indexOf(first.repo), 1);

    const second = await openRepo(userDataDir);
    await second.repo.updateNarrationSettings(bookId, { voiceId: "alba-en" });
    const inspect = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const row = inspect
        .prepare("SELECT updated_at, device_id FROM narration_settings WHERE id = ?")
        .get(bookId) as { updated_at: string; device_id: string };
      expect(Date.parse(row.updated_at)).toBeGreaterThan(Date.parse(futureUpdatedAt));
      expect(row.device_id).toBe(second.repo.deviceId);
    } finally {
      inspect.close();
    }
  });

  it("cascades local tombstones on book deletion and hides missing/deleted-book orphans until the parent is active", async () => {
    const { repo, userDataDir } = await openRepo();
    const bookId = "book-sample-1";
    await repo.updateNarrationSettings(bookId, { voiceId: "custom-voice", speed: 1.25 });
    await repo.removeBook(bookId);

    const inspectCascade = new Database(join(userDataDir, "library.db"), { readonly: true });
    try {
      const row = inspectCascade
        .prepare(
          "SELECT deleted_at, provider_id, model_id, voice_id, speed, expressiveness, updated_at FROM narration_settings WHERE id = ?",
        )
        .get(bookId) as Record<string, unknown>;
      expect(row.deleted_at).not.toBeNull();
      expect(row.provider_id).toBeNull();
      expect(row.voice_id).toBeNull();
      expect(row.speed).toBeNull();
    } finally {
      inspectCascade.close();
    }
    await expect(repo.getNarrationSettings(bookId)).resolves.toBeNull();

    // Simulate a synced orphan row for a missing or deleted parent.
    const raw = new Database(join(userDataDir, "library.db"));
    try {
      raw
        .prepare(`
          INSERT INTO narration_settings (
            id, book_id, provider_id, model_id, voice_id, speed, expressiveness,
            created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, NULL, NULL, ?, NULL, NULL, ?, ?, NULL, ?)
        `)
        .run(
          "orphan-book",
          "orphan-book",
          "orphan-voice",
          "2026-12-10T10:00:00.000Z",
          "2026-12-10T10:00:00.000Z",
          "remote-device",
        );
      raw
        .prepare(`
          INSERT INTO narration_settings (
            id, book_id, provider_id, model_id, voice_id, speed, expressiveness,
            created_at, updated_at, deleted_at, device_id
          ) VALUES (?, ?, NULL, NULL, ?, NULL, NULL, ?, ?, NULL, ?)
        `)
        .run(
          "deleted-parent-book",
          "deleted-parent-book",
          "deleted-parent-voice",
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

    await expect(repo.getNarrationSettings("orphan-book")).resolves.toBeNull();
    await expect(repo.getNarrationSettings("deleted-parent-book")).resolves.toBeNull();

    const rawRestore = new Database(join(userDataDir, "library.db"));
    try {
      insertLegacyBook(rawRestore, { id: "orphan-book", title: "Restored Parent" });
      rawRestore
        .prepare("UPDATE books SET deleted_at = NULL WHERE id = ?")
        .run("deleted-parent-book");
    } finally {
      rawRestore.close();
    }
    await expect(repo.getNarrationSettings("orphan-book")).resolves.toEqual({
      id: "orphan-book",
      bookId: "orphan-book",
      providerId: null,
      modelId: null,
      voiceId: "orphan-voice",
      speed: null,
      expressiveness: null,
    });
    await expect(repo.getNarrationSettings("deleted-parent-book")).resolves.toMatchObject({
      voiceId: "deleted-parent-voice",
    });
  });

  it("dispatches narration RPC methods over the IPC LibraryRepository adapter and emits narration changes", async () => {
    const { repo: hostRepo } = await openRepo();
    const emitted: unknown[] = [];
    const libraryCall = vi.fn((request: unknown) =>
      dispatchLibraryRpc(hostRepo, request, (event) => {
        emitted.push(event);
      }),
    );
    const repo = createIpcLibraryRepository({ libraryCall });
    const bookId = "book-sample-2";

    expect(LibraryRpcRequestSchema.parse({ method: "getNarrationSettings", bookId })).toEqual({
      method: "getNarrationSettings",
      bookId,
    });
    await expect(repo.getNarrationSettings(bookId)).resolves.toBeNull();
    const updated = await repo.updateNarrationSettings(bookId, {
      voiceId: "voice-2",
      speed: 1.25,
    });
    expect(updated).toMatchObject({ id: bookId, voiceId: "voice-2", speed: 1.25 });
    const cleared = await repo.clearNarrationSetting(bookId, "voice");
    expect(cleared).toMatchObject({ voiceId: null, speed: 1.25 });
    await repo.resetNarrationSettings(bookId);
    await expect(repo.getNarrationSettings(bookId)).resolves.toBeNull();

    expect(emitted).toEqual(expect.arrayContaining([{ kind: "narration", bookId }]));
    expect(emitted).toHaveLength(3);
  });
});
