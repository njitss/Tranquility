import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  buildTestHealthReport,
  makeBaselineSnapshot,
  parseJunitXml,
  renderTestHealthMarkdown,
  summarizeVitestHealth,
} from "./test-health-report.mjs";
import TestHealthReporter from "./vitest-health-reporter.mjs";

function desktopSummary(lines = 91, branches = 86) {
  return {
    total: {
      lines: { pct: lines },
      branches: { pct: branches },
      functions: { pct: 95 },
      statements: { pct: lines },
    },
    "/repo/apps/desktop/src/example.ts": {
      lines: { pct: 90 },
      branches: { pct: 80 },
    },
  };
}

function vitestHealth(overrides = {}) {
  return {
    reason: "passed",
    durationMs: 1234,
    modules: 2,
    unhandledErrors: 0,
    totals: {
      total: 10,
      passed: 8,
      failed: 0,
      skipped: 1,
      pending: 1,
      retryCount: 2,
      flakyTests: 1,
    },
    tests: [],
    ...overrides,
  };
}

function pythonCoverage(lines = 10, statements = 10, branches = 8, totalBranches = 10) {
  return {
    totals: {
      covered_lines: lines,
      num_statements: statements,
      covered_branches: branches,
      num_branches: totalBranches,
      percent_covered: 94.5,
    },
    files: {
      "src/tranquility_inference/example.py": {
        summary: {
          covered_lines: 9,
          num_statements: 10,
          covered_branches: 8,
          num_branches: 10,
        },
      },
    },
  };
}

function makeEvidence(desktopHealth = vitestHealth()) {
  return {
    shared: { coverageSummary: desktopSummary(), health: vitestHealth() },
    "design-system": { coverageSummary: desktopSummary(), health: vitestHealth() },
    "mcp-bridge": { coverageSummary: desktopSummary(), health: vitestHealth() },
    desktop: { coverageSummary: desktopSummary(), health: desktopHealth },
  };
}

const CONFIG = {
  modules: [
    {
      category: "Test",
      runtime: "desktop",
      path: "apps/desktop/src/example.ts",
      lines: 85,
      branches: 75,
    },
    {
      category: "Test",
      runtime: "python",
      path: "services/inference/src/tranquility_inference/example.py",
      lines: 90,
      branches: 75,
    },
  ],
};

const JUNIT = `<testsuites><testsuite name="pytest" tests="10" failures="0" errors="0" skipped="1" time="2.5"><testcase classname="tests.test_alpha" name="alpha" /><testcase classname="tests.test_beta" name="beta" /></testsuite></testsuites>`;

test("parses Python JUnit results into suite health metrics", () => {
  assert.deepEqual(parseJunitXml(JUNIT), {
    tests: 10,
    passed: 9,
    failed: 0,
    skipped: 1,
    retries: 0,
    flakyTests: 0,
    durationMs: 2500,
    testFiles: 2,
    success: true,
  });
});

