# Coding Standards

Enforced during cold `code-review` alongside `GLOSSARY.md` and `docs/adr/`. Mechanical formatting, imports, and TypeScript rules are enforced by `pnpm lint` and `pnpm typecheck` and are not repeated here.

## Domain & Boundaries

- **Canonical terminology:** Use terms from `GLOSSARY.md` (`Library`, `Collection`, `Reading Room`, `Annotation`, `Highlight`, `Note`, `Bookmark`, `Passage`, `Settings`, `Dictation`, `Read-Aloud`, `Overlay Pill`) across UI copy, types, and tests.
- **Single repository host:** `apps/desktop/src/main` owns the authoritative `LibraryRepository` instance and broadcasts `LIBRARY_CHANGED` to all open windows; renderer windows never hold divergent local library copies.
- **Preload Zod-free invariant:** `packages/shared/src/ipc-channels.ts` must never import `zod` so `apps/desktop/out/preload/index.cjs` requires only `"electron"`.

## Electron macOS Windowing & Layout

- **Traffic-light clearance:** Windows using `titleBarStyle: "hiddenInset"` must reserve `38px`–`40px` (`pt-10`) top clearance on scrollable content and sidebars so traffic lights never collide with interactive controls.
- **Drag vs click hit-testing:** Keep draggable `WindowTitlebar` regions (`[-webkit-app-region:drag]`) behind interactive button clusters (`[-webkit-app-region:no-drag]`), and never apply `[-webkit-app-region:no-drag]` across the full width of a window header.
- **Reading Room layout:** Keep `reader-canvas` non-scrollable (`overflow-hidden`) with viewport-adaptive pagination and relative (`rem` / `em` / `vw`) layout units; never center tall scrollable flex containers with `justify-center`.
