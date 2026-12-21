import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { evaluateCriticalCoverage } from "./check-critical-coverage.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG_PATH = resolve(REPO_ROOT, "scripts/critical-coverage.config.json");
const BASELINE_PATH = resolve(REPO_ROOT, "docs/testing/test-health-baseline.json");
const OUTPUT_DIR = resolve(REPO_ROOT, "test-results");

const PACKAGE_SPECS = [
  {
    key: "shared",
    label: "@tranquility/shared",
    coverageSummaryPath: resolve(REPO_ROOT, "packages/shared/coverage/coverage-summary.json"),
    healthPath: resolve(REPO_ROOT, "packages/shared/coverage/test-health.json"),
  },
  {
    key: "design-system",
    label: "@tranquility/design-system",
    coverageSummaryPath: resolve(
      REPO_ROOT,
      "packages/design-system/coverage/coverage-summary.json",
    ),
    healthPath: resolve(REPO_ROOT, "packages/design-system/coverage/test-health.json"),
  },
  {
    key: "mcp-bridge",
    label: "@tranquility/mcp-bridge",
    coverageSummaryPath: resolve(REPO_ROOT, "packages/mcp-bridge/coverage/coverage-summary.json"),
    healthPath: resolve(REPO_ROOT, "packages/mcp-bridge/coverage/test-health.json"),
  },
  {
    key: "desktop",
    label: "@tranquility/desktop",
    coverageSummaryPath: resolve(REPO_ROOT, "apps/desktop/coverage/coverage-summary.json"),
    healthPath: resolve(REPO_ROOT, "apps/desktop/coverage/test-health.json"),
  },
];

const PYTHON_COVERAGE_PATH = resolve(REPO_ROOT, "services/inference/coverage.json");
const PYTHON_JUNIT_PATH = resolve(REPO_ROOT, "services/inference/test-results.xml");

function readJson(path, label) {
  if (!existsSync(path)) {
    throw new Error(`Missing ${label} at ${path}. Run \`pnpm test\` before generating the report.`);
  }
  return JSON.parse(readFileSync(path, "utf-8"));
}

function percent(covered, total, fallback = 100) {
  return total > 0 ? (100 * covered) / total : fallback;
}

export function summarizeVitestHealth(result) {
  const totals = result.totals ?? {};
  const tests = Array.isArray(result.tests) ? result.tests : [];
  const retryCount =
    totals.retryCount ?? tests.reduce((sum, test) => sum + (test.retryCount ?? 0), 0);
  const flakyTests = totals.flakyTests ?? tests.filter((test) => test.flaky === true).length;
  return {
    tests: totals.total ?? tests.length,
    passed: totals.passed ?? tests.filter((test) => test.status === "passed").length,
    failed: totals.failed ?? tests.filter((test) => test.status === "failed").length,
    skipped: totals.skipped ?? tests.filter((test) => test.status === "skipped").length,
    retries: retryCount,
    flakyTests,
    durationMs: Number(result.durationMs ?? 0),
    testFiles: Number(result.modules ?? 0),
    success:
      result.reason === "passed" &&
      (totals.failed ?? 0) === 0 &&
      (result.unhandledErrors ?? 0) === 0,
  };
}

function parseAttributes(text) {
  const attributes = {};
  for (const match of text.matchAll(/([A-Za-z_][\w-]*)="([^"]*)"/g)) {
    attributes[match[1]] = match[2];
  }
  return attributes;
}

