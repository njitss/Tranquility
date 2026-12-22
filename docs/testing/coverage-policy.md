# Coverage Policy

Package thresholds are configured in each Vitest config / pytest config and enforced by `pnpm test` (and CI). They are floors, not targets: coverage must never decrease, and floors ratchet upward when measured coverage improves.

## Current Floors

| Package | Lines | Branches | Functions | Statements | Honest baseline measured for #394 / refreshed for #415 |
| --- | ---: | ---: | ---: | ---: | --- |
| Desktop (`apps/desktop/vitest.config.ts`) | 91% | 86% | 95% | 91% | 91.25% lines/statements, 86.38% branches, 95.56% functions after #410–#414 coverage tests |
| Shared (`packages/shared/vitest.config.ts`) | 95% | 86% | 93% | 95% | 95.59% lines/statements, 86.91% branches, 93.6% functions |
| MCP bridge (`packages/mcp-bridge/vitest.config.ts`) | 93% | 78% | 99% | 93% | 93.58% lines/statements, 79.14% branches (79.01% on rerun), 100% functions |
| Design system (`packages/design-system/vitest.config.ts`) | 94% | 80% | 93% | 94% | 94.83% lines/statements, 80.72% branches, 94% functions |
| Inference Python (`services/inference/pyproject.toml`) | — | — | — | combined 94% | 96.68% lines/statements, 87.53% branches, 94.68% combined with branch coverage enabled (150 tests) |

Python's `fail_under = 94` applies to coverage.py's combined line+branch percentage. Python branch coverage is enabled in `[tool.coverage.run]` (`branch = true`), and the explicit per-module line/branch floors below are enforced separately by the critical-module coverage check. The desktop honest scope baseline and historical below-85% file list live in `docs/testing/coverage-baseline.md`; thresholds are set just below each measured baseline so existing behavior stays green while regressions fail.

## Critical Module Floors

The risk-based critical-module floors cover Reading Room/Read-Aloud, main-process filesystem/EPUB/worker and window/platform controllers, Google Drive/cloud sync, Voice Design, and Python inference routes/providers. Floors are configured in `scripts/critical-coverage.config.json`, enforced after the coverage runs by `scripts/check-critical-coverage.mjs` (wired into `pnpm test`, and therefore CI), and must stay at or above the agreed 85% line / 75% branch target where coverage allows. The current floors and baseline measurements are:

| Category | Module | Lines floor | Branches floor | Measured lines | Measured branches |
| --- | --- | ---: | ---: | ---: | ---: |
| Reading Room / Read-Aloud | `apps/desktop/src/renderer/src/views/reading-room/read-aloud-controller.ts` | 85% | 77% | 85.36% | 77.70% |
| Reading Room / Read-Aloud | `apps/desktop/src/renderer/src/views/reading-room/FoliateReaderCanvas.tsx` | 90% | 78% | 90.05% | 78.21% |
| Reading Room / Read-Aloud | `apps/desktop/src/renderer/src/views/reading-room/book-search.ts` | 87% | 77% | 87.55% | 77.02% |
| Reading Room / Read-Aloud | `apps/desktop/src/renderer/src/views/reading-room/page-measurer.ts` | 87% | 79% | 87.44% | 79.22% |
| Reading Room / Read-Aloud | `apps/desktop/src/renderer/src/views/reading-room/read-aloud-chapters.ts` | 95% | 89% | 95.83% | 89.47% |
| Reading Room / Read-Aloud | `apps/desktop/src/renderer/src/views/reading-room/foliate-helpers.ts` | 99% | 90% | 99.61% | 90.47% |
| Reading Room / Read-Aloud | `apps/desktop/src/renderer/src/lib/web-audio-host.ts` | 95% | 79% | 95.71% | 79.78% |
| Reading Room / Read-Aloud | `apps/desktop/src/renderer/src/views/reading-room/read-aloud-sentences.ts` | 90% | 82% | 90.59% | 82.94% |
| Reading Room / Read-Aloud | `apps/desktop/src/renderer/src/views/reading-room/page-index.ts` | 99% | 95% | 99.17% | 95.04% |
| Main Process / Filesystem / EPUB / Worker | `apps/desktop/src/main/core/epub-parser.ts` | 87% | 88% | 87.00% | 88.09% |
| Main Process / Filesystem / EPUB / Worker | `apps/desktop/src/main/core/provider-file-system.ts` | 100% | 100% | 100.00% | 100.00% |
| Main Process / Filesystem / EPUB / Worker | `apps/desktop/src/main/core/provider-fs-worker-client.ts` | 95% | 92% | 95.59% | 92.85% |
| Main Process / Filesystem / EPUB / Worker | `apps/desktop/src/main/core/worker-client.ts` | 96% | 91% | 96.52% | 91.01% |
| Main Process / Filesystem / EPUB / Worker | `apps/desktop/src/main/core/worker-manager.ts` | 91% | 85% | 91.21% | 85.00% |
| Main Process / Filesystem / EPUB / Worker | `apps/desktop/src/main/core/mcp-http-server.ts` | 85% | 83% | 85.84% | 83.47% |
| Main Process / Filesystem / EPUB / Worker | `apps/desktop/src/main/core/wordnet-dictionary.ts` | 92% | 89% | 92.34% | 89.39% |
| Main Process / Windows & Platform | `apps/desktop/src/main/windows/tray-controller.ts` | 99% | 97% | 99.01% | 97.43% |
| Main Process / Windows & Platform | `apps/desktop/src/main/windows/overlay-controller.ts` | 95% | 96% | 95.97% | 96.77% |
| Main Process / Windows & Platform | `apps/desktop/src/main/windows/reader-window-manager.ts` | 87% | 82% | 87.87% | 82.45% |
| Main Process / Windows & Platform | `apps/desktop/src/main/windows/settings-window.ts` | 97% | 97% | 97.69% | 97.14% |
| Main Process / Windows & Platform | `apps/desktop/src/main/windows/dock-platform.ts` | 100% | 100% | 100.00% | 100.00% |
| Google Drive / Cloud Sync | `apps/desktop/src/main/core/google-drive-api.ts` | 87% | 88% | 87.70% | 88.07% |
| Google Drive / Cloud Sync | `apps/desktop/src/main/core/google-drive-cloud-summary.ts` | 91% | 81% | 91.82% | 81.25% |
| Google Drive / Cloud Sync | `apps/desktop/src/main/core/google-drive-transport.ts` | 86% | 80% | 86.94% | 80.68% |
| Google Drive / Cloud Sync | `apps/desktop/src/main/core/google-drive-oauth-loopback.ts` | 90% | 87% | 90.10% | 87.50% |
| Google Drive / Cloud Sync | `apps/desktop/src/main/core/google-drive-oauth.ts` | 85% | 79% | 85.36% | 79.59% |
| Google Drive / Cloud Sync | `apps/desktop/src/main/core/book-blob-sync.ts` | 89% | 85% | 89.50% | 85.71% |
| Google Drive / Cloud Sync | `apps/desktop/src/main/core/sync-engine.ts` | 86% | 79% | 86.12% | 79.08% |
| Google Drive / Cloud Sync | `apps/desktop/src/main/core/sync-merge.ts` | 96% | 94% | 96.07% | 94.23% |
| Google Drive / Cloud Sync | `apps/desktop/src/main/core/google-drive-token-store.ts` | 88% | 88% | 88.39% | 88.46% |
| Google Drive / Cloud Sync | `apps/desktop/src/main/core/google-drive-sync-controller.ts` | 91% | 76% | 91.27% | 76.36% |
| Google Drive / Cloud Sync | `apps/desktop/src/main/core/connected-folder-transport.ts` | 90% | 87% | 90.94% | 87.67% |
| Google Drive / Cloud Sync | `apps/desktop/src/main/core/cloud-folder-detector.ts` | 97% | 90% | 97.72% | 90.00% |
| Voice Design | `apps/desktop/src/renderer/src/views/VoiceDesignView.tsx` | 90% | 83% | 90.64% | 83.22% |
| Voice Design | `apps/desktop/src/renderer/src/views/voice-design/SavedVoiceModal.tsx` | 94% | 78% | 94.26% | 78.31% |
| Voice Design | `apps/desktop/src/renderer/src/views/voice-design/VoiceUiHelpers.tsx` | 100% | 93% | 100.00% | 93.54% |
| Voice Design | `apps/desktop/src/renderer/src/views/voice-design/PreviewSaveCard.tsx` | 99% | 89% | 99.11% | 89.47% |
| Voice Design | `apps/desktop/src/renderer/src/lib/wav-encoder.ts` | 99% | 90% | 99.17% | 90.12% |
| Python Inference Worker | `services/inference/src/tranquility_inference/app.py` | 97% | 93% | 97.97% | 93.55% |
| Python Inference Worker | `services/inference/src/tranquility_inference/core/lifecycle.py` | 100% | 91% | 100.00% | 91.03% |
| Python Inference Worker | `services/inference/src/tranquility_inference/core/model_cache.py` | 99% | 92% | 99.24% | 92.86% |
| Python Inference Worker | `services/inference/src/tranquility_inference/core/playback_queue.py` | 93% | 82% | 93.69% | 82.50% |
| Python Inference Provider | `services/inference/src/tranquility_inference/providers/_mlx_common.py` | 97% | 91% | 98.12% | 93.10% |
| Python Inference Provider | `services/inference/src/tranquility_inference/providers/apple_tts.py` | 97% | 86% | 97.51% | 86.67% |
| Python Inference Provider | `services/inference/src/tranquility_inference/providers/kokoro_tts.py` | 100% | 100% | 100.00% | 100.00% |
| Python Inference Provider | `services/inference/src/tranquility_inference/providers/qwen3_tts.py` | 100% | 100% | 100.00% | 100.00% |
| Python Inference Provider | `services/inference/src/tranquility_inference/providers/qwen3_tts_base.py` | 100% | 100% | 100.00% | 100.00% |
| Python Inference Provider | `services/inference/src/tranquility_inference/providers/qwen3_voice_design.py` | 97% | 86% | 97.22% | 86.36% |

