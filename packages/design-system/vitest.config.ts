import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    reporters: [
      "default",
      ["../../scripts/vitest-health-reporter.mjs", { outputFile: "coverage/test-health.json" }],
    ],
    api: { host: "127.0.0.1" },
    include: ["test/**/*.{test.ts,test.tsx}"],
    coverage: {
      provider: "v8",
      reporter: ["text", "text-summary", "html", "lcov", "json-summary"],
      thresholds: { lines: 94, branches: 80, functions: 93, statements: 94 },
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        // Generated token data is produced by scripts/build-tokens.mjs.
        "src/generated/**",
        // Barrel re-exports contain no executable logic.
        "src/index.ts",
      ],
    },
  },
});