export function parseJunitXml(xml) {
  const suites = [...xml.matchAll(/<testsuite\b([^>]*)>/g)].map((match) =>
    parseAttributes(match[1]),
  );
  if (suites.length === 0) {
    throw new Error("Python JUnit XML did not contain a testsuite element.");
  }
  let tests = 0;
  let failures = 0;
  let errors = 0;
  let skipped = 0;
  let durationSeconds = 0;
  for (const suite of suites) {
    tests += Number(suite.tests ?? 0);
    failures += Number(suite.failures ?? 0);
    errors += Number(suite.errors ?? 0);
    skipped += Number(suite.skipped ?? 0);
    durationSeconds += Number(suite.time ?? 0);
  }
  const classNames = new Set();
  for (const match of xml.matchAll(/<testcase\b([^>]*)>/g)) {
    const attributes = parseAttributes(match[1]);
    if (attributes.classname) {
      classNames.add(attributes.classname);
    }
  }
  const failed = failures + errors;
  return {
    tests,
    passed: Math.max(0, tests - failed - skipped),
    failed,
    skipped,
    retries: 0,
    flakyTests: 0,
    durationMs: Math.round(durationSeconds * 1000),
    testFiles: classNames.size > 0 ? classNames.size : suites.length,
    success: failed === 0,
  };
}

function summarizeDesktopCoverage(summary) {
  const total = summary.total;
  return {
    lines: Number(total.lines?.pct ?? 0),
    branches: Number(total.branches?.pct ?? 0),
    functions: Number(total.functions?.pct ?? 0),
    statements: Number(total.statements?.pct ?? 0),
  };
}

function summarizePythonCoverage(coverage) {
  const total = coverage.totals;
  const lines = percent(total.covered_lines, total.num_statements);
  return {
    lines,
    branches: percent(total.covered_branches, total.num_branches),
    functions: null,
    statements: lines,
    combined: Number(total.percent_covered ?? lines),
  };
}

function delta(current, baseline) {
  if (typeof baseline !== "number" || !Number.isFinite(baseline)) {
    return null;
  }
  return current - baseline;
}

function buildCriticalRows(config, desktopSummary, pythonCoverage) {
  const evaluation = evaluateCriticalCoverage({ config, desktopSummary, pythonCoverage });
  const errorFor = (module) =>
    evaluation.errors.find((error) => error.includes(module.path)) ?? null;
  return config.modules.map((module) => {
    const result = evaluation.results.find(
      (entry) => entry.module.runtime === module.runtime && entry.module.path === module.path,
    );
    if (!result) {
      return {
        category: module.category,
        runtime: module.runtime,
        path: module.path,
        linesFloor: module.lines,
        branchesFloor: module.branches,
        lines: null,
        branches: null,
        passed: false,
        error: errorFor(module),
      };
    }
    const passed =
      result.actual.lines + 1e-9 >= module.lines &&
      result.actual.branches + 1e-9 >= module.branches;
    return {
      category: module.category,
      runtime: module.runtime,
      path: module.path,
      linesFloor: module.lines,
      branchesFloor: module.branches,
      lines: result.actual.lines,
      branches: result.actual.branches,
      passed,
      error: errorFor(module),
    };
  });
}

