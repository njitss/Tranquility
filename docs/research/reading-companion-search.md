# Foliate-js In-Book Search Seam Across Lazy Sections

## Summary

Phase 0 in-book **Companion** search should use the existing `FoliateReaderHandle` seam — specifically `loadSectionDocument()` (already wrapping `book.sections[index].createDocument()`) plus `getCfiForRange()` and `goTo(cfi)` — to drive a new **pure, incremental, cancellable search module** in the renderer. Search should walk a fresh detached document for each spine section sequentially, never mount extra sections in the paginator, and publish results progressively with honest progress/failure state.

**Whole-book search is practical, but not free or instant.** Every spine section exposes `createDocument()` (`apps/desktop/src/renderer/src/vendor/foliate-js/epub.js:979-999`, `1038-1041`), which reads and parses that section's XHTML directly from the EPUB archive without touching the mounted `<foliate-paginator>` (`view.js:30-43`, `paginator.js:999-1049`). On each query this means decompressing/parsing every section on the renderer main thread with `zip.js` configured with `useWebWorkers: false` (`view.js:31-34`). There is no prebuilt text index and no document cache, so large books need debounce, progressive results, and latest-wins cancellation. Loaded-section-only search would cover just the one mounted section (`paginator.js:1120-1127`) and would be misleading in a paginated reader; if product wants instant whole-book results, that requires a separate index design rather than a different mounting seam.

**Recommended result/navigation split:**

- Scanning uses detached `createDocument()` documents and computes each match's range CFI via the existing `getCfiForRange()`.
- Clicking a result navigates by **CFI** through `view.goTo(cfi)`, which lazily loads the target section and scrolls/paginates to the anchor (`view.js:423-447`, `paginator.js:999-1049`).
- Transient search highlighting uses a **separate overlayer key** and a live `Range` resolved from the CFI after navigation; it never writes stored **Highlights** or calls the built-in search annotation map.
- Search scanning and the Companion overlay drawer do not call paginator `render()`, change styles, or resize the reader box, so they do not trigger Reading Room re-pagination.

Do **not** use `View.search()` as the primary seam: in the pinned source it mixes scanning, overlays, and UI state globally, has no abort API, fails the whole search if one section throws, and inherits cross-block matching/excerpt defects in `search.js` (documented below).

---

## 1. Actual Engine and Loading Model

### 1.1 Pinned engine

Tranquility does not depend on a `foliate-js` npm package; the engine is vendored in-tree under `apps/desktop/src/renderer/src/vendor/foliate-js/` (MIT, `vendor/foliate-js/LICENSE:1-3`). `apps/desktop/package.json` and `pnpm-lock.yaml` contain no `foliate` dependency. Relevant vendored snapshot at base commit `509fa90` (`origin/ready-for-release`, 2026-12-19):

- `apps/desktop/src/renderer/src/vendor/foliate-js/view.js` — `<foliate-view>` and built-in `search()`.
- `apps/desktop/src/renderer/src/vendor/foliate-js/epub.js` — EPUB package/spine, archive loader, `createDocument()`.
- `apps/desktop/src/renderer/src/vendor/foliate-js/paginator.js` — lazy section iframe mounting, anchor scrolling.
- `apps/desktop/src/renderer/src/vendor/foliate-js/search.js` — `search()` / `searchMatcher()` / excerpts.
- `apps/desktop/src/renderer/src/vendor/foliate-js/text-walker.js` — text-node tree walker and range factory.
- `apps/desktop/src/renderer/src/vendor/foliate-js/overlayer.js` — highlight SVG overlay.
- `apps/desktop/src/renderer/src/vendor/foliate-js/epubcfi.js` — CFI parse/join/toRange/fromRange.
- `apps/desktop/src/renderer/src/vendor/foliate-js/vendor/zip.js` — archive reader.

`FoliateReaderCanvas` dynamically imports `view.js` and `overlayer.js` at mount (`apps/desktop/src/renderer/src/views/reading-room/FoliateReaderCanvas.tsx:638-650`) and opens `tranquility-blob://epubs/<sha256>.epub` on the `<foliate-view>` (`:880`). Each Reading Room is a dedicated sandboxed BrowserWindow with `contextIsolation: true`, `sandbox: true` (`apps/desktop/src/main/windows/reader-window-manager.ts:112-127`) and a renderer CSP with `script-src 'self'` (`apps/desktop/src/renderer/index.html:6-7`), so search must stay in-renderer, script-free, and imported as part of the app bundle.

### 1.2 Archive and section loading

- `makeZipLoader()` opens the whole EPUB blob with `ZipReader` + `ZipEntry` index and exposes `loadText`, `loadBlob`, `getSize` (`view.js:30-43`). It sets `configure({ useWebWorkers: false })` (`:33`), so text decompression/decoding happens in the renderer thread. Entries are not eagerly decoded at open; `loadText(name)` reads/decompresses on demand (`:39`).
- `makeBook()` bootstraps the loader and constructs `new EPUB(loader).init()` (`view.js:79-98`).
- `EPUB.init()` creates `book.sections` from the spine manifest items (`epub.js:979-999`). Each section exposes:
  - `id` (resolved manifest href), `cfi` (spine item CFI), `linear`, `size` (zip uncompressed size), `resolveHref`, `mediaOverlay`;
  - `load()` / `unload()` through the `Loader` cache (`epub.js:988-989`);
  - `createDocument()` → `loadDocument(item)` (`epub.js:990`, `1038-1041`).
