# Read-Aloud Highlight Across Spine Section Transitions

## Summary

The current-sentence **Read-Aloud Highlight** breaks on continuous playback crossing into a new EPUB spine section because the controller mixes two distinct `Document` objects:

1. Production always wires `onChapterBoundary` (`apps/desktop/src/preload/index.ts:90-91`, `apps/desktop/src/renderer/src/views/ReadingRoomView.tsx:1048-1089`), so `advanceToNextSection()` probes the next non-empty section with `loadSectionDocument()` instead of navigating (`apps/desktop/src/renderer/src/views/reading-room/read-aloud-controller.ts:1605-1606`).
2. `loadSectionDocument()` calls `section.createDocument()` (`apps/desktop/src/renderer/src/views/reading-room/FoliateReaderCanvas.tsx:807-821`), which in vendored `foliate-js` parses a detached `Document` with `parser.parseFromString()` (`apps/desktop/src/renderer/src/vendor/foliate-js/epub.js:990,1038-1040`).
3. Sentences extracted from that detached document carry `Range`s owned by the detached `Document`. After the boundary check, auto-follow calls `goToSection()` to load a **different, live iframe `Document`** into the paginator (`read-aloud-controller.ts:1632-1641`; `FoliateReaderCanvas.tsx:785-806`; `vendor/foliate-js/paginator.js:253-258`), but the controller never re-extracts sentences and starts playback from the detached-document sentence list (`read-aloud-controller.ts:1643,642-675`).
4. `Overlayer.add()` calls `range.getClientRects()` on the detached range (`vendor/foliate-js/overlayer.js:17-24`). That returns no layout rects, and `Overlayer.highlight()` returns an empty `<g>` when there are no non-zero boxes (`overlayer.js:154-160`). This is a silent no-op, not an exception, so the `catch` in `applyTransientHighlightToOverlayer()` never runs (`FoliateReaderCanvas.tsx:551-561`).
5. `scrollToRange()` detects the document mismatch and falls back to `view.goTo(cfi)` (`FoliateReaderCanvas.tsx:755-772`), which scrolls/navigates by CFI and masks the defect. CFI generation itself still works on detached DOM because `foliate-js` computes CFIs structurally (`vendor/foliate-js/epubcfi.js:288-293`).

**Recommendation:** fix the controller seam, not the canvas. Keep the detached probe for boundary/stop and empty-section semantics, but when auto-follow is on, navigate with `goToSection()` and materialize the playback sentence list from the returned **live** document before calling `startFromSentenceList()`. This is a small, local change in `read-aloud-controller.ts` that handles the reported production path, chapter and same-TOC-chapter section transitions, empty/image-only sections, and cancellation. Add a separate optional hardening change later only if the product requires the highlight to reappear when `autoFollow` is off and the user manually navigates to the currently spoken section.

**Tests currently hide the bug:** the shared fake `ReadAloudReaderPort` returns the same `docs[sectionIndex]` from both `loadSectionDocument()` and `goToSection()` (`apps/desktop/test/helpers/read-aloud-controller-fixtures.ts:24-99`; local copy in `apps/desktop/test/read-aloud-controller-sleep-timer.test.ts:29-68`; stop harness copy in `apps/desktop/test/helpers/read-aloud-stop-fixtures.ts:159-210`). The canvas test only verifies that a stale range falls back to `goTo(cfi)` for scrolling, not that the highlight renders (`apps/desktop/test/read-aloud-controller-sections.test.tsx:558-665`).

---

## 1. Verified Failure Path

### 1.1 Production forces the detached probe

`ReadingRoomView` only passes `resolveChapterForSection`, `onActiveChapter`, and `onChapterBoundary` when `window.tranquility.reportReadAloudChapterBoundary` exists (`ReadingRoomView.tsx:1048-1089`). The preload bridge exposes that method (`preload/index.ts:90-91`), and the main process handles sleep-timer chapter boundaries (`apps/desktop/src/main/core/app-controller.ts:927-936`).

`advanceToNextSection()` sets:

- `const probeWithoutNavigating = Boolean(this.onChapterBoundary)` (`read-aloud-controller.ts:1605`).
- `loadNextNonEmptySection(nextStartSection, !probeWithoutNavigating)` (`read-aloud-controller.ts:1606`).