export function buildTestHealthReport({
  generatedAt = new Date().toISOString(),
  config,
  desktopCoverage,
  packageEvidence,
  pythonCoverage,
  pythonJunitXml,
  baseline = null,
}) {
  const packages = {};
  for (const spec of PACKAGE_SPECS) {
    const evidence = packageEvidence[spec.key];
    const coverage = summarizeDesktopCoverage(evidence.coverageSummary);
    const health = summarizeVitestHealth(evidence.health);
    const baselinePackage = baseline?.packages?.[spec.key];
    packages[spec.key] = {
      label: spec.label,
      ...health,
      coverage,
      delta: {
        tests: delta(health.tests, baselinePackage?.tests),
        skipped: delta(health.skipped, baselinePackage?.skipped),
        lines: delta(coverage.lines, baselinePackage?.coverage?.lines),
        branches: delta(coverage.branches, baselinePackage?.coverage?.branches),
      },
    };
  }

  const pythonHealth = parseJunitXml(pythonJunitXml);
  const pythonCoverageSummary = summarizePythonCoverage(pythonCoverage);
  const pythonBaseline = baseline?.packages?.inference;
  packages.inference = {
    label: "Python inference worker",
    ...pythonHealth,
    coverage: pythonCoverageSummary,
    delta: {
      tests: delta(pythonHealth.tests, pythonBaseline?.tests),
      skipped: delta(pythonHealth.skipped, pythonBaseline?.skipped),
      lines: delta(pythonCoverageSummary.lines, pythonBaseline?.coverage?.lines),
      branches: delta(pythonCoverageSummary.branches, pythonBaseline?.coverage?.branches),
    },
  };

  const criticalModules = buildCriticalRows(config, desktopCoverage, pythonCoverage);
  const packageList = Object.values(packages);
  const summary = {
    tests: packageList.reduce((sum, pkg) => sum + pkg.tests, 0),
    passed: packageList.reduce((sum, pkg) => sum + pkg.passed, 0),
    failed: packageList.reduce((sum, pkg) => sum + pkg.failed, 0),
    skipped: packageList.reduce((sum, pkg) => sum + pkg.skipped, 0),
    retries: packageList.reduce((sum, pkg) => sum + pkg.retries, 0),
    flakyTests: packageList.reduce((sum, pkg) => sum + pkg.flakyTests, 0),
    durationMs: packageList.reduce((sum, pkg) => sum + pkg.durationMs, 0),
    testFiles: packageList.reduce((sum, pkg) => sum + pkg.testFiles, 0),
  };
  summary.delta = {
    tests: delta(summary.tests, baseline?.summary?.tests),
    skipped: delta(summary.skipped, baseline?.summary?.skipped),
  };

  return {
    version: 1,
    generatedAt,
    baseline: {
      recordedAt: baseline?.recordedAt ?? null,
      found: baseline !== null,
    },
    summary,
    packages,
    criticalModules,
    criticalFailures: criticalModules
      .filter((module) => !module.passed)
      .map((module) => ({
        path: module.path,
        error: module.error,
      })),
  };
}

function formatSigned(value, suffix = "") {
  if (value === null || value === undefined) {
    return "n/a";
  }
  const sign = value > 0 ? "+" : "";
  return `${sign}${Number.isInteger(value) ? value : value.toFixed(2)}${suffix}`;
}

function formatMetric(value) {
  return typeof value === "number" ? `${value.toFixed(2)}%` : "—";
}

export function renderTestHealthMarkdown(report) {
  const lines = [
    "# Test Health Report",
    "",
    `Generated: ${report.generatedAt}`,
    `Baseline: ${
      report.baseline.found
        ? `${report.baseline.recordedAt ?? "recorded"} (suite size / coverage deltas below)`
        : "none yet"
    }`,
    "",
    "## Package and Suite Health",
    "",
    "| Package | Tests | Δ Tests | Passed | Failed | Skipped | Retries | Flaky | Duration | Lines | Branches | Functions | Statements |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const [key, pkg] of Object.entries(report.packages)) {
    lines.push(
      `| ${pkg.label} | ${pkg.tests} | ${formatSigned(pkg.delta.tests)} | ${pkg.passed} | ${pkg.failed} | ${pkg.skipped} | ${pkg.retries} | ${pkg.flakyTests} | ${Math.round(pkg.durationMs / 100) / 10}s | ${formatMetric(pkg.coverage.lines)} | ${formatMetric(pkg.coverage.branches)} | ${formatMetric(pkg.coverage.functions)} | ${formatMetric(pkg.coverage.statements)} |`,
    );
  }
  const summary = report.summary;
  lines.push(
    `| **All packages** (${Object.keys(report.packages).length}) | **${summary.tests}** | **${formatSigned(summary.delta.tests)}** | **${summary.passed}** | **${summary.failed}** | **${summary.skipped}** | **${summary.retries}** | **${summary.flakyTests}** | **${Math.round(summary.durationMs / 100) / 10}s** | — | — | — | — |`,
    "",
    `Suite size trend: ${formatSigned(summary.delta.tests, " tests")} vs recorded baseline; skipped tests: ${summary.skipped} (${formatSigned(summary.delta.skipped)}). Flake/retry signals come from Vitest retry diagnostics (Python pytest has no retry plugin; its retries are reported as 0).`,
    "",
    "## Critical Module Coverage",
    "",
    "| Category | Module | Lines | Floor | Branches | Floor | Status |",
    "| --- | --- | ---: | ---: | ---: | ---: | --- |",
  );
  for (const module of report.criticalModules) {
    lines.push(
      `| ${module.category} | \`${module.path}\` | ${formatMetric(module.lines)} | ${module.linesFloor}% | ${formatMetric(module.branches)} | ${module.branchesFloor}% | ${module.passed ? "pass" : "FAIL"} |`,
    );
  }
  lines.push(
    "",
    report.criticalFailures.length === 0
      ? `All ${report.criticalModules.length} critical-module floors passed.`
      : `Critical-module failures: ${report.criticalFailures.map((failure) => failure.path).join(", ")}.`,
    "",
  );
  return lines.join("\n");
}