- **No section DOM exists at `init()` time.** Metadata (`href`, `cfi`, `size`, `linear`) is available for every section; document content lives only in the EPUB archive until a section is loaded or a document is created.
- `createDocument()` calls `loadDocument(item)`: `const str = await this.loadText(item.href); return this.parser.parseFromString(str, item.mediaType)` (`epub.js:1038-1041`). It returns a **detached `Document`** parsed directly from the raw archive entry. It bypasses `Loader.loadReplaced()` asset-URL rewriting (`epub.js:763-869`), which is fine for text search but means this document is not a renderable/loaded paginator section.
- The mounted paginator lazily loads **only the current section**: `#goTo()` calls `sections[index].load()` and unloads the old index (`paginator.js:1032-1049`); `#display()` creates an iframe and loads that section URL (`paginator.js:999-1028`, iframe load `:253-283`); `getContents()` returns only the single current view (`paginator.js:1120-1127`). The `Loader` refcounts/unrefs blob URLs as sections load/unload (`epub.js:737-761`, `903-905`).
- `FoliateReaderCanvas` already exposes detached section access:
  - `loadSectionDocument(sectionIndex)` calls `view.book.sections[sectionIndex].createDocument()` and returns `{ doc, language }` (`FoliateReaderCanvas.tsx:589-601`).
  - The **Read-Aloud** controller already uses this same seam to pre-extract future/previous sections without mounting them (`read-aloud-controller.ts:326-357`; `ReadAloudReaderPort.loadSectionDocument` at `:40-55`, adapter in `ReadingRoomView.tsx:675-676`).
- **DRM-free behavior:** import rejects non-font-obfuscation encryption algorithms in the main EPUB parser (`apps/desktop/src/main/core/epub-parser.ts:186-199`), so all library EPUBs reaching this seam are DRM-free archives readable by `zip.js`.

### 1.3 Public navigation/CFI/overlay APIs relevant to search

- `View.getCFI(index, range)` composes the section base CFI with `CFI.fromRange(range)` (`view.js:408-412`). This works on ranges in a detached `createDocument()` document because it only walks that range's DOM tree/offsets (`epubcfi.js:260-294`). `FoliateReaderCanvas.getCfiForRange()` already wraps it and validates the `epubcfi(...)` shape (`FoliateReaderCanvas.tsx:505-515`).
- `View.resolveCFI(cfi)` delegates to `book.resolveCFI(cfi)` (`view.js:413-422`); `EPUB` resolves the spine idref to `{ index, anchor: doc => CFI.toRange(doc, parts) }` (`epub.js:688-702`). `View.goTo(target)` resolves the target and awaits `renderer.goTo(resolved)` (`view.js:437-447`); range CFIs resolve to a `Range` via `CFI.toRange()` (`epubcfi.js:296-314`).
- `paginator.goTo({ index, anchor })` lazily loads the target section if it is not current, then `#display()` invokes `scrollToAnchor()` with the anchor applied to the loaded document and paginates to its rect (`paginator.js:999-1049`, `900-968`). This is the correct jump path for results in unloaded sections.
- `FoliateReaderCanvas` currently exposes navigation/search-adjacent methods through `FoliateReaderHandle` (`FoliateReaderCanvas.tsx:97-113`): `goTo`, `getSectionCount`, `getBookLanguage`, `getCurrentSection`, `getCfiForRange`, `setTransientHighlight`, `clearTransientHighlight`, `scrollToRange`, `goToSection`, `loadSectionDocument`.
- `scrollToRange` checks whether the supplied `Range` belongs to the currently mounted document; if not (or if its geometry fails), it falls back to `view.goTo(cfi)` (`FoliateReaderCanvas.tsx:523-566`; tested for stale ranges in `apps/desktop/test/read-aloud-controller.test.ts:964-1060`).
- The existing transient Read-Aloud highlight uses a reserved overlayer key `tranquility-read-aloud-active` (`FoliateReaderCanvas.tsx:40`), adds/removes directly on `entry.overlayer` (`:445-472`), and reapplies on `create-overlay` when the section remounts (`:833-849`). Persisted **Highlights** are synced separately through `view.addAnnotation()`/`deleteAnnotation()` from the `highlights` prop (`:1063-1080`).
- `Overlayer` stores keyed ranges and SVG elements; `add`/`remove` operate on the overlayer's SVG, whose style is `position:absolute; pointer-events:none` (`overlayer.js:1-40`), and `Overlayer.highlight` draws rects without affecting layout (`:126-160`).

### 1.4 What the built-in `View.search()` actually does

The pinned `view.js` has a whole-book search API (`:502-560`):

