# Portable Library Backup Archive Format and Tooling Research

**Ticket:** #155 — Research: Portable Library backup archive format and tooling
**Date:** 2026-12-19
**Scope constraint:** Product semantics (backup scope, restore confirmation/merge rule) are settled in separate tickets. This note covers tooling, format, integrity, security, and testability only. Repo context assumed: Electron 34 desktop app on macOS arm64 with future cross-platform intent; `apps/desktop` already depends on `yauzl` 3.4.0 and Node stdlib; SQLite `library.db` + content-addressed `userData/blobs/{epubs,covers}` ([ADR 0002](../adr/0002-local-sqlite-blob-store-and-epub-engine.md)).

## Summary / Recommendation

1. **Container: ZIP** (PKWARE APPNOTE), written with **`yazl` 3.3.1** and read with the existing **`yauzl` 3.4.0**.
   - `yazl` is MIT, pure JavaScript, 4 files / ~59 KB unpacked, one zero-dependency dependency (`buffer-crc32` 1.0.0, MIT, ~17 KB), no OSV advisories, and is the writer companion to `yauzl` by the same author. It streams files one at a time (`addFile` keeps open file handles O(1)) and automatically uses ZIP64 where needed.
   - `yauzl` is already in `apps/desktop` for EPUB import; it is streaming, `lazyEntries`-capable, ZIP64-capable, validates entry names, and enforces declared uncompressed sizes. **It does not verify CRC-32** — so verify SHA-256 ourselves.
   - No native modules, no Electron rebuild, no `asarUnpack` needed; follows the same packaging path as existing `yauzl`.
2. **Extension / MIME: `.zip` with `application/zip`**, with a format-identifying manifest inside (e.g. `format: "tranquility-library-backup"`). Do **not** rely on extension for validation; `yauzl` parsing + manifest schema validation decides. A custom `.tranquility` extension is possible but adds no security and loses OS/MIME recognition unless UTIs/file associations are registered later.
3. **Archive layout (tooling proposal, not product policy):**
   ```
   manifest.json                 strict schema + formatVersion + record/blob checksums
   records.json                  serialized Library records incl. tombstones, validated with Zod
   blobs/epubs/<sha256>.epub     only blobs referenced by exported records
   blobs/covers/<sha256>.<ext>   only blobs referenced by exported records
   ```
   All internal paths are fixed ASCII, short (<100 bytes), and allowlisted. Never derive archive paths from book titles or user text.
4. **Records format: serialized JSON projection**, not a raw SQLite copy or SQL dump. Take a consistent read snapshot in a single SQLite transaction (`better-sqlite3` is synchronous), serialize records, stream referenced blobs, validate with existing `@tranquility/shared` Zod schemas on import. Raw `better-sqlite3` `backup()`/`VACUUM INTO` remains useful internally if a single-file snapshot is ever needed, but coupling the portable format to the internal SQLite schema is a poor long-term choice.
5. **Integrity:** manifest lists byte length + SHA-256 for `records.json` and every blob; on import hash streamed bytes with `crypto.createHash("sha256")` and require blob path/name digest and manifest digest to match. ZIP CRC-32 is only an accidental-corruption check (not cryptographic, and not checked by `yauzl`). This is integrity, not authenticity — no signing/encryption is assumed.
6. **Security:** process archive entries sequentially (`lazyEntries: true` or `eachEntry()`), enforce strict path allowlist + duplicate-name rejection + no symlinks, cap entry count / JSON bytes / per-entry and total uncompressed bytes / compression ratio while streaming, and never extract to caller-supplied paths. Blobs land only in content-addressed `userData/blobs` via existing `BookBlobStore` patterns after SHA-256 verification.
7. **No-new-dependency alternative:** feasible in Node 20.19 (Electron 34.5.8) because `node:zlib` now has `zlib.crc32()` (added v20.15.0) and `createDeflateRaw()`/`createGzip()`. A custom minimal ZIP writer is roughly 150–250 lines of header/central-directory/ZIP64 bookkeeping, or a `ustar`/`pax` tar + gzip implementation. Both are more security/correctness surface than adding one maintained MIT dependency; only choose if dependency freeze is mandatory. Platform `zip`/`tar` CLI tools are not guaranteed cross-platform and add process/shell surface, so reject.

---

## 1. Runtime and dependency facts (verified 2026-12-19)

