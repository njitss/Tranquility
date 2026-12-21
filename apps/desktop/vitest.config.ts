import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  define: {
    __TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET__: JSON.stringify("test-installed-app-client-secret"),
  },
  plugins: [react()],
  test: {
    reporters: [
      "default",
      ["../../scripts/vitest-health-reporter.mjs", { outputFile: "coverage/test-health.json" }],
    ],
    api: { host: "127.0.0.1" },
    include: ["test/**/*.{test.ts,test.tsx}"],
    setupFiles: ["./test/setup.ts"],
    exclude: ["test/e2e/**"],
    coverage: {
      provider: "v8",
      reporter: ["text", "text-summary", "html", "lcov", "json-summary"],
      thresholds: { lines: 91, branches: 86, functions: 95, statements: 91 },
      // Measure all non-vendor desktop TS/TSX logic by default. Keep exclusions limited to
      // generated/type-only declarations and minimal composition-root entrypoints.
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        // Every file listed below is type-only (declarations/interfaces only) with no executable logic.
        "src/**/*.d.ts",
        "src/main/adapters/interfaces.ts",
        "src/main/core/library-backup-storage-port.ts",
        "src/main/core/library-restore-sync-port.ts",
        "src/main/core/sync-storage-port.ts",
        "src/main/core/update-release-checker.ts",
        "src/renderer/src/components/selection/types.ts",
        "src/renderer/src/views/reading-room/types.ts",
        "src/renderer/src/views/voice-design/types.ts",
        // Minimal renderer entrypoint; it only mounts the tested AppShell tree.
        "src/renderer/src/main.tsx",
      ],
    },
  },
});
