# Viewport-Adaptive Whole-Book Pagination and CFI-to-Page Lookup in `foliate-js`

## Summary

`foliate-paginator` already has an exact, browser-layout-driven page count for the **currently mounted spine section**: it columnizes the section in an iframe, computes `pageCount = ceil(contentSize / size)` (`apps/desktop/src/renderer/src/vendor/foliate-js/paginator.js:362-410`), and exposes the canonical visible-screen metrics (`visibleScreenCount`, `visibleScreen`) added for Tranquility (`paginator.js:787-798`). It does **not** retain per-section page counts, paginate other sections, or map a CFI to a page (`paginator.js:1109-1116`; `view.js:304-315, 413-422`).

The current Reading Room whole-book counter and page numbers are estimates built from uncompressed section byte sizes and the current section's screen count (`apps/desktop/src/renderer/src/views/reading-room/foliate-helpers.ts:187-331`). That is O(1) but assumes uniform text density across the book, and TOC pages are hard-coded to TOC order (`foliate-helpers.ts:144-185`).

**Recommendation:** build an in-memory **page index** with a hidden, offscreen `<foliate-paginator>` that uses the same book, styles, attributes, and exact viewport box as the visible reader. Measure every linear spine section in order (`await renderer.goTo({ index })` → wait for layout/fonts → read `visibleScreenCount`), while resolving that section's TOC anchors and annotation CFIs in the loaded section document (`renderer.scrollToAnchor(anchor)` → read `visibleScreen`), and accumulate prefix sums for whole-book page numbers. Cache the index by a layout signature and recompute (debounced, generation-guarded, incrementally yielding between sections) when typography or viewport geometry changes. This is exact, requires no content rewriting, and is feasible for normal books; large books should be measured in background chunks with a pending/fallback label until complete.

---

## 1. How `foliate-js` Paginates and What It Exposes

### 1.1 One mounted section at a time

- `Paginator` receives the full spine in `open(book)` via `this.sections = book.sections` (`paginator.js:646-665`), but creates a single `View`/iframe for the active section (`paginator.js:666-676, 988-1017`).
- `getContents()` returns at most one entry: `{ index, overlayer, doc }` for the mounted section (`paginator.js:1109-1116`).
- Section changes replace the iframe (`#createView` destroys the old `View` and appends a new one, `paginator.js:666-676`) and unload the old section (`paginator.js:1021-1038`). There is no API that paginates or reports counts for unmounted sections.
- Reflowable pagination uses one iframe per spine section; `section.pageSpread` is only consumed by `fixed-layout.js` (`fixed-layout.js:215-229`) and is not used by the reflowable paginator. Each section therefore starts on a fresh screen/page boundary; spreads never pair columns from adjacent spine sections.

### 1.2 Exact layout calculation

In `#beforeRender` (`paginator.js:678-753`):

