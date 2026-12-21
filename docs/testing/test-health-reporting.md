# Test Health Reporting and Mutation Trial

## Test-Health Report

`pnpm test` stays the blocking correctness/coverage gate. A separate, lightweight report step runs `pnpm report:test-health` (in CI it is an `if: always()` step with `continue-on-error: true` after `Test`), writes `test-results/test-health-report.md` and `test-results/test-health-report.json`, prints the Markdown summary to the job log, and appends it to `$GITHUB_STEP_SUMMARY` when available. The JSON and Markdown reports are uploaded with the coverage artifacts. Generating the report adds one short Node pass (no test rerun), so PR CI runtime is not materially changed.

The report is generated from artifacts produced by the ordinary test run:

- `scripts/vitest-health-reporter.mjs` is registered as an extra Vitest reporter in `apps/desktop/vitest.config.ts`, `packages/shared/vitest.config.ts`, `packages/design-system/vitest.config.ts`, and `packages/mcp-bridge/vitest.config.ts`. It writes `coverage/test-health.json` with per-test status, duration, `retryCount`, and `flaky` diagnostics plus package totals. This is the flake/retry signal source for Vitest: retries and flaky tests are counted from Vitest's test diagnostics rather than inferred from timing.
- Python pytest writes JUnit XML with `--junitxml=test-results.xml` (`services/inference/test-results.xml`) for test count, passed/failed/skipped, and duration. Pytest has no retry plugin configured, so Python retry/flaky signals are reported as 0.
- Existing coverage summaries (`coverage/coverage-summary.json` per JS package and `services/inference/coverage.json`) provide per-package line/branch/function/statement coverage.
- `scripts/critical-coverage.config.json` plus the coverage summaries provide per-critical-module lines/branches and floor status.
- `docs/testing/test-health-baseline.json` is the recorded suite-size/coverage baseline used for deterministic trend deltas (`Δ Tests`, `Δ Skipped`, and JSON coverage deltas). Refresh it intentionally with `node scripts/test-health-report.mjs --write-baseline` after accepting a new checkpoint; normal PR runs only read it.

The Markdown/JSON report exposes:

- per-package suite health: test count, delta from baseline, passed, failed, skipped, retries, flaky tests, test files, wall duration, and line/branch/function/statement coverage;
- aggregate totals across all packages;
- every critical module's measured lines/branches, configured floors, and pass/fail status;
- critical-module failures (if any) with the checker's reason.

Unit coverage for the report parser/renderer lives in `scripts/test-health-report.test.mjs` and runs as `pnpm test:test-health-report` inside `pnpm test`.

## Scoped Mutation-Testing Trial

The trial targeted `apps/desktop/src/main/core/sync-merge.ts`, the pure whole-record LWW sync merge that must stay deterministic, idempotent, associative, and convergent across devices. The scoped test suite was `apps/desktop/test/sync-snapshot-merge.test.ts` (8 tests at trial start).

### Tooling

The trial used maintained StrykerJS 8.7.1 with the Vitest runner (`@stryker-mutator/core@8.7.1` and `@stryker-mutator/vitest-runner@8.7.1`) with `coverageAnalysis: "perTest"` and concurrency 1. Stryker is intentionally not added to the repository dev dependencies or CI so `pnpm install` and PR CI runtime are unchanged; reproduce it as a local one-off:

```bash
pnpm add -Dw @stryker-mutator/core@8.7.1 @stryker-mutator/vitest-runner@8.7.1
```

Create a temporary Stryker config at the repo root (with the Vitest runner resolved via `plugins`) and a temporary Vitest config in `apps/desktop` that includes only `test/sync-snapshot-merge.test.ts`:

```js
// stryker-trial.config.mjs (run from repo root)
export default {
  plugins: ["./node_modules/@stryker-mutator/vitest-runner/dist/src/index.js"],
  disableTypeChecks: false,
  mutate: ["apps/desktop/src/main/core/sync-merge.ts"],
  testRunner: "vitest",
  vitest: {
    dir: "apps/desktop",
    configFile: "apps/desktop/stryker-trial.vitest.config.ts",
  },
  reporters: ["clear-text", "progress", "json"],
  jsonReporter: { fileName: "test-results/mutation-sync-merge.json" },
  coverageAnalysis: "perTest",
  tempDirName: ".stryker-tmp",
  cleanTempDir: "always",
  concurrency: 1,
  timeoutMS: 30000,
  thresholds: { high: 80, low: 60, break: 0 },
};
```

```ts
// apps/desktop/stryker-trial.vitest.config.ts
import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["test/sync-snapshot-merge.test.ts"] } });
```

Run `pnpm --filter @tranquility/shared build`, then `./node_modules/.bin/stryker run stryker-trial.config.mjs`. Afterwards remove the temporary config files, remove the temporary dev dependencies (`pnpm remove -Dw @stryker-mutator/core @stryker-mutator/vitest-runner` or revert `package.json` and `pnpm-lock.yaml`), and verify `git status` is clean so no temporary Stryker dependency/config changes are committed.

### Results and Findings

- Initial run: 117 mutants, 93 killed, 19 survived, 5 no coverage, 0 timeouts/errors — **79.49% mutation score**.
- Analyzed survivors clustered in the canonical tie-breaker, invalid/equivalent timestamp ordering, device tie-breaking versus canonical content, and duplicate tie handling: tests exercised normal valid timestamps and distinct devices but did not exercise invalid dates, equal-instant timestamps with different ISO offsets, device ordering opposite canonical content, canonical key-order normalization/array vs object serialization, or stable first-seen duplicate identity. These were captured as concrete test improvements in `apps/desktop/test/sync-snapshot-merge.test.ts` (new test covering all of those cases) rather than left in the log.
- Follow-up run: 117 mutants, 115 killed, 2 survived, 0 no coverage — **98.29% mutation score**.
- The two remaining survivors are semantically equivalent mutants, documented here rather than requiring source changes or follow-up issues:
  - `sync-merge.ts:29` `entry !== undefined` mutated to `true`: assigning an `undefined` property before `JSON.stringify` serializes identically because `JSON.stringify` omits undefined object values either way.
  - `sync-merge.ts:58` `aMs > bMs` mutated to `aMs >= bMs`: the enclosing guard requires `aMs !== bMs` (both valid timestamps), so `>` and `>=` are equivalent at that point.

No open mutation-trial follow-up issues remain; the trial's actionable findings were fixed by the added tests and the two equivalent survivors are explained above. Broader future mutation trials should remain scoped/one-off unless a lightweight scheduled job is explicitly approved.