With `probeWithoutNavigating === true`, `loadNextNonEmptySection()` chooses `loadSectionDocument(idx)` rather than `goToSection(idx)` (`read-aloud-controller.ts:594-597`). This choice is based only on whether `onChapterBoundary` **exists**, not on whether the next section actually crosses a TOC chapter or whether the user expects following. Therefore all production continuous transitions through `advanceToNextSection()` use the detached path, including transitions between two spine sections of the same TOC chapter.

### 1.2 Detached versus live documents

`FoliateReaderCanvas.loadSectionDocument()` returns `section.createDocument()` (`FoliateReaderCanvas.tsx:807-821`). In vendored `foliate-js`:

- Section `load()` supplies a URL that the paginator renders in a sandboxed iframe; the live document comes from `View.document` / `this.#iframe.contentDocument` (`vendor/foliate-js/paginator.js:210-219,253-258`; `vendor/foliate-js/epub.js:986-990`).
- Section `createDocument()` calls `loadDocument()`, which reads the XHTML text and returns `this.parser.parseFromString(str, item.mediaType)` (`vendor/foliate-js/epub.js:990,1038-1040`). This is a separate, detached `Document` with no browsing context or layout.

`extractSectionSentences()` creates each sentence's `Range` from the passed document (`apps/desktop/src/renderer/src/views/reading-room/read-aloud-sentences.ts:4-19,483-531`), and `extractForSection()` delegates with the supplied doc (`read-aloud-controller.ts:552-563`). `getCfiForRange()` still succeeds on the detached range because `CFI.fromRange()` walks DOM parent/child paths only (`vendor/foliate-js/epubcfi.js:288-293`; `FoliateReaderCanvas.tsx:667-677`). That explains why persisted CFI/quote values and boundary chapter resolution look plausible while visual highlighting fails.

### 1.3 Navigation happens, but sentences are not refreshed

In `advanceToNextSection()`:

- After probing, the controller checks chapter boundary and may stop (`read-aloud-controller.ts:1615-1631`).
- If auto-follow is on, it calls `await this.reader.goToSection(next.sectionIndex)` (`read-aloud-controller.ts:1632-1641`). `FoliateReaderCanvas.goToSection()` awaits `view.goTo(sectionIndex)` and returns the current renderer entry's live `doc` (`FoliateReaderCanvas.tsx:785-806`). `paginator.js` creates/loads the iframe document and only then resolves `goToSection()` (`vendor/foliate-js/paginator.js:999-1026`).
- The controller **discards** the returned live `doc` and calls `startFromSentenceList(next.sectionIndex, next.sentences, 0, next.language)` with the detached sentence list (`read-aloud-controller.ts:1643`).
- `startFromSentenceList()` assigns that list to `sectionSentences`/`sessionSentences` and activates sentence 0 (`read-aloud-controller.ts:659-675`). `activateSentence()` calls `setTransientHighlight(section.sentenceIndex, sentence.range)` (`read-aloud-controller.ts:889`), so every sentence in the new section—and future sections after the same code path—carries detached ranges.

### 1.4 Highlight silently renders nothing

`FoliateReaderCanvas.setTransientHighlight()` calls `applyTransientHighlightToOverlayer()` (`FoliateReaderCanvas.tsx:679-681`). That function:

- finds the live overlay entry for the section (`FoliateReaderCanvas.tsx:535-548`),
- stores `{ sectionIndex, range }` in `activeTransientRef` (`:547`),
- calls `target.overlayer.add(TRANSIENT_READ_ALOUD_KEY, range, drawFn, ...)` (`:549-558`).

`Overlayer.add()` calls `range.getClientRects()` (`vendor/foliate-js/overlayer.js:17-24`). A `Range` whose nodes belong to a detached `Document` has no layout geometry, so `getClientRects()` is empty. `Overlayer.highlight()` filters boxes with positive width/height and returns the empty `<g>` when there are none (`vendor/foliate-js/overlayer.js:128-160`). No error is thrown, so the catch comment about detached ranges (`FoliateReaderCanvas.tsx:559-561`) does not handle this case. The overlayer receives no `<rect>` children and the **Read-Aloud Highlight** is invisible.

### 1.5 Scrolling masks the defect

`scrollToRange()` checks:

```ts
const isLiveRange =
  Boolean(activeEntry?.doc) &&
  range.startContainer?.ownerDocument === activeEntry?.doc &&
  Boolean(range.startContainer?.isConnected);
const rects = isLiveRange ? range.getClientRects?.() : undefined;
```

