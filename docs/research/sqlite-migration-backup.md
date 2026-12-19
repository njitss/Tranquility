# SQLite Schema Migration & Pre-Migration Backup Mechanics Research

## Summary

Tranquility should use `PRAGMA user_version` as the single schema-version source of truth, replace the unconditional `CREATE TABLE IF NOT EXISTS` boot path with a synchronous, versioned migration runner that stamps `user_version` **inside the same transaction as each migration**, and take a verified online backup of `library.db` before applying pending migrations to any non-empty database.

For the backup itself, use `better-sqlite3`'s `.backup()` (the SQLite Online Backup API) with an **awaited** async bootstrap, or `VACUUM INTO` as a synchronous alternative if changing the repository constructor is undesirable. In both cases write to a unique temporary file in `userData/backups/`, verify the temporary file (`PRAGMA integrity_check` + expected `user_version`), then atomically `rename` it to its final timestamped name. A raw file copy of `library.db` alone is unsafe in WAL mode; `.backup()` and `VACUUM INTO` both produce a consistent single-file snapshot without requiring a checkpoint.

Local experiments below were run against the repo's actual stack: Electron 34.2.0 (`ELECTRON_RUN_AS_NODE=1`, Node 20.19.1, V8 13.2) and `better-sqlite3@11.10.0` bundling SQLite `3.49.2` ([better-sqlite3 v11.10.0 compilation docs](https://github.com/WiseLibs/better-sqlite3/blob/v11.10.0/docs/compilation.md)).

