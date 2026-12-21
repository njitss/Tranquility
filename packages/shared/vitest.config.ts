import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    reporters: [
      "default",
      ["../../scripts/vitest-health-reporter.mjs", { outputFile: "coverage/test-health.json" }],
    ],
    api: { host: "127.0.0.1" },
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "text-summary", "html", "lcov", "json-summary"],
      include: ["src/**/*.ts"],
      thresholds: { lines: 95, branches: 86, functions: 93, statements: 95 },
    },
  },
});