(`FoliateReaderCanvas.tsx:755-760`). For the detached range, `isLiveRange` is false, so `hasRenderableRect` is false and the function falls through to `await view.goTo(cfi)` (`:770-772`; same fallback in the catch at `:775-782`). Because `goToSection()` already made the target section current, `view.goTo(cfi)` navigates to the sentence's CFI without loading a new document (`vendor/foliate-js/paginator.js:1032-1045`), so the page scrolls correctly. Existing test coverage explicitly asserts this stale-range CFI fallback for scrolling (`apps/desktop/test/read-aloud-controller-sections.test.tsx:388-666`, especially `:558-622`), which is why scroll behavior passes while highlight rendering does not.

### 1.6 Existing test fakes mask the bug

The shared controller fake constructs one `docs` array and returns `docs[sectionIndex]` from:

- `getCurrentSection()` (`apps/desktop/test/helpers/read-aloud-controller-fixtures.ts:24-47`),
- `goToSection()` (`:62-73`),
- `loadSectionDocument()` (`:74-87`),

so the detached and live documents are the same object in tests. The same pattern appears in the local sleep-timer fake (`apps/desktop/test/read-aloud-controller-sleep-timer.test.ts:29-68`) and the stop harness fake (`apps/desktop/test/helpers/read-aloud-stop-fixtures.ts:159-210`). Existing section-transition tests assert TTS text, section index, boundary signals, and highlight text (`apps/desktop/test/read-aloud-controller-sections.test.tsx:87-140`; `apps/desktop/test/read-aloud-controller-sleep-timer.test.ts:236-292`), but never assert that the highlighted `Range` belongs to the live document. The canvas test constructs a real stale range only to assert `scrollToRange()` falls back to CFI (`apps/desktop/test/read-aloud-controller-sections.test.tsx:558-665`).

---

## 2. Adjacent Failure Modes

### 2.1 Same-TOC-chapter transitions are also broken in production

The detached probe is selected whenever `onChapterBoundary` exists (`read-aloud-controller.ts:1605-1606`), not only when the next section has a different chapter key. Existing sleep-timer test verifies same-chapter section transition at the boundary layer (`read-aloud-controller-sleep-timer.test.ts:256-263`) but uses the shared-document fake, so it misses the stale ranges.

### 2.2 `autoFollow === false` across a section boundary

- If `autoFollow` is false, `advanceToNextSection()` does not call `goToSection()` (`read-aloud-controller.ts:1632-1641`), regardless of whether the probe was detached. Even without `onChapterBoundary`, `loadNextNonEmptySection()` selects `loadSectionDocument()` when `!(navigateIfFollowing && this.autoFollow)` (`read-aloud-controller.ts:594-597`). Thus the speaker continues with detached-document sentences while the live view stays elsewhere.
- `setTransientHighlight()` stores the detached range in `activeTransientRef` even when the target section is not currently rendered (`FoliateReaderCanvas.tsx:547-548`) and returns without drawing because no `target` entry matches (`:548-549`).
- **Return to audio** repairs it by navigating and calling `refreshSectionSentences()` with the live doc before reapplying the highlight (`read-aloud-controller.ts:1528-1551`; `refreshSectionSentences()` at `:565-581`). Prev/Next Sentence and Paragraph similarly refresh after `goToSection()` (`read-aloud-controller.ts:1431-1441,1478-1488,1257-1267`).
- **Manual navigation directly to the currently spoken section** does not repair it. `notifyManualNavigation()` only flips `autoFollow` off (`read-aloud-controller.ts:1518-1526`); `FoliateReaderCanvas` re-applies `activeTransientRef` in the `create-overlay` handler (`FoliateReaderCanvas.tsx:1068-1073`). That reapply is both stale (detached range) and mistimed: `paginator.js` emits `create-overlayer` before assigning `this.#view` (`vendor/foliate-js/paginator.js:1017-1023`), and `getContents()` reads `this.#view` (`:1120-1126`), so the immediate reapply cannot see the new overlay entry; the search highlight code already works around this with `queueMicrotask` (`FoliateReaderCanvas.tsx:1076-1089`).
- If the user manually navigates to the live section and then presses Next/Previous Sentence, the same-section branch only refreshes if the visible section index differs from `currentSectionIndex` (`read-aloud-controller.ts:1432-1441,1479-1488`). If the view already shows that section index, the stale `sectionSentences` remain and the highlight stays broken.

