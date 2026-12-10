# Local SQLite and Cloud-Ready EPUB Blob Storage for Electron 34

## Summary

For Tranquility's Sprint 2 main-process `LibraryRepository` host (`apps/desktop`), the recommended persistence architecture separates mutable relational state, immutable binary blobs, and future cloud-sync primitives:

1. **SQLite driver — `better-sqlite3` (WAL mode) in `app.getPath("userData")`**:
   - Electron 34 bundles **Node 20.18.1** (`NODE_MODULE_VERSION` `132`), so built-in `node:sqlite` (introduced experimentally in Node `v22.5.0`) is **not available**.
   - `better-sqlite3` provides synchronous, zero-overhead transactions, incremental disk I/O, and full WAL support. It is externalized automatically by `electron-vite`'s `externalizeDepsPlugin` when listed in `apps/desktop/package.json` `dependencies`, requires whitelisting in root `package.json` `pnpm.onlyBuiltDependencies`, and compiles cleanly for Electron 34 `arm64`/universal macOS builds via `@electron/rebuild` / `electron-builder` (`asarUnpack`).
2. **Immutable Content-Addressed `BookBlobStore`**:
   - Imported `.epub` archives and extracted cover images live outside SQLite under `userData/blobs/` keyed by **SHA-256 content hash** (`epubs/<sha256>.epub`, `covers/<sha256>.<ext>`), written atomically via temp-file + `renameSync` (matching `SettingsStore`).
3. **Cloud-Sync-Ready Metadata & Tombstones**:
   - The live SQLite database is **never** placed inside a cloud-synced folder (iCloud Drive, Google Drive, Dropbox). Instead, synced tables carry `updatedAt`, `deletedAt` (soft-delete tombstone), and `deviceId`, and `books` references blobs by `epubSha256` and `coverSha256`. Future iCloud Drive/CloudKit, Google Drive `appDataFolder`, or S3 adapters can sync records and immutable blobs without rewriting the schema.

---

## 1. SQLite Driver Comparison for Electron 34

