import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "apps/desktop/test/e2e",
  testMatch: "**/*.e2e.ts",
  workers: 1,
  timeout: 30_000,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: "list",
});
