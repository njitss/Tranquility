# Coding Standards

Enforced during cold `code-review` alongside `GLOSSARY.md` and `docs/adr/`. Mechanical formatting, imports, and TypeScript rules are enforced by `pnpm lint` and `pnpm typecheck` and are not repeated here.

## Domain & Boundaries

- **Canonical terminology:** Use terms from `GLOSSARY.md` (`Library`, `Collection`, `Reading Room`, `Annotation`, `Highlight`, `Note`, `Bookmark`, `Passage`, `Settings`, `Dictation`, `Read-Aloud`, `Overlay Pill`) across UI copy, types, and tests.
- **Single repository host:** `apps/desktop/src/main` owns the authoritative `LibraryRepository` instance and broadcasts `LIBRARY_CHANGED` to all open windows; renderer windows never hold divergent local library copies.
- **Preload Zod-free invariant:** `packages/shared/src/ipc-channels.ts` must never import `zod` so `apps/desktop/out/preload/index.cjs` requires only `"electron"`. This is enforced by `tranquility/no-zod-in-ipc-preload` alongside the preload bridge.

## Lint & Code Cleanliness

- **Biome formats, Oxlint lints:** Biome owns formatting and import organization with its linter disabled. Oxlint runs built-in correctness, React hooks checks, and the repo-local `tranquility/*` plugin at `error` under `--max-warnings 0`; the lint gate also verifies the shrink-only baseline is fresh and no unbaselined findings slipped in.
- **Process boundaries:** Production source may import `electron` only in the desktop main entry/bootstrap/IPC registration/window modules and the preload bridge. Node built-in modules are forbidden in production renderer, preload, and shared package source. Keep these rules at error; the current repo has zero baseline.
- **Rule authoring:** Add custom rules only through the local `defineRule` contract factory under `scripts/oxlint/`, using `@oxlint/plugins`, no Effect dependency, and TypeScript (`.js`/`.jsx`/`.mjs`/`.cjs` rule modules are rejected). Rules carry a reason, rationale, scope, good example, at least three firing cases, three passing cases, and a caught bypass; the real-Oxlint fixture harness verifies diagnostics and every message includes a “Good example”. Update the generated `scripts/oxlint/RULES.md` catalogue in the same change.
- **Suppressions are typed:** Use `// oxlint-disable-next-line <plugin>/<rule> -- <reason>` only for reviewed exceptions. Bare or unexplained disables, unused disables, and production `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck` fail lint. `pnpm run lint:escapes` lists every suppression grouped by rule.
- **Debt moves one way:** Shrink-only per-file baselines exist only for large legacy sets; small violations are fixed in the introducing change. New files start at zero, `--update` lowers only, and `--check` rejects stale, raised, deleted-file, missing-rule, or non-baseline entries.
- **Do not weaken the gate:** Treat lint configuration, custom rules, suppression handling, and baseline files as protected invariants. Weakening a rule or adding an exception for a failure requires explicit user decision and cold-review scrutiny; fix the underlying code instead.

## Electron macOS Windowing & Layout

- **Traffic-light clearance:** Windows using `titleBarStyle: "hiddenInset"` must reserve `38px`–`40px` (`pt-10`) top clearance on scrollable content and sidebars so traffic lights never collide with interactive controls.
- **Drag vs click hit-testing:** Keep draggable `WindowTitlebar` regions (`[-webkit-app-region:drag]`) behind interactive button clusters (`[-webkit-app-region:no-drag]`), and never apply `[-webkit-app-region:no-drag]` across the full width of a window header.
- **Reading Room layout:** Keep `reader-canvas` non-scrollable (`overflow-hidden`) with viewport-adaptive pagination and relative (`rem` / `em` / `vw`) layout units; never center tall scrollable flex containers with `justify-center`.

## Design System & UI

The design tokens and reusable primitives in `@tranquility/design-system` (see ADR-0004) are the single source of visual truth for every Tranquility surface. Mechanical enforcement is provided by the standalone `check:ui-tokens` guardrail, which composes into `pnpm lint` and scans production renderer and design-system sources while excluding generated and vendor files.

- **Token-first styling:** Colors, typography, spacing, radii, shadows, motion, glass material, and geometry come from design-system tokens. Use design-system Tailwind utilities or CSS token variables, not raw visual values. Raw hex/rgba colors and arbitrary pixel utilities such as `text-[11px]` or `h-[38px]` are forbidden outside documented exceptions.
- **Responsive variables by default:** Layout, typography, spacing, radii, control geometry, icon sizing, and FAB geometry use responsive token variables and relative units (`rem`/`em`/`vw`/`clamp`) unless pixel units are technically required. New visual dimensions belong in `packages/design-system/tokens` and must regenerate CSS variables, Tailwind theme output, and TypeScript tokens.
- **Permitted raw-pixel exceptions:** Raw `px` is limited to macOS traffic-light/window clearance (including the documented 38px traffic-light zone), 1px hairlines/borders/outlines, physical shadow/blur/elevation effects where relative scaling is undesirable, canvas/SVG intrinsic viewBox units, and persisted Reader formatting fields (`fontSizePx`, `paragraphSpacingPx`, `columnGapPx`). Any additional raw-pixel exception requires a scoped `check:ui-tokens` allowlist entry with a reason.
- **Primitive boundary:** Reusable cross-screen visual primitives and variants belong in `@tranquility/design-system` (for example Button, IconButton, MenuItem, SectionHeader, field controls, Card, Modal, Popover, Slider, Switch, and segmented/tab controls). Screen-specific composed components stay in renderer views. Reuse existing primitives before adding variants, and add a variant only once a pattern is shared by at least two screens; no speculative wrappers.
- **No raw interactive controls in renderer views:** Use design-system Button/IconButton, Input/Select/Textarea, Slider, Switch, Checkbox, SegmentedControl, and related primitives instead of raw button/input/select/textarea elements. Native hidden file or color picker inputs must be wrapped through a design-system form primitive.
- **No dark-mode token swapping:** Use one semantic role token for a surface across light and dark modes instead of pairing `dark:` overrides. Semantic light/dark token keys must keep strict parity; add a new semantic color token only for a genuine role difference.
- **Dynamic-style exceptions:** Highlight palette colors, App/Reader Theme preview colors, popover/tooltip positioning, progress widths, and content-specific measures are data-driven. Prefer token-backed CSS variables even for dynamic values. Any guardrail allowance must be narrow, scoped to a file, include a reason, and be treated as a reviewed exception.
- **Design-system internals:** Shared internal values in utilities, keyframes, glass blur, shadows, control geometry, and derived theme colors use tokens. Only intrinsic component choreography literals, such as a specific popdown transform scale, may remain local inside design-system CSS with a documented allowlist reason.
- **Guarded invariants:** Weakening a guardrail rule, adding an allowlist entry, or adding a dynamic-style exception is a reviewed decision, not a routine fix. The token/UI allowlist is shrink-only: new files start at zero and updates may only lower or remove existing counts.
