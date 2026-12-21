import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

function mapStatus(state) {
  if (state === "passed") {
    return "passed";
  }
  if (state === "failed") {
    return "failed";
  }
  if (state === "skipped") {
    return "skipped";
  }
  return "pending";
}

export default class TestHealthReporter {
  constructor(options = {}) {
    this.outputFile = options.outputFile ?? "coverage/test-health.json";
    this.startedAt = Date.now();
    this.tests = [];
  }

  onTestRunStart() {
    this.startedAt = Date.now();
    this.tests = [];
  }

  onTestCaseResult(testCase) {
    const result = testCase.result();
    const diagnostic = testCase.diagnostic();
    this.tests.push({
      module: testCase.module.moduleId,
      fullName: testCase.fullName,
      status: mapStatus(result.state),
      durationMs: diagnostic?.duration ?? 0,
      retryCount: diagnostic?.retryCount ?? 0,
      flaky: Boolean(diagnostic?.flaky),
    });
  }

  async onTestRunEnd(testModules, unhandledErrors = [], reason = "passed") {
    const endedAt = Date.now();
    const outputPath = resolve(process.cwd(), this.outputFile);
    await mkdir(dirname(outputPath), { recursive: true });
    const totals = {
      total: this.tests.length,
      passed: this.tests.filter((test) => test.status === "passed").length,
      failed: this.tests.filter((test) => test.status === "failed").length,
      skipped: this.tests.filter((test) => test.status === "skipped").length,
      pending: this.tests.filter((test) => test.status === "pending").length,
      retryCount: this.tests.reduce((sum, test) => sum + test.retryCount, 0),
      flakyTests: this.tests.filter((test) => test.flaky).length,
    };
    const report = {
      version: 1,
      reason,
      startedAt: this.startedAt,
      durationMs: Math.max(0, endedAt - this.startedAt),
      modules: testModules.length,
      totals,
      tests: this.tests,
      unhandledErrors: unhandledErrors.length,
    };
    await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }
}