test("Vitest health reporter records retry and flake diagnostics plus statuses", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tranquility-health-reporter-"));
  try {
    const outputFile = join(dir, "test-health.json");
    const reporter = new TestHealthReporter({ outputFile });
    reporter.onTestRunStart();
    reporter.onTestCaseResult({
      module: { moduleId: "test/a.test.ts" },
      fullName: "suite passes after retry",
      result: () => ({ state: "passed" }),
      diagnostic: () => ({ duration: 12.5, retryCount: 2, flaky: true }),
    });
    reporter.onTestCaseResult({
      module: { moduleId: "test/a.test.ts" },
      fullName: "suite fails",
      result: () => ({ state: "failed" }),
      diagnostic: () => ({ duration: 3, retryCount: 0, flaky: false }),
    });
    reporter.onTestCaseResult({
      module: { moduleId: "test/b.test.ts" },
      fullName: "suite skipped",
      result: () => ({ state: "skipped" }),
      diagnostic: () => ({ duration: 0, retryCount: 0, flaky: false }),
    });
    await reporter.onTestRunEnd([{}, {}], [], "passed");

    const result = JSON.parse(readFileSync(outputFile, "utf-8"));
    assert.equal(result.modules, 2);
    assert.equal(result.reason, "passed");
    assert.ok(result.durationMs >= 0);
    assert.deepEqual(result.totals, {
      total: 3,
      passed: 1,
      failed: 1,
      skipped: 1,
      pending: 0,
      retryCount: 2,
      flakyTests: 1,
    });
    assert.equal(result.tests[0].retryCount, 2);
    assert.equal(result.tests[0].flaky, true);
    assert.equal(result.tests[1].status, "failed");
    assert.equal(result.tests[2].status, "skipped");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("summarizes Vitest retry and flake diagnostics", () => {
  const health = summarizeVitestHealth({
    reason: "passed",
    durationMs: 500,
    modules: 1,
    unhandledErrors: 0,
    totals: { total: 2, passed: 2, failed: 0, skipped: 0 },
    tests: [
      { status: "passed", retryCount: 1, flaky: true },
      { status: "passed", retryCount: 0, flaky: false },
    ],
  });
  assert.equal(health.tests, 2);
  assert.equal(health.retries, 1);
  assert.equal(health.flakyTests, 1);
  assert.equal(health.success, true);
});

test("builds package, trend, critical-module, and flake metrics in report and markdown", () => {
  const report = buildTestHealthReport({
    generatedAt: "2026-12-21T00:00:00.000Z",
    config: CONFIG,
    desktopCoverage: desktopSummary(91, 86),
    packageEvidence: makeEvidence(),
    pythonCoverage: pythonCoverage(),
    pythonJunitXml: JUNIT,
    baseline: null,
  });
  assert.equal(report.summary.tests, 50);
  assert.equal(report.summary.skipped, 5);
  assert.equal(report.summary.retries, 8);
  assert.equal(report.summary.flakyTests, 4);
  assert.equal(
    report.criticalModules.every((module) => module.passed),
    true,
  );
  assert.equal(report.criticalFailures.length, 0);

  const baseline = makeBaselineSnapshot(report);
  const changedEvidence = makeEvidence(
    vitestHealth({
      totals: { total: 12, passed: 10, failed: 0, skipped: 2, retryCount: 0, flakyTests: 0 },
    }),
  );
  const trended = buildTestHealthReport({
    generatedAt: "2026-12-22T00:00:00.000Z",
    config: CONFIG,
    desktopCoverage: desktopSummary(91, 86),
    packageEvidence: changedEvidence,
    pythonCoverage: pythonCoverage(),
    pythonJunitXml: JUNIT,
    baseline,
  });
  assert.equal(trended.summary.delta.tests, 2);
  assert.equal(trended.packages.desktop.delta.tests, 2);

  const markdown = renderTestHealthMarkdown(trended);
  assert.match(markdown, /# Test Health Report/);
  assert.match(markdown, /@tranquility\/desktop/);
  assert.match(markdown, /Python inference worker/);
  assert.match(markdown, /\+2 tests/);
  assert.match(markdown, /Critical Module Coverage/);
  assert.match(markdown, /apps\/desktop\/src\/example\.ts/);
  assert.match(markdown, /All 2 critical-module floors passed/);
});

test("reports critical-module failures and existing flake signals in markdown", () => {
  const report = buildTestHealthReport({
    generatedAt: "2026-12-21T00:00:00.000Z",
    config: {
      modules: [
        {
          category: "Test",
          runtime: "desktop",
          path: "apps/desktop/src/example.ts",
          lines: 95,
          branches: 75,
        },
      ],
    },
    desktopCoverage: desktopSummary(91, 86),
    packageEvidence: makeEvidence(),
    pythonCoverage: pythonCoverage(),
    pythonJunitXml: JUNIT,
    baseline: null,
  });
  assert.equal(report.criticalFailures.length, 1);
  const markdown = renderTestHealthMarkdown(report);
  assert.match(markdown, /FAIL/);
  assert.match(markdown, /Critical-module failures: apps\/desktop\/src\/example\.ts/);
  assert.match(markdown, /\| @tranquility\/desktop \| 10 \| n\/a \| 8 \| 0 \| 1 \| 2 \| 1 \|/);
});