### 2.3 Resume-from-spoken-place already handles live re-extraction

`resumeFromSavedPlace()` uses `loadSectionDocument()` only to inspect/match the saved CFI or quote (`read-aloud-controller.ts:932-953`). When it needs to navigate, it then calls `goToSection()`, extracts fresh live sentences from `navigated.doc`, and passes those to `startFromSentenceList()` (`read-aloud-controller.ts:959-1008`). If the saved section is already current, it extracts from `currentBefore.doc` (`:928-930`). This path is the existing model for the fix, though it too is tested with shared-doc fakes.

### 2.4 Prev/Next Sentence and Paragraph, and skipping empty sections

- `play()` skipping an empty current section calls `loadNextNonEmptySection(current.index + 1, true)` with `autoFollow` set to true (`read-aloud-controller.ts:1074,1126,1157-1168`), so it uses `goToSection()` and receives live docs—unless tests fake both methods identically.
- `nextParagraph()` and `nextSentence()` set `autoFollow = true` before calling `loadNextNonEmptySection(..., true)` (`read-aloud-controller.ts:1331-1332,1351,1427-1428,1450`).
- `loadPrevNonEmptySection()` always uses `goToSection()` (`read-aloud-controller.ts:616-639`).
- Therefore these paths are structurally live already; only `advanceToNextSection()` combines the detached probe with a later live navigation without re-extraction. Any new helper should keep this distinction explicit and not regress the already-live paths.

### 2.5 Chapter-boundary stop ordering must be preserved

The probe is deliberately non-navigating so the controller can check the chapter boundary and honor `stopRequested` before moving to the next chapter (`read-aloud-controller.ts:1615-1631`). The sleep-timer boundary stop test expects playback to stop before the next chapter speaks (`read-aloud-controller-sleep-timer.test.ts:320-343`). A fix that navigates during probing or before `reportChapterBoundary()` resolves would jump the Reading Room into the next chapter before a sleep timer says "stop at end of chapter." Keep probe → boundary decision → optional navigation → live extraction in that order.

### 2.6 Empty/image-only sections

`loadNextNonEmptySection()` loops over sections, extracting from each until one yields sentences (`read-aloud-controller.ts:591-613`). Empty and image-only sections must continue to be skipped without navigating through each one during the probe. After the boundary decision, only the final chosen section should be navigated; live extraction must happen for that final section. If live navigation or extraction fails, falling back to the probed sentences preserves speech continuation instead of dropping the section.

### 2.7 Lookahead does not prefetch across sections

`fillLookahead()` only enqueues sentences from `sectionSentences` until the section list is exhausted (`read-aloud-controller.ts:794-864`). Cross-section playback starts a new section session after the chapter pause (`advanceToNextSection` → `startFromSentenceList`). Thus stale ranges do not only affect one sentence: they affect every sentence destined to play in the new section, including lookahead-fed sentences, because all entries in that section's list share the same detached document.

### 2.8 Cancellation and latest-request-wins

`advanceToNextSection()` is guarded by `runToken` at timer fire (`read-aloud-controller.ts:1601-1603`), after probing (`:1607-1610`), after boundary resolution (`:1624-1626`), and after `goToSection()` (`:1638-1640`). Any added `goToSection()`/extraction await must retain these guards so a stop, manual jump, or external takeover during navigation cannot start a superseded TTS session or apply a stale highlight. `startFromSentenceList()` increments `runToken` and handles its own request races (`:650-675`).

### 2.9 Persisted CFI and quote behavior

Detached-document CFI generation works structurally (`vendor/foliate-js/epubcfi.js:288-293`), so persisted spoken-place CFI/quote matching is not the primary failure. Re-extracting from the live document keeps CFIs derived from the same DOM structure (view `#onLoad` only adds missing `lang`/`dir` attributes; `vendor/foliate-js/view.js:316-325`), so resume matching remains stable. Tests should still assert the active CFI/quote pair stays consistent after the live re-extraction.

---

## 3. Candidate Fixes and Tradeoffs

### Option A — Re-extract live sentences after `goToSection()` in `advanceToNextSection()` (Recommended)