1. The paginator measures its `#container` box: `size = vertical ? height : width` (`paginator.js:687-688`).
2. It reads the shadow-DOM CSS custom properties `--_max-inline-size`, `--_max-column-count-spread`, `--_margin`, `--_gap` (`paginator.js:690-696`, defaults/CSS at `paginator.js:466-500`).
3. `divisor = Math.min(maxColumnCount, Math.ceil(size / maxInlineSize))` and `columnWidth = size / divisor - gap` (`paginator.js:731-733`). One paginator screen is `size` pixels wide; with `divisor = 2`, one screen is a 2-column spread, not two separate pages.
4. `columnize` sets CSS columns on the document (`column-width`, `column-gap`, `column-fill: auto`, fixed height, hidden overflow; `paginator.js:309-340`).
5. `View.expand` (inside the standalone paginator's `View` class) measures the content range, computes `pageCount = Math.ceil(contentSize / size)`, and expands the iframe/element by `pageCount * size` plus **two sentinel pages** (`expandedSize + size * 2`; `paginator.js:362-388`).
6. `Paginator.pages = round(viewSize / size)` therefore includes the sentinels, while `visibleScreenCount = Math.max(1, pages - 2)` is the true screen count and `visibleScreen` clamps to `1..visibleScreenCount` (`paginator.js:790-798`). `page` itself is an unclamped midpoint index that can include sentinel positions (`paginator.js:787-789`), so consumers should use `visibleScreen`/`visibleScreenCount`, not raw `page`/`pages`.

`relocate` events carry `visibleScreen` and `visibleScreenCount` (`paginator.js:965-987`), and `View.#onRelocate` puts them on `view.lastLocation` and forwards them (`view.js:304-315`). The vendored `view.js` and `paginator.js` already contain these Tranquility-specific changes (`git show ab2c18d -- apps/desktop/src/renderer/src/vendor/foliate-js/{paginator,view}.js`).

### 1.3 Public APIs and metrics available across sections

| Surface | What exists | What is missing |
| :--- | :--- | :--- |
| `Paginator.sections` | Spine metadata: `id`, `load`, `unload`, `createDocument`, byte `size`, base `cfi`, `linear`, `pageSpread` (`epub.js:979-999`) | Lazy byte size only; no page count |
| Current section | `paginator.page`, `pages`, `visibleScreen`, `visibleScreenCount`, `size`, `viewSize`, `start`, `end`, `atStart`, `atEnd`, `getContents()` (`paginator.js:775-798, 1067-1076, 1109-1116`) | Only mounted section; page count not cached |
| Events | `relocate` detail: `reason`, `range`, `index`, `fraction`, `size`, `visibleScreen`, `visibleScreenCount` (`paginator.js:973-986`); `view` relocate adds `cfi`, `range`, `tocItem`, `pageItem`, `SectionProgress` fields (`view.js:304-315`) | No whole-book total or per-section counts |
| Progress helpers | `SectionProgress` uses byte sizes (`sizePerLoc = 1500`, `sizePerTimeUnit = 1600`) to make `fraction`/`startFraction` and `location.current/total`; `TOCProgress` maps section/fragment to a TOC item (`view.js:215-226`; `progress.js:18-113`) | Estimates, not pagination |
| CFI resolution | `view.getCFI(index, range)` (`view.js:408-412`), `view.resolveCFI(cfi)` (`view.js:413-422`), `book.resolveCFI` (`epub.js:688-703`), `CFI.parse`/`toRange`/`fromRange` (`epubcfi.js`) | Resolves to `{ index, anchor(doc) }`; does not compute a page |

### 1.4 Container geometry caveat

The reader passes `viewportWidth` from the canvas (`FoliateReaderCanvas.tsx:91, 139-144, 1498-1517`; `ReadingRoomView.tsx:385, 505-518, 1487-1517`), and `buildFoliatePaginatorAttributes` derives attributes from that width (`foliate-helpers.ts:120-139`). But the paginator's actual container box can differ from the canvas width/height:

- The shadow CSS constrains the grid by `--_max-width = --_max-inline-size * --_max-column-count-spread` (`paginator.js:466-500`), so the `#container` width is capped/derived by the shadow layout, not simply `viewportWidth`.
- Height is the actual paginator host height; the canvas has `pt-14 pb-14` (`ReadingRoomView.tsx:1495`), and `FoliateReaderCanvas`'s host is `flex-1 min-h-0` inside it (`FoliateReaderCanvas.tsx:690-696`).
- The @container query switches to `--_max-column-count-portrait: 1` when the paginator host has portrait orientation (`paginator.js:472-500`), independent of the `viewportWidth < 760` check in `buildFoliatePaginatorAttributes` (`foliate-helpers.ts:124`).

Any measurement clone must reproduce the **actual** mounted reader box and the same attributes/styles, not infer dimensions from `viewportWidth` alone.

---

## 2. Accurate Whole-Book Pagination: Feasibility and Cost

### 2.1 Why exactness requires real layout

Page count depends on font metrics, line-height, paragraph spacing, margins, column gap, hyphenation, alignment, publisher CSS, `vw`/`vh` CSS rewrites done by the paginator's `transformTarget` listener (`paginator.js:646-665`), image sizing (`paginator.js:341-361`), container aspect/orientation, and the application of `ReaderFormatting`. Only the browser's layout engine can produce exact section counts. `section.size` is uncompressed file bytes (`epub.js:991`), not rendered text, and byte counts do not account for images, headings, scene breaks, short last pages, or publisher CSS.

### 2.2 Feasible approach: one hidden measurement paginator

A standalone `<foliate-paginator>` can be created offscreen, given the exact width/height of the visible `foliate-view`, the same `setStyles(buildFoliateStyles(...))`, and the same `gap`/`margin`/`max-inline-size`/`max-column-count` attributes. For each linear spine section:

1. `await renderer.goTo({ index })` loads that section through the same `EPUB` loader and runs the same `View.load` → `beforeRender` → `render`/`expand` path (`paginator.js:253-284, 754-761, 988-1038`). `#goTo` catches section-load errors and logs them (`paginator.js:1021-1038`), so detect a missing/stale `getContents()` entry and treat the section as failed/fallback rather than hanging.
2. Wait for asynchronous layout stabilization: `doc.fonts.ready` (the paginator already schedules `expand()` after fonts ready in `setStyles`, `paginator.js:1128-1133`, and `View.load`, `paginator.js:275-279`) and at least one animation frame (plus iframe `load`, which waits for linked images/stylesheets) before reading `visibleScreenCount`. Optionally verify the count is stable across two frames for publisher fonts/images.
3. Read `renderer.visibleScreenCount`. Because the clone is not shown, this measures the section without disturbing the user.

There is no content rewriting: `section.load()`/the loader returns blob URLs of the transformed XHTML (`epub.js:719-735, 763-869, 979-999`), and the hidden paginator lays it out exactly as the visible one does. The `Paginator` shadow CSS and `View` layout code are reused verbatim rather than reimplemented.

**Feasibility:** yes, with the caveats below. **Cost:** proportional to loading and laying out the whole book once per layout signature. Each section is synchronous layout on the renderer main thread; yielding between sections (for example awaiting a task/rAF after each section) prevents one long blocking freeze, but total time for large books can still be noticeable. Peak memory is O(largest section + one extra iframe/view), not O(all sections), if the clone loads one section at a time and lets `#goTo` unload the previous one (`paginator.js:1021-1038`). A typical chapter-based EPUB should be practical; large single-file books or Bibles with many spine items should be prototyped/measured before setting UX expectations because no benchmark exists in jsdom tests.

### 2.3 Alternatives considered

| Option | Accuracy | Cost | Verdict |
| :--- | :--- | :--- | :--- |
| Existing byte heuristic (`computeViewportPageMetrics`) | Approximate; assumes uniform density; changes ratio when navigating chapters | O(1) | Keep only as fallback while exact index loads/for non-foliate books |
| Measure only visited sections on navigation | Exact for visited sections only | Amortized | Cannot produce exact total `Y` until every section is visited; reject as primary |
| Hidden `<foliate-paginator>` prepagination (recommended) | Exact per section, same layout engine | O(total content layout) once per layout key; incremental | Best fidelity/minimal duplicated logic |
| Duplicate column math with `createDocument()` | Exact only if every browser/layout/transform/image edge case is reproduced | Lower load cost but brittle; raw `createDocument` does not resolve blob resources/transforms | Reject as primary |
| Web Worker / separate process | N/A | DOM layout is not available in workers; hidden BrowserWindow adds IPC/lifecycle complexity | Overkill for single-window Reading Room |

### 2.4 Prepagination and caching are feasible

The resulting index is small: an array of per-section counts plus a small map for TOC/annotation targets. It can live in renderer memory keyed by a **layout signature** and survive navigation, annotation edits, and opening/closing popovers. It does not need disk persistence, because browser/font/layout differences make persisted page indices unsafe across sessions/platforms; recompute on open. When annotations or TOC items change while the layout key stays the same, keep the section counts and measure only newly added target anchors (or use the current live section's page mapping) rather than re-paginating the whole book.

---

## 3. CFI-to-Page Lookup for Unmounted Sections

### 3.1 Resolving CFIs and hrefs to a spine section

- **Annotation CFIs (point or range):** `book.resolveCFI(cfi)` (`epub.js:688-703`) parses the CFI (`epubcfi.js:107-113`), finds the first spine step (`/6/n`) as an `itemref`, resolves it to `{ index, anchor }`, where `anchor(doc)` calls `CFI.toRange(doc, parts)` (`epubcfi.js:296-314`). `view.resolveCFI` delegates to `book.resolveCFI` (`view.js:413-422`). If the CFI is malformed or maps to an unknown spine item, `index` can be invalid (`-1`); validate before using it.
- **TOC chapter starts:** TOC items carry `href` values such as `text/ch1.xhtml#heading`, not CFIs (`epub.js:315-344, 1001-1019`). `book.resolveHref(href)` returns `{ index, anchor }`, with `anchor` returning the fragment element via `getHTMLFragment`, or `0` for a whole-file href (`epub.js:1048-1055, 911-912`). This is more direct and reliable than fabricating a CFI; the current synthetic `epubcfi(/6/2!/4/2/1:0)` and order-based page in `mapFoliateTocToChapters` are placeholder values (`foliate-helpers.ts:152-170`).
- **Highlight range CFI:** A range resolves to a `Range` spanning start/end (`epubcfi.js:288-314`). For page lookup, use the range's start point: either collapse the CFI with `CFI.collapse(cfi, false)` (`epubcfi.js:134-136`) before resolving, or rely on `Paginator.#scrollToAnchor`'s first non-zero rect (`paginator.js:933-947`). A point CFI (Bookmark) resolves to a collapsed range; `uncollapse` finds a usable rect when needed (`paginator.js:39-53`).

### 3.2 Mapping a target in an unmounted section to a page

Group all lookup targets by resolved spine `index`. During the hidden measurement pass, once section `index` is loaded:

1. `const doc = renderer.getContents()[0].doc` (the loaded clone section document; `paginator.js:1109-1116`).
2. `const anchor = resolved.anchor(doc)`; for a TOC target `resolved` came from `book.resolveHref`; for an annotation it came from `book.resolveCFI` (after collapsing ranges to start).
3. Normalize `anchor`: if it is `0`/`null`/missing (whole-file TOC href or missing fragment), target the section's first screen; if it is an `Element` or `Range`, pass it to `renderer.scrollToAnchor(anchor)`.
4. `scrollToAnchor` uses the paginator's own rect mapper and moves the hidden viewport to the screen containing that anchor (`paginator.js:930-957, 889-902`), then read `renderer.visibleScreen`. Because this uses the paginator's internal `#getRectMapper`/`#scrollToRect` logic, it handles LTR/RTL, vertical writing, 2-column spreads, and sentinel offsets consistently with normal navigation. It is safe because the clone is hidden and its scroll position is irrelevant to the user.
5. Absolute page = `prefixPages[sectionIndex] + visibleScreen`, where `prefixPages[index]` is the sum of `visibleScreenCount` for prior linear sections.

Alternative without scrolling: compute the rect's column/screen index with the same formula as `#scrollToRect` (`paginator.js:871-901`). That duplicates private geometry/RTL logic and is less robust; prefer the public `scrollToAnchor` + `visibleScreen` path.

**Performance optimization:** measure target positions during the same section load as the count pass, grouped by section, deduplicated by CFI/href/fragment. Do not remount a section per annotation. Keep a map keyed by stable target identifier (`chapterId`/href key for TOC, CFI string for annotations) so UI components do not recompute on render.

### 3.3 Section boundaries, non-linear spine items, and failed loads

- **Section boundaries:** each section has its own paginator instance/layout and always starts at screen 1. There is no cross-section spread pairing. Prefix sums therefore give a clean `prefix + visibleScreen` mapping.
- **Non-linear sections:** `Paginator.#adjacentIndex` skips sections with `linear === "no"` (`paginator.js:1073-1076`), and `SectionProgress` assigns them size 0 (`progress.js:60`). Whole-book reading order should sum only linear sections. A CFI/href pointing into a non-linear section cannot have a position in linear reading order; recommend an explicit policy: either fall back to the persisted `pageNumber` for such anchors, or compute its within-section screen separately without adding it to the linear total. Do not count non-linear sections in `Y` if next/prev never visits them.
- **Missing/empty/corrupt section:** `#goTo` catches load failures and logs (`paginator.js:1030-1036`). Treat the section as count 1 or mark the index partial, continue measuring, and never publish an `undefined`/NaN total. TOC/annotation targets in failed sections fall back to their persisted page number.

---

## 4. Invalidation, Caching, and Race Handling

### 4.1 Layout signature (cache key)

Invalidate the page index whenever a layout-affecting input changes:

- **Reader formatting that changes layout:** `fontSizePx`, `lineHeight`, `paragraphSpacingPx`, `fontFamily`, `fontWeight`, `publisherFont`, `margins`, `columnGapPx`, `autoHyphenation`, `alignment` (and `justifyText`/legacy fields only insofar as `buildFoliateStyles` uses them; see `foliate-helpers.ts:76-113`, `ReaderFormattingSchema` in `packages/shared/src/library.ts:93-111`).
- **Exact paginator box:** mounted `foliate-view` width and height (not only canvas width; see §1.4), plus the resulting paginator attributes/styles. Window resize, sidebar changes, and Zen/non-Zen layout changes that alter that box must invalidate.
- **Not layout-affecting:** `surfaceTheme`/`resolvedTheme` (colors only), `brightness` (CSS filter), `showPageNumbers`, `matchSystemTheme` (unless it changes fonts/box), `zenMode` (unless it changes box; currently the canvas padding remains). `buildFoliateStyles` changes only colors/scheme for theme, while layout rules depend on the formatting fields above (`foliate-helpers.ts:76-113`).

Use a pure deterministic `layoutSignature(formatting, viewportBox, attributes)` returning a string/object; include only layout fields, not the entire formatting object, to avoid unnecessary recomputation when toggling colors or page-number visibility.

### 4.2 Invalidation and debounce

- Typography sliders and live window resizing fire many updates. Debounce starting measurement (~150–250 ms) after the last change; while dragging, the visible `Paginator` may still re-render via its ResizeObserver (`paginator.js:211, 430, 558`) and `setStyles` (`paginator.js:1117-1134`).
- **Attribute re-render caveat:** `Paginator.attributeChangedCallback` only calls `render()` for `flow` and `max-inline-size`; `gap`, `margin`, `max-block-size`, and `max-column-count` only update CSS custom properties (`paginator.js:628-645`). Relying solely on the container ResizeObserver can miss updates when the container box does not change. After applying attributes to the measurement clone (and when fixing live rendering), explicitly call `renderer.render()` or patch the callback to render on these layout attributes. This is an existing risk in `applyFoliateRendererSettings` (`FoliateReaderCanvas.tsx:129-144, 658-668`) that the new page index should not inherit.
- Clear/ignore cached index immediately when signature changes. Do not show an old-layout map as current.

### 4.3 Race handling

- **Generation token / single job:** every layout change increments a generation counter and records the desired signature. Only one measurement loop runs; if a new signature arrives, stop publishing results from the old loop (check generation after every `await`), discard it, and schedule the latest signature. There is no way to abort an already-running iframe load; checking the token before/after each `await` is sufficient to avoid stale updates.
- **Serialized hidden `goTo`:** `Paginator.goTo` has no concurrency lock (`paginator.js:1039-1043`); overlapping `goTo` calls can race iframe creation/teardown (`paginator.js:988-1038`). The measurement loop must be strictly sequential (one section at a time, one loop).
- **Visible navigation is independent:** the hidden clone measures while the user can navigate the visible reader. Live `relocate` events always update the current screen immediately from the visible renderer (`visibleScreen`, `visibleScreenCount`, `getContents()[0].index`). The current absolute page is `index.sectionPrefix[activeIndex] + visibleScreen` **only when the published index matches the current layout signature**; otherwise use the loading/fallback label. When the new index arrives, re-derive the current label from the latest live relocate state.
- **Unmount/cancel:** on `FoliateReaderCanvas` unmount, mark disposed, stop the loop after its current await, and destroy/remove the hidden paginator. Do not touch React state after unmount.
- **Fonts/images settle late:** `View.load` awaits iframe load and schedules `expand()` after `doc.fonts.ready` (`paginator.js:253-280`); `setStyles` also schedules `expand()` on fonts.ready (`paginator.js:1132-1133`). In the measurement loop, await the section document's `fonts.ready` and a frame (and optionally stable count over two frames) before reading `visibleScreenCount` to avoid undercounting when publisher fonts or images reflow after `goTo` resolves.
- **Shared-book hazards:** Reusing `book.sections[i].load()/unload()` on a second paginator relies on the loader's reference counting (`epub.js:719-761, 903-908`). This is designed for shared blob URLs, but hidden and visible paginators now load/unload concurrently; verify no URL is revoked while the visible iframe needs it, and keep one hidden instance per reader. Also, `Paginator.open(book)` adds a `data` listener to `book.transformTarget` (`paginator.js:649-665`) and `destroy()` does **not** remove it (`paginator.js:1138-1144`). Patch `open`/`destroy` to store/remove that listener (small vendor fix) or guarantee a single reusable hidden paginator per book so listeners do not accumulate and transforms are not applied twice.

### 4.4 Loading/fallback UX

For the period before the exact index is ready (initial open, after resize/formatting), avoid presenting a stale `Y`. Recommended behavior to feed the implementation issue/acceptance criteria:

- Current live chapter/screen count is immediately available (`renderer.visibleScreen`/`visibleScreenCount`), but whole-book `X` needs the section prefix. Until the exact index exists, show a pending/inert label (for example `… of …`, or the current screen with an ellipsis) and enable the full `X of Y` when the index arrives; the popovers can show a placeholder or the legacy persisted page number for annotations.
- If product requires an immediate value, keep the existing byte heuristic only as a clearly temporary fallback until the exact index is published; when exact values arrive, replace both `X` and `Y` atomically so the counter never mixes old-layout total with new-layout current page.
- For very large books, publish progress internally (section counts) but only publish the total once all linear sections are measured; consider showing a non-blocking loading indicator if the computation takes more than one frame budget.

---

## 5. Two-Column Spreads and Section Boundaries

- `visibleScreenCount` counts **visible screens**, where one screen equals one paginator container width (`size`). In a 2-column layout `columnWidth = size/2 - gap`, so one screen is the left+right spread; do not double `Y` for columns. This matches the current canonical test expectation that a 2-column spread is one screen (`apps/desktop/test/foliate-helpers.test.ts:204-260`).
- Actual column count is determined in `#beforeRender` by `divisor = min(maxColumnCount, ceil(size/maxInlineSize))` (`paginator.js:731-733`) and the portrait container query (`paginator.js:472-500`). `buildFoliatePaginatorAttributes`'s `viewportWidth < 760` threshold (`foliate-helpers.ts:124`) is only an input to `max-column-count`; it is not the actual column count. The hidden clone must have the same host dimensions/aspect and attrs to avoid mismatched columns and page counts.
- A 2-column section's final screen may contain only one column of content with the facing column blank; `visibleScreenCount` still counts it as one screen (`ceil(contentSize/size)`; `paginator.js:374`).
- Section boundaries always start a new screen; the last screen of section `i` and first of `i+1` are never combined into a spread. Therefore `Y = Σ visibleScreenCount(linear sections)` and `X = Σ counts(before active section) + visibleScreen(active section)`.
- Single-column books (narrow/tall window, portrait orientation, or `max-column-count=1`) use exactly the same formula with one column per screen. RTL/vertical writing is handled by the paginator's own rect mapper/scroll logic; the `scrollToAnchor` measurement path avoids reimplementing those directions.

---

## 6. Existing Heuristic Comparison

Current implementation:

- `computeViewportPageMetrics` treats the current section's `visibleScreenCount` as `chapterTotalPages`, then estimates `totalPages` by extrapolating that section's bytes-per-page ratio to `totalBookBytes` when `sectionSize >= 1500`; otherwise it uses byte-based `locationTotal` or `totalBookBytes / 1500` (`foliate-helpers.ts:264-331`, especially 280-295). `currentPage` is derived from byte-weighted `computeViewportProgressFraction` plus a within-section screen fraction (`foliate-helpers.ts:224-258`).
- Consequences: byte/page density varies by chapter (headings, images, verse lists, front matter), so total estimates jump when navigating between sections; `currentPage` can drift from real paginator positions; a 400-byte title page needs a special-case floor (`foliate-helpers.test.ts:139-170`); `locationTotal` is itself byte-based at 1500 bytes/loc (`progress.js:58-99`).
- `mapFoliateTocToChapters` assigns `pageNum = order + 1` and synthetic CFI `epubcfi(/6/2!/4/2/1:0)` to every chapter (`foliate-helpers.ts:144-185`), so TOC page labels are TOC indices, not book pages, and chapter starts cannot navigate to their real location via the synthetic CFI.
- `ReadingRoomView` footer currently formats `Page X of Y · N pages left` (`formatViewportPageLabel`, `foliate-helpers.ts:333-357`) and separately renders `book.progressPercent` (`ReadingRoomView.tsx:1679-1683`); per the settled decision those are replaced by one whole-book `X of Y`. TOC header keeps its progress percentage (`TocPopover.tsx:87-94`), which is currently fed `book.progressPercent` (`ReadingRoomView.tsx:1374-1388`) and can also be derived from the live page index once available.
- Annotations display and sort by persisted `anchor.pageNumber` (`AnnotationOverviewPopover.tsx:126-154, 203-207, 282-284, 331-333`), captured as the current estimate when created (`ReadingRoomView.tsx:829-837, 952-986, 1075-1085`). `AnnotationAnchor` requires `pageNumber` (`packages/shared/src/library.ts:15-22`), so keep it as a snapshot/legacy fallback but stop treating it as authoritative for foliate-backed anchors.

The new index replaces both chapter-relative footer metrics and heuristic page numbers for foliate books; the heuristic remains only as a pre-index/loading fallback and for synthetic non-foliate seed books.

---

## 7. Recommended Minimal Design

### 7.1 Pure helper module (testable in Node/jsdom)

Add/extend a pure module (for example `views/reading-room/page-index.ts`, or new pure functions in `foliate-helpers.ts`):

- `layoutSignature(formatting, viewportBox, paginatorAttributes): string` — includes only layout-affecting fields plus exact reader box; excludes theme/brightness/showPageNumbers.
- `buildPageIndex({ sections, sectionCounts, targets }): PageIndex` — pure prefix sums over linear sections, maps `sectionCounts[index]`, `sectionPrefix[index]`, `totalPages`, `targetPages` (chapter/CFI → absolute page). Handles non-linear sections, missing counts, duplicate/missing targets.
- `resolveLivePage(index, sectionIndex, visibleScreen): { currentPage, totalPages } | null` and `formatWholeBookPageLabel` (`X of Y`).
- `groupPaginationTargets` — resolves TOC hrefs via `book.resolveHref` and annotation CFIs via `book.resolveCFI` (collapsing ranges to start), groups by section, dedupes keys.
- Keep `mapFoliateTocToChapters` for chapter hierarchy/href lookup, but remove its assumption that `order + 1` is a page number; mark/keep fallback only where required by `Chapter` schema (`packages/shared/src/library.ts:136-145`).

### 7.2 Measurement adapter (production: hidden paginator; tests: fake)

Create a small interface, e.g.:

```ts
interface FoliatePageMeasurer {
  measure(
    layout: { signature: string; formatting: ReaderFormatting; resolvedTheme: "light" | "dark";
      box: { width: number; height: number } };
    book: FoliateBookLike;
    targets: PaginationTarget[],
    options: { generation: number; onProgress?: (done: number, total: number) => void },
  ): Promise<PageIndex>;
  dispose(): void;
}
```

Production implementation owns one hidden `<foliate-paginator>` (reused per reader, attached offscreen with exact `width`/`height`, `opacity: 0`, `pointer-events: none`, `aria-hidden`; not `display: none`). It sets the same attributes via `buildFoliatePaginatorAttributes` and `buildFoliateStyles`, stores styles with `setStyles`, and iterates `book.sections` sequentially with `goTo({ index })`, waiting for load/fonts/frame, reading `visibleScreenCount`, resolving that section's targets via `scrollToAnchor`/`visibleScreen`, and yielding between sections. It explicitly calls `renderer.render()` after layout changes (see §4.2) and checks the generation token between awaits. Dispose destroys the paginator; patch `Paginator.open`/`destroy` (or keep one instance for reader lifetime) so the `transformTarget` listener is removed.

### 7.3 `FoliateReaderCanvas` integration

- On `ready`, measure the actual mounted `foliate-view` box via `getBoundingClientRect()` (and re-measure with a `ResizeObserver` on that view/host; currently only canvas width is observed in `ReadingRoomView.tsx:501-518`).
- Recompute signature on formatting/viewport changes; debounce and invalidate immediately on key change; start measurement only when width/height > 0. Use a generation ref; publish `PageIndex` to parent only if signature is still current.
- In `relocate`, derive live current metrics from `detail.visibleScreen`/`visibleScreenCount` (falling back to `renderer.visibleScreen`/`visibleScreenCount`) and `getContents()[0].index`; combine with the published index when its signature matches. Replace `computeViewportPageMetrics` call at `FoliateReaderCanvas.tsx:465-479` for foliate page numbers; keep `computeViewportProgressFraction` only for fallback/progress% if needed.
- Extend `FoliateLocationUpdate` to carry exact `currentPage`, `totalPages`, and live page lookup maps; emit an update when the index finishes so the footer/popovers refresh even without a relocate.
- Provide resolved page numbers to `ReadingRoomView`:
  - Footer: single `X of Y` label gated by `showPageNumbers`, removing chapter pages-left and footer `%` (`ReadingRoomView.tsx:1645-1683`); keep TOC header progress (`TocPopover.tsx:87-94`), preferably from live page index when ready.
  - TOC: pass `pageNumberByChapterId`/fallback to `TocPopover` instead of always reading `chapter.startPage` (`TocPopover.tsx:131-136`); resolve chapter start targets via hrefs, not fake CFIs.
  - Highlights/Bookmarks: pass `pageNumberByCfi` or a `getDisplayPage(anchor)` callback to `AnnotationOverviewPopover` and `TextSelectionPopover` (`AnnotationOverviewPopover.tsx:126-154, 282-284, 331-333`; `ReadingRoomView.tsx:1570-1605`); use live page when present, else `anchor.pageNumber`. Use displayed page for grouping/sort/search/copy all.
  - Bookmark creation: continue persisting `pageNumber` as the live current page snapshot for legacy fallback; retain `currentCfi`/anchor CFI as canonical.

### 7.4 Scope / ponytail notes

- One measurement clone, one loop, one in-memory cache. Do not add persistence of page maps, worker/process infrastructure, or a second pagination engine.
- Keep `AnnotationAnchor.pageNumber` required and unchanged in shared schema; no migration of persisted annotations is needed.
- Keep non-foliate seed-book rendering (`buildSpreads`) untouched; only foliate books use the new page index.

---

## 8. Risks and Edge Cases

1. **Shared `EPUB` loader concurrency:** hidden and visible paginators call `section.load()/unload()` on the same loader (`epub.js:719-761`). Ref counting is intended to protect shared blob URLs, but concurrent transitions should be tested (navigate chapters while measuring). If a URL-revocation race appears, serialize measurement during visible section swaps or use a separate book loader/instance.
2. **Transform listener accumulation/duplication:** `Paginator.open` attaches a `data` transform listener (`paginator.js:646-665`) and `destroy` does not remove it (`paginator.js:1138-1144`). Reusing one hidden paginator avoids per-layout leaks, but still adds a second listener beside the visible one; patch `open`/`destroy` for clean ownership.
3. **Offscreen layout fidelity:** the hidden host must have the exact visible view box and same shadow attrs; display:none/visibility-hidden/zero-size hosts yield wrong or 0 counts. The visible paginator's `@container` orientation (`paginator.js:493-500`) and max-width grid cap (`paginator.js:466-500`) must match.
4. **Async fonts/images:** `goTo` resolves before all asynchronous font reflow may be done (`fonts.ready.then(expand)` is not awaited by `#display`; `paginator.js:278-279, 1005, 1014-1015`). Wait for fonts and a frame/stable count; otherwise page counts can be low.
5. **Large books / UI jank:** each section layout is main-thread work; yield after each section, debounce formatting drags, and consider idle scheduling. Exact total may take multiple seconds on huge books; keep export/loading state clear.
6. **Changing attributes not re-rendering:** gap/margin/max-column-count attribute updates only set CSS vars (`paginator.js:628-645`); explicitly `render()` in the measurer and verify live reader updates on formatting changes.
7. **CFI edge cases:** range CFIs need start-point semantics (`collapse`, `epubcfi.js:134-136`); malformed CFIs/unknown spine indices return invalid index; missing TOC fragments return null anchor (`epub.js:911-912, 1048-1055`); TOC hrefs may omit fragments; non-linear sections are outside linear reading order (`paginator.js:1073-1076`). Always validate and fall back to persisted `pageNumber`.
8. **2-column and section boundary semantics:** counts are visible screens/spreads, not physical columns; each section starts a new screen. Confirm this matches product copy `X of Y` (existing canonical helper tests assume spread = one screen, `foliate-helpers.test.ts:204-260`).
9. **Stale UI during recalculation:** never combine new-layout current screen with old-layout total; clear/ignore old map immediately on signature change and publish atomically when ready. Stale `relocate` callbacks or delayed `goTo` results must be dropped by generation check.
10. **Loading/annotation UX:** TOC/annotation labels need a defined pending/fallback state while the index computes; legacy `anchor.pageNumber` remains the only value for malformed/non-foliate anchors.

---

## 9. Test Seams

Because jsdom does not implement real iframe CSS columns/geometry, test at two seams:

1. **Pure page-index helpers (Vitest/jsdom, existing style):**
   - Extend `apps/desktop/test/foliate-helpers.test.ts` or add `page-index.test.ts` for `layoutSignature` (typography/viewport invalidate; theme/showPageNumbers do not), prefix sums, `X of Y` formatting, non-linear exclusion, failed/missing section fallback, duplicate targets, TOC href → section/anchor grouping, range CFI collapsing, and invalid CFI fallback.
2. **Measurement adapter seam (fake in component tests):**
   - Inject a `FoliatePageMeasurer` (or factory) into `FoliateReaderCanvas`/`ReadingRoomView`; in jsdom tests, provide a deterministic fake returning section counts and target page maps, and a controllable promise for race tests (resolve old generation late and assert it is ignored).
   - Existing mocked `foliate-view` seam in `reading-room.test.tsx:656-724` can simulate `book.sections`, `renderer.getContents()`, `visibleScreen`/`visibleScreenCount`, and `relocate` events; update assertions from the old `Page 2 of 4 · 2 pages left`/footer percent to `X of Y`, and assert `updateReadingProgress` persists exact page/total.
   - Add component cases for TOC page numbers from live map vs legacy fallback, annotation page labels from CFI map vs `anchor.pageNumber`, bookmark creation using live page, formatting/resize invalidation, and pending state while measuring.
3. **Optional integration/E2E seam:** a real Electron/Playwright test with an EPUB fixture can assert actual `visibleScreenCount` sums against navigation and CFI lookup if the project later adds an E2E harness; keep it separate from unit tests because layout behavior is platform/font-dependent.

---

## 10. Primary Sources

1. **Vendored `foliate-js` code in this repository** (authoritative for Tranquility):
   - `apps/desktop/src/renderer/src/vendor/foliate-js/paginator.js`: layout, `columnize`, `expand`, `visibleScreen*`, `scrollToAnchor`, `relocate`, section load/unload, attribute handling.
   - `apps/desktop/src/renderer/src/vendor/foliate-js/view.js`: `open`, `SectionProgress`/`TOCProgress`, `getCFI`, `resolveCFI`, `relocate` forwarding.
   - `apps/desktop/src/renderer/src/vendor/foliate-js/progress.js`: byte-based `SectionProgress` and TOC progress.
   - `apps/desktop/src/renderer/src/vendor/foliate-js/epub.js`: spine sections, loader/reference counting, CFI/href resolution, TOC parsing.
   - `apps/desktop/src/renderer/src/vendor/foliate-js/epubcfi.js`: CFI parse/collapse/range conversion.
   - Tranquility's visible-screen additions: commit `ab2c18d` (`fix(reader,tts): ... screen pagination ...`).
2. **Current Reading Room implementation/tests:**
   - `apps/desktop/src/renderer/src/views/reading-room/foliate-helpers.ts`
   - `apps/desktop/src/renderer/src/views/reading-room/FoliateReaderCanvas.tsx`
   - `apps/desktop/src/renderer/src/views/ReadingRoomView.tsx`
   - `apps/desktop/src/renderer/src/views/reading-room/TocPopover.tsx`
   - `apps/desktop/src/renderer/src/components/AnnotationOverviewPopover.tsx`
   - `packages/shared/src/library.ts`
   - `apps/desktop/test/foliate-helpers.test.ts`, `apps/desktop/test/reading-room.test.tsx`, `apps/desktop/test/annotations-popovers.test.tsx`
3. **EPUB CFI 1.1 (IDPF/W3C)**: `https://idpf.org/epub/linking/cfi/epub-cfi.html` — point vs simple range CFI semantics and start-point handling for ranges. (Prior repo research: `docs/research/epub-cfi-annotation-anchoring.md`.)
4. **Upstream `foliate-js`**: `https://github.com/johnfactotum/foliate-js` — same paginator/view architecture; this repo vendors and patches the local copies cited above.
