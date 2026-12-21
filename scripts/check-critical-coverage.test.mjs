import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { evaluateCriticalCoverage } from "./check-critical-coverage.mjs";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = resolve(TEST_DIR, "critical-coverage.config.json");

function makeDesktopEntry(lines, branches) {
  return {
    "apps/desktop/src/example.ts": {
      lines: { pct: lines },
      branches: { pct: branches },
    },
  };
}

function makePythonCoverage(coveredLines, totalLines, coveredBranches, totalBranches) {
  return {
    files: {
      "services/inference/src/tranquility_inference/example.py": {
        summary: {
          covered_lines: coveredLines,
          num_statements: totalLines,
          covered_branches: coveredBranches,
          num_branches: totalBranches,
        },
      },
    },
  };
}

test("passes when every critical module meets its line and branch floors", () => {
  const config = {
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
        branches: 80,
      },
    ],
  };
  const result = evaluateCriticalCoverage({
    config,
    desktopSummary: makeDesktopEntry(85.4, 75.2),
    pythonCoverage: makePythonCoverage(9, 10, 8, 10),
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.results.length, 2);
});

test("fails a single desktop module line drop without affecting passing modules", () => {
  const config = {
    modules: [
      {
        category: "Test",
        runtime: "desktop",
        path: "apps/desktop/src/example.ts",
        lines: 85,
        branches: 75,
      },
    ],
  };
  const result = evaluateCriticalCoverage({
    config,
    desktopSummary: makeDesktopEntry(84.99, 90),
    pythonCoverage: { files: {} },
  });
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /apps\/desktop\/src\/example\.ts/);
  assert.match(result.errors[0], /lines 84\.99% < floor 85%/);
  assert.doesNotMatch(result.errors[0], /branches/);
});

test("fails a single Python module branch drop", () => {
  const config = {
    modules: [
      {
        category: "Test",
        runtime: "python",
        path: "services/inference/src/tranquility_inference/example.py",
        lines: 90,
        branches: 80,
      },
    ],
  };
  const result = evaluateCriticalCoverage({
    config,
    desktopSummary: makeDesktopEntry(100, 100),
    pythonCoverage: makePythonCoverage(10, 10, 79, 100),
  });
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /\[python\] services\/inference/);
  assert.match(result.errors[0], /branches 79\.00% < floor 80%/);
});

test("reports missing configured modules instead of silently skipping them", () => {
  const config = {
    modules: [
      {
        category: "Test",
        runtime: "desktop",
        path: "apps/desktop/src/missing.ts",
        lines: 85,
        branches: 75,
      },
    ],
  };
  const result = evaluateCriticalCoverage({
    config,
    desktopSummary: makeDesktopEntry(100, 100),
    pythonCoverage: { files: {} },
  });
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /missing from desktop coverage summary/);
});

test("fails when Python branch coverage data is absent instead of treating it as 100%", () => {
  const config = {
    modules: [
      {
        category: "Test",
        runtime: "python",
        path: "services/inference/src/tranquility_inference/example.py",
        lines: 90,
        branches: 80,
      },
    ],
  };
  const result = evaluateCriticalCoverage({
    config,
    desktopSummary: makeDesktopEntry(100, 100),
    pythonCoverage: {
      meta: { branch_coverage: false },
      files: {
        "services/inference/src/tranquility_inference/example.py": {
          summary: {
            covered_lines: 10,
            num_statements: 10,
            covered_branches: 0,
            num_branches: 0,
          },
        },
      },
    },
  });
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /branch coverage is disabled/);
});

test("fails when Python line coverage data is missing", () => {
  const config = {
    modules: [
      {
        category: "Test",
        runtime: "python",
        path: "services/inference/src/tranquility_inference/example.py",
        lines: 90,
        branches: 80,
      },
    ],
  };
  const result = evaluateCriticalCoverage({
    config,
    desktopSummary: makeDesktopEntry(100, 100),
    pythonCoverage: {
      meta: { branch_coverage: true },
      files: {
        "services/inference/src/tranquility_inference/example.py": {
          summary: {
            covered_lines: 0,
            num_statements: 0,
            covered_branches: 8,
            num_branches: 10,
          },
        },
      },
    },
  });
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /line coverage data is missing/);
});

test("fails when Python branch totals are zero even if branch coverage is enabled", () => {
  const config = {
    modules: [
      {
        category: "Test",
        runtime: "python",
        path: "services/inference/src/tranquility_inference/example.py",
        lines: 90,
        branches: 80,
      },
    ],
  };
  const result = evaluateCriticalCoverage({
    config,
    desktopSummary: makeDesktopEntry(100, 100),
    pythonCoverage: {
      meta: { branch_coverage: true },
      files: {
        "services/inference/src/tranquility_inference/example.py": {
          summary: {
            covered_lines: 10,
            num_statements: 10,
            covered_branches: 0,
            num_branches: 0,
          },
        },
      },
    },
  });
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /branch coverage data is missing/);
});

test("committed critical module floors stay at or above the agreed 85/75 targets and match the documented table", () => {
  const config = JSON.parse(readFileSync(CONFIG_PATH, "utf-8"));
  assert.ok(Array.isArray(config.modules) && config.modules.length > 0);
  const seen = new Set();
  for (const module of config.modules) {
    assert.ok(["desktop", "python"].includes(module.runtime));
    assert.ok(module.lines >= 85, `${module.path} line floor ${module.lines} < 85`);
    assert.ok(module.branches >= 75, `${module.path} branch floor ${module.branches} < 75`);
    const key = `${module.runtime}:${module.path}`;
    assert.ok(!seen.has(key), `duplicate critical module ${key}`);
    seen.add(key);
  }

  const policyPath = resolve(TEST_DIR, "../docs/testing/coverage-policy.md");
  const documented = new Map();
  for (const line of readFileSync(policyPath, "utf-8").split("\n")) {
    const match = /^\| [^|]+ \| `([^`]+)` \| (\d+)% \| (\d+)% \| [\d.]+% \| [\d.]+% \|$/.exec(
      line.trim(),
    );
    if (match) {
      documented.set(match[1], { lines: Number(match[2]), branches: Number(match[3]) });
    }
  }
  assert.equal(documented.size, config.modules.length);
  for (const module of config.modules) {
    assert.deepEqual(
      documented.get(module.path),
      { lines: module.lines, branches: module.branches },
      `${module.path} must stay in sync with docs/testing/coverage-policy.md`,
    );
  }
});