Add provenance to `loadNextNonEmptySection()` (for example `fromLiveDocument: boolean`) and, after boundary approval, when `autoFollow` is on and the returned sentences did not already come from `goToSection()`, navigate once and extract fresh sentences from the returned live document before `startFromSentenceList()`.

**Pros:**
- Minimal, local change to `read-aloud-controller.ts`; no port, preload, or canvas API change.
- Preserves the detached probe for boundary checks, `stopRequested`, and empty/image-only skipping.
- Makes the controller's core invariant explicit: active playback sentences must carry ranges from the document the reader is actually displaying.
- Fixes every sentence in the next section and all subsequent `advanceToNextSection()` transitions.
- Avoids duplicate navigation/extraction on paths where `loadNextNonEmptySection(..., true)` already navigates live when `onChapterBoundary` is absent, by checking provenance.

**Cons / costs:**
- With `onChapterBoundary` present (production), the section is extracted twice per transition: once from the detached probe and once from the live document. The live document is already loaded in the iframe by `goToSection()`; the extra cost is DOM walking + `Intl.Segmenter` + `getCFI`, not another EPUB file parse. This is small relative to the 800 ms chapter pause and iframe section load, but should be acknowledged.
- Does not by itself make an off-screen highlight appear if `autoFollow` is false and the user manually navigates to the spoken section; that requires the optional callback/CFI hardening in Option C.
- Requires tests with distinct live and detached documents to catch regressions.

### Option B — Make `loadNextNonEmptySection()` navigate and return live sentences when following

This is tempting because it matches the existing `navigateIfFollowing` parameter, but alone it is unsafe for `advanceToNextSection()`: to detect a chapter boundary before navigation, the controller must know the next non-empty section without moving the reader. Navigating during the probe would jump into the next chapter before `reportChapterBoundary()` resolves and would violate the sleep-timer "stop before next chapter" behavior (`read-aloud-controller-sleep-timer.test.ts:320-343`). It could also flash through image-only sections as separate navigations. Splitting probe and commit (probe detached → boundary decision → navigate live → extract live) is effectively Option A with clearer naming; that split is recommended, not navigation inside the probe.

### Option C — Resolve highlight ranges by CFI inside `FoliateReaderCanvas` as defense-in-depth

`FoliateReaderCanvas` already has a CFI-based live-range resolver for search (`resolveLiveSearchRange()` at `FoliateReaderCanvas.tsx:594-617`; `reapplySearchHighlight()` at `:619-632`) and uses `view.resolveCFI(cfi)` + `resolveAnchorRange(anchor, doc)`. A similar fallback for transient Read-Aloud highlights is possible:

- Extend `ReadAloudReaderPort.setTransientHighlight(sectionIndex, range, cfi?)` and `FoliateReaderHandle.setTransientHighlight` to accept the authoritative sentence CFI, and pass it from `activateSentence()` (`read-aloud-controller.ts:889`), `moveActivePositionWhilePaused()` (`:1301`), and `returnToAudio()` (`:1550`), plus the adapter in `ReadingRoomView.tsx:997-999`.
- Store `{ sectionIndex, range, cfi }` in `activeTransientRef`; if the stored range is not owned by the target live doc (or is disconnected), resolve the CFI against the target entry doc before `overlayer.add(...)`.
- In the `create-overlay` handler, defer transient reapply with `queueMicrotask` (and identity/cfi guards) like search does (`FoliateReaderCanvas.tsx:1076-1089`) because paginator sets `#view` after dispatching the event (`vendor/foliate-js/paginator.js:1017-1023,1120-1126`).

**Pros:** robust against any stale range callers; fixes `autoFollow === false` manual navigation into the spoken section; keeps `scrollToRange()`'s existing CFI fallback symmetrical.

**Cons:** touches the reader port, view adapter, and canvas; can mask controller ownership bugs if used as the only fix; still leaves controller-owned `Range`s (and `compareBoundaryPoints`-based consumers such as visible-range matching) detached; more surface than needed for the reported continuous cross-section bug. Treat as optional hardening/second change unless the acceptance criteria also require manual-navigation highlight while auto-follow is detached. Do not rely on it instead of Option A.

### Option D — Avoid detached documents for probing (for example text-only heuristics or preloaded docs)