export function makeBaselineSnapshot(report) {
  return {
    version: 1,
    recordedAt: report.generatedAt,
    summary: {
      tests: report.summary.tests,
      skipped: report.summary.skipped,
    },
    packages: Object.fromEntries(
      Object.entries(report.packages).map(([key, pkg]) => [
        key,
        {
          tests: pkg.tests,
          skipped: pkg.skipped,
          coverage: {
            lines: pkg.coverage.lines,
            branches: pkg.coverage.branches,
          },
        },
      ]),
    ),
  };
}

function collectEvidence() {
  const packageEvidence = {};
  for (const spec of PACKAGE_SPECS) {
    packageEvidence[spec.key] = {
      coverageSummary: readJson(spec.coverageSummaryPath, `${spec.key} coverage summary`),
      health: readJson(spec.healthPath, `${spec.key} Vitest health report`),
    };
  }
  const pythonCoverage = readJson(PYTHON_COVERAGE_PATH, "Python coverage JSON");
  if (!existsSync(PYTHON_JUNIT_PATH)) {
    throw new Error(
      `Missing Python JUnit results at ${PYTHON_JUNIT_PATH}. Run \`pnpm test\` before generating the report.`,
    );
  }
  const pythonJunitXml = readFileSync(PYTHON_JUNIT_PATH, "utf-8");
  const config = readJson(CONFIG_PATH, "critical coverage config");
  return {
    config,
    desktopCoverage: packageEvidence.desktop.coverageSummary,
    packageEvidence,
    pythonCoverage,
    pythonJunitXml,
  };
}

export function runTestHealthReport({ writeBaseline = false } = {}) {
  const evidence = collectEvidence();
  const existingBaseline = existsSync(BASELINE_PATH)
    ? JSON.parse(readFileSync(BASELINE_PATH, "utf-8"))
    : null;
  let report = buildTestHealthReport({ ...evidence, baseline: existingBaseline });
  if (writeBaseline) {
    const baselineSnapshot = makeBaselineSnapshot(report);
    mkdirSync(dirname(BASELINE_PATH), { recursive: true });
    writeFileSync(BASELINE_PATH, `${JSON.stringify(baselineSnapshot, null, 2)}\n`, "utf8");
    report = buildTestHealthReport({ ...evidence, baseline: baselineSnapshot });
  }
  const markdown = renderTestHealthMarkdown(report);
  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(
    resolve(OUTPUT_DIR, "test-health-report.json"),
    `${JSON.stringify(report, null, 2)}\n`,
    "utf8",
  );
  writeFileSync(resolve(OUTPUT_DIR, "test-health-report.md"), `${markdown}\n`, "utf8");
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`, "utf8");
  }
  console.log(markdown);
  return report;
}

const isMain =
  process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  try {
    const writeBaseline = process.argv.includes("--write-baseline");
    runTestHealthReport({ writeBaseline });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