- `#searchSection()` creates one detached document via `book.sections[index].createDocument()` and yields `{ cfi, excerpt }` for each matcher result (`:502-506`).
- `#searchBook()` loops all `book.sections` sequentially, creates each document, collects all `subitems` for that section synchronously, yields `{ progress }`, then `{ index, subitems }` (`:507-518`). One throwing `createDocument()` rejects the whole search.
- `search(opts)` calls `clearSearch()`, sets a shared `#searchDraw` and `#searchResults`, imports `search.js`, builds a matcher over `textWalker`, iterates the section/book generator, stores `SEARCH_PREFIX + cfi` entries, calls `this.addAnnotation()` for each result, and yields grouped results plus a final `'done'` (`:519-555`).
- `addAnnotation()` treats `SEARCH_PREFIX` results specially by resolving the CFI and adding directly to the loaded section's overlayer (`:345-361`); `#createOverlayer()` re-adds stored search results for newly loaded sections and ignores clicks on search-prefixed keys (`:383-397`); `clearSearch()` deletes those annotations and clears the map (`:556-560`); `close()` clears results (`:278`).
- The matcher (`search.js`) supplies Unicode/CJK-friendly matching using `Intl.Segmenter` and `Intl.Collator` (`:49-109`) and context excerpts (`:1-21`, `111-130`). However:
  - `makeExcerpt()` has a pinned-source defect: line 12 uses `strs.slice(start + 1, end)` where `start` is `strs[startIndex]` (a string), not `startIndex + 1`. Multi-node matches can therefore build incorrect `match` context.
  - Both matchers concatenate text nodes without a block/paragraph boundary (`simpleSearch` uses `strs.join('')` at `:26`; `segmenterSearch` advances across `strs` at `:63-100`). Text from adjacent paragraphs with no source whitespace can falsely match across blocks.
  - `simpleSearch()` uses `toLocaleLowerCase(locales)` + `indexOf()` (`:23-47`), while the default base/accent-insensitive path uses `segmenterSearch()`. There is no punctuation/typography folding (curly quotes vs straight quotes, ligatures, dashes) beyond whitespace collapse and `\p{Format}` skipping (`:81-84`).
  - `textWalker()` creates its `Range` with the ambient global `document.createRange()` (`text-walker.js:36-39`) rather than the root document's owner document, an avoidable cross-document assumption for detached documents.
  - Concurrent calls share `#searchDraw`, `#searchResults`, and global annotation cleanup; there is no abort signal or session token.

---

## 2. Search Seam Options

| Option | Whole-book | Latency / memory | Cancellation / races | Unicode & normalization | Typography & boundaries | Existing seams / pagination safety | Assessment |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Built-in `View.search()` (`view.js:502-560`) | Yes, sequential `createDocument()` over all sections | Decompress/parse each section; one doc at a time, but all matches become overlayer entries and per-section arrays | No abort; shared maps/annotations race on rapid queries; one section error aborts all | `Intl.Segmenter`/`Collator` in `search.js` is useful reference, but excerpt bug and cross-node join | Matches can cross block boundaries; no punctuation/typography folding | Calls `addAnnotation`/overlayer; search results live in view internals; no re-pagination by itself but couples scanning to overlay/UI state | **Not recommended as primary**; reuse its Unicode ideas only |
| **Pure incremental renderer scan over `loadSectionDocument()` + `getCfiForRange()`** | Yes, sequentially over spine sections, without mounting them | Per-query decompress/parse cost; retain only current doc + result snippets; no persistent cache | Session token/AbortController in reader: stop between sections, ignore stale awaited loads, latest wins | Own pure matcher with explicit normalization rules, grapheme/CJK-safe mapping, locale-aware collator | Insert hard block separators; snippet from same block; define punctuation policy explicitly | Reuses existing `FoliateReaderHandle` hooks; scanning never touches paginator; navigation via existing `goTo(cfi)`; direct overlayer key for transient highlight | **Recommended seam** |
| Current/loaded-section-only search | No (only one mounted section via `getContents()`) | Very fast, tiny memory | Easy | Same pure matcher | Same | Existing `getCurrentSection()` | Good as a fast refinement only, misleading as product search; not recommended for whole-book promise |
| Main-process archive extraction (`yauzl`/`fast-xml-parser`) or separate index job | Potential, but requires new IPC/prebuilt index | Main can stream archive, but duplicates EPUB parsing; IPC latency; renderer still needs CFI/DOM mapping for navigation | New job/cancel protocol | Would need reimplement XHTML text model | HTML/block semantics must be recreated | Existing main parser (`epub-parser.ts`) returns metadata/cover only; no CFI/DOM; duplicate engine | **Out of scope for Phase 0**; adds a second EPUB engine |
| Prebuilt per-book search index | Yes | Best repeated-query latency; storage/invalidation/migration cost | Index build needs cancellation/progress | Offsets must map back to DOM nodes/CFI; still need section parse for exact highlight | Same boundary model needed | New persistence/versioning; premature for Phase 0 | Keep as future option only if measured whole-book latency is unacceptable |

### Recommended seam details