Reimplementing "has speakable sentences" heuristics or holding parsed documents for every section would duplicate the filtering rules in `extractSectionSentences()` (verse/nav/marker filtering, `BLOCK_TAGS`, paragraph semantics in `read-aloud-sentences.ts`) and risk drift. Loading every candidate live would cause unwanted navigation. Not recommended.

---

## 4. Recommended Minimal Complete Fix

### Files and functions

**`apps/desktop/src/renderer/src/views/reading-room/read-aloud-controller.ts` only** for the reported production bug:

1. Extend the internal result of `loadNextNonEmptySection()` (`:583-614`) to record whether the returned sentences came from a live `goToSection()` document:

```ts
interface LoadedReadAloudSection {
  sectionIndex: number;
  sentences: ReadAloudSentence[];
  language: string | undefined;
  fromLiveDocument: boolean;
}
```

Inside the loop, compute `const viaNavigation = navigateIfFollowing && this.autoFollow;`, choose `goToSection(idx)` vs `loadSectionDocument(idx)` using `viaNavigation`, and return `fromLiveDocument: viaNavigation` with the successful candidate.

2. In `advanceToNextSection()` (`:1589-1651`), keep the detached probe and boundary check order, remove the current `goToSection()`-inside-`if (this.onChapterBoundary)` block (`:1632-1641`), and replace it with a materialization step after the boundary check:

```ts
let sentences = next.sentences;
let language = next.language;

if (!next.fromLiveDocument && this.autoFollow) {
  let navigated: { doc: Document; language?: string | null } | null = null;
  try {
    navigated = await this.reader.goToSection(next.sectionIndex);
  } catch {
    // Best-effort auto-follow navigation; speech can continue from probed sentences.
  }
  if (this.disposed || this.runToken !== token) {
    return;
  }
  if (navigated) {
    const fresh = this.extractForSection(
      next.sectionIndex,
      navigated.doc,
      navigated.language,
    );
    if (fresh.length > 0) {
      sentences = fresh;
      language = this.resolveSectionLanguage(navigated.language ?? next.language);
    }
  }
}

await this.startFromSentenceList(next.sectionIndex, sentences, 0, language);
```

This preserves every existing responsibility:

- **Chapter boundary probe / stop:** boundary reporting still occurs before any `goToSection()`; `outcome.stopRequested` returns before navigation (`:1627-1630`).
- **No duplicate navigation/work when already live:** when `onChapterBoundary` is absent and `autoFollow` is true, `loadNextNonEmptySection(..., true)` already called `goToSection()` and returned live sentences with `fromLiveDocument: true`; the materialization step is skipped.
- **Production probe path:** when `onChapterBoundary` exists (or `autoFollow` was false during probing), `fromLiveDocument` is false; if `autoFollow` is true, `goToSection()` is called once and fresh live sentences replace the probed list.
- **Same TOC chapter / different chapter:** both go through the same live extraction after navigation.
- **Empty/image-only sections:** the detached probe still finds the next non-empty section; only that section is navigated and extracted live.
- **Latest-request-wins/stop races:** the guard after `await goToSection()` prevents a superseded transition from starting playback; extraction is synchronous after the guard.
- **Failure resilience:** if live navigation fails or live extraction yields no sentences, the probed sentence list remains as fallback so Read-Aloud speech continues instead of silently dropping the section or throwing.
- **Language:** preserve `resolveSectionLanguage(navigated.language ?? next.language)` so section `lang`/book metadata fallback behavior matches existing extraction.
- **No `refreshSectionSentences()` call here:** `refreshSectionSentences()` only mutates stored lists when `sectionIndex === this.currentSectionIndex` (`:571`), which is still the previous section until `startFromSentenceList()` runs. Pass the fresh list directly to `startFromSentenceList()`.

### Tradeoffs accepted

- One additional sentence-extraction pass per production section transition (probe extraction remains necessary for boundary/empty-section decisions). The live document is already loaded by `goToSection()`, so this avoids extra EPUB parse/iframe work and happens during/after the existing chapter pause.
- `autoFollow === false` continues to use probed sentences for off-screen speech; no visual highlight is expected while another section is displayed, and `returnToAudio()`/Prev/Next refresh from live docs. Option C is the follow-up if manual navigation to the spoken section must also show the highlight.

---

## 5. Test Strategy

### 5.1 Make fakes model distinct live and detached documents

