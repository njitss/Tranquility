# EPUB CFI & `AnnotationAnchor` Contract Research

## Summary

`LibraryRepository` should adopt a single, engine-agnostic `AnnotationAnchor` schema anchored on a canonical EPUB CFI string (`cfi`), paired with lightweight navigation/display metadata (`chapterId`, `pageNumber`) and optional mock/fallback helpers (`textOffset`, `quote`). Under [EPUB Canonical Fragment Identifiers 1.1](https://idpf.org/epub/linking/cfi/epub-cfi.html), a single `epubcfi(...)` string represents both a **Bookmark** point location (`epubcfi(/6/4!/4/10/1:0)`) and a **Highlight** simple range (`epubcfi(/6/4!/4/10,/1:0,/1:14)`), and both [`foliate-js`](https://github.com/johnfactotum/foliate-js) and [`epub.js`](https://github.com/futurepress/epub.js) consume and emit CFI strings directly.

---

## 1. Recommended `AnnotationAnchor` TypeScript / Zod Shape

### Schema (`packages/shared`)

Following Tranquility's existing Zod conventions (`packages/shared/src/settings.ts`), `AnnotationAnchorSchema` is minimal and makes no assumptions about whether Sprint 2 uses `foliate-js` or `epub.js`:

```ts
import { z } from "zod";

export const EpubCfiSchema = z
  .string()
  .regex(/^epubcfi\(.+\)$/, "Must be a valid epubcfi(...) expression");

export type EpubCfi = z.infer<typeof EpubCfiSchema>;

export const AnnotationAnchorSchema = z.object({
  cfi: EpubCfiSchema,
  chapterId: z.string().min(1),
  pageNumber: z.number().int().positive(),
  textOffset: z.number().int().nonnegative().optional(),
  quote: z.string().min(1).optional(),
});

export type AnnotationAnchor = z.infer<typeof AnnotationAnchorSchema>;
```

### Why Each Field Exists (Sprint 1 vs. Sprint 2)

| Field | Sprint 1 (Mocked **Reading Room**) | Sprint 2 (Real EPUB Engine) | Durability Rationale |
| :--- | :--- | :--- | :--- |
| `cfi` (required) | Deterministic mock `epubcfi(...)` string | Real CFI from `foliate-js` (`CFI.fromRange`, `relocate.cfi`) or `epub.js` (`selected`, `currentLocation().start.cfi`) | Canonical EPUB 1.1 locator; survives font size, theme, and viewport reflows ([EPUB CFI 1.1](https://idpf.org/epub/linking/cfi/epub-cfi.html)). |
| `chapterId` (required) | Mock chapter identifier (e.g. `"ch-01"`) | Spine item `idref` / `href` (`epub.js` `book.spine.get(cfi)`) or section index/id (`foliate-js` `resolveCFI(cfi).index`) | Enables sidebar grouping and chapter filtering without loading or parsing every chapter XHTML file. |
| `pageNumber` (required) | Fixed integer page in mock **Reading Room** | Viewport-relative page (`epub.js` `location.start.displayed.page`) or location index (`foliate-js` `location.current`) captured on creation | Required for Sprint 1 UI labels and TDD sorting/assertions; treated in Sprint 2 as a display hint while `cfi` remains canonical. |
| `textOffset` (optional) | UTF-16 character offset within mock chapter/page text so mock renderer highlights **Passages** without parsing CFIs | Omitted (or optional fallback), because `cfi` already encodes exact text-node character offsets (`:0`, `:14`) | Keeping it optional avoids forcing Sprint 2 adapters to compute synthetic chapter-wide offsets. |
| `quote` (optional) | Selected **Passage** text on **Highlights** (omitted on **Bookmarks**) | Exact text from `range.toString()` captured at selection time | Allows **Library** / **Reading Room** **Annotation** cards and **Notes** to render without async chapter reads, and remains omitted for **Bookmarks**. |

### Why One `cfi` Field Beats `startCfi` / `endCfi`

Splitting a **Highlight** into `startCfi` and `endCfi` breaks compatibility with the primary JavaScript EPUB APIs and duplicates the shared parent path:

- **EPUB CFI 1.1 spec:** Ranges are natively encoded as a single `epubcfi(P,S,E)` string (Section 3.4, [EPUB CFI 1.1](https://idpf.org/epub/linking/cfi/epub-cfi.html)).
- **`foliate-js`:** `CFI.fromRange(range)` emits one range CFI string; `view.resolveCFI(cfi)` and `view.addAnnotation({ value: cfi })` accept one CFI string (`epubcfi.js`, `view.js` in [johnfactotum/foliate-js](https://github.com/johnfactotum/foliate-js)).
- **`epub.js`:** `rendition.on("selected", (cfiRange) => ...)` emits one range CFI string; `rendition.annotations.add("highlight", cfiRange, ...)` and `book.getRange(cfiRange)` accept one CFI string; `EpubCFI.isCfiString()` and `EpubCFI.compare()` operate on single CFI strings (`src/epubcfi.js`, `src/annotations.js` in [futurepress/epub.js](https://github.com/futurepress/epub.js)).

---

## 2. How `Highlight` Ranges and `Bookmark` Point Locations Differ Under EPUB CFI

### Structural Syntax Differences (W3C / IDPF EPUB CFI 1.1)

1. **Point CFI for a `Bookmark`: `epubcfi(/6/4!/4/10/1:0)`**
   - A single path from the package document (`package.opf`) root through `<spine>` (`/6`, 3rd child element = `3 * 2`), the 2nd `<itemref>` (`/4`), step indirection `!` into the XHTML Content Document, `<body>` (`/4`), the 5th element (`/10`), the 1st text-node chunk (`/1`, odd step), and UTF-16 character offset `:0` ([EPUB CFI 1.1, Section 3.1](https://idpf.org/epub/linking/cfi/epub-cfi.html)).
   - Per Section 3.1 and Section 3.4, a single-path CFI always denotes a discrete point, never an element-wide span.

2. **Simple Range CFI for a `Highlight` and its `Passage`: `epubcfi(/6/4!/4/10,/1:0,/1:14)`**
   - Per Section 3.4 (*Simple Ranges*), a range CFI has three parts: `epubcfi(P,S,E)`, where `P` (`/6/4!/4/10`) is the deepest shared ancestor path, `S` (`/1:0`) is the relative start subpath, and `E` (`/1:14`) is the relative end subpath ([EPUB CFI 1.1, Section 3.4](https://idpf.org/epub/linking/cfi/epub-cfi.html)).
   - There is no shorthand to turn a single-path CFI into a range; explicit `,S,E` subpaths are mandatory.
   - Side-bias parameters (`;s=a` / `;s=b`) are disallowed on ranges; `S` implicitly attaches to content after the start point and `E` attaches to content before the end point ([EPUB CFI 1.1, Section 3.4](https://idpf.org/epub/linking/cfi/epub-cfi.html)).
   - **Point-context fallback:** When a range CFI is supplied where a single location is expected (such as navigating to a **Highlight** via `view.goTo(cfi)` or `rendition.display(cfi)`), the spec requires resolving the start location (`P + S`, i.e., `epubcfi(/6/4!/4/10/1:0)`) ([EPUB CFI 1.1, Section 3.4](https://idpf.org/epub/linking/cfi/epub-cfi.html)).
   - **Sorting:** Both point and range CFIs share one total order (`S` compared first, then `E`) via `compare(a, b)` ([EPUB CFI 1.1, Section 3.2](https://idpf.org/epub/linking/cfi/epub-cfi.html)).

### Engine Handling Comparison (`foliate-js` vs. `epub.js`)

| Operation | `foliate-js` ([johnfactotum/foliate-js](https://github.com/johnfactotum/foliate-js)) | `epub.js` ([futurepress/epub.js](https://github.com/futurepress/epub.js)) |
| :--- | :--- | :--- |
| Capture **Bookmark** point | `relocate` event emits `e.detail.cfi` (collapsed point CFI for viewport start) | `relocated` event / `rendition.currentLocation()` emits `location.start.cfi` |
| Capture **Highlight** range | `CFI.fromRange(selectionRange)` in `epubcfi.js` produces `epubcfi(P,S,E)` | `rendition.on("selected", (cfiRange) => ...)` or `new EpubCFI().generateCfiFromRange(range, base)` |
| Render **Highlight** | `view.addAnnotation({ value: cfi, color })` triggers `draw-annotation` and draws via `Overlayer.highlight` (`overlayer.js`); requires non-collapsed range | `rendition.annotations.add("highlight", cfiRange, data, cb, className, styles)` (`src/annotations.js`); requires non-collapsed range |
| Navigate to **Bookmark** or **Highlight** | `view.goTo(cfi)` accepts either point or range CFI (`resolveCFI(cfi)`) | `rendition.display(cfi)` accepts either point or range CFI; `new EpubCFI(cfi).collapse(true)` converts range to start point |
| Validate / Sort | `parse(cfi)` and `compare(a, b)` in `epubcfi.js` | `EpubCFI.isCfiString(cfi)` and `EpubCFI.compare(a, b)` in `src/epubcfi.js` |

### Minimal Seeded Mock Data for Sprint 1

Sprint 1 fixtures should differentiate **Bookmarks** (point CFI, no `quote`) from **Highlights** (range CFI, with `quote` and optional `textOffset`) using valid EPUB CFI 1.1 syntax so Sprint 1 TDD tests validate real CFI structure:

```ts
// Bookmark anchor (point CFI: single path, no comma-separated range)
export const mockBookmarkAnchor: AnnotationAnchor = {
  cfi: "epubcfi(/6/4!/4/10/1:0)",
  chapterId: "ch-01",
  pageNumber: 3,
  textOffset: 0,
};

// Highlight anchor (range CFI: shared parent + ,start,end subpaths)
export const mockHighlightAnchor: AnnotationAnchor = {
  cfi: "epubcfi(/6/4!/4/10,/1:0,/1:14)",
  chapterId: "ch-01",
  pageNumber: 3,
  textOffset: 0,
  quote: "Call me Ishmael",
};
```

Note on validation edge cases for Sprint 1 tests:
- `AnnotationAnchorSchema` intentionally checks the `epubcfi(...)` envelope rather than full ABNF parsing in `packages/shared`, keeping `packages/shared` zero-dependency on an EPUB parser.
- Sprint 1 unit tests should verify that **Highlight** fixtures satisfy `,` range syntax when asserting range vs. point semantics, while `AnnotationAnchor` itself accepts both forms seamlessly for `LibraryRepository`.

---

## Primary Sources

1. **EPUB Canonical Fragment Identifiers 1.1 (IDPF Recommended Specification, 5 January 2017; maintained under W3C EPUB specs):** `https://idpf.org/epub/linking/cfi/epub-cfi.html` (Sections 3.1 Path Resolution, 3.2 Sorting Rules, 3.4 Simple Ranges, 3.5 Intended Target Location Correction) and `https://w3c.github.io/epub-specs/`.
2. **`foliate-js` (`epubcfi.js`, `view.js`, `overlayer.js`, `README.md`):** `https://github.com/johnfactotum/foliate-js`
3. **`epub.js` (`src/epubcfi.js`, `src/annotations.js`, `src/rendition.js`):** `https://github.com/futurepress/epub.js`