Electron 34 embeds **Chromium 132** and **Node.js 20.18.1** with ABI **`NODE_MODULE_VERSION` 132** ([Electron releases](https://www.electronjs.org/docs/latest/tutorial/electron-timelines), [Node.js ABI table](https://nodejs.org/en/download/releases)).

| Option | Electron 34 Support | macOS `arm64` / Universal Ergonomics | Vitest Ergonomics | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **`better-sqlite3`** | Full support (compiled against ABI `132`). | Requires `@electron/rebuild` (and `asarUnpack` + `onlyBuiltDependencies`). `electron-builder` merges `x64` + `arm64` via `@electron/universal`. | Runs directly in Node if ABI matches, or via `ELECTRON_RUN_AS_NODE=1` when host Node differs (e.g., host Node `v24.3.0` vs Electron Node `20.18.1`). | **Recommended.** Mature, synchronous API, WAL mode, zero memory bloat. |
| **`node:sqlite`** | **Unavailable.** Added as experimental in Node `v22.5.0`; absent in Electron 34's Node `20.18.1`. | N/A until Electron upgrades to Node 22+. | Works in host Node 22+, fails inside Electron 34 runtime. | **Rejected** for Electron 34. Re-evaluate only after upgrading Electron. |
| **`@libsql/client`** | Supported via `file:` URLs, which still load native SQLite bindings under the hood. | Same native `.node` rebuild & `asarUnpack` requirements as `better-sqlite3`, plus `@libsql/*` platform packages. | Async-only API; heavier dependency tree aimed at Turso embedded replicas. | **Rejected.** Adds Turso-specific complexity without eliminating native builds. |
| **`sql.js`** | Full support (pure JS/WASM, zero native `.node` bindings). | Zero rebuilds or `asarUnpack` needed; universal by default. | Runs identically in Node and Electron. | **Fallback only.** Loads entire DB into RAM and requires full `db.export()` atomic rewrites on mutation; unsuitable as library/annotation count grows. |

### `apps/desktop` Integration Notes

- **Bundling (`apps/desktop/electron.vite.config.ts`)**: `externalizeDepsPlugin({ exclude: ["@tranquility/shared"] })` already externalizes everything in `apps/desktop/package.json` `dependencies`. Adding `better-sqlite3` to `dependencies` (and `@types/better-sqlite3` to `devDependencies`) keeps it out of the Vite bundle.
- **pnpm build scripts (`package.json`)**: Root `package.json` sets `"pnpm": { "onlyBuiltDependencies": ["electron", "esbuild"] }`. Add `"better-sqlite3"` here so `pnpm install` permits its native build/prebuild step.
- **Packaging**: Unpack `**/node_modules/better-sqlite3/**/*` from `app.asar` (`asarUnpack`) so Electron can load `better_sqlite3.node` from disk, and run `electron-rebuild -f -w better-sqlite3` (or `electron-builder install-app-deps`) targeting Electron 34.
- **Vitest**: Because the local development environment may run a newer Node major version (e.g., `v24.3.0`) than Electron 34 (`20.18.1`), run main-process SQLite tests either with `ELECTRON_RUN_AS_NODE=1` or against an in-memory/temp DB using the host Node ABI in CI, keeping SQLite behind a repository boundary so renderer tests continue injecting `InMemoryLibraryRepository`.

---

## 2. Clean Separation: Relational Index vs. `BookBlobStore`

### Why Live SQLite Must Stay in `userData` (Never a Cloud-Synced Folder)

In WAL mode, SQLite maintains three coupled files: `library.db`, `library.db-wal`, and `library.db-shm`, coordinated via OS-level POSIX advisory locks (`fcntl`). Placing a live SQLite database inside iCloud Drive, Google Drive, or Dropbox causes:

1. **Multi-file desynchronization**: Sync daemons upload `.db` and `-wal` independently at different times, producing `SQLITE_CORRUPT` on another machine or after a checkpoint.
2. **Lock interference**: Cloud clients open and read files asynchronously for upload/placeholder hydration, conflicting with SQLite advisory locks and producing conflicted copies (`library (1).db`).

Therefore, `library.db` must always reside in Electron's local `app.getPath("userData")` directory (e.g., `~/Library/Application Support/Tranquility/library.db` on macOS).

### `BookBlobStore` Layout & Responsibilities

`BookBlobStore` owns immutable binary assets on disk under `join(userDataDir, "blobs")`, completely separate from SQLite:

```text
<userData>/
├── settings.json              # Existing SettingsStore
├── library.db                 # SQLite relational index + sync ledger (WAL mode)
└── blobs/
    ├── epubs/
    │   └── <sha256>.epub      # Immutable imported EPUB archive
    └── covers/
        └── <sha256>.<ext>     # Immutable extracted cover image (jpg/png/webp)
```

Key design properties:

- **Content-addressed keys (`SHA-256`)**: Deduplicates identical `.epub` imports and identical cover images automatically, and makes every blob **immutable** (safe for aggressive local caching and future CDN/object-storage uploads).
- **Atomic writes**: Write to `<target>.<pid>.tmp` and `renameSync` into place (matching `apps/desktop/src/main/core/settings-store.ts`), ensuring crash-safe imports.
- **Blob cleanup on book removal**: Because multiple records or sync tombstones might reference a hash, `BookBlobStore.deleteIfUnreferenced(sha256)` checks active `books` rows before unlinking a blob from disk.
- **Renderer isolation**: The **Reading Room** and **Library** renderers continue calling `LibraryRepository` over `dispatchLibraryRpc` (`apps/desktop/src/main/core/library-ipc.ts`). Covers are served via a main-process custom protocol (e.g., `tranquility-blob://covers/<sha256>.<ext>`) or IPC blob lookup rather than exposing raw `userData` filesystem paths to the renderer.

---

## 3. Sync Metadata & Conflict-Resolution Primitives

To support native cloud sync later without a schema rewrite, every synced entity (`books`, `collections`, `book_collections`, `highlights`, `notes`, `bookmarks`, `reader_formatting`) should include sync-readiness columns from day one:

| Column | Type | Purpose |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | Globally unique ID (UUID v4 / ULID) generated client-side so offline devices never collide. |
| `updated_at` | `TEXT NOT NULL` | Monotonic ISO-8601 UTC timestamp for Last-Write-Wins (LWW) field/record reconciliation. |
| `deleted_at` | `TEXT NULL` | **Soft-delete tombstone.** Prevents deleted books, **Collections**, **Highlights**, **Notes**, or **Bookmarks** from being resurrected by an offline device during sync. |
| `device_id` | `TEXT NOT NULL` | Stable per-installation UUID stored in local `userData` to attribute edits and tie-break identical `updated_at` timestamps. |
| `epub_sha256` | `TEXT NULL` | (`books` only) Content hash linking the book row to `BookBlobStore` and remote object storage. |
| `cover_sha256` | `TEXT NULL` | (`books` only) Content hash of the extracted cover image; `null` when the book uses a `BookCoverTone` fallback. |

### Mapping to Future Cloud Sync Adapters

1. **iCloud Drive / CloudKit**:
   - **CloudKit**: Each SQLite table maps to a `CKRecord` type in a private custom `CKRecordZone` (incremental sync via `serverChangeToken`); `epub_sha256` and `cover_sha256` blobs upload once as `CKAsset`s.
   - **iCloud Drive fallback**: Keep `library.db` in `userData`, and sync only immutable `blobs/` + per-device JSON delta logs via coordinated file reads/writes (`NSFileCoordinator`).
2. **Google Drive (`appDataFolder`)**:
   - Store immutable blobs and per-device change-log snapshots inside Google Drive's hidden, app-sandboxed `appDataFolder`, tracking remote changes with `startPageToken`.
3. **S3 / Object Storage**:
   - Upload immutable blobs to `epubs/<sha256>.epub` and `covers/<sha256>.<ext>` (skipping upload if `HEAD` returns `200`), and sync record deltas/tombstones via an append-only per-device log or LWW manifest.

---

## References

- [Electron Release Timeline (Electron 34 / Node 20.18.1 / Chromium 132)](https://www.electronjs.org/docs/latest/tutorial/electron-timelines)
- [Node.js `node:sqlite` documentation (introduced in v22.5.0)](https://nodejs.org/api/sqlite.html)
- [Electron Native Node Modules & `@electron/rebuild`](https://www.electronjs.org/docs/latest/tutorial/using-native-node-modules)
- [`electron-builder` macOS Universal & `asarUnpack`](https://www.electron.build/configuration/mac)
- [SQLite Write-Ahead Logging (WAL) & file locking](https://www.sqlite.org/wal.html)
- [Apple CloudKit `CKRecordZone` & `CKAsset` overview](https://developer.apple.com/documentation/cloudkit)
- [Google Drive API `appDataFolder` guide](https://developers.google.com/drive/api/guides/appdata)
