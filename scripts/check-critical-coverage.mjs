import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const DEFAULT_CONFIG_PATH = resolve(REPO_ROOT, "scripts/critical-coverage.config.json");
export const DEFAULT_DESKTOP_SUMMARY_PATH = resolve(
  REPO_ROOT,
  "apps/desktop/coverage/coverage-summary.json",
);
export const DEFAULT_PYTHON_COVERAGE_PATH = resolve(REPO_ROOT, "services/inference/coverage.json");

function normalizePath(value) {
  return String(value).replaceAll("\\", "/");
}

function findPublishedEntry(entries, requestedPath) {
  const expected = normalizePath(requestedPath);
  for (const entry of entries) {
    const candidate = normalizePath(entry);
    if (
      candidate === expected ||
      candidate.endsWith(`/${expected}`) ||
      expected.endsWith(`/${candidate}`)
    ) {
      return entry;
    }
  }
  return null;
}

function percent(covered, total, fallback = 100) {
  return total > 0 ? (100 * covered) / total : fallback;
}

function formatPercent(value) {
  return `${value.toFixed(2)}%`;
}

export function evaluateCriticalCoverage({ config, desktopSummary, pythonCoverage }) {
  const errors = [];
  const results = [];
  for (const module of config.modules) {
    let actual;
    if (module.runtime === "desktop") {
      const entry = findPublishedEntry(Object.keys(desktopSummary), module.path);
      if (!entry) {
        errors.push(`[desktop] ${module.path}: missing from desktop coverage summary.`);
        continue;
      }
      const stats = desktopSummary[entry];
      actual = {
        lines: Number(stats.lines?.pct),
        branches: Number(stats.branches?.pct),
      };
    } else if (module.runtime === "python") {
      if (
        pythonCoverage.meta &&
        typeof pythonCoverage.meta === "object" &&
        pythonCoverage.meta.branch_coverage !== true
      ) {
        errors.push(
          `[python] ${module.path}: branch coverage is disabled in Python coverage JSON.`,
        );
        continue;
      }
      const fileKeys = Object.keys(pythonCoverage.files ?? {});
      const entry = findPublishedEntry(fileKeys, module.path);
      if (!entry) {
        errors.push(`[python] ${module.path}: missing from Python coverage JSON.`);
        continue;
      }
      const summary = pythonCoverage.files[entry].summary;
      if (!(Number(summary.num_statements) > 0)) {
        errors.push(`[python] ${module.path}: line coverage data is missing.`);
        continue;
      }
      if (!(Number(summary.num_branches) > 0)) {
        errors.push(
          `[python] ${module.path}: branch coverage data is missing (enable coverage branch = true).`,
        );
        continue;
      }
      actual = {
        lines: percent(summary.covered_lines, summary.num_statements),
        branches: percent(summary.covered_branches, summary.num_branches),
      };
    } else {
      errors.push(`${module.path}: unsupported runtime '${String(module.runtime)}'.`);
      continue;
    }

    if (!Number.isFinite(actual.lines) || !Number.isFinite(actual.branches)) {
      errors.push(`[${module.runtime}] ${module.path}: coverage report is missing metrics.`);
      continue;
    }

    const failures = [];
    if (actual.lines + 1e-9 < module.lines) {
      failures.push(`lines ${formatPercent(actual.lines)} < floor ${module.lines}%`);
    }
    if (actual.branches + 1e-9 < module.branches) {
      failures.push(`branches ${formatPercent(actual.branches)} < floor ${module.branches}%`);
    }
    if (failures.length > 0) {
      errors.push(`[${module.runtime}] ${module.path}: ${failures.join("; ")}`);
    }
    results.push({ module, actual });
  }
  return { errors, results };
}

function parseArgs(argv) {
  const options = {
    configPath: DEFAULT_CONFIG_PATH,
    desktopSummaryPath: DEFAULT_DESKTOP_SUMMARY_PATH,
    pythonCoveragePath: DEFAULT_PYTHON_COVERAGE_PATH,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (flag === "--config" && value) {
      options.configPath = resolve(value);
      index += 1;
    } else if (flag === "--desktop-summary" && value) {
      options.desktopSummaryPath = resolve(value);
      index += 1;
    } else if (flag === "--python-coverage" && value) {
      options.pythonCoveragePath = resolve(value);
      index += 1;
    } else {
      throw new Error(`Unknown or incomplete argument: ${String(flag)}`);
    }
  }
  return options;
}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf-8"));
  } catch (error) {
    throw new Error(
      `Unable to read ${label} at ${path}: ${error instanceof Error ? error.message : String(error)}. Run \`pnpm test\` first.`,
    );
  }
}

export function runCriticalCoverageCheck(options = {}) {
  const parsed = options.parsedArgs ?? parseArgs(options.argv ?? []);
  const config = readJson(options.configPath ?? parsed.configPath, "critical coverage config");
  const desktopSummary = readJson(
    options.desktopSummaryPath ?? parsed.desktopSummaryPath,
    "desktop coverage summary",
  );
  const pythonCoverage = readJson(
    options.pythonCoveragePath ?? parsed.pythonCoveragePath,
    "Python coverage JSON",
  );
  const evaluation = evaluateCriticalCoverage({ config, desktopSummary, pythonCoverage });
  if (evaluation.errors.length > 0) {
    console.error("Critical coverage floors failed:");
    for (const error of evaluation.errors) {
      console.error(`- ${error}`);
    }
    return 1;
  }
  console.log(
    `Critical coverage floors passed for ${evaluation.results.length} modules (${config.modules.length} configured).`,
  );
  return 0;
}

const isMain =
  process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  try {
    process.exitCode = runCriticalCoverageCheck({ argv: process.argv.slice(2) });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
