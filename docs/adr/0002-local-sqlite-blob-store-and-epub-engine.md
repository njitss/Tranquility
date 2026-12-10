# Local SQLite Persistence, Content-Addressed Blob Store, and Hybrid EPUB Engine

Sprint 2 replaces the in-memory `LibraryRepository` with local persistence in Electron `userData` while keeping all storage interfaces compatible with future native cloud sync (iCloud Drive/CloudKit, Google Drive, S3) and preparing the Reading Room for Sprint 3 word-level Read-Aloud highlighting.

## Considered Options

- **SQLite inside a cloud-synced folder (iCloud Drive / Google Drive)**: Rejected because WAL mode (`library.db`, `-wal`, `-shm`) and POSIX advisory locks desynchronize across sync daemons and cause `SQLITE_CORRUPT` or conflicted copies.
- **Pure custom XML/XHTML EPUB parser + plain-text `ReadingRoomView`**: Rejected because stripping EPUB chapters into plain-text paragraph arrays breaks canonical `EpubCfi` 1.1 path anchoring, embedded formatting, and Sprint 3 DOM-range Read-Aloud highlighting.
- **`epubjs` (`futurepress/epub.js`)**: Rejected because npm releases have been stale since 2022, `jszip` loads full archives into renderer memory, and it lacks built-in Read-Aloud segmentation.

## Consequences

- **Relational index**: `SqliteLibraryRepository` uses `better-sqlite3` (WAL mode) in `app.getPath("userData")/library.db`. Every synced entity (`books`, `collections`, `book_collections`, `highlights`, `notes`, `bookmarks`, `reader_formatting`) carries `id`, `updated_at`, `deleted_at` (soft-delete tombstone), and `device_id` from day one.
- **Immutable binary assets**: `BookBlobStore` stores imported `.epub` archives and extracted cover images by SHA-256 under `userData/blobs/{epubs,covers}`. Covers are served to renderers through a main-process `tranquility-blob://covers/<sha256>.<ext>` protocol rather than exposing filesystem paths.
- **Hybrid EPUB pipeline**: Main-process `.epub` import uses streaming `yauzl` + `fast-xml-parser` to validate archives, deduplicate by `epub_sha256`, and extract metadata and covers without loading full books into Library memory. Real imported EPUBs (`epubSha256 != null`) render in Reading Room via vendored MIT `foliate-js` (`<foliate-view>`) under a strict renderer CSP (`script-src 'self'`), while synthetic starter seed books (`epubSha256 == null`) retain the existing lightweight fallback.