1. Add a small pure renderer module (for example `book-search.ts` / `search-session.ts` under `reading-room/`) that accepts a `BookSearchReaderPort` mirroring `ReadAloudReaderPort` (`read-aloud-controller.ts:40-55`):
   - `getSectionCount()` / `getBookLanguage()` — already on `FoliateReaderHandle` (`FoliateReaderCanvas.tsx:503-504`).
   - `loadSectionDocument(sectionIndex)` — already implemented via `section.createDocument()` (`:589-601`).
   - `getCfiForRange(sectionIndex, range)` — already implemented (`:505-515`).
   - Section metadata for grouping/labels (`sectionHref`/chapter attribution) — either expose a tiny read-only section descriptor method from the handle or derive chapter labels from the existing TOC/href map; see result model below.
   - `goTo(cfi)` — existing handle method (`:483-485`); consider a dedicated `revealSearchMatch(cfi)` method returning the live `{ index, range }` after navigation, or resolve the CFI against the loaded doc after `goTo`.
   - `setSearchHighlight(sectionIndex, range)` / `clearSearchHighlight()` — prefer separate overlay key (recommended) rather than overloading the Read-Aloud methods (`:517-522`).
2. Scan one section at a time from the EPUB blob via `createDocument()`; never call `renderer.goTo()` during scanning (that would load iframes/unload the reading location). Each section document is released after extracting matches/CFI/snippets; do not retain documents or `Range` objects in UI state (they are detached and not serializable/stable across section loads).
3. Publish progressive state: searched/total sections, results as found, failed section indices. Mark **complete** only when all readable sections finished; if any failed, expose **partial** with explicit failed count instead of presenting a false "no matches" result. Report cancellation/stale sessions by generation token; stale results must never update UI.
4. Keep query debounce (~150–250 ms is consistent with nearby async UI patterns) and cancel between sections; an in-flight `createDocument()` cannot be aborted once `zip.js` starts, but its result is ignored when stale and no further sections are loaded.

---

## 3. Result Model, Snippets, Navigation, and Transient Highlight

### 3.1 Pure result contract

Keep the result independent of DOM `Range` objects, `Document`s, and Electron APIs:

```ts
export interface BookSearchContext {
  before: string;
  match: string;
  after: string;
  clippedBefore: boolean;
  clippedAfter: boolean;
}

export interface BookSearchMatch {
  /** Deterministic within a query session, e.g. `${sectionIndex}:${start}:${end}`. */
  id: string;
  sectionIndex: number;
  /** Spine item href from book.sections[index].id; stable section identifier. */
  sectionHref: string;
  /** Resolved TOC chapter id when the range maps to one; null for untitled/multi-fragment TOC gaps. */
  chapterId: string | null;
  chapterTitle: string | null;
  /** Exact range CFI from getCfiForRange(sectionIndex, range); canonical jump/highlight locator. */
  cfi: EpubCfi;
  /** Source match text (range.toString()), safe for quotes/exports. */
  text: string;
  context: BookSearchContext;
  /** UTF-16 offsets into the normalized section search stream, for tests/diagnostics. */
  offsets: { start: number; end: number };
}

export interface BookSearchFailure {
  sectionIndex: number;
  reason: string;
}

export interface BookSearchState {
  query: string;
  status: "idle" | "searching" | "complete";
  matches: readonly BookSearchMatch[];
  totalSections: number;
  searchedSections: number;
  failedSections: readonly BookSearchFailure[];
  truncated: boolean;
}
```

Contract notes:

- **`sectionIndex` + `sectionHref` are mandatory**; `chapterId`/`chapterTitle` are derived display metadata. `mapFoliateTocToChapters()` currently maps TOC entries to `foliate-toc-*` ids and an href map (`foliate-helpers.ts:164-188`) without a section index, and TOC entries may share one XHTML file (`foliate-helpers.test.ts:80-101`). Phase 0 can group by `sectionHref`/resolved TOC href and show a section title fallback, or derive chapter progress via foliate's TOC progress if exact fragment attribution is added. Do not invent chapter identity in the search matcher.
- **`cfi` is the only navigation anchor**; it is a range CFI matching the existing **Highlight**/Bookmark annotation contract (`docs/research/epub-cfi-annotation-anchoring.md`). Offsets are optional display/test metadata relative to the normalized search stream, not persisted anchors.
- **No live `Range` or `Document` in state.** Re-resolve a live range from `cfi` only after `goTo` has loaded and displayed the section.

### 3.2 Safe text walking, normalization, snippets, and CFI mapping

Recommended pure pipeline per section document:

1. Walk text nodes in document order from `doc.body` (or `doc.documentElement` fallback), excluding `script`, `style`, `head`, `noscript`, and non-text nodes (`text-walker.js:18-28` shows the minimal script/style rejection pattern; the read-aloud extractor has a richer block-aware walker at `read-aloud-sentences.ts:305-372`, but its semantic skips for footnotes/nav/markers are tuned for speech and may not be desired for search). Skip empty/whitespace-only nodes.
2. Build a normalized stream with a per-character/grapheme mapping back to `(textNodeIndex, offset)`:
   - Insert a hard **block separator** between block-level elements (e.g., `p`, headings, `li`, `blockquote`, `tr`, `td`, `th`, `pre`, `div` boundaries) so matches cannot span paragraphs or list items. Do not simply `strs.join('')`.
   - Collapse runs of whitespace to one space; ignore zero-width/format characters (`\p{Format}`), matching the intent of `search.js:79-84`.
   - Define Unicode policy explicitly: use `Intl.Segmenter` grapheme/word segmentation and `Intl.Collator` with the document language (`doc.documentElement.lang || section/book language || 'en'`) for CJK, combining marks, case, and diacritics; avoid raw UTF-16 `indexOf` over unnormalized text. Typography/punctuation folding (straight vs curly quotes, en/em dash, ligatures) is **not** provided by the vendored matcher (`search.js` only collapses whitespace and skips format chars) — either accept exact punctuation matching in Phase 0 or add deliberate canonicalization with tests.
   - CJK has no inter-word spaces: grapheme-based substring/segment comparison works without assuming spaces; `Intl.Segmenter` with the document locale handles segmentation, and the query should not require word boundaries unless the product enables a whole-word option.