> **Security/safety note (bundled SQLite version):** SQLite `3.49.2` is in the affected range of the SQLite ["WAL-reset bug"](https://www.sqlite.org/wal.html) (present in 3.7.0 through 3.51.2; fixed in 3.51.3, with backports 3.44.6 and 3.50.7). The bug requires two or more connections on the same WAL database in separate threads/processes writing or checkpointing at the same instant; its occurrence in the wild is described as rare. `better-sqlite3@12.11.1` bundles SQLite 3.53.2 and declares Node `20.x || 22.x || ...` ([v12.11.1 compilation docs](https://github.com/WiseLibs/better-sqlite3/blob/v12.11.1/docs/compilation.md), [npm 12.11.1](https://registry.npmjs.org/better-sqlite3/12.11.1)); `better-sqlite3@13.2.0` requires Node `>=22` ([npm 13.2.0](https://registry.npmjs.org/better-sqlite3/13.2.0)) while Electron 34 embeds Node 20.19.1 (local check). Upgrading `better-sqlite3` is a separate dependency decision, but the migration/backup work should not add concurrent connections without accounting for this.

---

## 1. Current Repo Facts

- `apps/desktop/src/main/core/sqlite-library-repository.ts`:
  - Constructor (`lines ~246-260`) is **synchronous**: `new Database(dbPath)`, `db.pragma("journal_mode = WAL")`, `db.pragma("foreign_keys = ON")`, `db.exec(SCHEMA_SQL)`, `ensureDeviceId()`, `seedIfNeeded()`.
  - `SCHEMA_SQL` uses `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` for `meta`, `books`, `collections`, `book_collections`, `highlights`, `notes`, `bookmarks`, `reader_formatting`, and five indexes.
  - No `PRAGMA user_version` read/write and no migration runner exist.
  - Seeding uses `meta` keys `device_id` and `seeded_v1`; `seedIfNeeded()` inserts seed data in a `db.transaction(...)`.
  - The repo already relies on `db.transaction()` failure rollback semantics (`seedIfNeeded()` uses a transaction).
- `apps/desktop/src/main/index.ts` (`~line 192`) constructs `SqliteLibraryRepository` inside the already-async `bootstrapApplication()`, after `await workerManager.start()`. Awaiting an async repository initializer there is feasible; test call sites in `apps/desktop/test/sqlite-library-repository.test.ts` (~14 direct `new SqliteLibraryRepository(...)` constructions) would need to await if the construction API becomes async.
- `apps/desktop/src/main/core/settings-store.ts` already uses the repo convention of writing to a temp file and `renameSync` to the final path; a backup helper can follow the same convention.
- `docs/adr/0002-local-sqlite-blob-store-and-epub-engine.md` records local WAL SQLite under `userData/library.db` and rejects placing SQLite in cloud-synced folders; backups should also stay in local `userData`, not in a cloud-synced directory or `blobs/`.
- `apps/desktop/test/sqlite-library-repository.test.ts` creates a fresh temp dir per test with `mkdtempSync`, opens repositories on `library.db`, and sometimes inspects the file read-only with `new Database(..., { readonly: true })`. Existing tests exercise reopen/restart persistence and seeding-once behavior.

---

## 2. Version Tracking: `PRAGMA user_version` vs `meta` Table

### Primary-source facts

- SQLite exposes `PRAGMA user_version` as a 32-bit big-endian application-owned integer at **offset 60** in the database header. "SQLite makes no use of the user-version itself." ([PRAGMA user_version](https://www.sqlite.org/pragma.html#pragma_user_version), [Database File Format §1.3.14](https://www.sqlite.org/fileformat2.html#user_version)).
- `PRAGMA user_version` is **transactional**: setting it inside a transaction rolls back with the transaction. Local experiment with `better-sqlite3@11.10.0`/SQLite 3.49.2:
  - Start DB at `user_version = 1`, run `db.transaction(() => { CREATE TABLE t2; ALTER TABLE t ADD COLUMN extra; PRAGMA user_version = 2; throw })`.
  - Result: `user_version` returned to `1`, `t2` absent, `t` had no `extra` column, `db.inTransaction === false`. DDL and `user_version` rolled back atomically.
- SQLite stores `user_version` as a signed 32-bit value; local checks with better-sqlite3:
  - `db.pragma("user_version", { simple: true })` returns a JavaScript number (`0` default).
  - `db.pragma("user_version = 3")` works, but **bound parameters do not work** in PRAGMA statements: both `db.pragma("user_version = ?")` and `db.prepare("PRAGMA user_version = ?").run(7)` throw `near "?": syntax error`. Version numbers must be interpolated from a validated non-negative integer (`0..2147483647`).
  - `2147483648` wrapped to `0`; `-1` stored as `-1`. Validate the app's version numbers are positive safe integers within signed 32-bit range.
- `meta` table is an ordinary table (TEXT key/value). It cannot be read/changed without schema assumptions, and version is a TEXT value requiring parsing; `meta` currently holds `device_id` and `seeded_v1`.
- Note `PRAGMA user_version` does not create/update `schema_version` (SQLite's own schema cookie), so don't mix the two as app version; `schema_version` is SQLite-internal and not recommended for app schema tracking ([PRAGMA schema_version](https://www.sqlite.org/pragma.html#pragma_schema_version) notes it is used for testing and not recommended for application programs).

### Recommendation

- Use **`PRAGMA user_version`** as the canonical schema version (single source of truth). Keep `meta` for `device_id`, `seeded_v1`, and other key/value metadata. Do not duplicate the schema version in `meta` or keep both in sync.
- Suggested constants/state: `CURRENT_SCHEMA_VERSION` (integer, e.g. `1` for the current baseline) and a migration list `[{ to: 1, up(db) }, ...]` where `to` values are contiguous increasing integers starting at 1.
- Boot sequence after opening the connection:

```ts
const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

const version = readUserVersion(db); // db.pragma("user_version", { simple: true }) as number

if (version > CURRENT_SCHEMA_VERSION) {
  db.close();
  throw new Error(
    `library.db schema v${version} is newer than this app supports (v${CURRENT_SCHEMA_VERSION}).`,
  );
}
// If version < CURRENT_SCHEMA_VERSION:
//   1. determine if DB is non-empty/legacy (backup before touching it)
//   2. run pending migrations, each in its own transaction
//   3. then run ensureDeviceId()/seedIfNeeded() (or keep existing order relative to schema creation)
```

- **Newer-than-app detection**: read `user_version` immediately after opening and before any migration/DDL. If `version > CURRENT_SCHEMA_VERSION`, close the connection and abort startup with a clear error; do not run old `CREATE TABLE IF NOT EXISTS`, do not stamp/downgrade `user_version`, and do not migrate. Whether to show a blocking dialog / allow opening read-only is product policy; the mechanics are: refuse writes and surface the mismatch.
- **Fresh vs existing database detection**:
  - A brand-new SQLite file from `new Database(path)` has size `0`, `PRAGMA page_count` = `0`, `user_version` = `0`, and zero user tables (`SELECT count(*) FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'` = `0`) — verified locally.
  - Existing pre-migration Tranquility databases have `user_version = 0` but user tables present (and typically `meta.seeded_v1`), so `user_version = 0` cannot by itself distinguish fresh from legacy.
  - Recommendation: if no user tables/`page_count = 0` → fresh DB (no backup needed), run baseline migration/create schema and stamp `user_version = CURRENT_SCHEMA_VERSION`. If user tables exist and `user_version < CURRENT_SCHEMA_VERSION` → take pre-migration backup first, then apply pending migrations.
  - Baseline adoption: create migration `to: 1` as a **frozen snapshot** of the current v1 schema using `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` (copy `SCHEMA_SQL` into the migration module rather than leaving the boot path to exec it unconditionally). On existing unversioned DBs, running migration 1 is idempotent for the current schema shape and stamps `user_version = 1`; on fresh DBs, it creates v1 and stamps 1. Going forward, never edit migration 1; add `to: 2`, etc. Optionally validate expected tables/columns before stamping legacy v0 databases if schema drift is possible (the current repo has only one schema generation).
- Version bump must be **inside the same transaction** as the migration's DDL/DML (verified rollback behavior above). If a migration throws, `user_version` remains at the previous version and schema/data roll back.

---

## 3. Migration Transactions, Failure, and Rollback Semantics

### Primary-source facts

- SQLite transactions are explicit via `BEGIN`/`COMMIT`/`ROLLBACK`; DDL is transactional and rolls back ([SQLite Transactions](https://www.sqlite.org/lang_transaction.html)).
- Errors that can cause SQLite to automatically roll back a transaction include `SQLITE_FULL` (disk full), `SQLITE_IOERR`, `SQLITE_INTERRUPT`, and `SQLITE_NOMEM`; SQLite may roll back the whole transaction or undo the statement depending on where the error occurs ([Transactions §3 Response To Errors Within A Transaction](https://www.sqlite.org/lang_transaction.html)). Local experiment with `max_page_count = 10` + large insert raised `SqliteError` with `code: "SQLITE_FULL"`, left `db.inTransaction === false`, rolled back both the new table and the `user_version` bump.
- `better-sqlite3` `.transaction(fn)` wraps `fn` in `BEGIN`/`COMMIT` and rolls back and rethrows if `fn` throws; nested transaction functions use savepoints. It explicitly warns:
  - Transaction functions **cannot be async** (returning a promise throws `TypeError`).
  - If you catch an SQLite error inside a transaction, the transaction may already have been automatically rolled back (e.g., `SQLITE_FULL` or `SQLITE_BUSY`); subsequent SQL might run outside the transaction. The docs recommend re-throwing errors out of the transaction function ([better-sqlite3 v11.10.0 API docs — `.transaction()`](https://github.com/WiseLibs/better-sqlite3/blob/v11.10.0/docs/api.md#transactionfunction---function)).
  - `db.exec()` does not wrap multiple statements transactionally: "If an error occurs, execution stops and further statements are not executed. You must rollback changes manually." ([API docs — `.exec()`](https://github.com/WiseLibs/better-sqlite3/blob/v11.10.0/docs/api.md#execstring---this)).
- `PRAGMA foreign_keys = OFF` is a **no-op inside a transaction** ([PRAGMA foreign_keys](https://www.sqlite.org/pragma.html#pragma_foreign_keys)); local check confirmed setting it after `BEGIN` left `foreign_keys` at `1`. The SQLite 12-step generalized `ALTER TABLE` procedure requires disabling foreign keys **before** `BEGIN`, doing the table rebuild inside the transaction, running `PRAGMA foreign_key_check` before commit, committing, then re-enabling foreign keys ([SQLite ALTER TABLE §8](https://www.sqlite.org/lang_altertable.html#otheralter)).
- `PRAGMA journal_mode` and `VACUUM` cannot be executed inside a transaction; local check of `VACUUM INTO` inside `db.transaction()` failed with `SQLITE_ERROR: cannot VACUUM from within a transaction`.

### Recommendation

- Migration runner runs **one transaction per migration**:

```ts
const runMigration = db.transaction((migration: Migration) => {
  migration.up(db); // synchronous only
  db.pragma(`user_version = ${migration.to}`); // validated integer
});
runMigration(migration); // throws -> rolls back DDL + user_version; let it abort startup
```

  Per-migration transactions mean a failure at migration N leaves the DB at version N−1 (consistent), and retrying after app fix/app update applies N..current; the pre-migration backup is from before the batch. Alternatively all pending migrations can run in one transaction (all-or-nothing for the batch) — that is a framework choice; source facts support either as long as each version stamp is in the same transaction as its schema changes. Per-migration is simpler to reason about when future migrations are larger and gives clearer version-in-error reporting; note migrations must be idempotent/resumable only from their own starting version, not from mid-migration.
- Migration callbacks must be synchronous (`db.exec`, `db.prepare().run()`, `db.pragma(...)`), never `async`. If a future migration needs async work (e.g., filesystem/blob operations), do not put it inside the SQLite transaction; split into sync schema migration plus separate startup task.
- On migration failure: do not catch inside the transaction function except to annotate/rethrow; if you catch outside and inspect, check `db.inTransaction`; abort app startup rather than continuing with a partially migrated database. Surface error + backup path so user can recover.
- Schema-changing migrations:
  - Prefer additive `ALTER TABLE ... ADD COLUMN` / `CREATE TABLE` / `CREATE INDEX` with defaults compatible with SQLite's restrictions ([ALTER TABLE §4](https://www.sqlite.org/lang_altertable.html)).
  - For table rebuilds (changing constraints/types/normalization), follow SQLite's 12-step procedure: disable `foreign_keys` **before** the transaction, run rebuild inside a transaction, `PRAGMA foreign_key_check` before commit, commit, re-enable `foreign_keys` in a `finally`. If the migration-runner wraps each migration in `db.transaction()`, a migration needing this must either not use foreign-key rebuilds or the framework needs an explicit pre/post-transaction hook (or use `PRAGMA defer_foreign_keys = ON` carefully if applicable). This is a framework capability decision to make before such a migration is needed; current schema has `book_collections`, `highlights`, `notes`, `bookmarks` referencing books without explicit `FOREIGN KEY` clauses, so the immediate baseline does not require the 12-step rebuild, but future schema changes may.
  - Never run `VACUUM`/`VACUUM INTO` inside the migration transaction; run backup before any migration transaction.
- After migrations complete and before seeding, keep existing `ensureDeviceId()` / `seedIfNeeded()` logic (or keep order as appropriate): `seeded_v1` flag continues to prevent re-seeding after users delete books. Migration tests should assert seeding-once behavior still holds after migration.

---

## 4. Pre-Migration Backup Mechanics

### 4.1 Why raw file copy is unsafe in WAL mode

Primary-source facts:

- In WAL mode, committed transactions live in `library.db-wal` until checkpointed; the WAL file is part of the persistent state of the database. "If a database file is separated from its WAL file, then transactions that were previously committed to the database might be lost, or the database file might become corrupted. The only safe way to remove a WAL file is to open the database file ... then immediately close" ([SQLite WAL §4 The WAL File](https://www.sqlite.org/wal.html)).
- A raw OS copy without a shared lock can also capture a torn/partial snapshot; the original three-step shared-lock + copy + unlock procedure is slow (blocks writers for the duration) and can produce a corrupt backup if power/OS failure occurs mid-copy ([SQLite Online Backup API §1](https://www.sqlite.org/backup.html)).
- Local experiment: DB in WAL with `wal_autocheckpoint = 0`, 500 rows inserted, `user_version = 5`; files were `library.db` 4096 bytes, `library.db-wal` 131,872 bytes, `library.db-shm` 32,768 bytes. Raw `copyFileSync("library.db", copy)` then opening the copy read-only gave `SQLITE_ERROR: no such table: t`, `user_version = 0` (the schema and data were still only in the WAL). After `PRAGMA wal_checkpoint(TRUNCATE)` the raw copy did include the 500 rows/`user_version = 5`, but checkpointing can be blocked by concurrent readers and does not make raw copy atomic; it is not the recommended backup mechanism ([SQLite WAL §2.2/§6](https://www.sqlite.org/wal.html)).

### 4.2 Online Backup API via `better-sqlite3` `.backup()`

Primary-source facts:

- SQLite Online Backup API copies a consistent snapshot of a live database into another database file; source is read-locked only while pages are being copied, destination is transactionally written; writes from the same source connection are reflected in the backup, writes from a different connection/process cause backup restart ([SQLite Backup API](https://www.sqlite.org/backup.html), [sqlite3_backup_finish](https://www.sqlite.org/c3ref/backup_finish.html)).
- `better-sqlite3` `.backup(destinationFile, options?)` returns a promise resolving to `{ totalPages, remainingPages: 0 }` (or rejecting with `Error`). Options: `attached` and `progress({ totalPages, remainingPages })`; throwing in `progress` aborts the backup; progress may return a pages-per-cycle number (default 100 pages per event-loop cycle); closing the parent connection aborts pending backups ([better-sqlite3 v11.10.0 API docs — `.backup()`](https://github.com/WiseLibs/better-sqlite3/blob/v11.10.0/docs/api.md#backupdestination-options---promise)).
- Implementation details in `better-sqlite3@11.10.0` (local source inspection of `lib/methods/backup.js` and `src/better_sqlite3.cpp` / `src/objects/backup.lzz`):
  - Before starting, `.backup()` validates the destination directory exists (throws `TypeError: Cannot save backup because the directory does not exist` if not) and records whether the destination file already exists (`isNewFile`).
  - Destination is opened read-write/create (`SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE`) and backed up via `sqlite3_backup_init` / `sqlite3_backup_step`.
  - Transfer loops via `setImmediate`, so **actual copying begins on a later event-loop turn**.
  - If destination was new and the backup fails/aborts, the destination file is unlinked; if destination existed, it is not unlinked and the destination write transaction is rolled back by `sqlite3_backup_finish` (verified: existing sentinel DB survived aborted backup intact).
- Local experiment (WAL DB with uncheckpointed data):
  - `await db.backup(dest)` produced a single self-contained 118,784-byte file (no `-wal`/`-shm`), containing all 500 rows, `user_version = 5`, and `PRAGMA integrity_check` = `"ok"`. The source had all 500 rows only in the main view; no checkpoint was needed before backup.
  - Backup destination header bytes 18/19 were `[2, 2]` (WAL file-format version), and opening it readonly reported `journal_mode = wal` and worked while the directory was writable. It can be opened on SQLite ≥3.7 and is self-contained; if a rollback-journal-format backup is desired for archival/portability, opening the backup read-write and running `PRAGMA journal_mode = DELETE` converts header bytes to `[1, 1]` and `journal_mode` to `delete` (verified; optional).
  - **Critical async ordering pitfall (verified):** calling `const p = db.backup(dest)` and then mutating the database in the same synchronous turn (before `await p`) resulted in the backup containing the *post-mutation* schema and `user_version = 2`, not pre-mutation snapshot. Because `.backup()` starts on `setImmediate`, fire-and-forget in a synchronous constructor is unsafe. The caller must `await db.backup(...)` (and verify) **before** running any migration SQL, and must not mutate the connection while backup is in progress from another task. In `bootstrapApplication()`, making repository initialization async (e.g., static `SqliteLibraryRepository.open(options): Promise<SqliteLibraryRepository>`) is a clean fit; existing tests/call sites would await it.
  - Existing destination is overwritten on success (verified: sentinel table gone, source tables/config present); so never use a path that may already be a real backup. Always target a fresh unique temp path.

### 4.3 `VACUUM INTO` as synchronous alternative

Primary-source facts:

- `VACUUM INTO filename` makes a vacuumed consistent snapshot of a live database into a new file; original database unchanged; output file must not exist or must be empty, otherwise error. It is transactional in the sense the output is a consistent snapshot, but if interrupted by power loss/unplanned shutdown the output might be incomplete/corrupt; with source `synchronous` NORMAL or FULL, SQLite fsyncs the output after writing, so a power failure after completion should not corrupt it ([SQLite VACUUM §2.1](https://www.sqlite.org/lang_vacuum.html#vacuuminto)). It uses fewer CPU cycles for backup API; VACUUM INTO produces a minimal file and purges deleted content (forensic trace advantage). VACUUM generally needs free space for the temporary/output database; VACUUM INTO uses the target file instead of an in-place temp copy.
- `VACUUM INTO` cannot run inside a transaction (verified `SQLITE_ERROR: cannot VACUUM from within a transaction`), and `VACUUM` fails if statements/transactions are open on the connection ([VACUUM §3](https://www.sqlite.org/lang_vacuum.html)).
- Local experiments:
  - `db.prepare("VACUUM INTO ?").run(destPath)` works with a bound parameter in `better-sqlite3@11.10.0`.
  - It is **synchronous**: destination existed and contained only `user_version = 1` / `'before'` even though the source was mutated immediately afterward; backup header bytes `[1, 1]`, `journal_mode = delete`, integrity `"ok"`.
  - Running again with an existing destination failed with `SQLITE_ERROR: output file already exists`.

Tradeoff for the repo:
- If keeping `new SqliteLibraryRepository(...)` synchronous is important, use synchronous `VACUUM INTO` in a unique temp path before migrations. It blocks the main thread for the copy (likely fine for local library DB) but avoids async API churn and yields a compact backup. Ensure unique fresh destination; never reuse.
- If async initialization is acceptable (and preferable if backup progress/IO should not block; `.backup()` is the SQLite-documented online backup API with built-in incremental transfer and abort semantics), make initialization async and `await db.backup(tempPath)`. Because existing tests and `bootstrapApplication` are already async-friendly, either is mechanically feasible. Recommendation: **prefer async `SqliteLibraryRepository.open()` with awaited `.backup()`**; use `VACUUM INTO` only if a synchronous constructor is a hard constraint. In both cases use temp → verify → atomic rename.

### 4.4 Recommended backup workflow (naming, location, atomicity, verification, retention)

Concrete source-backed workflow:

1. **When to back up**: only when the opened database is an existing/non-empty database with `user_version < CURRENT_SCHEMA_VERSION` (including legacy `user_version = 0` DBs with user tables). Do not back up a fresh/empty DB (no user data to protect), and do not back up an already-current DB. Back up once before the batch of pending migrations.
2. **Location**: `userData/backups/` (sibling of `library.db`, outside `blobs/`, not cloud-synced; ADR 0002's rationale for keeping WAL SQLite out of sync folders applies to backups too). Create with `mkdirSync(dir, { recursive: true })`. Keep same filesystem as final destination so `rename` is atomic.
3. **Naming**: unique, sortable, filesystem-safe across macOS/Windows, e.g.:
   `library-pre-v{from}-to-v{to}-{YYYYMMDDTHHMMSSmmmZ}.db`
   Use a UTC timestamp with `:` replaced by safe characters (avoid Windows-forbidden `: \ / * ? " < > |`). Example: `library-pre-v1-to-v2-20261219T143205123Z.db`. Include from/to version or timestamp; uniqueness prevents clobbering existing backups. Do not overwrite an existing backup; if a same-millisecond collision is possible, append a short random suffix.
4. **Atomicity**:
   - `mkdirSync(backupsDir, { recursive: true })`.
   - Choose a unique temp path in the same directory, e.g. `library-pre-v1-to-v2-...tmp-{randomUUID()}.db`.
   - Run `await db.backup(tempPath)` (or `db.prepare("VACUUM INTO ?").run(tempPath)`).
   - Verify temp file (step 5).
   - Atomically rename temp → final (`renameSync(tempPath, finalPath)`), checking final doesn't exist / is unique.
   - On any error or abort, delete temp file in a `finally`/catch (better-sqlite3 unlinks new-file backup on its own failure, but explicit cleanup covers VACUUM INTO partial outputs and lifecycle errors). Never leave a partial temp file with a final-looking name. The backup destination must never be the live `library.db` path.
   - Optionally fsync the backup file/directory for stronger crash durability; SQLite backup API/VACUUM INTO already sync according to the destination/source sync mode (VACUUM INTO fsyncs when source `synchronous` is NORMAL/FULL; note better-sqlite3 compiles `SQLITE_DEFAULT_WAL_SYNCHRONOUS=1` so WAL defaults to NORMAL unless changed — local docs check). Exact fsync policy can be decided with the framework.
5. **Verification**: open the temp backup with `new Database(tempPath, { readonly: true, fileMustExist: true })`, then:
   - `PRAGMA integrity_check` (`db.pragma("integrity_check", { simple: true })`) must return `"ok"`; truncated/corrupted files fail with `SQLITE_CORRUPT` or non-`ok` rows (local test on truncated/corrupted backup threw `SQLITE_CORRUPT: database disk image is malformed`). For large DBs, `PRAGMA quick_check` is lighter but less exhaustive; `integrity_check` returns column rows/`"ok"` per [SQLite pragma docs](https://www.sqlite.org/pragma.html#pragma_integrity_check). Close the verification connection in a `finally`.
   - `PRAGMA user_version` must equal the pre-migration version (`from`). Optionally compare a cheap checksum/row count/`PRAGMA schema_version`, or verify the backup contains expected baseline tables (e.g., `meta` / `books`); exact extra verification is framework/test policy.
   - Only after verification succeeds, rename to the final name. If verification fails, delete temp, abort migration, keep source untouched.
6. **Failure / disk-full behavior**:
   - If backup creation, verification, or rename fails, **abort migrations and startup** (or block the upgrade) without modifying `library.db`; surface an actionable error including cause (e.g., disk full) and whether retry is safe. Never proceed to migrate when a required pre-migration backup failed.
   - Local failure observations: nonexistent backup dir → `TypeError: Cannot save backup because the directory does not exist`; read-only dir → `SqliteError` `code: "SQLITE_CANTOPEN"`, no file left in dir; progress-callback abort → new destination removed, existing destination unchanged (`sentinel` table/data preserved). SQLite backup API can return `SQLITE_FULL`/`SQLITE_IOERR_*` from `sqlite3_backup_step`; `SQLITE_BUSY`/`SQLITE_LOCKED` are retriable/busy-handler retryable ([sqlite3_backup_finish docs](https://www.sqlite.org/c3ref/backup_finish.html)). better-sqlite3 rejects the promise with `SqliteError` carrying `.code` for SQLite errors.
   - Disk-full during migration itself: SQLite can auto-rollback the transaction on `SQLITE_FULL`; local test verified rollback of DDL + `user_version` and `inTransaction === false`. Keep the verified pre-migration backup until migrations succeed; don't delete old backups early.
   - Space needs: backup file is roughly database size (`.backup()` copies full pages; `VACUUM INTO` may be smaller/compacted); migrations may additionally need journal/WAL space. Optional preflight free-space check via `fs.statfsSync` (available in Electron 34's Node 20.19.1, local check: `statfsSync` function exists and returns `bsize`, `bavail`, etc.) is possible, but exact headroom threshold is product policy. Do not rely solely on free-space preflight; still handle `SQLITE_FULL`/`ENOSPC`.
7. **Retention**:
   - Keep backups as ordinary SQLite `.db` files the user can open/recover. Retention count/age is product policy (e.g., keep last N successful pre-migration backups); source facts that matter: only prune backups **after** migration succeeds and after verifying the new state (or on user action), never prune the just-created pre-migration backup before it is known the migration succeeded, and only match files with our backup naming/prefix so unrelated user files are never deleted. There is no SQLite constraint on retention policy; avoid unbounded growth is an app policy decision. Consider preserving at least the most recent backup even if migration failed. Clean stale `.tmp-*` files carefully (only own temp naming pattern, and only old/stale ones).
   - A database backup covers `library.db` only; immutable EPUB/cover blobs under `userData/blobs/` are not copied. Migrations should not delete/mutate blobs (blob GC is separate and references DB rows); if a migration changes blob references, restoring only `library.db` may leave orphaned blobs or point at blobs still present (blobs are content-addressed/immutable; do not remove blob files during migrations without separate backup policy).

### 4.5 Backup failure semantics summary

| Situation | Observed / source-backed behavior | Recommended handling |
| :--- | :--- | :--- |
| Backup dir missing | better-sqlite3 throws `TypeError` before SQLite opens dest | Create `backups/` first; treat as failure, abort migration |
| Backup dir read-only / cannot open dest | `SqliteError` `SQLITE_CANTOPEN`; no temp file left | Abort migration; surface error; keep source untouched |
| Backup progress abort / failure on new temp | Destination temp removed by better-sqlite3 (and explicit cleanup) | Abort migration; no final backup promoted |
| Backup abort/failure on existing dest | Existing dest rolled back and preserved (experiment); better-sqlite3 does not unlink existing dest | Never target final/existing backup directly; still use temp+rename |
| `SQLITE_FULL` during backup | Promise rejects with SQLite error (API errors attach to dest connection) | Abort migration; free space/retry; don't modify source |
| `SQLITE_FULL`/error during migration transaction | SQLite auto-rolls back; `db.inTransaction === false`; `user_version` and DDL revert (experiment) | Re-throw/abort startup; backup remains; retry after fix/free space |
| Migration throws JS/SQL error | `db.transaction` rolls back DDL + `user_version` (experiment) | Abort startup; leave backup intact; report version and error |
| Backup succeeds but app crashes after migration before cleanup | Backup file is complete/verified; DB either pre- or post-migration schema transactionally | Retain backup; migration retry/recovery policy is app-level |

---

## 5. Interaction with Existing Seeded DBs, Fresh/Temp DBs, and Tests

### Existing seeded DBs

- Current databases have `user_version = 0`, `meta` table with `device_id` and `seeded_v1`, and all 8 tables/indexes from `SCHEMA_SQL`. They are indistinguishable from "unversioned legacy" only by checking user tables.
- Introduction plan backed by the above:
  - Replace unconditional `this.db.exec(SCHEMA_SQL)` in constructor with migration runner.
  - Migration `1` contains the frozen current schema DDL (`CREATE TABLE IF NOT EXISTS ...; CREATE INDEX IF NOT EXISTS ...;`) and sets `user_version = 1` in the same transaction.
  - On legacy seeded DB (`user_version = 0`, user tables exist): pre-migration backup is taken first (protects against unexpected baseline drift), then migration 1 runs idempotently (existing tables/indexes unchanged; stamps `user_version = 1`), then ensureDeviceId/seedIfNeeded runs (sees `meta.seeded_v1` and does not re-seed).
  - On fresh DB (`user_version = 0`, no user tables, `page_count = 0`): no backup, migration 1 creates schema and stamps 1, seeding runs and sets `seeded_v1`.
  - If future schema changes alter existing tables, migration 2+ runs only for `user_version = 1`; do not modify migration 1.
- Consider verifying legacy baseline shape (tables/columns/indexes) before treating v0 as v1; if an older/unknown schema is found, fail with a clear error rather than blindly stamping (policy/validation detail; current apps all share the same schema).

### Tests / temp DBs

- Every current repository test opens a fresh temp dir (or reopens the same just-created temp DB). Fresh DBs should not create backups; re-opening current DBs should be a no-op (`user_version` already latest), so existing test expectations can remain (with async creation updated if constructor becomes async).
- **Simulate old-version DBs**: in a test helper, create `library.db` directly with `new Database(...)`, execute a **frozen legacy schema SQL fixture** (do not import the production migration's latest SQL as the old schema, or a later migration edit would silently change the fixture), set `PRAGMA user_version = 1` (or 0 for legacy unversioned), insert representative rows (e.g., a `books` row without a future column, annotations, `meta` rows), close, then open with `SqliteLibraryRepository` + runner and assert:
  - migration runs once and `user_version` becomes latest,
  - data preserved and new columns/tables/constraints present,
  - backup exists in `backups/`, is readable, `PRAGMA integrity_check` = `"ok"`, and has the pre-migration `user_version`/schema,
  - reopening again does not create another backup and is a no-op,
  - fresh DB creates no backup.
- **Newer DB test**: create file with `user_version = CURRENT_SCHEMA_VERSION + 1` and sentinel data; expect open to reject/close connection, file content untouched (check header/row sentinel; no migration/backup applied).
- **Failed migration rollback test**: register a temporary migration that does DDL + version stamp then throws; assert DB stays at previous version, schema changes rolled back, backup retained.
- **Backup failure test**: make `backups/` read-only (restore permissions in cleanup for temp dir `rmSync`) or inject a failing backup dependency; assert migration is not attempted and DB remains at old `user_version`/schema. If using `.backup()`, ensure tests await init; test that a fire-and-forget implementation would be caught by asserting backup content/version matches pre-migration.
- Tests run via `ELECTRON_RUN_AS_NODE=1` with Electron-as-Node and `better-sqlite3` in temp dirs; existing tests inspect `library.db` with readonly `Database` while repo is open, which remains valid in WAL mode.

---

## 6. Facts the Migration-Framework Decision Needs

1. **Version storage**: `PRAGMA user_version` is header-resident, SQLite-native integer, transactional and rollback-safe with DDL; reading via `db.pragma("user_version", { simple: true })`; writing requires validated integer interpolation (no bound params); range is signed 32-bit; must be single source of truth (do not mirror in `meta`). Detect `> CURRENT_SCHEMA_VERSION` and refuse/migrate nothing.
2. **Fresh vs legacy detection**: `page_count === 0` / zero user tables → fresh (no backup); user tables with `user_version = 0` → legacy (backup + baseline migration).
3. **Transaction model**: each migration synchronous inside `db.transaction(...)`, version stamp inside same transaction; `.transaction()` cannot be async; `db.exec` needs manual rollback if used outside wrapper; SQLite auto-rollback on `SQLITE_FULL`/`IOERR`/`INTERRUPT`/`NOMEM` means don't continue after caught errors inside tx; `foreign_keys` can only be toggled outside tx (12-step table rebuild needs pre/post transaction hook or separate design); `VACUUM`/`VACUUM INTO` cannot be in tx.
4. **Backup mechanism and API shape**: `.backup()` is async (deferred via `setImmediate`, fire-and-forget captures later state — verified), returns Promise, supports progress/abort, works on live WAL DB without checkpoint, writes single file, opens destination with create/overwrite, can unlink new dest on failure, preserves existing dest on abort; `VACUUM INTO` is sync, snapshot-at-call, fails if dest exists or inside tx, output compact/delete-journal format, may leave partial output on power loss so still temp+verify+rename. Decision: async `open()` + `.backup()` vs sync constructor + `VACUUM INTO` vs separate backup step before repository construction (all source-feasible; async open is the cleanest fit with existing async bootstrap).
5. **Backup lifecycle policy**: local `userData/backups/` (not cloud-synced/blobs), timestamped unique final name, same-dir temp file, verify (`integrity_check` = `"ok"`, `user_version` = pre-migration version, optional extra checks), atomic rename, cleanup temp on failure, abort migration if backup/verification/rename fails, keep backup on migration failure, retention count/age and user-facing restore UX are product decisions; backup excludes blobs.
6. **Space/failure policy**: backup + migration need free disk space; handle `SQLITE_FULL`/`SQLITE_CANTOPEN`/`SQLITE_IOERR_*` explicitly; optional `statfsSync` preflight; product decision on free-space threshold and UI.
7. **Dependency security consideration**: bundled SQLite 3.49.2 is in the WAL-reset bug range (fixed 3.51.3); `better-sqlite3@12.11.1` bundles 3.53.2 and supports Node 20.x (Electron 34's Node 20.19.1), while 13.x requires Node ≥22; if Cloud Sync ever introduces concurrent connections/processes on a WAL DB, prioritize upgrading `better-sqlite3`; ensure `electron-rebuild`/native ABI compatibility for Electron 34 when deciding.
8. **Tests & simulation**: existing temp-dir tests cover fresh/reopen; add fixtures with frozen old schema + `PRAGMA user_version`, legacy v0 with tables, newer-version rejection, failed-migration rollback, backup failure abort, backup verification failure; tests execute through Electron-as-Node.

---

## 7. Local Experiment Details (Reproducible Facts)

Environment: `/Users/stijn/proj/Tranquility/apps/desktop` — Electron 34.2.0 binary run with `ELECTRON_RUN_AS_NODE=1 ./node_modules/electron/dist/Electron.app/Contents/MacOS/Electron`; `better-sqlite3@11.10.0`; SQLite version reported by `select sqlite_version()` = `3.49.2`; bundled header `deps/sqlite3/sqlite3.h` `SQLITE_VERSION "3.49.2"`; compile option list from [v11.10.0 docs](https://github.com/WiseLibs/better-sqlite3/blob/v11.10.0/docs/compilation.md) includes `SQLITE_DEFAULT_WAL_SYNCHRONOUS=1` and `SQLITE_DEFAULT_FOREIGN_KEYS=1`.

Observed results (all in temp dirs, no repo writes):

| Experiment | Result |
| :--- | :--- |
| `db.pragma("user_version", { simple: true })` default | `0` (raw `[{"user_version":0}]`) |
| `db.pragma("user_version = 3")` | reads `3` |
| Bound PRAGMA (`db.pragma("user_version = ?")`, prepared) | `SyntaxError: near "?": syntax error` |
| `user_version = 2147483648` / `-1` | wraps to `0` / stores `-1`; validate range |
| Transaction with `CREATE TABLE`, `ALTER TABLE`, `user_version = 2`, throw | after rollback `user_version = 1`, `t2` absent, column absent, `inTransaction = false` |
| WAL + `wal_autocheckpoint = 0` + 500 rows + `user_version = 5`; raw copy only `library.db` | copy open: `no such table: t`, `user_version = 0`; original files `c.db:4096`, `c.db-wal:131872`, `c.db-shm:32768` |
| `await db.backup(dest)` on same WAL DB | single file (no `-wal`/`-shm`), 500 rows, `user_version = 5`, `integrity_check = ok`; header bytes 18/19 `[2, 2]`; readonly open reports `wal` |
| `VACUUM INTO ?` via prepared statement | works with bound param; sync snapshot; header bytes `[1, 1]`, `journal_mode = delete`, `integrity_check = ok`; second call with existing file fails `SQLITE_ERROR: output file already exists` |
| `VACUUM INTO` inside `db.transaction()` | `SqliteError SQLITE_ERROR: cannot VACUUM from within a transaction` |
| Fire-and-forget `const p = db.backup(dest);` then mutate schema/rows/`user_version = 2` before `await p` | backup contained post-mutation state (`user_version = 2`, new table/row) — must await before migrating |
| Backup missing directory | `TypeError: Cannot save backup because the directory does not exist` |
| Backup into read-only dir | `SqliteError: unable to open database file` (`SQLITE_CANTOPEN`), no file in dir |
| Abort via progress callback throw on new destination | promise rejects; new destination file absent |
| Abort via progress callback throw on existing destination | existing destination preserved (`sentinel` table and `'keepme'` row intact) |
| Overwrite existing destination success | replaces existing DB content with source snapshot (`user_version = 9`, source rows) |
| `max_page_count = 10` then large insert in transaction | `SqliteError SQLITE_FULL: database or disk is full`; `inTransaction = false`; new table absent; `user_version` reverted to `1` |
| `PRAGMA foreign_keys = OFF` inside `BEGIN` | stays `1`; after commit still `1` (no-op in tx) |
| New `Database(path)` empty file | file exists size `0`, `page_count = 0`, `user_version = 0`, zero user tables |
| Verification on truncated/corrupted backup copy | `SQLITE_CORRUPT: database disk image is malformed` |
| Convert backup `PRAGMA journal_mode = DELETE` | journal mode `delete`; header bytes `[1, 1]`; readonly `integrity_check = ok` |
| `fs.statfsSync` on Electron 34 Node 20.19.1 | function exists; returns keys `type,bsize,blocks,bfree,bavail,files,ffree` |

---

## Primary Sources

1. **SQLite PRAGMA reference** — `user_version`, `application_id`, `foreign_keys`, `journal_mode`, `wal_checkpoint`, `synchronous`, `integrity_check`, `quick_check`: https://www.sqlite.org/pragma.html (anchors: `#pragma_user_version`, `#pragma_foreign_keys`, `#pragma_journal_mode`, `#pragma_wal_checkpoint`, `#pragma_integrity_check`)
2. **SQLite Database File Format** — header offsets 60 (`user_version`), 18/19 (WAL file format versions), schema cookie vs user version: https://www.sqlite.org/fileformat2.html#user_version and https://www.sqlite.org/fileformat2.html#database_header
3. **SQLite Transactions** — BEGIN/COMMIT/ROLLBACK, DEFERRED/IMMEDIATE/EXCLUSIVE, response to errors (`SQLITE_FULL`, `SQLITE_IOERR`, `SQLITE_INTERRUPT`, `SQLITE_NOMEM`): https://www.sqlite.org/lang_transaction.html
4. **SQLite Write-Ahead Logging** — checkpointing, WAL persistence, WAL file part of persistent state, read-only WAL, WAL-reset bug and fixed versions: https://www.sqlite.org/wal.html
5. **SQLite Online Backup API** — snapshot semantics, locking, error handling, busy retry, alternatives: https://www.sqlite.org/backup.html and C interface docs https://www.sqlite.org/c3ref/backup_finish.html
6. **SQLite VACUUM / VACUUM INTO** — snapshot semantics, output-file-must-not-exist rule, fsync behavior, transaction restrictions, space usage: https://www.sqlite.org/lang_vacuum.html#vacuuminto
7. **SQLite ALTER TABLE** — supported changes, 12-step generalized table rebuild procedure, foreign-key pragma procedure: https://www.sqlite.org/lang_altertable.html#otheralter
8. **better-sqlite3 v11.10.0 API docs** — `.transaction()` caveats (async forbidden, automatic rollback), `.pragma()`, `.backup()` options/progress/abort, `.exec()` manual rollback: https://github.com/WiseLibs/better-sqlite3/blob/v11.10.0/docs/api.md
9. **better-sqlite3 v11.10.0 source** — `lib/methods/backup.js` (directory check, `isNewFile`, `setImmediate` loop, abort behavior), C++ `Backup` implementation (`sqlite3_open_v2`, `sqlite3_backup_init/step`, unlink-on-failed-new-file): https://github.com/WiseLibs/better-sqlite3/blob/v11.10.0/lib/methods/backup.js and https://github.com/WiseLibs/better-sqlite3/blob/v11.10.0/src/objects/backup.lzz
10. **better-sqlite3 bundled SQLite versions** — v11.10.0 sqlite 3.49.2; v12.6.2 sqlite 3.51.2; v12.11.1 sqlite 3.53.2; Node engine metadata: https://github.com/WiseLibs/better-sqlite3/blob/v11.10.0/docs/compilation.md, https://github.com/WiseLibs/better-sqlite3/blob/v12.11.1/docs/compilation.md, https://registry.npmjs.org/better-sqlite3/12.11.1, https://registry.npmjs.org/better-sqlite3/13.2.0
11. **Repo sources**: `apps/desktop/src/main/core/sqlite-library-repository.ts`, `apps/desktop/src/main/index.ts`, `apps/desktop/src/main/core/settings-store.ts`, `apps/desktop/test/sqlite-library-repository.test.ts`, `docs/adr/0002-local-sqlite-blob-store-and-epub-engine.md`.
