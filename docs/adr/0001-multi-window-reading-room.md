# Multi-Window Reading Room and Main-Process Library Host

Opening a book from the Library spawns a dedicated Electron `BrowserWindow` keyed by `bookId` (Apple Books model) with the native OS window title set to the book's title, while the Library and Settings remain in the main window. Because Reading Room windows and the Library window run in separate renderer processes, the `LibraryRepository` instance is hosted in the Electron main process behind typed IPC channels and a change-broadcast event rather than instantiated per renderer.

## Considered Options

- **Single-window SPA routing**: Previously implemented in Sprint 1; rejected because it prevents side-by-side multi-book reading, forces a redundant back button and book title inside the reading chrome, and feels less native than Apple Books on macOS.
- **Per-window isolated in-memory repositories**: Rejected because reading progress, Annotations, and ReaderFormatting changes in a Reading Room window would not reflect in Library or other open book windows.

## Consequences

- `LibraryRepository` remains the renderer-facing port, backed by a thin IPC adapter in production and injected in-memory fakes in renderer tests.
- All IPC channel constants remain in the Zod-free `ipc-channels` subpath so the sandboxed preload bundle stays lightweight and Zod-free.
- `ReaderFormatting` changes broadcast live across all open Reading Room windows, and `DockPolicyController` accounts for both the main window and any open Reading Room windows.
- Sprint 2 (`full ebook and library support`) can swap the main-process `InMemoryLibraryRepository` for persistent SQLite and EPUB storage without changing renderer contracts.
