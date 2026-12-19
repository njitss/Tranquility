# Highlight Palette Storage, Rendering, and Cloud Sync/Backup Seams Research

**Ticket:** #217 — Research: Highlight color storage, rendering, and Cloud Sync/Backup seams for a user-managed palette  
**Parent map:** #215 — Wayfinder: Personalization — App and Reader themes, import/export, and custom Highlight palette  
**Baseline:** `origin/ready-for-release` @ `509fa902673d357f760566a8e88706550d6837d1` (`509fa90`)  
**Date:** 2026-12-19  
**Scope:** research only; no production code changed on this branch.

## Summary

At the baseline, Highlight colors are a **closed five-value enum** everywhere: shared Zod contracts and settings, SQLite row parsing/creation/update, RPC inputs, renderer metadata maps, Annotation Overview filters, synthetic-page styles, foliate overlay colors, and design tokens. A user-managed palette therefore cannot be added by changing only SQLite; the enum is a cross-layer contract assumption.

Key findings:

- **The only existing IDs are the five slugs** `botanical-sage`, `seafoam-teal`, `cerulean`, `iris-plum`, `coral-rose` (`packages/shared/src/library.ts:24-33`). Keeping those exact strings as the seeded palette entry IDs preserves every existing `highlights.color` row, `lastHighlightColor`, `data-highlight-color` test value, and sync projection without rewriting Highlights.
- **Settings rejection is destructive at file granularity.** `SettingsStore.loadFromDisk` catches any `ZodError`, renames the entire `settings.json` to `.corrupt.<timestamp>.json`, and resets all settings to defaults (`apps/desktop/src/main/core/settings-store.ts:30-53`). If `lastHighlightColor` later stores a palette ID that is removed from the enum/schema, all settings are quarantined. The palette deletion/sync-stale case must not be represented as a settings schema failure.
- **SQLite has no palette table, migrations, or sync storage port yet.** The baseline constructor unconditionally executes `CREATE TABLE IF NOT EXISTS` DDL and seeds once via `meta.seeded_v1` (`apps/desktop/src/main/core/sqlite-library-repository.ts:127-222`, `:246-259`, `:282-412`). Cloud Sync & Backup (#161) and its migration/sync foundation (#162/#163) are **planned, not implemented** at `509fa90`. Palette schema work must land after that foundation and as an append-only migration, never by editing the frozen baseline.
- **Rendering assumes a static ID → label/style map.** `HIGHLIGHT_COLOR_META` is a closed `Record<HighlightColor, ...>` used for the popover annotate button, palette swatches, synthetic-page marks, and Annotation Overview rows/filters (`apps/desktop/src/renderer/src/components/TextSelectionPopover.tsx:46-101`, `:197-201`, `:539`, `:581-585`, `:754-776`; `AnnotationOverviewPopover.tsx:321`, `:483-505`; `ReadingRoomView.tsx:1354-1377`, `:1411-1434`). An unknown color ID makes those lookups `undefined` and crashes rendering. `foliate-helpers.ts:67-77` has a separate five-entry hex map with a sage fallback, and `FoliateReaderCanvas` redraw reconciliation compares only the color **ID**, so recoloring a palette entry will not redraw existing foliate highlights unless the renderer also observes palette content/version (`FoliateReaderCanvas.tsx:1063-1080`).
- **Palette data is a new syncable Library entity**, not a setting: the charting decisions require rename/recolor/add/remove, in-use reassignment, and correct colors across devices after Cloud sync (`#215`, `#217` body). The next snapshot and Library Backup format after v4 is **`formatVersion: 5`** with an explicit `highlightPalette` array, both contracts bumped together, new clients reading v1–v4 and writing/exporting v5 only.
- **Legacy snapshots and backups need explicit migration semantics.** v1–v4 records have no palette array; treating absence as “empty palette” during restore would tombstone every default and orphan all restored Highlights. Recommendation: on v1–v4 **restore**, synthesize active legacy default entries; on v1–v4 **merge**, treat the missing array as no palette records (local migration already seeded defaults). Fixed seed timestamps/device ID prevent a later fresh install from resurrecting a deleted default via LWW.
- **Orphan palette references are unavoidable under record-level LWW** when a delete-in-use/reassignment races with an offline Highlight edit. Recommendation: tolerate them in shared schemas and backup validation, keep the Highlight visible with a legible fallback style and accessible label, never synthesize a palette resurrection/cascade, and avoid throwing in repository reads or render lookups.

---

## 1. Current contracts and storage (baseline `509fa90`)

### 1.1 Shared contracts, seed, settings, RPC/IPC

| Surface | Baseline assumption | Primary source |
| :--- | :--- | :--- |
| Color enum | `HighlightColorSchema = z.enum([...5])`; `HIGHLIGHT_COLORS = options`; `DEFAULT_HIGHLIGHT_COLOR = "botanical-sage"` | `packages/shared/src/library.ts:24-33` |
| Highlight model | `HighlightSchema.color: HighlightColorSchema`; `Highlight` has no palette metadata | `packages/shared/src/library.ts:35-44` |
| Inputs | `CreateHighlightInputSchema.color` and `UpdateHighlightInputSchema.color` both use the enum | `packages/shared/src/library.ts:339-350` |
| Repository port | `LibraryRepository` has no palette CRUD; methods go from `listAnnotations`/`createHighlight`/`updateHighlight`/`deleteHighlight` directly | `packages/shared/src/library.ts:463-490` |
| RPC schema | `LibraryRpcRequestSchema` validates colors through the closed input schemas; no palette methods | `packages/shared/src/library.ts:494-553` |
| Change events | `LibraryChangeEvent.kind = "library" \| "formatting" \| "annotations"`; no palette event | `packages/shared/src/library.ts:556-559` |
| Seed data | `SEED_HIGHLIGHTS = []` production seed; starter book copy says “five calm colors” | `packages/shared/src/library-seed.ts:59`, `:88-92` |
| Last color setting | `general.lastHighlightColor: HighlightColorSchema.default(DEFAULT_HIGHLIGHT_COLOR)` | `packages/shared/src/settings.ts:2`, `:23-32` |
| Settings schemas | `AppSettingsSchema` / `PartialAppSettingsSchema` share `GeneralSettingsSchema`, so both reject any non-enum color ID | `packages/shared/src/settings.ts:60-76` |
| Settings IPC | `SETTINGS_GET/UPDATE/CHANGED`; main parses `PartialAppSettingsSchema` before `controller.updateSettings` | `packages/shared/src/ipc-channels.ts:2-4`; `apps/desktop/src/main/ipc-handlers.ts:57-60`; `apps/desktop/src/main/core/app-controller.ts` receives SettingsStore from `apps/desktop/src/main/index.ts:73-77` |
| Bridge/preload | Settings methods and generic `libraryCall`/`onLibraryChanged`; no palette-specific bridge method needed if palette uses `LIBRARY_CALL` | `packages/shared/src/ipc.ts:107-146`; `apps/desktop/src/preload/index.ts:34-64` |
| Renderer adapter | Forwards `listAnnotations`/`createHighlight`/`updateHighlight`/`deleteHighlight` to `LIBRARY_CALL` | `apps/desktop/src/renderer/src/lib/ipc-library-repository.ts:64-70` |
| Main dispatcher | Dispatch table emits `{ kind: "annotations", ... }` for Highlight mutations; no palette case | `apps/desktop/src/main/core/library-ipc.ts:60-76` |
| Shared tests | Test asserts exact five-element `HIGHLIGHT_COLORS` and options; settings tests assert `"not-a-color"` throws | `packages/shared/test/library.test.ts:34-41`; `packages/shared/test/contracts.test.ts:287-298` |

**In-memory repository:** `InMemoryLibraryRepository` seeds only books/collections/highlights/notes/bookmarks/formatting (`packages/shared/src/library.ts:606-624`). `createHighlight`/`updateHighlight` trust the parsed enum and store the color verbatim (`:802-830`). `deleteHighlight` removes the Highlight and its Notes; `removeBook` removes Highlights, Notes, and Bookmarks (`:832-835`, `:900-905`). There is no palette data, usage count, or reassignment behavior.

### 1.2 SQLite storage, seed, updates, cascade, and parse behavior

`SCHEMA_SQL` creates `meta`, `books`, `collections`, `book_collections`, `highlights`, `notes`, `bookmarks`, and `reader_formatting` (`apps/desktop/src/main/core/sqlite-library-repository.ts:127-222`):

- `highlights` columns: `id`, `book_id`, `anchor_json`, `color TEXT NOT NULL`, `created_at`, `updated_at`, `deleted_at`, `device_id` (`:176-185`). It already carries the sync-ready columns (`:176-185`; test asserts them at `apps/desktop/test/sqlite-library-repository.test.ts:33-64`).
- There is **no `highlight_palette` table**, no `color` foreign key, no schema version, no migration runner, and no sync storage port/entity registry at baseline (`:127-259`; `docs/research/sqlite-migration-backup.md` on `origin/research/sqlite-migration-backup`).
- Constructor path: `new Database` → WAL/foreign keys → `db.exec(SCHEMA_SQL)` → `ensureDeviceId()` → `seedIfNeeded()` (`:246-259`). Device ID is `meta.device_id`; seeding is guarded by `meta.seeded_v1` (`:270-294`, `:408`).
- Seed insertion for highlights writes `hl.color` directly as text with `this.deviceId` and a single seed `now` (`:353-367`). Production seed list is empty, but custom test seeds exercise insertion.
- `listAnnotations(bookId)` requires an active Book, selects non-deleted highlights ordered later by `createdAt`, and validates each row with `HighlightColorSchema.parse(row.color)` (`:866-919`, especially `:871-881`). **Any palette ID outside the five or unknown legacy string throws during read.**
- `createHighlight` validates via `CreateHighlightInputSchema`, generates `hl-${randomUUID()}`, stamps monotonic `nowIso()`/`deviceId`, and inserts (`:921-943`). `updateHighlight` validates the patch, reads an active row, computes `nextColor`, updates `color`/`anchor_json`/`updated_at`/`device_id`, and parses `HighlightColorSchema.parse(nextColor)` (`:945-972`). It does not verify that a color exists.
- `deleteHighlight` runs a transaction soft-deleting the Highlight and all active Notes for that highlight, stamping `deleted_at = updated_at = now` and `device_id` (`:974-1001`). `removeBook` tombstones the Book and its `book_collections`/`highlights`/`notes`/`bookmarks` rows in one transaction (`:749-790`).
- `nowIso()` is monotonic per repository instance from a hardcoded floor `2026-12-10T10:00:00.000Z`; it is not yet initialized from existing table maxima (`:244`, `:265-268`). #161 plans repository-owned clock initialization from max `updated_at` across registered syncable tables, including tombstones.

### 1.3 Persisted settings validation when a color ID disappears

This is the main settings failure mode at baseline:

1. `SettingsStore.loadFromDisk()` parses `settings.json` with `AppSettingsSchema.parse(parsed)`; on `SyntaxError` **or `ZodError`**, it renames the file to `settings.json.corrupt.<Date.now()>.json`, writes `DEFAULT_APP_SETTINGS`, and returns defaults (`apps/desktop/src/main/core/settings-store.ts:30-53`). This recovery is tested for corrupt JSON (`apps/desktop/test/settings-store.test.ts:82-92`) and invalid updates are rejected by Zod (`:75-80`).
2. `SettingsStore.update()` merges the patch and parses the whole merged object with `AppSettingsSchema.parse` before writing atomically (`:67-97`). Settings updates over IPC are first parsed with `PartialAppSettingsSchema` in main (`apps/desktop/src/main/ipc-handlers.ts:57-60`).
3. At baseline the only rendered values are the five enum strings, and `ReadingRoomView` guards hydration with `HIGHLIGHT_COLORS.includes(lastColor)` (`apps/desktop/src/renderer/src/views/ReadingRoomView.tsx:611-616`). Once palette IDs are dynamic, a stored ID can become **syntactically valid but absent** after a delete/tombstone arrives via sync; a closed enum would make the whole settings file look corrupt and wipe unrelated settings (theme, dictation, TTS, MCP preferences). Recommendation in §3.3.

### 1.4 Rendering, tokens, exports, and tests

**Hardcoded color metadata and swatches:**

- `HIGHLIGHT_COLOR_META` maps each of the five IDs to `{ label, swatchColor, highlightBg, highlightBorder }` (`apps/desktop/src/renderer/src/components/TextSelectionPopover.tsx:46-101`). Swatch base colors come from `tokens.palette.*` (`:61-66`), and `withAlpha()` converts 6-digit hex to `rgba()` (`:53-59`). Opacity constants are per-color: background `0.24`/`0.26`/`0.30`, borders `0.55`/`0.65` (`:68-101`). This is the only color-alpha helper in app/shared/design-system code (grep found no contrast/luminance/hex parser utility).
- `TextSelectionPopover` resolves the active/latest color from `colorOrder` or `HIGHLIGHT_COLORS`, indexes `HIGHLIGHT_COLOR_META[displayedColor]`, and renders the annotate button `aria-label={`Annotate with ${displayedColorMeta.label} highlight`}` with a runtime swatch color (`:197-201`, `:539`, `:581-585`). The hover palette renders all other IDs as buttons labeled `${meta.label} highlight`, with tooltip label and arrow-key roving focus (`:754-810`). **An unknown ID yields `undefined` meta and throws at `:539`/`:200`/`:755`.**
- `AnnotationOverviewPopover` imports the static five-color list and meta; the filter state is `HighlightColor | null`; filtering compares `item.highlight.color !== selectedColor`; row dots/borders use `meta.swatchColor`; the filter bar maps `HIGHLIGHT_COLORS` to buttons with `aria-label={`${meta.label} color filter`}`, `aria-pressed`, and `title` (`apps/desktop/src/renderer/src/components/AnnotationOverviewPopover.tsx:23-29`, `:153`, `:222-227`, `:321-347`, `:483-505`). Its Copy All export is Markdown-like text with quotes/notes/bookmarks and **does not include color** (`:279-301`); no other export path references highlight colors (grep found no export implementation beyond Copy All at baseline).
- **`ReaderFormattingPopover` has no highlight swatches or color controls at baseline.** It only renders brightness, surface theme (paper/warm/obsidian), font, text size, margins, alignment, and switches (`apps/desktop/src/renderer/src/components/ReaderFormattingPopover.tsx`; test coverage at `apps/desktop/test/reader-formatting-popover.test.tsx:108-150`). Ticket #217’s mention of `ReaderFormattingPopover` swatches/filter reflects the planned target UI, not current code.

**Reading Room color state and rendering:**

- `ReadingRoomView` initializes `highlightColorOrder` from `[...HIGHLIGHT_COLORS]` and promotes the latest selected ID to front (`apps/desktop/src/renderer/src/views/ReadingRoomView.tsx:86-100`, `:425-428`). It hydrates `lastHighlightColor` from settings and reacts to `onSettingsChanged`, but ignores values not in `HIGHLIGHT_COLORS` (`:611-643`). `rememberLatestHighlightColor` updates local order and writes `lastHighlightColor` to settings (`:1196-1201`). Selecting a color updates an existing Highlight or creates one; saving a Note on an unhighlighted selection creates a Highlight using `highlightColorOrder[0] ?? DEFAULT_HIGHLIGHT_COLOR` (`:1204-1250`).
- Synthetic (non-EPUB) books render `<mark>`/highlighted `<p>` with inline style `backgroundColor: meta.highlightBg` and `borderBottom: 2px solid meta.highlightBorder`, plus `data-highlight-color={match.highlight.color}` (`:1354-1377`, `:1411-1434`). Unknown IDs crash this lookup.
- `foliate-helpers.ts` defines a **separate** five-entry `HIGHLIGHT_FILL_MAP` mapping IDs to full-alpha semantic hex tokens, with a silent sage fallback (`apps/desktop/src/renderer/src/views/reading-room/foliate-helpers.ts:67-77`). The test explicitly requires full-alpha hex so `overlayer.js` does not double-attenuate opacity and asserts unknown tokens fall back to sage (`apps/desktop/test/foliate-helpers.test.ts:103-110`). Note the fill tokens differ from the swatch palette values used by `HIGHLIGHT_COLOR_META` (e.g. sage fill `#597D58` vs sage-green swatch `#71866D`; iris fill `#8A66A8` vs muted-lavender swatch `#B5A6C9`).
- `FoliateReaderCanvas` sets `--overlayer-highlight-opacity` to `0.38` on the `<foliate-view>` (`apps/desktop/src/renderer/src/views/reading-room/FoliateReaderCanvas.tsx:654`), passes each Highlight's color ID to `view.addAnnotation({ value: cfi, color: hl.color, id: hl.id })` (`:833-849`), resolves CSS in the `draw-annotation` event through `getHighlightColorCss(detail.annotation.color ?? "botanical-sage")` (`:851-867`), and reconciles changes by comparing only CFI → color ID (`:1063-1080`). `overlayer.js` sets SVG group `fill = color`, opacity from `--overlayer-highlight-opacity` (default `.3`), `mix-blend-mode` default `normal` (`apps/desktop/src/renderer/src/vendor/foliate-js/overlayer.js:126-135`). **Recoloring a palette entry keeps the Highlight's color ID unchanged, so the existing reconcile condition (`syncedCfisRef.get(cfi) !== hl.color`) will not call `addAnnotation` again; foliate overlays will stay stale unless palette changes enter that comparison or trigger re-add.**
- Read-Aloud transient highlighting is separate: it uses the theme `primary` color and opacity `0.3`/`0.32` via the same overlayer, keyed by `TRANSIENT_READ_ALOUD_KEY` (`FoliateReaderCanvas.tsx:40-50`, `:445-472`); it is not user-palette-colored.

**Tokens and contrast/alpha utilities:**

- `semantic.light.tokens.json` and `semantic.dark.tokens.json` both define the five identical `highlight-*` colors (`#597D58`, `#4A9592`, `#4A86C4`, `#8A66A8`, `#D46A72`) at lines `73-77` in each file. They are generated into `packages/design-system/src/generated/tokens.ts:104-108`/`:167-171`, `src/styles/generated/themes.css:63-67`/`:129-133`/`:195-199`, and `tailwind-theme.css:57-61` by `packages/design-system/scripts/build-tokens.mjs` (ADR 0004 single-source token pipeline; `docs/adr/0004-token-and-component-driven-ui.md`).
- Palette swatch colors come from `packages/design-system/tokens/palette.tokens.json`: `sage-green #71866D`, `eucalyptus #7AA199`, `cerulean-blue #64B7C5`, `muted-lavender #B5A6C9`, `dusty-plum #6E5066`, `rose-pink #DB7E7E` (`:4-36`). No existing code computes relative luminance, WCAG contrast ratios, compositing over reader surfaces, or derived palette tints beyond `withAlpha()` in `TextSelectionPopover`.
- Reader surfaces for legibility checks are defined by `ReaderFormatting.surfaceTheme` (`paper`/`warm`/`obsidian`; `packages/shared/src/library.ts:74-75`, `:94-112`) and tokens: light paper `#FEFEFC` on-surface `#1D1D1F`, warm surface `#EFEAD6`, obsidian surface `#242524` (`packages/design-system/tokens/semantic.light.tokens.json:1-80`; `palette.tokens.json:43-51`).

**Tests pinned to fixed colors:** exact enum order (`packages/shared/test/library.test.ts:34-41`), settings validation (`contracts.test.ts:287-298`), color labels/order/last-color persistence (`apps/desktop/test/annotations-popovers.test.tsx:25-303`, `:660-669`), data-highlight attributes (`:34`, `:89`, `:152`; `reader-window-app.test.tsx:132`), foliate hex map/fallback (`foliate-helpers.test.ts:103-110`), and repository color update `"cerulean"` (`sqlite-library-repository.test.ts:125`). Shared fixtures also seed highlights with fixed colors (`packages/shared/test/fixtures.ts`; referenced by `annotations-live-pages.test.tsx` and `reading-room-live-annotations.test.tsx`).

---

## 2. Planned Cloud Sync & Backup constraints (v1 → v5)

**Implementation status at baseline:** none of the Cloud Sync & Backup foundation, migrations, entity registry, snapshot/merge, or backup archive exists on `509fa90` (confirmed by repository layout and `docs/research/reading-companion-seams.md` §5 on `origin/research/reading-companion-seams`). Everything below is the planned contract from issues #161, #193, #202, #214 and milestone §3/§7.

### 2.1 Registry, projections, clock, and seed/local rules (#161)

- Explicit sync entity allowlist/registry, never generic table enumeration: baseline v1 entities are `books` (only real imported books with `epub_sha256 != null`), `collections`, `book_collections`, `highlights`, `notes`, `bookmarks` ([#161](https://github.com/njitss/Tranquility/issues/161) § “Sync entity registration, storage boundary, and clock”). Device-local/excluded: synthetic starter books (`epub_sha256 == null`), global `reader_formatting`, settings, Custom Voices, models, MCP token, local backups.
- Every new sync-ready table must include `id`, `created_at`, `updated_at`, `deleted_at`, `device_id`; `books.added_at` is its creation timestamp (#161). New entities register explicitly and are added by append-only migrations after frozen baseline v1 (#161; [#185](https://github.com/njitss/Tranquility/issues/185) § “Storage migration, Cloud Sync, and Library Backup format evolution”; #193/#202/#214).
- Raw snapshot/merge data (tombstones, `updated_at`, `device_id`) stays behind a dedicated main-process sync storage port; renderer-facing `LibraryRepository`/RPC/bridge must not expose raw sync metadata. Repository owns `device_id` and monotonic `nowIso`; open initializes watermark from max `updated_at` across registered tables including tombstones; merge write-back preserves winning remote `updated_at`/`device_id` exactly and advances local clock; after merge commits broadcast `LIBRARY_CHANGED` (#161).
- Whole-record LWW per record `id` by chronological `updatedAt`; equal timestamps between two live records or two tombstones break by lexicographically larger `deviceId`; tombstone only beats live if strictly newer, so equal-time live wins. Records are stored independently; merge never synthesizes cascading tombstones; missing/deleted parent references stay stored and hidden in clean reads/UI until parent active (#161 § “Sync snapshot contract and pure merge”).
- Remote snapshots are per-device `<writerDeviceId>.json` under `Tranquility/devices/`; missing/evicted/unreadable files never imply deletion. Valid JSON with integer `formatVersion > supported` globally pauses sync without writes/merges/deletes; malformed or non-integer versions are corrupt/ignored (#161). **Cross-version checks must compare against the current supported maximum, not a hardcoded `> 1`**, as each format ticket extends supported versions (#193/#202/#214).

### 2.2 Snapshot/backup format evolution

| Format | Milestone / ticket | Added entity arrays / shape change | Read/write rule |
| :--- | :--- | :--- | :--- |
| `formatVersion: 1` | Cloud Sync & Backup #161 | `records`: `books`, `collections`, `bookCollections`, `highlights` (`id, bookId, color, anchor, createdAt, updatedAt, deletedAt, deviceId`), `notes`, `bookmarks` | v1 clients read/write v1 |
| `formatVersion: 2` | Read-Aloud Maturity #185 / [#193](https://github.com/njitss/Tranquility/issues/193) | `narrationSettings`, `pronunciationEntries`, `spokenPlaces` | New apps read/merge/import v1–v2; write/export v2 only; older v1 apps pause/refuse v2 |
| `formatVersion: 3` | Reading Companion #200 / [#202](https://github.com/njitss/Tranquility/issues/202) | `annotationTags`, `standaloneNotes` | New apps read/merge/import v1–v3; write/export v3 only; older v1/v2 pause/refuse v3 |
| `formatVersion: 4` | Nested Collections #209 / [#214](https://github.com/njitss/Tranquility/issues/214) | `collections` gains required nullable `parentId`; raw stored value kept through merge/restore (orphans/cycles not rewritten) | New apps read/merge/import v1–v4; missing `parentId` = null for v1–v3; write/export v4 only; older v1–v3 pause/refuse v4 |
| **`formatVersion: 5`** (recommended) | Personalization #215 / #217 | **`highlightPalette`** array of palette-entry records (plus existing arrays/shapes unchanged) | New apps read/merge/import v1–v5 (legacy palette semantics below); write/export v5 only; older v1–v4 clients see `5 > supported` and pause/refuse |

- Snapshot and Library Backup versions bump **together**; backup `records.json` reuses snapshot record projections including tombstones; both use explicit camelCase arrays, strict schemas, validation/caps, deterministic own-device serialization, and fixed archive entry/checksum rules (#161; #193; #202; #214).
- Backup archive scope: syncable records including tombstones + blobs referenced by active archived books; excluded local data as above (#161 § “Portable Library backup archive”). Palette entries have no blob and are not seed-book children, so all active/tombstone palette records belong in snapshots and backups.
- Restore algorithm (#161 § “Restore semantics and sync interaction”; reiterated per v2/v3/v4):
  - Archive active → active; archive tombstones → tombstones; local syncable records **absent** from archive → fresh tombstones so devices converge.
  - Every resulting syncable row gets fresh monotonic `updatedAt` from repository clock above watermark and **current local `deviceId`**; tombstones get `deletedAt = updatedAt`; active rows `deletedAt = null`; preserve archive `createdAt`/content fields.
  - Preserve local `meta.device_id`, synthetic seed rows, and `reader_formatting`; validation failure leaves Library/blobs/sync unchanged; close Reading Rooms; suspend/auto-resume sync per Pause/Disconnected intent; never roll back successful restore on later sync failure.
  - Restore validation rejects newer-format archives (`formatVersion > supported`) with update-needed copy; malformed/corrupt archives are rejected before mutation (#161).

### 2.3 What this means for a palette entity

The palette is not a seed book, setting, or derived model: it is a small global syncable Library entity. Its deletion/reassignment semantics must be visible on other devices, so the five defaults must be **records** (not synthesized only in renderer) with stable deterministic IDs, and tombstones must sync/back up. That makes legacy-version behavior and seed metadata important (§3.4–§3.5).

---

## 3. Recommended contracts, storage, rendering, and sync semantics

### 3.1 Shared contracts and domain shape

Proposed module boundary: keep color-domain types/helpers in `packages/shared` (pure, no DOM), following existing `library.ts` Zod patterns.

1. **Replace the enum with an open palette ID schema.**
   - `HighlightColorIdSchema = z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9-]*$/)` (exact grammar to confirm in grilling; must accept `botanical-sage`, `seafoam-teal`, `cerulean`, `iris-plum`, `coral-rose`, and generated IDs such as `hlc-<uuid>`).
   - `HighlightSchema.color`, `CreateHighlightInputSchema.color`, `UpdateHighlightInputSchema.color` use this ID schema. This makes repository reads tolerant of a palette ID that is missing/tombstoned in the palette table and allows the renderer to apply fallback decoration instead of throwing (`packages/shared/src/library.ts:35-44`, `:339-350`; baseline parse points at `sqlite-library-repository.ts:879`, `:968`).
   - Keep `DEFAULT_HIGHLIGHT_COLOR = "botanical-sage"` (or rename `DEFAULT_HIGHLIGHT_COLOR_ID`) as the default highlight color ID; remove the exported fixed five-element `HIGHLIGHT_COLORS` assumption from renderer logic. Provide `DEFAULT_HIGHLIGHT_PALETTE` seed data (IDs, names, colors, sort order) for migration/tests/in-memory seeding.

2. **Palette entry schemas.**
   - Clean renderer-facing model, e.g. `HighlightPaletteEntrySchema`:
     ```ts
     {
       id: HighlightColorIdSchema,
       name: z.string().trim().min(1).max(60),
       color: HexColorSchema,          // canonical "#rrggbb", no alpha/CSS/named colors
       sortOrder: z.number().int().min(0).max(10_000),
       createdAt: z.string().min(1),
       updatedAt: z.string().min(1),
     }
     ```
   - `HexColorSchema` parses/validates 6-digit hex and normalizes case (recommend canonical lowercase in storage/JSON). Reject alpha, `rgb()`, CSS variables, URLs, and 3-digit shorthand so stored/render/export values are unambiguous.
   - Name uniqueness: recommend requiring unique trimmed names among **active** palette entries, case-insensitively, at the repository/UI validation seam. Duplicate names make dynamic accessible labels (`"Annotate with <name> highlight"`, `"<name> color filter"`) ambiguous for screen-reader/keyboard users. This can be enforced in repository create/rename/restore? (See grilling: merge/restore of independently created duplicates may need tolerant rendering with disambiguated label rather than rejecting a valid sync record.) At minimum, disallow duplicates created locally and define a deterministic accessible fallback if duplicates arrive via sync.
   - `DeleteHighlightPaletteInputSchema = { id, reassignTo?: HighlightColorIdSchema }`; `CreateHighlightPaletteInputSchema = { name, color, sortOrder? }`; `UpdateHighlightPaletteInputSchema = { name?, color? }`. Decide whether `sortOrder` is client-supplied or assigned `max(active sortOrder)+1` by repository.
   - Keep `sortOrder` per record so ordering converges under independent-record LWW: seeded defaults use `0..4` in the legacy order (`botanical-sage`, `seafoam-teal`, `cerulean`, `iris-plum`, `coral-rose`); new entries append at `max(all or active sortOrder)+1`; clean reads sort by `(sortOrder ASC, id ASC)` consistently. Note: whole-record LWW cannot make arbitrary drag-reorder atomic across devices; reorder is not in the locked palette scope (`#215`), so keep it out or accept per-record LWW effects if later added.

3. **Repository/RPC methods (renderer-facing clean API).**
   - Add to `LibraryRepository` (`packages/shared/src/library.ts:463-490`) and `LibraryRpcRequestSchema` (`:494-553`), dispatched in `apps/desktop/src/main/core/library-ipc.ts`:
     - `listHighlightPalette(): Promise<HighlightPaletteEntry[]>` — active entries only, sorted `(sortOrder, id)`.
     - `createHighlightPaletteEntry(input): Promise<HighlightPaletteEntry>`.
     - `updateHighlightPaletteEntry(id, patch): Promise<HighlightPaletteEntry>` (rename/recolor).
     - `deleteHighlightPaletteEntry(id, options?: { reassignTo?: string }): Promise<void>` or a discriminated result/typed error carrying in-use count; UI needs to know whether deletion needs reassignment and which highlights are affected. Alternatively `getHighlightPaletteUsage(id): Promise<number>` / include a clean usage count only on palette list or a manager query. Do not expose raw `deleted_at`/`device_id`.
   - Since palette spans clean Library data and change notifications, add a `"palette"` kind to `LibraryChangeEventSchema.kind` (additive; `packages/shared/src/library.ts:556-559`) or emit `{ kind: "annotations" }`; recommend explicit `"palette"` for palette manager/Reading Room refresh, and ensure open Reading Rooms refetch both palette and annotations when palette changes (assigned highlights change color IDs). Palette mutations must feed the same dirty path that schedules Cloud Sync debounce (`LIBRARY_CHANGED` broadcast from main).
   - `InMemoryLibraryRepository` gets seeded default palette entries, CRUD, same validation/transaction semantics, and `LibrarySeedData.paletteEntries?` for test fixtures (`packages/shared/src/library.ts:585-623`). Existing test fixtures with highlights and no palette should either inherit defaults (legacy IDs resolve) or accept injected entries.

4. **Settings `lastHighlightColor`.**
   - Change `GeneralSettingsSchema.lastHighlightColor` from the closed enum to `HighlightColorIdSchema.default(DEFAULT_HIGHLIGHT_COLOR)` (`packages/shared/src/settings.ts:23-32`), so legacy five IDs remain valid and future custom IDs/stale removed IDs are syntactically valid settings values. Settings remains local-only, excluded from snapshots/backups (#161).
   - Runtime resolution: a Reading Room resolves `lastHighlightColor` against the active palette; if absent/stale, choose the first active palette entry by `(sortOrder, id)` (or `DEFAULT_HIGHLIGHT_COLOR` if active), and update settings best-effort (or leave stale and resolve consistently). On delete-in-use reassignment, if `lastHighlightColor === deletedId`, set it to `reassignTo` best-effort. Never put palette existence validation inside the settings Zod schema: the settings store has no DB dependency and a stale-but-valid ID must not quarantine the whole settings file (`settings-store.ts:30-53`). Optionally make load tolerantly fall back on malformed `lastHighlightColor` only if desired; the critical case is removed-valid-ID, which the open ID schema solves.
   - `ReadingRoomView` should stop checking `HIGHLIGHT_COLORS.includes` and instead resolve against loaded palette entries; prune removed IDs from `highlightColorOrder`, add new entries deterministically, and preserve recency of valid IDs (`ReadingRoomView.tsx:425-428`, `:611-643`, `:1196-1201`).

### 3.2 SQLite storage, sync port, and migration/backfill

Recommended table (append-only migration, never editing frozen baseline `SCHEMA_SQL`):

```sql
CREATE TABLE IF NOT EXISTS highlight_palette (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_highlight_palette_active
  ON highlight_palette(deleted_at, sort_order, id);
```

- No SQLite foreign key from `highlights.color` to `highlight_palette.id`. Existing tables have no FK clauses (`sqlite-library-repository.ts:176-207`); adding one would require table rebuilds and conflicts with orphan-tolerant sync merge semantics (#161). Referential cleanup is transaction logic + renderer fallback, not DB constraint.
- **Deterministic seed records** (recommended):
  - IDs exactly the five legacy slugs, preserving all existing `highlights.color` values and settings defaults with zero Highlight row rewrites.
  - `sort_order` `0..4` matching the legacy `HIGHLIGHT_COLORS` order; names/colors matching UI labels and chosen palette hexes (see grilling on exact default hex values/swatch vs fill tokens).
  - Fixed seed metadata: `created_at = updated_at = <deterministic constant much earlier than any real edit, e.g. 2000-01-01T00:00:00.000Z>`, `device_id = <deterministic sentinel, e.g. 00000000-0000-0000-0000-000000000000>` (confirm remote schema accepts a non-random/sentinel `deviceId`; alternatively a fixed documented seed UUID). Do **not** seed with local `nowIso()` and local `device_id`: if each fresh install seeds defaults with its install time, a device installed after another device deleted default `X` would have a live `X` with a newer `updatedAt` than the tombstone, resurrecting the deleted default under LWW. A fixed old timestamp makes deterministic fresh-install records lose to every real edit/delete, and identical seed records across devices are stable under tie-breaking.
- **Migration and backfill after the Cloud foundation:**
  - Migration creates table + index and inserts the five default rows with `INSERT OR IGNORE`/fixed metadata (fixed seed `device_id`, no dependency on `meta.device_id`). The one-time migration both handles fresh DBs and backfills existing libraries after the verified pre-migration backup (#161). Because migration runs once and stamps `user_version` in the same transaction, later deletion of defaults cannot be undone by re-seeding; no separate `seeded_palette_v1` marker is required (if implementation prefers post-migration seeding, it needs an equivalent once-only marker).
  - Existing `highlights` rows keep their existing colors (`botanical-sage`, etc.), which now resolve against the default IDs; do not rewrite `updated_at`/`device_id` of existing Highlights during migration. If a legacy DB contains a color string outside the five (should not happen under baseline validation, unless manually corrupted), keep it stored and render fallback rather than failing migration.
  - Migration number is the next contiguous migration after whatever Cloud/Read-Aloud/Companion/Nested Collections migrations have landed at implementation time (likely schema version 5 if all prior tickets ship in the planned order, but #217 only requires “after Cloud foundation”; do not collide migration numbers). The migration framework must not alter frozen baseline migration `to: 1`.
  - Pre-migration backup policy applies automatically whenever an existing library has this pending migration (#161); fresh empty DBs need none.
- **SQLite repository operations (clean methods):**
  - Clean reads select `WHERE deleted_at IS NULL ORDER BY sort_order ASC, id ASC` and map camelCase; no `HighlightColorSchema` enum parse — validate ID format only.
  - `createHighlight` / `updateHighlight` must verify the target color ID exists as an **active** palette row before insert/update (transaction or synchronous check). This prevents locally creating orphan references; sync/restore raw writes bypass this check by design (#161). Decide expected error (e.g., `Highlight color not found` / typed validation error); updateHighlight color patch should reject missing/tombstoned target.
  - `createHighlightPaletteEntry`: validate name/color, assign ID `hlc-${randomUUID()}`, assign `sort_order` = max(all rows including tombstones)+1 (or active max+1; monotonic avoids resurrect collisions), stamp `created_at = updated_at = nowIso()`, `device_id = local`, `deleted_at = NULL`.
  - Rename/recolor: validate name/color; update `name`/`color`, `updated_at = nowIso()`, `device_id = local`; **do not touch Highlight rows** (they reference stable palette ID; recolor is resolved at render time). Broadcast palette + annotations refresh; force foliate redraw (see §3.3).
  - **Delete / reassignment transaction (§3.4):** one SQLite transaction; check active target; update all affected active Highlights' `color`, `updated_at`, `device_id`; tombstone palette row with `deleted_at = updated_at = now`, `device_id = local`, preserving last-known fields; same repository clock value may be used for all rows in the transaction.
  - Extend repository tests asserting sync columns for tables (`sqlite-library-repository.test.ts:33-64`) and frozen legacy schema migration fixtures.
- **Sync storage port projection:** register explicit entity `highlightPalette` (snapshot/backup array key; table `highlight_palette`). Port record projection:
  ```ts
  { id, name, color, sortOrder, createdAt, updatedAt, deletedAt, deviceId }
  ```
  Export includes active and tombstone rows (tombstones retain last-known name/color/sortOrder); validation includes deterministic ID/name/hex/sortOrder caps; no seed-book exclusion applies to palette entries (they are not children of a Book; the five defaults are syncable records). Do not expose `deletedAt`/`deviceId` via renderer APIs. Merge/restore writes raw rows with preserved/restamped metadata as applicable; watermark initialization includes `updated_at` from `highlight_palette` including tombstones.

### 3.3 Renderer resolution, styles, contrast, and accessibility

Replace static maps with a pure palette resolver:

- **Palette source:** Reading Room loads active palette via `repository.listHighlightPalette()` alongside `getBook`/`listAnnotations`/`getReaderFormatting` (`ReadingRoomView.tsx:453-501`) and listens to `LIBRARY_CHANGED` for palette changes; Annotation Overview and TextSelectionPopover receive entries/props (or a helper map) rather than importing `HIGHLIGHT_COLORS`/`HIGHLIGHT_COLOR_META` (`TextSelectionPopover.tsx:20-24`, `AnnotationOverviewPopover.tsx:20-29`). Default tests should seed default palette or inject fixtures.
- **One canonical stored color, derived styles:** define pure helpers, e.g. `resolveHighlightPaletteEntry(entries, colorId)` → `{ entry, label, swatchColor, highlightBg, highlightBorder, foliateColor, isFallback }`. Derive:
  - `highlightBg = withAlpha(entry.color, 0.25)` (or preserve per-default alpha if chosen),
  - `highlightBorder = withAlpha(entry.color, 0.65)`,
  - `foliateColor = entry.color` as full-alpha 6-digit hex (never rgba, preserving the overlayer opacity constraint tested at `foliate-helpers.test.ts:103-110`).
  - Move `withAlpha`/hex validation into a shared or renderer utility; avoid duplicating token maps. Replace `HIGHLIGHT_COLOR_META` usages at `TextSelectionPopover.tsx:68-101`, `:197-201`, `:539`, `:581-585`, `:753-776`; `AnnotationOverviewPopover.tsx:321`, `:483-505`; `ReadingRoomView.tsx:1354-1377`, `:1411-1434`; `foliate-helpers.ts:67-77`; `FoliateReaderCanvas.tsx:851-867`.
  - **Fallback for missing/tombstoned palette ID:** synthesize a neutral legible style (e.g., gray/neutral derived hex, not a silently wrong custom color; label `"Unknown highlight color"`/`"Unavailable color"` or deterministic `"Highlight"`), keep the Highlight/Note visible, never throw, and include `isFallback` so rows/filters can expose the status in accessible text if desired. `getHighlightColorCss` should accept a resolver function/map rather than hardcode sage fallback; tests should cover missing/tombstoned ID.
  - **Recolor redraw seam:** `FoliateReaderCanvas` currently tracks CFI→color ID only (`:1063-1080`). Include the resolved CSS color or palette revision in the comparison/signature (or delete/re-add annotations when palette changes), so recoloring a palette entry forces foliate overlays to redraw with the new color. Also ensure `create-overlay` redraw uses the current palette ref. Synthetic pages re-render from state naturally. Annotation Overview rows/filter and popover swatches re-render from new props/state; closed/open Reading Room windows refresh via `LIBRARY_CHANGED` (palette kind or refetch on annotations).
- **Dynamic accessible naming:**
  - Keep `aria-label="Annotate with ${entry.name} highlight"`, swatch `aria-label="${entry.name} highlight"` with tooltip `entry.name`, filter `aria-label="${entry.name} color filter"` + `title={entry.name}` + `aria-pressed`; palette group stays `aria-label="Highlight colors"`. These strings already work with arbitrary names, but names must be non-empty/trimmed/max-length and preferably unique among active entries to keep accessible names unambiguous (`TextSelectionPopover.tsx:539`, `:765-780`; `AnnotationOverviewPopover.tsx:488-505`; `annotations-popovers.test.tsx:10-16`).
  - Do not rely on color alone: keep swatch tooltip/accessible label, selected check/ring/`aria-pressed` (`AnnotationOverviewPopover.tsx:495-503`), row `Highlight` badge; orphan fallback must carry an accessible label, not just a gray dot. Dynamic palette size needs wrapping/scrollable filter bar and palette (`gap-gutter-md`, flex-wrap/overflow) rather than fixed assumptions of five; this is a UI/Stitch decision (#222).
  - If duplicate names arrive via sync, disambiguate deterministically in accessible labels (e.g., append color/ID suffix) or keep uniqueness validation only atomic for local mutations; don't break rendering.
- **Contrast/legibility computation to add:**
  - Add a pure sRGB hex parser + relative luminance/WCAG contrast ratio utility (e.g., `relativeLuminance`, `contrastRatio(colorA, colorB)`, `compositeOver(fg, bg, alpha)`) for palette editor warnings and tests. Existing code has none; `withAlpha` is only local conversion (`TextSelectionPopover.tsx:53-59`). Use it against paper `#FEFEFC`, warm `#EFEAD6`, obsidian `#242524` and later custom reader surfaces (#216) to warn (not block, per locked decisions) when a palette color's composited highlight tint reduces text/background contrast or becomes invisible. Keep warning thresholds/UI in #219/#221/#222 grilling; provide the utility/test seam here.
  - `highlight-*` semantic tokens become redundant if palette hexes live in records; note ADR 0004 single-source token rule (`docs/adr/0004-token-and-component-driven-ui.md`). Either derive default seed hexes from the existing fill tokens (so foliate appearance is unchanged) or explicitly document the palette color values and clean up/retain `highlight-*` tokens. Do not regenerate token files per user palette; palette is runtime data, like other Library content.

### 3.4 Deletion, reassignment, orphan references, and LWW races

**Local delete/reassign transaction semantics (recommended):**

1. Begin SQLite transaction. Require active palette row `id`; reject if absent/tombstoned.
2. Count references: `SELECT COUNT(*) FROM highlights WHERE color = ? AND deleted_at IS NULL`. Recommend counting **all active Highlight rows** for referential integrity, including rows on tombstoned books/orphans (normally zero due cascades); UI may display a visible-count variant if desired — decide in grilling.
3. If count > 0:
   - Require `reassignTo` present, active (`deleted_at IS NULL`), and `reassignTo !== id`; otherwise abort with a structured in-use error/count and no writes (UI opens reassignment prompt).
   - `UPDATE highlights SET color = ?, updated_at = ?, device_id = ? WHERE color = ? AND deleted_at IS NULL` using one fresh monotonic `nowIso()` timestamp and local `deviceId` for all affected Highlights. **Bumping Highlight `updated_at`/`device_id` is mandatory** so reassignment propagates and wins over observed remote state under LWW.
4. Tombstone source palette row: `UPDATE highlight_palette SET deleted_at = now, updated_at = now, device_id = local WHERE id = ? AND deleted_at IS NULL`; retain `name`, `color`, `sort_order` last-known fields for tombstone content.
5. Commit; broadcast `LIBRARY_CHANGED` palette/annotations so open windows refresh and Cloud Sync debounces; update local `lastHighlightColor` setting if it referenced `id` (best-effort, target = `reassignTo`, else first active palette entry).
6. If count === 0: no Highlight update, just tombstone (unused deletes immediately). **Prevent deleting the last active palette entry** (require at least one active color so new Highlights always have a color; return validation error or disable delete in UI; decide exact copy in #222). Consider collision/rename validation for names; allow deleted names to be reused.

**Why reassignment cannot be atomic across devices:** each `highlight_palette` row and each `highlights` row merges independently by whole-record LWW (#161). Example race:

- Device A deletes palette entry X in use, reassigning Highlight H1→Y and tombstoning X at `T1`.
- Device B offline changes H1's color/edits H1 (still referencing X) at `T2 > T1`; after sync H1 from B wins with `color = X`, while palette tombstone X (if no newer live X edit) wins → active H1 references tombstoned X.
- Or Device A's sync snapshot is written between operations; transaction prevents local partial state, but remote merge can still interleave across devices. Equal-time live-vs-tombstone rule also means a live palette recolor/rename with timestamp equal to a tombstone wins (delete only wins if strictly newer); local monotonic timestamps make sequential local ops ordered, remote clock skew can still produce ties.

**Recommended orphan policy:**

- Keep storing/syncing Highlights and palette rows independently; never synthesize cascade tombstones or rewrite remote records during merge (#161).
- Clean reads return Highlight color IDs even if palette missing/tombstoned; renderers resolve via fallback style/accessible "unavailable color" label. Annotation count/visibility unchanged (do not hide the Highlight/Note; palette is metadata, not a parent anchor like a Book/Collection).
- `AnnotationOverviewPopover` filter list shows active palette entries; orphan "unknown" filter not required (or optional "Unavailable" chip); rows still render with fallback. Color picker/swatch palette shows active entries only; a selection on an orphan Highlight can still be recolored to any active color via `updateHighlight` (which validates target active).
- Palette manager may optionally surface orphan usage/repair (e.g., "N highlights use an unavailable color") as a future/UI grilling decision; not required for data correctness.
- Backup validation must tolerate Highlight records whose `color` is syntactically valid but absent/tombstoned in `highlightPalette`; otherwise an app could fail to restore its own previously synced/exported backup containing a race orphan. Restore preserves that orphan state and renderer falls back; user can recolor later.
- Merge never auto-resurrects tombstoned palette entries to satisfy references. If a newer live palette record later wins LWW for that ID, references resolve automatically; renderer refreshes on `LIBRARY_CHANGED`.
- Seed/layout notes: palette entries have no `epub_sha256` parent exclusion. However, Highlights on synthetic seed books (`epub_sha256 == null`) remain excluded from sync/backup by existing #161 child-of-Book rule; palette entries still sync because they are global Library data usable by real books.

### 3.5 Cloud snapshot/backup v5, legacy compatibility, and restore rules

**Format and record contract:**

- Snapshot top-level `formatVersion: 5`, `records.highlightPalette` array (required in v5 snapshots) with explicit records `{ id, name, color, sortOrder, createdAt, updatedAt, deletedAt, deviceId }`, caps (e.g. ≤ 64/128 entries per snapshot/backup, name ≤ 60 chars, ID format, hex format, integer sortOrder bounds; align with existing global record caps in #161). Existing arrays/shapes (`books`, `collections`, `bookCollections`, `highlights`, `notes`, `bookmarks`, v2/v3 arrays, collection `parentId`) stay unchanged.
- Library Backup manifest `formatVersion: 5`, `records.json` same `highlightPalette` array; fixed archive entry names/checksum rules unchanged (no palette blobs); deterministic export ordering (e.g. records sorted by `id`, or by `(sortOrder,id)` consistently; decide with existing serialization convention). Backup export includes active + tombstone palette records including last-known fields.
- New app reads/merges/imports v1–v4 and v5; writes/exports v5 only. Older max-v4 app sees `formatVersion: 5 > supported`, globally pauses sync without writes/merges/deletes and refuses v5 backups with existing newer-format copy (#161/#193/#202/#214). Verify implementation compares to current max supported version, not literal 1.

**Reading legacy v1–v4 data:**

- **Merge (sync):** treat a v1–v4 snapshot's missing `highlightPalette` as **no palette records** (do not synthesize live records with current timestamps). Local library already has migrated defaults; a legacy Highlight carrying a legacy color ID merges normally and either resolves against local active default or becomes an orphan/fallback if that default was deleted/tombstoned locally. Do not reject legacy snapshot for missing array.
- **Restore (backup):** v1–v4 archive lacks palette records and only knows the five legacy colors. Under generic absent-record replacement, all local palette rows (including defaults) would be tombstoned and legacy Highlights would orphan. **Special-case legacy restore:** synthesize the five legacy default palette entries as **active archive records** (fixed legacy IDs/names/colors/sortOrder) with restore-stamped fresh monotonic `updatedAt` and current local `deviceId` (tombstones/active rules: `deletedAt = null`), while local palette entries not among the five (custom entries) become fresh tombstones so other devices converge on their removal. This intentionally resurrects default colors with fresh timestamps so the restored legacy backup's Highlights resolve and the restore outranks prior cloud tombstones (#161 restore rule). Local `lastHighlightColor` pointing to a custom now-tombstoned ID should resolve to first active default and update best-effort.
- **v5 restore:** normal active/tombstone/absent rules apply to `highlightPalette` rows; missing array in a v5 file is invalid/malformed (not legacy), since v5 schema requires it. Preserve content fields (`name`, `color`, `sortOrder`) and archive `createdAt`; stamp fresh `updatedAt`/`deviceId`; active `deletedAt = null`; tombstoned `deletedAt = updatedAt`. Tolerate Highlight referencing absent/tombstoned palette entry (fallback). If archive palette array is empty/all tombstones, schema may accept (robustness) while UI enforces ≥1 active color; decide in grilling whether validation rejects zero active palette.
- **Restore ordering/transaction:** restore palette rows and Highlight rows in the same SQLite transaction; no FK ordering dependency. Local-only meta/device ID/seeds/`reader_formatting` preserved as in #161. Restore summary counts (`books`, `collections`, `annotations`) need not change; palette count is not in the confirmation summary unless #222 requests it (keep #161 copy contract stable).

**Fresh install vs existing library backfill:**

- Fresh empty DB: baseline migrations then palette migration creates table + five fixed-metadata active defaults before `ensureDeviceId`/`seedIfNeeded`; repository's normal seed logic unchanged. Palette rows have fixed seed `deviceId`, not local device ID; local device ID generated as usual for user edits.
- Existing library migration: verified pre-migration backup, then additive table + five defaults; existing Highlights untouched. If all prior format milestones have shipped, DB migration is next contiguous version after v4; never edit frozen baselines.
- Deleted defaults remain tombstoned locally and propagate to other devices; fresh installs seed fixed-timestamp live defaults that lose to those tombstones under LWW (strict-newer tombstone wins), preventing resurrection. Fresh installs whose fixed default record meets another device's live default with same fixed timestamp/content converge; edits/renames/recolors have newer timestamps and win.
- Backup recovery/rebuilt library: restore v5 preserves tombstones/active; restore v1–v4 restores legacy defaults active as above. If local DB is recreated but old cloud snapshots exist, first sync merge brings tombstones/custom entries and fixed default seeds lose to newer remote state.

### 3.6 Deterministic tests and fixture seams

- **Shared contract tests:** palette entry schema parses/rejects bad hex/name/sortOrder; `Highlight.color` accepts legacy slugs + new IDs and does not require palette membership; settings accepts stale syntactically valid palette ID and still rejects malformed IDs; `DEFAULT_HIGHLIGHT_PALETTE` exact IDs/order; RPC methods round-trip; LibraryChangeEvent palette kind.
- **In-memory repository tests:** default palette seeding, CRUD, rename/recolor, delete unused, delete-in-use rejects without `reassignTo`, reassignment updates affected Highlights with bumped timestamps, rejects invalid/self target, last-active-color guard, name uniqueness/trimming, unknown color target rejection on create/update. Prefer injectable clock/IDs for deterministic results.
- **SQLite/temp `userData` tests:** frozen v1–v4 schema fixture DBs → async migration creates table/backfills defaults/fixed seed metadata/user_version/pre-migration backup; idempotent fresh open; seeding once unaffected; Highlight CRUD with palette IDs and missing/tombstoned color read returns ID rather than throwing; delete/reassign atomic rollback on failure; columns include sync-ready set; watermark includes palette rows.
- **Pure merge/snapshot/backup tests (once #161/#163 foundation exists):** v5 snapshot/backup round-trip of palette active/tombstones; v1–v4 snapshots missing array treated as empty in merge; v1–v4 restore synthesizes defaults active + tombstones custom entries; tombstone vs fixed seed T0 convergence; remote tombstone deletes fresh default; recolor/rename LWW; equal-time live wins; no cascade rewrite; orphan Highlight color tolerated and stays stored; newer-format v5 pause/refusal; caps/malformed records isolated; restore fresh timestamps/current device ID/preserved content; metadata/seeds/formatting preserved.
- **Renderer/component tests:** dynamic palette props (rename/recolor/delete/add) update annotate button label/swatches/filter/rows; fallback style and accessible label for unknown/tombstoned color with no throw; color filter derives from active palette not constant five; accessible names with custom/multiline/duplicate names (prefer unique validation); dynamic palette recency and lastHighlightColor fallback; settings listener with stale ID; annotation overview Copy All unaffected (no color output).
- **Foliate tests:** `getHighlightColorCss` resolver with arbitrary palette hex/map and missing-ID fallback (no rgba double attenuation); `FoliateReaderCanvas` re-adds/redraws annotations when palette recolor changes resolved color for same ID; synthetic page mark styles resolve palette; transient Read-Aloud highlight remains independent.
- **Settings tests:** legacy five values still load; valid removed palette ID loads without quarantining unrelated settings; malformed `lastHighlightColor` behavior (if tolerance added); `updateSettings` rejects invalid syntax; best-effort last color update after reassign.
- **Color utility tests:** hex normalization, alpha conversion, relative luminance/contrast over paper/warm/obsidian surfaces, fallback style legibility.

---

## 4. Risks and questions for grilling (#220 palette data, #222 palette UI)

1. **Names and contracts:** canonical entity name (`highlightPalette` array/table `highlight_palette` vs `highlightColors`), record field `name` vs `label`, ID prefix (`hlc-<uuid>` vs UUID), max ID/name/entry caps, and whether `sortOrder` is required or ordering is derived. Confirm `Highlight Palette`/`Highlight Color` glossary terms and update `GLOSSARY.md:23-25` (currently “five highlight colors”).
2. **Seeded default metadata and Cloud validation:** approve fixed seed `device_id` sentinel + fixed old timestamp so fresh installs cannot resurrect deleted defaults via LWW; confirm #161 snapshot record schema accepts sentinel `deviceId` and deterministic fixed timestamps/watermark behavior. Decide whether default IDs are exact legacy slugs (recommended) and whether defaults are exported/backed up as normal syncable records.
3. **Default hex values/visual parity:** existing swatch UI uses lighter palette tokens while synthetic/foliate highlights use darker `highlight-*` fill tokens; single stored hex changes at least one surface slightly. Decide canonical default hexes (fill tokens vs swatch values), alpha/border constants, whether `highlight-*` semantic tokens remain or are removed per ADR 0004.
4. **`lastHighlightColor` resolution/ownership:** open ID schema + runtime fallback to first active palette is recommended; should delete-in-use/recolor update the local setting from main or renderer, and what happens if palette has zero active entries? Should settings load tolerate malformed color strings without quarantining the whole file?
5. **Reassignment semantics and races:** is “in use” all active Highlight rows or visible/active-book Highlights? Can users delete the last active color? Should delete-in-use return a structured in-use result or error? Confirm orphan policy: fallback rendering vs hiding Highlight/Note vs auto-repair; should palette manager expose unavailable-color usage; should backup validation reject or tolerate Highlight→missing palette references (recommend tolerate).
6. **Legacy restore behavior:** confirm restoring a v1–v4 backup should resurrect the five legacy defaults with fresh timestamps (so old Highlights resolve) and tombstone local custom palette entries; confirm v1–v4 sync snapshots merge as empty palette arrays (no synthetic live defaults with current timestamps). Define v5 missing/empty palette array validation behavior.
7. **Format evolution sequencing:** `formatVersion: 5` assumes Read-Aloud v2 (#193), Companion v3 (#202), and Nested Collections v4 (#214) ship/land in order before Personalization; if implementation ordering changes, the version bump/array set must be coordinated. Ensure newer-format detection uses max supported version and snapshot/backup versions bump together; older v1–v4 clients must pause/refuse v5 with no writes/merges/deletes.
8. **Rendering propagation:** decide `LIBRARY_CHANGED` palette event kind vs reuse annotations; ensure foliate redraws on same-ID palette recolor (current sync effect only compares IDs) and on palette arrival; ensure Reading Room windows loading before sync handle palette list changes/fallback. Should open palette manager/annotation filter update live from sync merges?
9. **Accessibility/naming and contrast:** accessible label format for custom names; duplicate-name policy (local validation vs remote duplicates), max name length/Unicode/control characters; fallback accessible label for unavailable colors; palette filter/bar layout with arbitrary count (wrap/scroll); contrast metric/threshold/surfaces for non-blocking warnings, including custom Reader themes (#216) and high/low-luminance colors; warn vs block (locked warn only).
10. **Exports/MCP:** baseline only has Annotation Overview Copy All text export (no color); if later Markdown/Companion export wants color names, define behavior for renamed/deleted/fallback palette labels. No palette RPC/MCP exposure exists today; no new sync/backup settings fields should be added (settings remain local-only, palette is Library data).

---

## Primary sources

### Code (pinned to `509fa902673d357f760566a8e88706550d6837d1`)

- `packages/shared/src/library.ts` — `HighlightColorSchema`/`HIGHLIGHT_COLORS`/`DEFAULT_HIGHLIGHT_COLOR` (`:24-33`), `HighlightSchema` (`:35-44`), inputs (`:339-350`), `LibraryRepository` (`:463-490`), `LibraryRpcRequestSchema` (`:494-553`), `LibraryChangeEventSchema` (`:556-559`), InMemory repository (`:585-905`).
- `packages/shared/src/settings.ts` — `GeneralSettingsSchema.lastHighlightColor` (`:2`, `:23-32`), settings schemas (`:60-76`).
- `packages/shared/src/library-seed.ts` — starter copy “five calm colors” (`:59`), empty production highlight seeds (`:88-92`).
- `packages/shared/src/ipc.ts:107-146`, `ipc-channels.ts:1-40`, `apps/desktop/src/preload/index.ts:34-64`, `apps/desktop/src/main/ipc-handlers.ts:57-60`, `apps/desktop/src/main/core/library-ipc.ts:60-76`, `apps/desktop/src/renderer/src/lib/ipc-library-repository.ts:64-70`.
- `apps/desktop/src/main/core/settings-store.ts:30-53`, `:67-97`; `apps/desktop/src/main/index.ts:73-77`.
- `apps/desktop/src/main/core/sqlite-library-repository.ts` — `SCHEMA_SQL` (`:127-222`), clock (`:244`, `:265-268`), constructor (`:246-259`), device ID/seed (`:270-412`), Highlight seed (`:353-367`), cascades (`:749-790`, `:974-1011`), `listAnnotations` (`:866-919`), `createHighlight` (`:921-943`), `updateHighlight` (`:945-972`).
- `apps/desktop/src/renderer/src/components/TextSelectionPopover.tsx` — `withAlpha`/meta map (`:46-101`), resolution/swatches (`:197-201`, `:539`, `:581-585`, `:753-810`).
- `apps/desktop/src/renderer/src/components/AnnotationOverviewPopover.tsx` — imports/state/filter/rows/filter chips/Copy All (`:20-29`, `:153`, `:222-227`, `:279-301`, `:321-347`, `:483-505`).
- `apps/desktop/src/renderer/src/views/ReadingRoomView.tsx` — order/promote/hydration/remember/select/Note-default/render (`:86-100`, `:425-428`, `:611-643`, `:1196-1250`, `:1354-1377`, `:1411-1434`).
- `apps/desktop/src/renderer/src/views/reading-room/foliate-helpers.ts:67-77`; `FoliateReaderCanvas.tsx:40-50`, `:654`, `:833-867`, `:1063-1080`; vendored `overlayer.js:126-135`.
- `apps/desktop/src/renderer/src/components/ReaderFormattingPopover.tsx` (no highlight controls); `packages/design-system/tokens/semantic.{light,dark}.tokens.json:73-77`; `packages/design-system/tokens/palette.tokens.json:4-51`; `packages/design-system/src/generated/tokens.ts:104-108`, `:167-171`; `packages/design-system/src/styles/generated/themes.css:63-67`, `:129-133`, `:195-199`; `tailwind-theme.css:57-61`; `packages/design-system/scripts/build-tokens.mjs`.
- Tests: `packages/shared/test/library.test.ts:34-41`, `packages/shared/test/contracts.test.ts:287-298`; `apps/desktop/test/annotations-popovers.test.tsx:25-303`, `:660-669`; `apps/desktop/test/foliate-helpers.test.ts:103-110`; `apps/desktop/test/sqlite-library-repository.test.ts:33-64`, `:125`; `apps/desktop/test/settings-store.test.ts:75-92`; `apps/desktop/test/reader-formatting-popover.test.tsx:108-150`.
- `GLOSSARY.md:23-25`; `docs/adr/0002-local-sqlite-blob-store-and-epub-engine.md`; `docs/adr/0004-token-and-component-driven-ui.md`.

### Planned specs / sibling research (not implemented at baseline)

- [Cloud Sync & Backup spec #161](https://github.com/njitss/Tranquility/issues/161) — §§ “Shared contracts, settings, and IPC”, “SQLite migration framework and pre-migration backups”, “Sync entity registration, storage boundary, and clock”, “Sync snapshot contract and pure merge”, “Portable Library backup archive”, “Backup export and archive validation”, “Restore semantics and sync interaction”, “Storage Settings UI and pending-item presentation”, “Testing Decisions”.
- [Read-Aloud Maturity spec #185](https://github.com/njitss/Tranquility/issues/185) § “Storage migration, Cloud Sync, and Library Backup format evolution”; [ticket #193](https://github.com/njitss/Tranquility/issues/193) format v2.
- [Reading Companion spec #200](https://github.com/njitss/Tranquility/issues/200); [ticket #202](https://github.com/njitss/Tranquility/issues/202) format v3.
- [Nested Collections spec #209](https://github.com/njitss/Tranquility/issues/209); [ticket #214](https://github.com/njitss/Tranquility/issues/214) format v4.
- [Personalization map #215](https://github.com/njitss/Tranquility/issues/215) and [this research ticket #217](https://github.com/njitss/Tranquility/issues/217); local planning seeds `Tranquility-planning/phase-0-milestones.md` §7 and `stitch-briefs.md` §7 (outside git).
- Sibling research on branch `origin/research/reading-companion-seams` (`docs/research/reading-companion-seams.md` §5) and `origin/research/sqlite-migration-backup` (`docs/research/sqlite-migration-backup.md`) — repository baseline facts and migration framework details.
