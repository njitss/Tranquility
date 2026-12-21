> Historical #393 baseline. After #410–#414 coverage work the combined desktop baseline is 91.26% lines/statements, 86.39% branches, and 95.60% functions with 1,520 tests; current package and critical-module floors are recorded in `docs/testing/coverage-policy.md`.

# Desktop Coverage Baseline

Recorded for ticket #393 from the full desktop Vitest coverage run on 2026-12-21 at base commit `a35692f`. Scope is all desktop TypeScript/TSX source (`src/**/*.{ts,tsx}`) except documented type-only modules and the minimal renderer entrypoint in `apps/desktop/vitest.config.ts`; `main/index.ts` and `overlay-main.tsx` are included. Reports include text summary, HTML, lcov, and json-summary outputs under `apps/desktop/coverage/`.

## Totals

- Statements: 89.78% (45,614/50,802)
- Branches: 84.69% (12,102/14,289)
- Functions: 93.96% (2,350/2,501)
- Lines: 89.78% (45,614/50,802)

These totals include all non-vendor logic and are the baseline for the blocking thresholds in ticket #394. The 2.83% `SchemaConfigFields.tsx` reading predates the tests on PR #421; threshold work should recalculate after that PR merges.

## Files below 85% lines

| File | Lines | Branches | Covered/Total lines |
| --- | ---: | ---: | ---: |
| `main/index.ts` | 0% | 0% | 0/583 |
| `main/windows/dock-platform.ts` | 0% | 0% | 0/24 |
| `renderer/src/views/settings/SchemaConfigFields.tsx` | 2.83% | 100% | 3/106 |
| `renderer/src/lib/clipboard.ts` | 38.46% | 75% | 10/26 |
| `renderer/src/views/settings/formatBytes.ts` | 41.66% | 33.33% | 5/12 |
| `renderer/src/views/reading-room/read-aloud-chapters.ts` | 72.22% | 75.86% | 52/72 |
| `renderer/src/views/VoiceDesignView.tsx` | 73.47% | 71.71% | 385/524 |
| `main/core/provider-file-system.ts` | 73.68% | 50% | 14/19 |
| `renderer/src/views/voice-design/VoiceUiHelpers.tsx` | 74.59% | 50% | 138/185 |
| `main/windows/settings-window.ts` | 74.61% | 80% | 97/130 |
| `renderer/src/views/reading-room/narration-speed.ts` | 75% | 100% | 6/8 |
| `main/core/epub-parser.ts` | 77.97% | 69.44% | 354/454 |
| `renderer/src/lib/wav-encoder.ts` | 78.09% | 68.51% | 189/242 |
| `renderer/src/views/settings/highlightColorContrast.ts` | 80% | 80% | 8/10 |
| `main/core/google-drive-remote-files.ts` | 81.1% | 71.92% | 103/127 |
| `main/core/google-drive-api.ts` | 81.34% | 80.68% | 728/895 |
| `main/core/mcp-http-server.ts` | 81.57% | 76.1% | 363/445 |
| `main/core/book-blob-sync.ts` | 82.5% | 76.47% | 165/200 |
| `main/core/wordnet-dictionary.ts` | 82.65% | 73.84% | 162/196 |
| `renderer/src/views/voice-design/SavedVoiceModal.tsx` | 83.04% | 58.92% | 333/401 |
| `renderer/src/views/reading-room/FoliateReaderCanvas.tsx` | 83.42% | 65.56% | 931/1116 |
| `main/core/worker-client.ts` | 83.42% | 78.37% | 312/374 |
| `main/core/google-drive-oauth-loopback.ts` | 83.51% | 77.27% | 76/91 |
| `renderer/src/views/reading-room/book-search.ts` | 83.75% | 71.83% | 397/474 |
| `main/core/provider-fs-worker-client.ts` | 84.14% | 72.88% | 191/227 |
| `main/core/google-drive-transport.ts` | 84.43% | 77.71% | 472/559 |
| `main/core/google-drive-sync-controller.ts` | 84.56% | 85.41% | 126/149 |

Type-only modules (no executable lines) are excluded in config. `main/index.ts` (0/583 lines) and `main/windows/dock-platform.ts` (0/24 lines) remain in scope so their behavior is visible rather than hidden.
