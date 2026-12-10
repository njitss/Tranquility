# EPUB Parsing and Rendering Stack Research

## Recommendation

Adopt **`foliate-js`** (pinned/vendored MIT-licensed ESM modules) for **Reading Room** rendering, `EpubCfi` anchoring, and Sprint 3 word-level **Read-Aloud** highlighting, paired with **`yauzl`** (streaming ZIP) + **`fast-xml-parser`** in the Electron main process for `.epub` import (metadata + cover extraction into `BookBlobStore` / SQLite) so the **Library** never loads full EPUB archives into memory.

Keep Tranquility's existing React chrome (`WindowTitlebar`, `TocPopover`, `ReaderFormattingPopover`, `TextSelectionPopover`, `AnnotationOverviewPopover`) and `LibraryRepository` IPC contract; replace only the plain-text `paginateChapterForViewport` article renderer inside `ReadingRoomView` with `<foliate-view>` (`view.js` + `paginator.js` + `overlayer.js`), and enforce a strict renderer CSP (`script-src 'self'`) on Reading Room `BrowserWindow`s.

---

## 1. Option Comparison Matrix

| Criterion | `foliate-js` | `epubjs` (`futurepress/epub.js`) | Main-Process Parser (`yauzl` + XML + block extraction) + Current `ReadingRoomView` |
| :--- | :--- | :--- | :--- |
| **Metadata extraction** (`title`, `author`, `subjects`/`category`, `language`, `cover`) | Built-in (`epub.js` parses OPF `dc:*` metadata including `subject`, `language`, and `getCover()`). | Built-in (`book.loaded.metadata`, `book.coverUrl()`). | Custom OPF 2/3 XML parsing over `container.xml` + `.opf`; low-memory with `yauzl` streaming. |
| **Nested TOC** (NCX & EPUB 3 `nav.xhtml`) | Normalizes both EPUB 2 `.ncx` and EPUB 3 `nav` into one nested `toc` tree. | Supports both NCX and EPUB 3 `nav` via `book.loaded.navigation`. | Must implement and maintain both NCX and `nav.xhtml` tree parsers from scratch. |
| **`EpubCfi` anchoring** (`Highlight`, `Note`, `Bookmark`) | First-class `epubcfi.js` (`CFI.fromRange`, `resolveCFI`, `parse`, `compare`) + `overlayer.js` SVG/DOM overlays & `hitTest`. | Native `EpubCFI` (`selected`, `rendition.annotations.add("highlight", cfiRange)`). | **Major gap:** stripped plain-text `paragraphs: string[]` breaks canonical EPUB CFI 1.1 path mapping unless a custom CFI engine + XHTML source map is built. |
| **Sprint 3 word-level TTS highlighting** | Built-in `tts.js` + `Intl.Segmenter` / `text-walker.js` walks DOM text nodes, skips non-speech nodes (ruby, math), and emits `Range`s for `overlayer.js`. | No built-in TTS; requires custom iframe DOM walking and `annotations.highlight()`/`remove()` (known continuous-scroll/selection quirks). | Easy to highlight words in React `<p>` tags, but loses rich XHTML semantics (headings, blockquotes, lists, emphasis) and CFI round-tripping. |
| **Bundle size** | Lightweight pure ESM (no framework deps; `zip.js` / `fflate` for zip). | ~218.6 KB unpacked (`epubjs@0.3.93`) + `jszip` (full-archive in-memory). | ~1.4 MB+ (`yauzl` ~107 KB + `fast-xml-parser` ~578 KB + `dompurify` ~703–724 KB) + custom parser code. |
| **Maintenance status** | Active (powers GNOME/GTK Foliate; MIT license; consumed via git submodule or vendored ESM, no official npm package). | Stale/low-maintenance (`0.3.93` last published on npm Feb 2022; large open issue/PR backlog). | 100% in-house maintenance burden for EPUB 2/3 edge cases and layout. |
| **Electron 34 `sandbox: true` compatibility** | Compatible (`contextIsolation: true`, `sandbox: true`). Uses `blob:` URLs in `iframe`s; requires strict CSP (`script-src 'self'`) to block embedded EPUB scripts. | Compatible, but `jszip` loads entire EPUBs into renderer RAM and shares the same `blob:`/iframe CSP requirement. | Strongest isolation (untrusted ZIP/XML parsed in main process; renderer only receives sanitized data), at the cost of re-implementing an EPUB engine. |

