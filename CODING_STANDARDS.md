# Coding Standards

Enforced during cold `code-review` alongside `GLOSSARY.md` and `docs/adr/`. Mechanical formatting, imports, and TypeScript rules are enforced by `pnpm lint` and `pnpm typecheck` and are not repeated here.

## Domain & Boundaries

- **Canonical terminology:** Use terms from `GLOSSARY.md` (`Library`, `Collection`, `Reading Room`, `Annotation`, `Highlight`, `Note`, `Bookmark`, `Passage`, `Settings`, `Dictation`, `Read-Aloud`, `Overlay Pill`) across UI copy, types, and tests.
- **Single repository host:** `apps/desktop/src/main` owns the authoritative `LibraryRepository` instance and broadcasts `LIBRARY_CHANGED` to all open windows; renderer windows never hold divergent local library copies.
- **Preload Zod-free invariant:** `packages/shared/src/ipc-channels.ts` must never import `zod` so `apps/desktop/out/preload/index.cjs` requires only `"electron"`.

## Testing

- **Behavior over implementation:** Test external behavior through public seams using semantic roles, ARIA state, visibility, interaction outcomes, persisted data, contracts, and observable state transitions. Prefer the highest sensible existing seam. Do not assert internal call choreography unless the call itself is the contract.
- **Forbidden low-signal patterns:** No utility-class assertions (e.g. Tailwind class lists) in application component tests; layout invariants belong in E2E geometry checks or computed behavior. No documentation-prose, README, workflow, or source-text regex tests: move binding documentation checks to a docs lint script and replace source-architecture guards with built-artifact, module-graph, or lint checks. No bare `.skip`/`.only`/`.todo`; only explicit env-gated manual suites may be skipped. No test-only production hooks or environment branches. Avoid weak truthiness assertions when a concrete value or state is meaningful.
- **Assertions and mocks:** Use shared typed factories for bridges, repositories, and fixtures instead of hand-written partial mocks, optional-chain guards, or casts; prefer public contract types. Restore mocks and DOM state through shared setup so tests never leak window/document/module state.
- **Determinism and isolation:** No fixed sleeps or unconfigured wall-clock reads in Vitest or Playwright tests; use deterministic polling, event gates, fake timers, or explicit timeout ceilings. Test-specific expectations align with the repository's Oxlint test-determinism rules without duplicating them here. Optimize heavy fixture work rather than raising default timeouts. Each test must pass in parallel and in isolation.
- **Structure and size:** Organize tests by domain/behavior with descriptive `it(...)` names and reuse shared setup and factories. Do not create a new test file over roughly 1,000 lines; split existing oversized suites by behavior when touching them.
- **Coverage discipline:** Coverage measures all non-vendor source by default. Exclusions are limited to generated code, type-only files, and minimal composition-root entrypoints, each with a documented reason. Do not add `v8 ignore`/coverage pragmas to hide real logic. Thresholds and critical-module floors are blocking and ratchet upward only; never lower them, exclude a module, add pragmas, weaken or delete meaningful tests, raise timeouts, or add skips to pass CI. New or changed behavior needs tests including meaningful error/failure paths. Bug fixes require regression tests. Extractions and refactors must directly test new modules in the same PR and preserve or improve coverage. Coverage is a guardrail, not a target—never add low-value tests solely to raise a percentage.
- **Regression rule:** If a brittle test is removed, replace it with a behavior-level guard or documented lint/CI check; deletion alone is not completion.
- **Protected guardrails:** Coverage configuration, thresholds, test-scope exclusions, and critical-module floors are protected repository invariants alongside the lint guardrails. Weakening one to make a failure disappear requires explicit user decision recorded on the issue and cold-review scrutiny; fix the underlying gap instead.

## Electron macOS Windowing & Layout

- **Traffic-light clearance:** Windows using `titleBarStyle: "hiddenInset"` must reserve `38px`–`40px` (`pt-10`) top clearance on scrollable content and sidebars so traffic lights never collide with interactive controls.
- **Drag vs click hit-testing:** Keep draggable `WindowTitlebar` regions (`[-webkit-app-region:drag]`) behind interactive button clusters (`[-webkit-app-region:no-drag]`), and never apply `[-webkit-app-region:no-drag]` across the full width of a window header.
- **Reading Room layout:** Keep `reader-canvas` non-scrollable (`overflow-hidden`) with viewport-adaptive pagination and relative (`rem` / `em` / `vw`) layout units; never center tall scrollable flex containers with `justify-center`.