Extend the existing shared typed fake in `apps/desktop/test/helpers/read-aloud-controller-fixtures.ts:24-99` (following `CODING_STANDARDS.md` testing rules and reusing shared factories) and use it in the new regression tests; update the local sleep-timer fake (`read-aloud-controller-sleep-timer.test.ts:29-68`) and stop harness fake (`helpers/read-aloud-stop-fixtures.ts:159-210`) to the same live/detached model so they cannot mask the bug either:

- `goToSection(index)` creates/loads a **live** `Document` for that navigation (distinct from any `loadSectionDocument()` result), sets current section, and returns `{ index, doc: liveDoc, language }`.
- `getCurrentSection()` returns that live document.
- `loadSectionDocument(index)` creates and returns a **fresh detached** `Document` clone each call (`document.implementation.createHTMLDocument` etc. or a clone of the source HTML), never the live document instance.
- `setTransientHighlight(sectionIndex, range)` records `sectionIndex`, text, and `range.startContainer.ownerDocument`. To mirror production's layout/silent-failure behavior, also record whether the range belongs to the live document for that section (and optionally only record visible highlight text when it is live, as the overlayer with empty rects would render nothing).
- `scrollToRange` records whether the passed range belongs to the live document, in addition to CFI and text.
- Expose helper queries/assertions such as `liveDocFor(sectionIndex)` / `highlightCalls` with `isLive`, so tests assert behavior at the public port seam without relying on internal controller fields. Ensure existing tests that only assert speak text still pass, and that the new fake would fail the old implementation.

### 5.2 Regression tests at public seams

Add behavior-focused tests (using the existing `ReadingRoomReadAloudController` public methods, fake reader/TTS, and fake timers; no source-text regex or production hooks):

1. **Continuous advance with chapter-boundary callback across a TOC chapter boundary:** configure `onChapterBoundary: async () => ({ stopRequested: false })`, sections `[section0 text, image-only section, section2 text]`, `autoFollow: true`; play, report speaking, idle, advance `chapterPauseMs`; assert next TTS text is section2's first sentence, `goToSection` loaded section2's live doc, the highlight call for section2 has `ownerDocument === liveDoc(section2)` (not the detached probe doc), scroll range is live, and a second sentence in section2 also highlights live. This fails on the current code and covers the reported "new page" transition.
2. **Same TOC chapter, multiple spine sections, `onChapterBoundary` present:** `resolveChapterForSection` returns the same `chapterKey` for sections 0 and 1; assert no boundary signal is sent but section1's highlight is still live. This catches the `Boolean(onChapterBoundary)` probe trigger independently of chapter changes.
3. **No `onChapterBoundary` (legacy/alternate wiring):** crossing sections with `autoFollow: true` still highlights live; also assert no duplicate `goToSection`/extraction behavior if observable (e.g., navigation count).
4. **`autoFollow: false` continuous advance:** manually detach via `notifyManualNavigation()`, finish section 0, advance timer; assert TTS continues section1 (no navigation), no highlight is applied against the wrong/old live document, then `returnToAudio()` (and separately Next Sentence) yields section1 highlight with live range. If Option C is implemented, add a canvas/port test for manual navigation to the spoken section restoring the live highlight.
5. **Boundary stop ordering:** `onChapterBoundary` returns `{ stopRequested: true }`; assert playback goes idle, next section is not spoken, and `goToSection` was not called before stopping (existing sleep-timer stop test can be extended with a navigation spy on the distinct-doc fake).
6. **Cancellation/race during live navigation:** defer the fake `goToSection()` promise during a transition, call `stop()` or another jump that increments `runToken`, then resolve navigation; assert no new TTS session/highlight from the superseded transition (covers the new `await goToSection()` guard).
7. **Live navigation/extraction failure fallback:** make `goToSection()` throw/return null (or return an empty live doc) on transition; assert playback still starts from probed text and status is not error/unhandled rejection. This preserves the existing best-effort comment's behavior.
8. **Persisted spoken-place regression:** resume across sections with the distinct-doc fake; assert CFI/quote resume still selects the live document's sentence and highlight only after live navigation (verifying `resumeFromSavedPlace()` remains correct).
9. **Optional canvas hardening tests (only if Option C is adopted):** extend the fake `foliate-view` / `FoliateReaderCanvas` test so `section.createDocument()` returns a detached doc while `goToSection()` yields a different live doc; assert `setTransientHighlight` resolves by CFI/refreshes against the live doc, and that `create-overlay` reapply occurs after `#view` assignment (microtask) rather than applying a detached range. Keep the existing stale-range `scrollToRange()` CFI fallback test.