---

## 2. Codebase Integration Notes

- **Window & Sandbox Model** ([reader-window-manager.ts](../../apps/desktop/src/main/windows/reader-window-manager.ts#L73-L87)): Each **Reading Room** window already runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`. Adding a strict `Content-Security-Policy` header (`script-src 'self'`) in Electron's `session.webRequest.onHeadersReceived` (or `<meta>` CSP) mitigates `foliate-js` `blob:` iframe script-execution risk without disabling Chromium `sandbox: true`.
- **Shared Contracts** ([library.ts](../../packages/shared/src/library.ts#L10-L22)): `AnnotationAnchorSchema` (`cfi`, `chapterId`, `pageNumber`, optional `textOffset`, `quote`) is already engine-agnostic and maps directly to `foliate-js` `CFI.fromRange`, `relocate.cfi`, and `overlayer.js`.
- **Existing `ReadingRoomView` Pagination** ([ReadingRoomView.tsx](../../apps/desktop/src/renderer/src/views/ReadingRoomView.tsx#L111-L150)): The current `paginateChapterForViewport` uses character-count heuristics over `ChapterPage.paragraphs: string[]`. Replacing only the spread viewport with `<foliate-view>` (`paginator.js` CSS multi-column layout) eliminates heuristic page breaks, preserves `ReaderFormatting` (`fontFamily`, `fontSizePx`, `lineHeight`, `margins`, `columnGapPx`, `publisherFont`, `surfaceTheme`), and avoids building a custom XHTML/CSS renderer.

---

## 3. Trade-offs & Risks of the Recommended Stack

1. **No official npm package for `foliate-js`**: Must vendor a pinned commit (or git submodule) into the workspace (e.g., `packages/epub-engine` or `apps/desktop/src/renderer/src/vendor/foliate-js`) and track upstream updates deliberately.
2. **Iframe `blob:` URL CSP**: `foliate-js` renders chapter XHTML via same-origin `blob:` URLs in `iframe`s; Electron CSP must explicitly block inline/external scripts inside book content (`script-src 'self'`).
3. **Dual-parser split**: Using `yauzl` + `fast-xml-parser` in main process for fast, streaming `.epub` import (metadata + cover extraction) while `foliate-js` handles Reading Room rendering means keeping import metadata normalization aligned with `foliate-js` (acceptable since import only extracts OPF metadata and cover bytes).

---

## Primary Sources

1. **`johnfactotum/foliate-js`** (MIT License — `view.js`, `epub.js`, `epubcfi.js`, `paginator.js`, `overlayer.js`, `tts.js`, `search.js`): https://github.com/johnfactotum/foliate-js
2. **`futurepress/epub.js` & `epubjs` on npm** (`v0.3.93`, BSD-2-Clause, ~218.63 KB unpacked, last published Feb 2022): https://github.com/futurepress/epub.js and https://www.npmjs.com/package/epubjs
3. **`yauzl`** (~107 KB unpacked, Node.js streaming unzip): https://github.com/thejoshwolfe/yauzl
4. **`fast-xml-parser`** (~578 KB unpacked) & **`dompurify`** (~703–724 KB unpacked) on npm
5. **Tranquility codebase & prior research**: [epub-cfi-annotation-anchoring.md](./epub-cfi-annotation-anchoring.md), [ReadingRoomView.tsx](../../apps/desktop/src/renderer/src/views/ReadingRoomView.tsx), [library.ts](../../packages/shared/src/library.ts), [reader-window-manager.ts](../../apps/desktop/src/main/windows/reader-window-manager.ts)
