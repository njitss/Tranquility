# Coverage Policy

Package thresholds are configured in each Vitest config and enforced by `pnpm test` (and CI). They are floors, not targets: coverage must never decrease, and floors ratchet upward when measured coverage improves.

## Current Floors

| Package | Lines | Branches | Functions | Statements | Honest baseline measured for #394 |
| --- | ---: | ---: | ---: | ---: | --- |
| Desktop (`apps/desktop/vitest.config.ts`) | 89% | 84% | 93% | 89% | 89.78% lines/statements, 84.69% branches, 93.96% functions |
| Shared (`packages/shared/vitest.config.ts`) | 95% | 86% | 93% | 95% | 95.59% lines/statements, 86.91% branches, 93.6% functions |
| MCP bridge (`packages/mcp-bridge/vitest.config.ts`) | 93% | 78% | 99% | 93% | 93.58% lines/statements, 79.14% branches (79.01% on rerun), 100% functions |
| Design system (`packages/design-system/vitest.config.ts`) | 94% | 80% | 93% | 94% | 94.83% lines/statements, 80.72% branches, 94% functions |
| Inference Python (`services/inference/pyproject.toml`) | — | — | — | statements 87% | 87.91% statements (2,508/2,853) |

The desktop honest scope baseline and below-85% file list live in `docs/testing/coverage-baseline.md`. Thresholds are set just below each measured baseline so existing behavior stays green while regressions fail.

## Ratchet and Protection

- Raise a floor whenever measured coverage improves enough to round safely above it; update the table above in the same PR.
- Never lower a floor, add a coverage exclusion, weaken/delete meaningful tests, increase timeouts, add skips, or add hiding pragmas to make a check pass. If a threshold blocks a change, add meaningful tests or get explicit approval recorded on the issue.
- Exclusions are limited to generated code, type-only files, and minimal composition-root entrypoints, each with an inline documentation reason.
- CI uploads coverage artifacts from every package plus Python HTML/XML reports; local runs emit text summaries plus HTML/lcov/json-summary (Vitest) or HTML/XML (pytest-cov).
- Controlled negative checks used to verify gates without production test hooks: run Vitest with an overridden floor (for example `--coverage.thresholds.lines=100`), or pytest with `--cov-fail-under=100`; both must exit nonzero.
- 2026-12-21 deliberate uncovered-regression check: adding a temporary uncovered shared module left all 144 tests passing while failing lines/statements floors at 93.62% vs 95%; adding a temporary uncovered Python module left all 119 tests passing while failing the Python floor at 82.66% vs 87%. Both temporary modules were removed.
