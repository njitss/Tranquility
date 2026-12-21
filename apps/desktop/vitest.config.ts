import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  define: {
    __TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET__: JSON.stringify("test-installed-app-client-secret"),
  },
  plugins: [react()],
  test: {
    api: { host: "127.0.0.1" },
    include: ["test/**/*.{test.ts,test.tsx}"],
    setupFiles: ["./test/setup.ts"],
    exclude: ["test/e2e/**"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["src/main/core/**/*.ts", "src/main/adapters/**/*.ts", "src/renderer/src/**/*.tsx"],
      exclude: [
        "src/main/index.ts",
        "src/main/windows/**",
        "src/renderer/src/main.tsx",
        "src/renderer/src/overlay-main.tsx",
      ],
    },
  },
});