### 5.3 Coverage and standards

- Add direct tests for the changed controller behavior/error paths; do not lower coverage thresholds or add skips/timeouts. Run targeted controller tests, `pnpm typecheck`, the full workspace suite, and `pnpm lint` before review.
- Use canonical domain terms from `GLOSSARY.md` (**Read-Aloud**, **Read-Aloud Highlight**, **Reading Room**, **Paragraph**, **Section** only when referring to spine mechanics).
- Before shipping, run the required cold `code-review` (Standards + Spec) and `ponytail-review` against the diff and ticket.

---

## Primary Sources

1. `apps/desktop/src/renderer/src/views/reading-room/read-aloud-controller.ts` — `loadNextNonEmptySection()` (`:583-614`), `startFromSentenceList()` (`:642-769`), `fillLookahead()` (`:794-864`), `activateSentence()` (`:866-893`), `resumeFromSavedPlace()` (`:918-1013`), `refreshSectionSentences()` (`:565-581`), `advanceToNextSection()` (`:1589-1651`), `returnToAudio()` (`:1528-1551`).
2. `apps/desktop/src/renderer/src/views/reading-room/FoliateReaderCanvas.tsx` — `setTransientHighlight`/`applyTransientHighlightToOverlayer()` (`:535-565,679-681`), `resolveLiveSearchRange()` (`:594-617`), `scrollToRange()` (`:741-784`), `goToSection()`/`loadSectionDocument()` (`:785-821`), `create-overlay` handler (`:1059-1090`).
3. `apps/desktop/src/renderer/src/views/reading-room/read-aloud-sentences.ts` — `ReadAloudSentence` / `ExtractSectionSentencesOptions` (`:4-19`), `extractSectionSentences()` (`:483-531`).
4. `apps/desktop/src/renderer/src/vendor/foliate-js/epub.js` — section `createDocument`/`load` (`:986-990`), `loadDocument()` (`:1038-1040`).
5. `apps/desktop/src/renderer/src/vendor/foliate-js/paginator.js` — iframe `View.load()` (`:210-219,253-258`), `#display`/`create-overlayer`/`#view` assignment (`:999-1026`), `getContents()` (`:1120-1126`).
6. `apps/desktop/src/renderer/src/vendor/foliate-js/overlayer.js` — `Overlayer.add()` / `getClientRects()` (`:17-24`), `Overlayer.highlight()` empty-box early return (`:128-160`).
7. `apps/desktop/src/renderer/src/vendor/foliate-js/epubcfi.js` — `fromRange()` structural DOM path generation (`:288-293`); `apps/desktop/src/renderer/src/vendor/foliate-js/view.js` — `#onLoad` (`:316-325`), `goTo`/`resolveNavigation` (`:423-445`).
8. `apps/desktop/src/renderer/src/views/ReadingRoomView.tsx` — reader port wiring (`:990-1009`), production `onChapterBoundary` wiring (`:1048-1089`); `apps/desktop/src/preload/index.ts:86-91`; `apps/desktop/src/main/core/app-controller.ts:927-936`.
9. `apps/desktop/test/helpers/read-aloud-controller-fixtures.ts:24-99` (shared-doc fake); `apps/desktop/test/read-aloud-controller-sections.test.tsx:87-140` (section transition test), `:388-666` (stale-range scroll fallback test); `apps/desktop/test/read-aloud-controller-sleep-timer.test.ts:29-68,236-343`; `apps/desktop/test/helpers/read-aloud-stop-fixtures.ts:159-210`.
10. `apps/desktop/src/renderer/src/views/reading-room/book-search.ts:48-56,519` — why `loadSectionDocument()` intentionally returns detached docs for whole-book search and should not be changed into navigation.
11. GitHub issue #58 — Reading Room continuous Read-Aloud acceptance criteria (whole-sentence highlighting, seamless spine-section advances, auto-follow detach/re-attach); issue #185 — Read-Aloud Maturity sleep timer/boundary signals; `GLOSSARY.md:83-89` (Read-Aloud / Read-Aloud Highlight terminology); `CODING_STANDARDS.md:20-29` (behavior-first tests, regression rule, coverage discipline).