3. Match using locale-aware comparison over normalized segments; map the match's normalized start/end back to source text node offsets, then create a `Range` with `doc.createRange()`/`setStart`/`setEnd` (`doc` is the detached section's owner document). The range text (`range.toString()`) is safe source text; do not match or splice HTML strings/regexes.
4. Compute snippets **around the matched range within the same block**, from neighboring text in the normalized stream:
   - Take up to a bounded context (for example ~50 grapheme clusters / ~100–160 display chars, matching `search.js`'s 50-char intent at `:1-2`) before and after.
   - Collapse whitespace for display, trim leading/trailing space toward the match, and prepend/append a localized ellipsis only when clipped (`clippedBefore`/`clippedAfter` flags let UI decide). Never slice UTF-16 mid-surrogate or mid-grapheme; iterate grapheme boundaries.
   - The returned `text` is exact source text; `context.match` may be normalized display text. Render snippets as text content (React escapes by default), never `dangerouslySetInnerHTML`.
5. Convert each match `Range` to CFI with `getCfiForRange(sectionIndex, range)`, validating the `epubcfi(...)` result (`FoliateReaderCanvas.tsx:505-515`). `CFI.fromRange` plus section base works on detached docs (`view.js:408-412`, `epubcfi.js:260-294`).

### 3.3 Navigating to a result

1. On result activation, notify Read-Aloud of manual navigation using the existing pattern (`handleSelectChapter` / `handleSelectAnnotationLocation` in `ReadingRoomView.tsx:847-886` call `readAloudControllerRef.current?.notifyManualNavigation()`), so auto-follow detaches rather than fighting the scroll.
2. Call `await foliateRef.current?.goTo(cfi)` (or a dedicated `revealSearchMatch(cfi)`). `view.goTo(cfi)` resolves the CFI to `{ index, anchor }`, then `paginator.goTo` loads the section if it is not currently mounted and `#display` applies the anchor function to the newly loaded doc and scrolls to its rect (`view.js:423-447`; `paginator.js:999-1049`, `900-968`). This works for sections that were never loaded during search.
3. **Do not reuse the detached search `Range` for scrolling or overlaying.** It belongs to a detached `createDocument()` document; `scrollToRange` already detects this via `isLiveRange` and falls back to `view.goTo(cfi)` (`FoliateReaderCanvas.tsx:537-555`, tested `apps/desktop/test/read-aloud-controller.test.ts:1016-1029`). For the transient highlight, resolve a fresh live `Range` from the CFI after `goTo`: resolve the CFI via `view.resolveCFI(cfi)`/`book.resolveCFI` (`view.js:413-422`, `epub.js:688-702`) and apply the returned anchor to the current `renderer.getContents()[0].doc`, or capture the resolved `{ index, anchor }` from `view.goTo` and resolve after awaiting. Verify `currentEntry.index === targetIndex` and that the range is connected before using it.
4. **Failure/edge handling:** `FoliateViewElement.goTo()` in `FoliateReaderCanvas.tsx` currently discards the resolved value and `view.goTo` catches errors internally (logging and returning `undefined`) (`view.js:437-447`); `paginator.goTo` also silently returns when `#locked` during an animated page turn (`paginator.js:1050-1053`). A search-specific reveal method should return success/`{ index, range } | null`, serialize/latest-wins rapid result clicks, and verify the target section/relocation after awaiting; otherwise a click during a page-turn race could silently do nothing or apply the highlight to the wrong section. If resolution fails, keep the current location and show a non-fatal "could not jump" state.
5. **Pagination safety:** `goTo(cfi)` updates the existing reader location and fires the existing `relocate` path (`FoliateReaderCanvas.tsx:659-774`); it does not change layout signature/style/render, so the hidden measurement paginator (`page-measurer.ts:161-260`) is not re-run and no whole-book re-pagination is triggered. Search scanning never calls `renderer.render()` or `renderer.goTo()`, so it cannot reload/churn the mounted section.

### 3.4 Transient search highlight without changing stored Highlights

- Use a dedicated overlayer key (for example `TRANSIENT_SEARCH_MATCH_KEY = "tranquility-search-match"`), separate from `TRANSIENT_READ_ALOUD_KEY` (`FoliateReaderCanvas.tsx:40`, `445-472`). This prevents search jumps from clearing or being cleared by active Read-Aloud highlighting.
- After a successful `goTo` + live range resolution, add directly to the current `entry.overlayer` via `overlayer.add(key, range, draw, options)` (`overlayer.js:17-24`), reusing `Overlayer.highlight` (`:126-160`) or a subtler `Overlayer.outline` (`:298-314`). The SVG is absolutely positioned/pointer-events none (`:1-14`), so it does not affect pagination or text layout.
- Store only the active `{ cfi, sectionIndex }` or serializable descriptor in React/ref state, not the range. Reapply it after the target section mounts/remounts through the overlay/load seam (existing code attempts this for Read-Aloud in `FoliateReaderCanvas.tsx:833-849`; verify event ordering because `paginator.js:1017-1023` dispatches `create-overlay` before assigning `#view`), and avoid clobbering the existing Read-Aloud key.
- **Never** call repository highlight mutations (`createHighlight`/`updateHighlight`) or feed search results through the persisted `highlights` prop/sync effect (`FoliateReaderCanvas.tsx:1063-1080`). Do not use `view.addAnnotation({ value: "foliate-search:..." })` for transient UI either: that path writes into `#searchResults` and relies on `clearSearch()` cleanup (`view.js:345-361`, `556-560`) and collides with the built-in search state.
- Clear the search overlay on result dismissal/Escape/drawer close/query change; optionally replace it on the next result click. Product decision needed on whether it auto-fades on navigation away.

### 3.5 Rapid query typing and races

- Maintain a monotonically increasing `searchGeneration` token (same pattern as the pagination generation loop in `FoliateReaderCanvas.tsx:375-443`); clear debounce timers on unmount/close/query change.
- Before starting each section load and after each `await`, check `generation === currentGeneration`; if stale, stop and discard. Because `loadSectionDocument()`/`zip.js` work cannot be physically aborted mid-entry, cancellation is cooperative between sections — never publish stale partial results, never accumulate stale matches, and do not start later section loads.
- Reset `BookSearchState` for the new query immediately (or keep previous results marked stale while searching, product choice), clear active search highlights from the old query, and ensure only the latest session can set `matches`, `failedSections`, progress, or complete state.
- Guard navigation separately from search with a navigation token: if the user types a new query or clicks another result while an earlier `goTo(cfi)` is pending, only the latest navigation may apply its transient highlight; ignore stale/errorful resolutions.
- Debounce typing before scanning; if showing progressive results while scanning, keep result rows keyed by `match.id` and avoid focusing/following results automatically (only explicit activation navigates).

---

## 4. Tests and Seams

### 4.1 Deterministic seams without Electron/EPUB

The repo already has the right testing patterns to reuse:

- **Pure search module** (Vitest + jsdom): test normalization, block boundaries, Unicode/CJK, snippets, offset mapping, and CFI generation with ordinary `document.implementation.createHTMLDocument()` fixtures and an injected fake `getCfi`. No Electron, no zip, no `<foliate-view>`.
- **Reader-port fake**: mirror `createFakeReaderPort()` in `apps/desktop/test/read-aloud-controller.test.ts:42-114` (`loadSectionDocument` returns a fixture document or null; track calls). For cancellation/race tests, return deferred promises per section so tests can resolve sections out of order and assert stale sessions never publish.
- **`FoliateReaderCanvas` integration seam**: existing `FakeFoliateView extends HTMLElement` + `customElements.define("foliate-view", ...)` pattern in `apps/desktop/test/reading-room-live-annotations.test.tsx:26-128` and `apps/desktop/test/read-aloud-controller.test.ts:966-1060`. Extend fixtures with `book.sections[index].createDocument()` async mocks returning detached documents, fake renderer `getContents()`/`scrollToAnchor()`, spy `goTo(target)` calls, fake overlayer `add/remove`, and `getCFI()` returning deterministic CFI strings. This verifies `loadSectionDocument` calls `createDocument` (not `renderer.goTo`), navigation passes the CFI, and transient highlight uses its own key.
- **ReadingRoomView/presentational seam**: existing mocked canvas pattern (`apps/desktop/test/reading-room-command-view.test.tsx:39-43`) or fake foliate-view for UI tests. Existing `createFakeMeasurer()` tracks every `measure()` call and layout/options (`apps/desktop/test/reading-room-live-annotations.test.tsx:176-193`); assert opening/typing/searching/jumping in the Companion drawer does not trigger extra pagination measurement calls and that the drawer does not resize `reader-canvas`. Spy repository methods (`createHighlight`, `updateHighlight`, etc.) to prove search navigation writes no stored Highlights.
- **Design fixture helper**: provide deterministic fake section HTML/language payloads plus a section-load controller with `resolve(index)`, `reject(index)`, `resolvedIndexes`, and an optional `onLoad(index)` hook for cancellation assertions. Keep fake CFIs valid `epubcfi(...)` strings where component validation (or book `resolveCFI` mocks) checks shape.

### 4.2 Edge-case test matrix

- **Empty/whitespace query**: no section loads, state returns idle/empty, previous matches/highlight cleared.
- **Zero results**: only report "no matches" after all readable sections complete; during scanning show searching/progress; partial failure does not masquerade as zero results.
- **Special characters**: regex metacharacters (`. * + ? ( ) [ ] { } ^ $ | \`), quotes/apostrophes (straight and curly), dashes/ellipses, ampersands, HTML-like text `<tag>` rendered safely; no regex throw/crash.
- **Unicode/CJK/typography**: combining diacritics, case folding with locale (`tr` dotted I if relevant), ligatures/full-width forms if NFKC policy chosen, emoji/surrogate pairs not split in snippets, zero-width format chars ignored, CJK no-space text matches, language from section doc/book fallback; punctuation non-match/expected behavior documented.
- **Inline vs block markup**: match spanning `<p>alpha <em>beta</em> gamma</p>` yields correct range/CFI and context; adjacent `<p>alpha</p><p>beta</p>` must not match `"alphabeta"` across blocks.
- **Snippets**: match at start/end of block, long words, whitespace around inline tags, clipped ellipses and flags, exact source `text`, no HTML injection.
- **Lazy sections**: result in a section not mounted during search; activation calls `goTo(cfi)` and loads that section; current reading position is unchanged by scanning; search does not trigger `renderer.render`/pagination measurement.
- **Huge books / result volume**: many sections and many matches; progressive searched/total updates, cancellation stops further section loads, one document retained at a time, optional result cap sets `truncated` instead of silently dropping matches.
- **Missing/malformed section**: `loadSectionDocument` returns null, throws, or yields malformed/empty doc; record `failedSections`, continue remaining sections, status complete-but-partial; invalid/unknown CFI navigation returns failure without uncaught error.
- **Rapid queries**: query A slow, query B typed; A's delayed section satisfies after B starts/completes and must not overwrite B, re-add highlight, or confuse progress; catastrophic old-session throw ignored.
- **Navigation races**: rapid result clicks latest-wins; click while target section loading or during page turn; stale/dead range never passed to overlay; transient highlight reapplied if overlay remounts and cleared on Escape/close/new query; stored highlights and Read-Aloud highlight unaffected.
- **Zen/UI**: search drawer behavior in Zen Mode, Escape precedence (close drawer before existing Zen exit effect at `ReadingRoomView.tsx:983-1010`), accessibility labels/announcements for progress/result count, keyboard result navigation.

---

## 5. Open HITL Product Questions

1. **Whole-book promise vs cost:** Recommend progressive whole-book search ("Searching 12 of 48 sections…") with partial-failure messaging and no persistent index in Phase 0. Product must confirm whether users accept per-query scan latency on large books or want an explicit opt-in prebuilt/cached index later; also decide result cap/truncation UX (e.g., first N matches plus "refine query").
2. **Matching defaults:** Case-insensitive and diacritic-insensitive by default? Whole-word toggle? Fold punctuation/typography (curly quotes, dashes, ligatures) or treat exact punctuation? Language-sensitive behavior for mixed-language books.
3. **Search scope details:** Include non-linear spine sections (cover/nav/copyright) or only linear reading order? Include footnotes/endnotes? Exclude page-list/nav chrome? (Built-in search scans all `book.sections`; the read-aloud extractor skips semantic footnotes/nav markers, which may not match search expectations.)
4. **Queue/order and chapter attribution:** Spine/document order (recommended) vs relevance ranking; grouping/headings for sections with multiple TOC fragments sharing one XHTML file; should rows show chapter title, matched context, and result count per section?
5. **Drawer placement and Zen Mode:** Collapsible overlay drawer (recommended because docking/resizing the reader canvas changes the mounted box and triggers pagination measurement) vs docked panel; entry button/shortcut location; how Zen Mode exposes search and whether Escape closes drawer or exits Zen first; focus restoration and screen-reader announcements.
6. **Jump/highlight UX:** Close Companion drawer on selecting a result or keep it open for cycling through matches; auto-dismiss search highlight on timer/navigation vs persist until next query/dismissal; interaction with active Read-Aloud playback (manual jump already calls `notifyManualNavigation()` and detaches auto-follow — confirm expected behavior).
7. **Snippet/copy behavior:** Context length/ellipsis localization, whether clicking a snippet copies/selects match text or only navigates; whether search query is remembered while the reader window stays open vs reset on reopen.

---

## Primary Sources

1. **Tranquility repository at `origin/ready-for-release` commit `509fa90` (2026-12-19):**
   - `apps/desktop/package.json`, `pnpm-lock.yaml` — no `foliate-js` package dependency; engine is vendored.
   - `apps/desktop/src/renderer/src/vendor/foliate-js/LICENSE:1-3` — MIT vendored license.
   - `apps/desktop/src/renderer/src/vendor/foliate-js/view.js` — zip loader `:30-43`, `makeBook` `:72-98`, `View.open` `:208-271`, `close` `:272-283`, `addAnnotation` search prefix `:345-361`, `createOverlayer` `:383-397`, `getCFI` `:408-412`, `resolveCFI` `:413-422`, `resolveNavigation` `:423-436`, `goTo` `:437-447`, `#searchSection` `:502-506`, `#searchBook` `:507-518`, `search` `:519-555`, `clearSearch` `:556-560`.
   - `apps/desktop/src/renderer/src/vendor/foliate-js/epub.js` — `Resources.resolveCFI` `:688-702`, `Loader` caching/replacement `:737-905`, `EPUB.init` sections `:951-1037`, `loadDocument` `:1038-1041`, `resolveHref` `:1048-1055`.
   - `apps/desktop/src/renderer/src/vendor/foliate-js/paginator.js` — iframe load `:253-283`, lazy `#display` `:999-1028`, `#goTo` `:1032-1049`, `goTo` `:1050-1054`, `getContents` `:1120-1127`, `scrollToAnchor`/`#scrollToAnchor`/`#scrollToRect`/`#scrollToPage` `:900-968`.
   - `apps/desktop/src/renderer/src/vendor/foliate-js/search.js` — excerpt context `:1-21`, `simpleSearch` `:23-47`, `segmenterSearch` `:49-101`, `search` `:103-109`, `searchMatcher` `:111-130`.
   - `apps/desktop/src/renderer/src/vendor/foliate-js/text-walker.js` — node filter `:18-28`, `textWalker`/range creation `:30-43`.
   - `apps/desktop/src/renderer/src/vendor/foliate-js/overlayer.js` — overlay map/SVG `:1-40`, `highlight` `:126-160`, `outline` `:298-314`.
   - `apps/desktop/src/renderer/src/vendor/foliate-js/epubcfi.js` — CFI guard `:9`, collapse/parse `:103-136`, `fromRange`/`toRange` `:288-314`.
   - `apps/desktop/src/renderer/src/views/reading-room/FoliateReaderCanvas.tsx` — transient key `:40`, handle contract `:97-113`, overlay highlight `:445-472`, handle implementations `:483-602`, view mount/open `:638-905`, overlay reapply `:833-849`, persisted highlight sync `:1063-1080`.
   - `apps/desktop/src/renderer/src/views/reading-room/read-aloud-controller.ts:40-55`, `:326-357` — existing `loadSectionDocument`/reader-port pattern and lookahead section loading.
   - `apps/desktop/src/renderer/src/views/reading-room/read-aloud-sentences.ts:271-276`, `:481-531` — existing text-walker/DOM sentence extraction pattern.
   - `apps/desktop/src/renderer/src/views/reading-room/foliate-helpers.ts:164-188` — TOC-to-chapter mapping and href map.
   - `apps/desktop/src/renderer/src/views/reading-room/page-measurer.ts:161-260`, `:263-330` — hidden offscreen paginator measurement; confirms why scan/search must not invoke paginator render/measure.
   - `apps/desktop/src/renderer/src/views/ReadingRoomView.tsx` — TOC/annotation navigation `:847-886`, Zen handling `:983-1010`, header/Zen UI `:1480-1628`, FoliateReaderCanvas wiring `:1643-1677`, Read-Aloud FAB `:1769-1791`, footer `:1793-1859`.
   - `apps/desktop/src/renderer/src/views/ReadingRoomView.tsx:658-698` — Read-Aloud reader port adaptation to `FoliateReaderHandle`.
   - `apps/desktop/src/main/core/epub-parser.ts:186-199` — DRM encryption rejection; `:221-331` metadata-only streaming parser.
   - `apps/desktop/src/main/windows/reader-window-manager.ts:112-127` — per-book sandboxed reader window; `apps/desktop/src/renderer/index.html:6-7` — renderer CSP.
   - `apps/desktop/src/renderer/src/ReaderWindowApp.tsx:18-64` — per-window Reading Room host.
   - Tests/seams: `apps/desktop/test/read-aloud-controller.test.ts:42-114`, `:964-1060`; `apps/desktop/test/reading-room-live-annotations.test.tsx:26-128`, `:176-193`; `apps/desktop/test/reading-room-command-view.test.tsx:39-43`; `apps/desktop/test/foliate-helpers.test.ts:80-101`.
   - Existing research convention: `docs/research/epub-cfi-annotation-anchoring.md`.
2. **Vendored pinned foliate-js source hashes at base commit `509fa90`:** `search.js` SHA-256 `31e846bdc095a645de0e94f7baa2c9e136561a363a2f774d4032e72cfa1fb0ef`, `view.js` `6bfaa97a15b93aa09cf63360edfc49a916abaff62396ff7ce0606a511de2573d`, `text-walker.js` `4ad740ab6142b5be428700ef4d270253cef6649cf6e047ae7d2698a7aec65e92`. Upstream project: [johnfactotum/foliate-js](https://github.com/johnfactotum/foliate-js).
3. **EPUB Canonical Fragment Identifiers 1.1** — range/point CFI semantics used by the recommended result/navigation contract: `https://idpf.org/epub/linking/cfi/epub-cfi.html`.
