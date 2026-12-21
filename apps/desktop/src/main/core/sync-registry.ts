import type { SyncEntityName } from "@tranquility/shared";
import type Database from "better-sqlite3";

/**
 * `voices` becomes part of the shared SyncEntityName and snapshot contracts in
 * #492; it is registered here now so the sync-ready table columns and timestamp
 * clock stay checked as soon as the migration lands.
 */
export type SyncReadyEntityName = SyncEntityName | "voices";

export interface SyncEntityRegistration {
  readonly entity: SyncReadyEntityName;
  readonly tableName: string;
  readonly createdAtColumn: "created_at" | "added_at";
  readonly requiredColumns: readonly string[];
}

/**
 * Explicit allowlist of syncable entities. Never enumerate SQLite tables to
 * decide what syncs; new sync-ready tables must register here explicitly and
 * carry `id`, `created_at`, `updated_at`, `deleted_at`, and `device_id`.
 * `books` uses `added_at` as its creation timestamp.
 */
export const SYNC_ENTITY_REGISTRY: readonly SyncEntityRegistration[] = Object.freeze([
  Object.freeze({
    entity: "books",
    tableName: "books",
    createdAtColumn: "added_at",
    requiredColumns: Object.freeze(["id", "added_at", "updated_at", "deleted_at", "device_id"]),
  }),
  Object.freeze({
    entity: "collections",
    tableName: "collections",
    createdAtColumn: "created_at",
    requiredColumns: Object.freeze([
      "id",
      "created_at",
      "parent_id",
      "icon_json",
      "updated_at",
      "deleted_at",
      "device_id",
    ]),
  }),
  Object.freeze({
    entity: "bookCollections",
    tableName: "book_collections",
    createdAtColumn: "created_at",
    requiredColumns: Object.freeze(["id", "created_at", "updated_at", "deleted_at", "device_id"]),
  }),
  Object.freeze({
    entity: "highlights",
    tableName: "highlights",
    createdAtColumn: "created_at",
    requiredColumns: Object.freeze(["id", "created_at", "updated_at", "deleted_at", "device_id"]),
  }),
  Object.freeze({
    entity: "notes",
    tableName: "notes",
    createdAtColumn: "created_at",
    requiredColumns: Object.freeze(["id", "created_at", "updated_at", "deleted_at", "device_id"]),
  }),
  Object.freeze({
    entity: "bookmarks",
    tableName: "bookmarks",
    createdAtColumn: "created_at",
    requiredColumns: Object.freeze(["id", "created_at", "updated_at", "deleted_at", "device_id"]),
  }),
  Object.freeze({
    entity: "highlightPalette",
    tableName: "highlight_palette",
    createdAtColumn: "created_at",
    requiredColumns: Object.freeze(["id", "created_at", "updated_at", "deleted_at", "device_id"]),
  }),
  Object.freeze({
    entity: "pronunciationEntries",
    tableName: "pronunciation_entries",
    createdAtColumn: "created_at",
    requiredColumns: Object.freeze(["id", "created_at", "updated_at", "deleted_at", "device_id"]),
  }),
  Object.freeze({
    entity: "narrationSettings",
    tableName: "narration_settings",
    createdAtColumn: "created_at",
    requiredColumns: Object.freeze(["id", "created_at", "updated_at", "deleted_at", "device_id"]),
  }),
  Object.freeze({
    entity: "spokenPlaces",
    tableName: "spoken_places",
    createdAtColumn: "created_at",
    requiredColumns: Object.freeze(["id", "created_at", "updated_at", "deleted_at", "device_id"]),
  }),
  Object.freeze({
    entity: "voices",
    tableName: "custom_voices",
    createdAtColumn: "created_at",
    requiredColumns: Object.freeze(["id", "created_at", "updated_at", "deleted_at", "device_id"]),
  }),
]);

export function assertSyncEntityRegistrySchema(db: Database.Database): void {
  for (const registration of SYNC_ENTITY_REGISTRY) {
    const columns = new Set(
      (
        db.prepare(`PRAGMA table_info(${registration.tableName})`).all() as Array<{ name: string }>
      ).map((column) => column.name),
    );
    for (const requiredColumn of registration.requiredColumns) {
      if (!columns.has(requiredColumn)) {
        throw new Error(
          `Registered sync entity ${registration.entity} (${registration.tableName}) is missing required column ${requiredColumn}.`,
        );
      }
    }
  }
}