Each floor is the integer-truncated measured baseline at the time the module was designated critical, except `providers/_mlx_common.py`, which intentionally keeps a 97% line / 91% branch floor (about two points below the recorded run) because the cancellation branch in `stream_sync_results` can vary with scheduler timing across environments. Floors ratchet upward when measured coverage improves enough to round safely above the current floor; never lower a floor, add an exclusion, weaken tests, add skips, or add hiding pragmas to make a check pass. Any exception requires explicit approval recorded on the issue or PR, and the policy test (`scripts/check-critical-coverage.test.mjs`) fails if a committed floor drops below the 85% line / 75% branch target or drifts out of sync with the documented table above.

## Ratchet and Protection

- Raise a package or critical-module floor whenever measured coverage improves enough to round safely above it; update the config, this table, and the package baseline in the same PR.
- Never lower a floor, add a coverage exclusion, weaken/delete meaningful tests, increase timeouts, add skips, or add hiding pragmas to make a check pass. If a threshold blocks a change, add meaningful tests or get explicit approval recorded on the issue.
- Exclusions are limited to generated code, type-only files, and minimal composition-root entrypoints, each with an inline documentation reason. The Electron composition root `main/index.ts` remains an explicitly documented gap rather than a silently excluded module.
- CI uploads coverage artifacts from every package plus Python HTML/XML/JSON reports; local runs emit text summaries plus HTML/lcov/json-summary (Vitest) or HTML/XML/JSON (pytest-cov). `pnpm test` runs `node --test scripts/check-critical-coverage.test.mjs` and `node scripts/check-critical-coverage.mjs` after generating `apps/desktop/coverage/coverage-summary.json` and `services/inference/coverage.json`.
- 2026-12-21 deliberate uncovered-regression check: adding a temporary uncovered shared module left all 144 tests passing while failing lines/statements floors at 93.62% vs 95%; adding a temporary uncovered Python module left all 119 tests passing while failing the Python floor at 82.66% vs 87%. Both temporary modules were removed.
- 2026-12-21 critical-module controlled negative checks (#415): with all tests passing, a copy of the desktop coverage summary with `VoiceDesignView.tsx` lines lowered to 84.00% was passed through `node scripts/check-critical-coverage.mjs --desktop-summary <tmp>` and exited 1 (`lines 84.00% < floor 90%`, desktop module). A copy of the Python coverage JSON with `_mlx_common.py` branch coverage lowered to 1.72% exited 1 (`branches 1.72% < floor 91%`, Python module). The real coverage reports were untouched; the script unit tests also cover a passing run, a single desktop line drop, a single Python branch drop, missing branch/line data, missing configured modules, and config/documentation floor sync.