| Fact | Evidence |
| :--- | :--- |
| Desktop resolves Electron `34.5.8` (`^34.2.0`), Chromium 132, **Node 20.19.1**, zlib 1.3.0.1-motley | `apps/desktop/package.json`; [Electron releases JSON](https://releases.electronjs.org/releases.json) entry `34.5.8` (and [v34.0.0 release](https://releases.electronjs.org/release/v34.0.0): Node 20.18.1) |
| `node:zlib` exposes `zlib.crc32(data[, value])` since **v20.15.0**; doc explicitly warns CRC is "not suitable for cryptographic authentication" | [Node v20 zlib docs](https://nodejs.org/docs/latest-v20.x/api/zlib.html#zlibcrc32data-value) |
| `node:zlib` provides compression (`createDeflateRaw`, `createGzip`/`createGunzip`, etc.), not an archive/container format; Node stdlib has no ZIP/TAR module | [Node v20 zlib docs](https://nodejs.org/docs/latest-v20.x/api/zlib.html); Node docs module index |
| Main-process build externalizes dependencies by default via `externalizeDepsPlugin` (only workspace libs/MCP SDK excluded), so a new pure-JS dependency is loaded from `node_modules` at runtime like `yauzl` | `apps/desktop/electron.vite.config.ts` |

---

## 2. ZIP writer/reader options

Measured with `npm view` / npm tarball on 2026-12-19 and OSV API queries (`api.osv.dev/v1/query`, all versions as of that date; not a full audit):

| Package | Version | License | Dependencies | Unpacked size | Maintenance snapshot | Fit |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`yazl`** (writer) | 3.3.1 | MIT | `buffer-crc32` ^1.0.0 (MIT, 0 deps, ~17 KB) | ~59 KB, 4 files | npm publish 2024-11-23; repo push 2026-03; 392 stars; not archived; 0 OSV | **Best minimal writer**; companion to `yauzl`; streaming; ZIP64 automatic; path validation on write |
| **`yauzl`** (reader, already installed) | 3.4.0 | MIT | `pend` ~1.2.0 | ~110 KB | existing dependency; 1 OSV advisory fixed in 3.2.1 (3.4.0 unaffected) | **Keep**; streaming, `lazyEntries`, `eachEntry()`, ZIP64, UTF-8, filename validation, size validation |
| `archiver` | 8.0.0 | MIT | async, buffer-crc32, is-stream, lazystream, normalize-path, readable-stream, readdir-glob, tar-stream, zip-stream | ~40 KB own + large tree | published 2026-05; 0 OSV | Convenience wrapper over zip-stream/tar-stream; heavier dependency tree for no needed feature |
| `adm-zip` | 0.6.1 | MIT | none | ~150 KB | 9 OSV advisories historically (arbitrary write, zip-bomb bypass, symlink overwrite, duplicate-name confusion, SUID preservation, 4 GB allocation; all fixed by 0.6.1) | Memory-oriented API and security history; avoid |
| `jszip` | 3.10.2 | MIT OR GPL-3.0-or-later | lie, pako, setimmediate, readable-stream | ~693 KB | 2 historical OSV (path traversal in `loadAsync`, prototype pollution; fixed) | Browser/memory-oriented; full archive in memory; heavier; dual GPL option |
| `fflate` | 0.8.4 | MIT | none | ~836 KB | 1 historical OSV (unzipSync infinite loop on malformed ZIP64; fixed) | Fast sync/in-memory browser-first; no streaming archive reader semantics for this use |
| `tar-stream` | 3.3.0 | MIT | b4a, bare-fs, streamx, fast-fifo | ~35 KB | published 2026-11; 0 OSV | TAR only, needs gzip wrapper; no existing reader |
| `tar` (node-tar) | 8.1.10 | BlueOak-1.0.0 | none | ~2.1 MB | 44 historical OSV advisories (path traversal/symlink/DoS; fixes mostly 8.0.0) | Extraction-focused; larger; license differs; overkill |

### Why `yazl` + existing `yauzl`

**Writer (`yazl`):**
- `addFile(realPath, metadataPath)` stats immediately and opens one read stream at a time; README states simultaneous open files is O(1). `addReadStreamLazy` lets the caller open each stream only when needed. This streams large EPUBs without loading them into memory.
- Writes deflated entries via `node:zlib` (`DeflateRaw`) with streaming CRC watcher and data descriptors; ZIP64 is emitted automatically when sizes/offsets require it (`forceZip64Format` available for tests). Source inspected: `yazl@3.3.1/index.js` (`pumpFileDataReadStream`, ZIP64 EOCD/locator logic, `FILE_NAME_IS_UTF8` bit 11 always set).
- Rejects unsafe/oversized `metadataPath` at write time: empty, leading `/` or drive letter, `..` segments, >0xFFFF UTF-8 bytes; backslashes normalized to `/`. `addBuffer` limit 0x3FFFFFFF bytes (manifest/records are tiny; blobs should use `addFile`).
- MIT, one tiny MIT dependency, pure JS, no native build, existing dependency path identical to `yauzl`.

**Reader (`yauzl` 3.4.0, already present):**
- Reads the central directory (trustworthy metadata), not local headers; ignores local header redundancy. Supports stored (0) and deflated (8) methods; rejects encryption/other methods.
- `lazyEntries: true` (or `openPromise()` which forces it and exposes `eachEntry()` async iteration) processes one entry at a time and keeps memory bounded; README warns `lazyEntries: false` can cause uncontrolled memory with many entries ([yauzl issue #22](https://github.com/thejoshwolfe/yauzl/issues/22)).
- `validateEntrySizes: true` (default) errors if actual decompressed bytes differ from declared `uncompressedSize`; README still says callers must do heuristic checks for zip bombs — do not rely on the header alone.
- Decodes names as UTF-8 when general-purpose bit 11 (`0x800`) is set, else CP437, and honors Info-ZIP Unicode Path extra field (0x7075). `validateFileName()` automatically rejects leading `/`, drive letter, `..` segments, and backslashes.
- **Does not check CRC-32**: README section "No CRC-32 Checking" — `entry.crc32` is exposed but unused. Size validation is not integrity validation.
- `yauzl.open()`/`openPromise()` reads random-access file via fd; acceptable for multi-GB archives without reading archive into RAM. `fromBuffer` should be avoided for user backups.

### Streaming and memory comparison

- **ZIP with `yazl`/`yauzl`:** bounded memory; one input stream + one deflate stream at a time (~128 KB deflate window/memLevel + ~32 KB inflate + ~16 KB chunk per Node zlib defaults); archive itself is a file stream. JSON manifest/records are buffered and should be size-capped.
- **In-memory ZIP libs (`jszip`, `adm-zip`):** whole archive/data in RAM; bad for multiple large EPUBs; zip-bomb amplification worse.
- **Tar+gzip:** streamable too, but no random access; gzip verifies one CRC over the whole stream, not per-member checksums (individual file integrity still needs manifest SHA-256); no existing dependency; tar header parser is custom attack surface.

---

## 3. Entrypoint format, manifest/versioning, integrity

### Proposed archive layout (tooling shape; product scope stays separate)

ZIP entries (no directory entries required; yazl writes only files):
- `manifest.json` — UTF-8 JSON, small, read/validated first.
- `records.json` — UTF-8 JSON with the serialized records + tombstones (could be NDJSON later if record volume grows; JSON is simpler and matches existing object/Zod shapes).
- `blobs/epubs/<sha256>.epub`
- `blobs/covers/<sha256>.<ext>` (ext matched against existing allowed cover extensions)

Suggested manifest fields (versioned explicitly, separate from app version):

```json
{
  "format": "tranquility-library-backup",
  "formatVersion": 1,
  "createdAt": "2026-12-19T00:00:00.000Z",
  "appVersion": "0.1.0",
  "records": { "path": "records.json", "bytes": 12345, "sha256": "…" },
  "blobs": [
    { "kind": "epub", "path": "blobs/epubs/<sha256>.epub", "sha256": "<sha256>", "bytes": 1234567 },
    { "kind": "cover", "path": "blobs/covers/<sha256>.jpg", "sha256": "<sha256>", "ext": "jpg", "bytes": 23456 }
  ]
}
```

- `format` + integer `formatVersion` let import reject unknown future formats with a clear error instead of misparsing; keep a migration path for known old versions. Do not silently accept missing/extra fields (strict Zod object at manifest boundary; note Zod strips unknown by default unless `.strict()`).
- Record schema validation uses `@tranquility/shared` Zod schemas + explicit schema/version handling for rows not currently exposed via public types (e.g. `deleted_at`, `device_id`, `updated_at` if included by scope decision). Tooling should preserve tombstones and timestamps verbatim rather than recomputing them.
- Keep user text (titles, notes) inside JSON UTF-8, never in ZIP entry names.
- `blobs` manifest declares expected presence/bytes/hash; import can reject undeclared entries, duplicate names, missing manifest entries, and hash mismatches. Whether unreferenced extras are allowed/skipped is tooling validation choice; default strict is safer.
- No absolute paths, no usernames/home paths, no machine-specific data in manifest.

### Integrity model

| Check | Covers | Notes |
| :--- | :--- | :--- |
| ZIP CRC-32 (written by yazl) | accidental corruption in ZIP layer | **Not checked by yauzl**; would require manually hashing each entry stream with `zlib.crc32` and comparing `entry.crc32`. Still not cryptographic. |
| SHA-256 per manifest entry + blob content addressing | accidental corruption + wrong/mismatched blob; enforces content-addressed invariant | Compute during streaming import (`crypto.createHash("sha256")`); compare to manifest and blob filename digest. Existing `BookBlobStore` already names files by SHA-256. |
| Zod schema validation of manifest/records | malformed/malicious JSON, wrong types | Reject before applying anything; cap JSON size before parse. |
| Cross-reference validation | missing blob for referenced record, duplicate IDs, broken parent/child references | Validate before commit; product restore rule stays separate. |

Authenticity is out of scope: anyone can recompute SHA-256 and edit JSON. If tamper-evidence is later required, sign the manifest (e.g. Ed25519) or encrypt the archive; not needed for a local backup v1.

---

## 4. Security: zip-slip, traversal, zip-bomb, symlinks

### Path traversal / zip-slip

- ZIP entry names are untrusted on import, even though our writer only emits fixed names. `yauzl` with default `decodeStrings: true` runs `validateFileName()` for every entry and rejects backslashes, absolute `/...`, Windows drive prefixes `C:`, and `..` segments; set `strictFileNames: true` as defense-in-depth (reject backslash names instead of normalizing).
- Do **not** extract by joining `entry.fileName` to an output directory. Instead:
  1. Require every entry name to match an exact allowlist regex: `^manifest\.json$`, `^records\.json$`, or `^blobs/(epubs/[0-9a-f]{64}\.epub|covers/[0-9a-f]{64}\.(jpg|jpeg|png|webp|gif|svg|avif))$`.
  2. Track seen names in a `Set` and reject duplicates (ZIP allows duplicate names; parser/validator confusion is a known class of bug — see adm-zip advisory).
  3. Reject directory entries, `.`/empty segments, NUL bytes, overly long names; no `..`, absolute paths, backslashes can pass the allowlist anyway.
  4. Write blobs only to app-chosen paths: existing `BookBlobStore` `getEpubPath`/`getCoverPath` after SHA/extension validation, using temp file + atomic rename inside `userData`, never to the archive's path or user-chosen extraction directory.
- OWASP File Upload Cheat Sheet: treat archives as risky, validate content, limit decompressed size, store with app-generated names, and do not trust extension/content-type. (Reference only; Electron app is not a web upload endpoint, but the same archive threats apply.)

### Symlinks / special files

- ZIP external file attributes can encode Unix symlinks/modes. We never extract symlinks and never use entry names as filesystem paths, so this is not directly exploitable; still reject entries whose Unix mode bits (`(entry.externalFileAttributes >>> 16) & 0o170000`) are present and not a regular file/directory (0 or `0o100000`), and ignore directory entries. Do not preserve modes/permissions from the archive.

### Zip-bomb / resource limits

`yauzl`'s `validateEntrySizes` guarantees actual bytes equal declared `uncompressedSize` for method 0 early and during stream for method 8, but a malicious archive can declare a huge size or use tiny compressed size with huge real expansion. Enforce independent limits:

- Entry count cap (e.g. derived from manifest or fixed max like 50k; a Library backup normally has 2 + blobs count entries).
- Compressed archive file size sanity cap (optional, depends on product max).
- `manifest.json` / `records.json` max bytes (read with streaming byte counter, not `readFile`), e.g. 1 MiB manifest / 64 MiB records (tune to real library size; current `chapters_json` is small stubs for imported EPUBs, synthetic seeds modest).
- Per-blob max bytes before opening stream (`entry.uncompressedSize > MAX_BLOB_BYTES` reject) **and** count actual bytes while piping; destroy stream immediately when over cap. Covers already capped at 20 MiB in `@tranquility/shared` (`MAX_BOOK_COVER_BYTES`); EPUB cap should be set by product/tooling.
- Cumulative uncompressed bytes cap across all entries, plus compression-ratio guard (e.g. reject if declared uncompressed total exceeds `archiveFileSize * ratio` or an absolute maximum). Abort on first violation and clean up staging temp files.
- Process entries sequentially with `lazyEntries: true`/`eachEntry()`; do not open many streams concurrently.
- Surface errors as backup validation failure, never crash the main process (yauzl design principle: malformed zips must not crash apps when used properly; still handle `ZipFile` and read stream `error` events).
- Cap output path/filename length and don't follow symlinks in temp directory; write with exclusive/expected temp names.

### UTF-8 / long names

- Internal entry paths are ASCII and short, so ZIP name-encoding edge cases are minimal; `yazl` always sets bit 11 and encodes UTF-8, and `yauzl` supports UTF-8 bit + Info-ZIP Unicode Path extra field if user-edited archives appear.
- `yazl` rejects metadataPath > 0xFFFF UTF-8 bytes (~65,535) and `yauzl` reports `fileNameRaw`/`fileNameLength`; our allowlist enforces far smaller names. Long user filenames only affect the chosen output file path (handled by OS/save dialog); user titles/notes live in JSON where UTF-8 is native and no filename limits apply.
- Normalize line endings? Not relevant: JSON is UTF-8 bytes; do not rely on platform default encoding (always `Buffer.from(json, "utf8")` / `JSON.parse(buffer.toString("utf8"))`).

---

## 5. Archive extension and MIME

- **Recommendation: `.zip` + `application/zip`.** ZIP is IANA-registered ([IANA `application/zip`](https://www.iana.org/assignments/media-types/application/zip); early registration notes extracting zip can overwrite files — our importer never extracts by name). OS file pickers, email/cloud sharing, and users recognize `.zip`; users can inspect contents with any unzip tool. Suggested filename e.g. `tranquility-library-backup-2026-12-19.zip`.
- Validate format by parsing ZIP + checking `manifest.json.format === "tranquility-library-backup"` and `formatVersion`, not by extension/MIME. A malicious user can rename anything to `.zip`; our parser handles malformed input safely.
- **Custom `.tranquility` extension trade-off:** signals app-owned format and prevents accidental "open with Archive Utility" double-clicks, but has no registered MIME/UTI (would be `application/zip` or `application/octet-stream` if ever served, and requires `CFBundleDocumentTypes`/UTI declarations for OS association/icon). It also complicates portability and adds no security. If product later wants custom icon/extension, internals do not change; keep `.tranquility` as a thin alias recognized by the picker and by `.zip` fallback filter.
- Do not use `.tar.gz`/custom binary if ZIP + `yazl` meets needs; ZIP is already in repo (`yauzl`) and gives random access + per-entry metadata.

---

## 6. Export/import file-picker flow (Electron 34)

Existing import code in `apps/desktop/src/main/index.ts` gives the pattern: main process calls `dialog.showOpenDialog(parent, { title, filters: [{ name, extensions }], properties: ["openFile"] })`, injects the picker callback into `SqliteLibraryRepository` (`pickEpubFile`), and handles cancellation. Reuse that shape for backup export/import.

### Export (save)

1. Renderer triggers export via IPC/RPC; main opens `dialog.showSaveDialog(parentWindow, options)` (async version recommended on macOS by Electron docs; Sync can have issues; parent window makes it a sheet on macOS).
2. Options:
   - `title: "Export Library Backup"`
   - `defaultPath: join(app.getPath("documents"), "tranquility-library-backup-YYYY-MM-DD.zip")` (Electron defaults to Downloads/home if omitted; docs note Linux portal `defaultPath` support requires portal v4+)
   - `filters: [{ name: "Tranquility Library Backup", extensions: ["zip"] }]` (`extensions` without dots/wildcards; adding `{ name: "All Files", extensions: ["*"] }` optional)
   - no `securityScopedBookmarks` unless Mac App Store sandbox packaging is added later (not current; hardened runtime only). If MAS later: enabling it creates a blank file at chosen path and returns bookmark data.
   - `showOverwriteConfirmation` is a Linux-only property; macOS/Windows native dialogs confirm overwrite.
3. Handle `{ canceled, filePath }`; cancel returns empty path. If user omitted `.zip`, append `.zip` case-insensitively before writing (Electron filters guide but do not guarantee extension handling; treating `foo` as file is safer than writing unexpected extension).
4. Write to temp file in the **same directory** (e.g. `.${basename}.${pid}.${uuid}.tmp`) then `rename` atomically; if existing target is overwritten by rename on POSIX this replaces atomically; on Windows rename-over-existing semantics need `rm`/replace or write stream with cleanup; clean temp on any error. Never truncate target until archive generation succeeds. Ensure file mode is user-only where practical.
5. Return discriminated result (`exported`, `cancelled`, `error`) with message; no renderer-side filesystem access needed (keeps main-process file operations and path handling consistent with security posture).

### Import (open)

1. `dialog.showOpenDialog(parentWindow, { title: "Import Library Backup", filters: [{ name: "Tranquility Library Backup", extensions: ["zip"] }, { name: "All Files", extensions: ["*"] }], properties: ["openFile"] })` (single selection; don't use `openDirectory`).
2. Open the chosen path read-only in main with `yauzl.openPromise(filePath, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true, decodeStrings: true })` (avoid `fromBuffer`). Validate extension only as UX guidance; parse central directory as source of truth.
3. Read `manifest.json` first (bounded bytes), validate format/version/strict schema, then validate `records.json` and stream blobs into staging/content-addressed store; surface validation/preview summary to caller if product wants confirmation UI; actual restore/merge policy is separate ticket.
4. Cancel path is not an error. Any failure cleans up temp staging files and leaves existing library untouched; never log full backup contents (notes/annotations are user data).

### Testability of dialog/picker flow

- Inject `pickSaveBackupPath` / `pickBackupFile` callbacks into the backup service/repository (same pattern as `pickEpubFile`), so unit/integration tests run without Electron dialogs.
- Keep archive writer/reader pure functions/classes over paths/streams; test directly with temp directories.
- E2E can still stub dialogs via existing Playwright/Electron harness if needed; no need for dialogs to be covered by unit tests.

---

## 7. Records: JSON vs SQLite dump vs SQLite file snapshot

| Approach | Consistency / portability | Versioning / validation | Security | Tooling/complexity | Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Serialized JSON records in ZIP** (recommended) | Portable across OS/SQLite versions; includes tombstones if query includes them; consistent read transaction in `better-sqlite3` (synchronous queries) or optional internal snapshot DB | Explicit `formatVersion`, Zod validation on import, predictable schema migrations in TS, easy golden-fixture tests | No SQL execution; JSON.parse + strict schema; size caps needed; still untrusted input | Projection code selecting tables/columns and preserving timestamps/tombstones; serializes existing object/Zod shapes; metadata small | **Best fit for portable backup + existing Zod schemas** |
| Raw SQLite DB copy (`db.backup(tmp)` / `serialize()` / `VACUUM INTO`) | Bitwise/transactionally consistent snapshot per SQLite docs; but couples archive to SQLite schema/version and includes out-of-scope tables/meta unless filtered; restore needs migration handling | Schema migrations must run on restored DB; manifest can record schema version but old schema mapping still needed | Opening untrusted SQLite file and attaching/migrating has larger attack surface; copying WAL-mode DB naively without backup/checkpoint can be corrupt (ADR 0002 notes WAL/locking issues) | `better-sqlite3.backup()` is async/incremental, `serialize()` returns full Buffer in RAM; `VACUUM INTO` writes minimal consistent file and purges deleted content (could matter for export scope: tombstones are rows, but deleted row remnants? JSON projection is cleaner) | Useful internally if needed, not as portable format |
| SQL dump (`.sql` text) | Portable-ish table data, but requires SQL parser/executor to import; not built into `better-sqlite3`; would need `sqlite3` CLI (not guaranteed in Electron) or custom dumper | Schema DDL migrations entangled with dump; ordering/constraints/triggers | Restoring executes SQL from untrusted file — `better-sqlite3` `exec()` docs explicitly call it less safe for external SQL; SQL injection/trigger risk | Highest complexity; tests hard; no benefit over JSON | Reject |
| JSON **without** manifest/version | Same as JSON but future migrations/validation blind | Bad | Same | Slightly less code | Avoid; manifest/version is cheap |

Additional notes:
- **Transaction snapshot:** collect all records and referenced blob hashes inside one SQLite read transaction so records and file references are mutually consistent. Because `better-sqlite3` is synchronous and main-process single-threaded, the query set won't interleave with other DB writes; blob file reads happen after and should handle a missing blob gracefully (fail export cleanly, remove temp output) if a concurrent delete removes an unreferenced blob.
- **`chapters_json`**: currently books store chapters as JSON text; serialize as structured JSON in `records.json` (parse in projection, not double-encoded string) or preserve raw text with schema version — prefer structured for portability/validation. If `chapters` ever becomes very large, consider NDJSON/streaming records, but current imported-EPUB chapters are a single stub page (`sqlite-library-repository.ts`), so regular JSON is fine. Set JSON size caps regardless.
- **Blobs only referenced:** resolve EPUB/cover hashes from exported book rows (active records plus scope decision for tombstones—if a tombstoned book still references a blob, scope ticket decides; tooling follows exported manifest list). Deduplicate hashes (content-addressed store may share blobs across books) so each blob appears once. Never archive whole `blobs/` directory.
- **Restore staging:** validate entire archive and hashes before mutating library; extraction goes to temp/staging then existing atomic blob store methods; product restore rule controls what gets applied.

---

## 8. No-new-dependency alternatives

Node stdlib has `node:zlib` compression but **no ZIP or TAR container parser/writer**. On Electron 34.5.8 (Node 20.19.1), `zlib.crc32` is available (added v20.15.0), making a minimal writer plausible:

1. **Custom streaming ZIP writer (`node:zlib` `createDeflateRaw` + `zlib.crc32` + `node:fs`):** write local file headers, deflate + CRC streaming with data descriptors (bit 3), central directory, EOCD, ZIP64 records for >4 GiB/>65,535 entries. Still read with existing `yauzl`. Roughly 150–250 lines of binary format code; must handle ZIP64 thresholds, UTF-8 flag bit 11, DOS/UT timestamps (or omit/zero), backpressure/error cleanup, tests against `yauzl` and system `unzip -t`. Saves one MIT dependency but owns binary format correctness; `yazl` already tested this and has zero native code.
2. **TAR (`ustar`/`pax`) + gzip (`node:zlib` `createGzip`/`createGunzip`):** our entry names are ASCII and short (<100 bytes), so ustar subset is feasible; implement 512-byte header writer/parser with checksum, octal/base-256 sizes, padding, strict allowlist parser with limits; gzip via zlib gives whole-stream CRC. No random access/per-entry CRC or standard streaming library; parser is custom security-sensitive code; archive extension becomes `.tar.gz`/`.tranquility.tar.gz` and OS extraction behaves differently across platforms. More code than writer-only ZIP since both writer and reader are custom.
3. **Platform tools (`zip`, `unzip`, `tar` CLI):** reject — not guaranteed on Windows/future platforms, shell invocation/argument injection risk, inconsistent attributes/encoding, harder testing/sandboxing, child process overhead.
4. **Alternative if browser/renderer involvement:** `fflate` could do in-memory zip in renderer, but backups should stay in main process (filesystem access, Node crypto, streaming, no 800 KB dependency).

**Recommendation:** add `yazl` to `apps/desktop` dependencies (`pnpm --filter @tranquility/desktop add yazl`), keep `yauzl`, use `zlib.crc32` (already available) for optional CRC sanity checks, and keep custom/no-dep implementation as a fallback only if adding dependencies is prohibited.

---

## 9. Testability plan (concrete)

- **Unit/integration (vitest via `ELECTRON_RUN_AS_NODE=1 electron vitest`):**
  - Use temp `userDataDir` with real `SqliteLibraryRepository` + `BookBlobStore` seeded fixture, export to temp `.zip`, then import into a second fresh temp userData and assert round-trip records/tombstones/blobs and byte-identical blobs.
  - Inspect archive with `yauzl`: entry names exactly allowed set, manifest strict schema, blob SHA-256 matches filename/manifest, no temp files left on success/failure.
  - Failure cases: cancelled picker, missing blob, unwritable path (simulate), partial write cleanup, existing target preserved until rename.
  - Malicious fixtures generated in tests with `yazl`/handcrafted ZIP bytes: `../escape`, `/abs`, `blobs/../x`, `blobs\\x`, duplicate names, symlink external attrs, unexpected entries, corrupted/truncated zip, invalid JSON, wrong `format`/`formatVersion`, oversized manifest/records, declared huge blob, high-compression-ratio blob, missing/extra blob, hash mismatch. Assert rejection and no writes outside staging/temp.
  - UTF-8/long strings: notes/titles with emoji/RTL/combining marks and very long strings round-trip; archive entry names remain ASCII.
  - Optional: compute CRC-32 with `zlib.crc32` and assert matches `entry.crc32` to test optional integrity check.
- **Determinism:** inject clock (`now()`) and `appVersion` into writer; deterministic entry order (manifest, records, blobs sorted by kind+sha256) and no archive comment; mtime can use fixed/export time or omit? yazl requires mtime for entries (defaults now); for tests pass fixed `mtime` via options. SHA-256 of archive not required deterministic, but entry contents/order deterministic makes golden manifest tests easy.
- **E2E (Playwright/Electron):** verify menu/button triggers dialog with filter and cancel/success messaging; can stub dialog in main or use Electron test hooks; keep core validation covered in unit tests.
- **No product-policy assertions in this layer:** restore confirmation/merge behavior belongs to separate ticket tests.

---

## 10. Source-backed concrete implementation notes

- `yazl` usage sketch:
  ```ts
  const zip = new yazl.ZipFile();
  zip.outputStream.pipe(createWriteStream(tmpPath));
  zip.addBuffer(manifestBytes, "manifest.json", { mtime: exportTime, compress: true });
  zip.addBuffer(recordsBytes, "records.json", { mtime: exportTime, compress: true });
  for (const blob of blobs) {
    zip.addFile(blob.sourcePath, blob.archivePath, { mtime: exportTime, compress: true });
  }
  await new Promise((resolve, reject) => { zip.end(); zip.outputStream.on("close", resolve)... });
  ```
  (Use stream pipeline/event error handling; do not call `addBuffer` for blobs; check `size` option on `addReadStreamLazy` if using streams to assert byte count.)
- `yauzl` import options: `{ lazyEntries: true, strictFileNames: true, validateEntrySizes: true, decodeStrings: true }` via `openPromise` or `eachEntry()`; keep `autoClose: false` only if opening streams after iteration (docs); handle `error` on `ZipFile` and each `openReadStream`.
- Validation checks to implement on entry:
  - `entry.fileName` exact allowlist + `seen.has` duplicate check.
  - `entry.compressionMethod` 0 or 8 (yauzl errors otherwise, but explicit check clearer).
  - `entry.isEncrypted()` reject.
  - `entry.uncompressedSize` <= cap before stream; count actual bytes and throw on overrun; SHA-256 streamed while writing to temp.
  - `entry.externalFileAttributes` mode bits reject non-regular.
- Electron 34/Node 20.19.1 already has `zlib.crc32`; if minimum Node ever drops below 20.15, either rely on `yauzl`'s internal fallback / `yazl`'s `buffer-crc32` or keep CRC check optional.
- Manifest JSON should be written with deterministic key order? Not required; tests can parse JSON. Use `JSON.stringify(value, null, 2)` for human-readable small manifest/records (larger output compresses well).
- Keep the existing `apps/desktop` dependency externalization/packaging pattern: add `yazl` as a production dependency; pure JS so no native rebuild; verify packaged app can resolve it from `node_modules` like `yauzl`.

---

## Primary Sources

1. PKWARE `.ZIP File Format Specification` (APPNOTE.TXT, v6.3.11, Nov 2026), sections 4.3/4.4 (general purpose bit 11 UTF-8, method 8 deflate, CRC-32), 4.4.15 external attributes, 4.5.3 ZIP64 extra field: `https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT`
2. `yauzl` 3.4.0 README & source (`README.md`, `index.js` in `apps/desktop/node_modules/yauzl`), repository: `https://github.com/thejoshwolfe/yauzl` — lazyEntries/memory warning, `validateEntrySizes`, `validateFileName`, "No CRC-32 Checking", ZIP64/Unicode Path handling, encryption/compression method support.
3. `yazl` 3.3.1 README & source (`index.js`), repository: `https://github.com/thejoshwolfe/yazl`; npm package metadata (`yazl@3.3.1`, `buffer-crc32@1.0.0`): `https://www.npmjs.com/package/yazl`, `https://www.npmjs.com/package/buffer-crc32`
4. Node.js v20 zlib documentation — `zlib.crc32` (added v20.15.0, not cryptographic), `createDeflateRaw`, gzip/gunzip, memory tuning: `https://nodejs.org/docs/latest-v20.x/api/zlib.html`
5. Electron release metadata — Electron 34.5.8 Node 20.19.1 / Chromium 132; Electron 34.0.0 Node 20.18.1: `https://releases.electronjs.org/release/v34.0.0`, `https://releases.electronjs.org/releases.json`
6. Electron `dialog` API docs — async `showSaveDialog` recommended on macOS, `showOpenDialog` options/properties, filters extensions rules, `defaultPath`, Linux portal caveat, `securityScopedBookmarks` MAS-only: `https://www.electronjs.org/docs/latest/api/dialog`
7. SQLite Backup API (`sqlite3_backup_*`, consistent snapshot behavior) and `VACUUM INTO` (consistent vacuumed copy, target must not exist, forensic purge): `https://www.sqlite.org/backup.html`, `https://www.sqlite.org/lang_vacuum.html`
8. `better-sqlite3` API docs — `.backup()` promise/incremental behavior, `.serialize()` buffer, `.exec()` warning on external SQL: `https://github.com/WiseLibs/better-sqlite3/blob/master/docs/api.md`
9. OWASP File Upload Cheat Sheet — zip risks, decompressed-size limits/zip bombs, filename/content validation: `https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html`
10. IANA `application/zip` media type registration: `https://www.iana.org/assignments/media-types/application/zip`
11. OSV vulnerability queries (`api.osv.dev/v1/query`) and npm registry metadata (`npm view`) run 2026-12-19 for `yauzl`, `yazl`, `archiver`, `adm-zip`, `jszip`, `fflate`, `tar-stream`, `tar`.
12. Repo code: `docs/adr/0002-local-sqlite-blob-store-and-epub-engine.md`, `apps/desktop/src/main/core/book-blob-store.ts`, `apps/desktop/src/main/core/sqlite-library-repository.ts`, `apps/desktop/src/main/core/epub-parser.ts`, `apps/desktop/electron.vite.config.ts`, `apps/desktop/src/main/index.ts`, `packages/shared/src/library.ts`.
