import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    api: { host: "127.0.0.1" },
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["src/**/*.ts"],
      exclude: ["src/index.ts"],
    },
  },
});
