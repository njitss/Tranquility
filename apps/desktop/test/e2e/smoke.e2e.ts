import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, expect, test } from "@playwright/test";

const __dirname = dirname(fileURLToPath(import.meta.url));
const desktopDir = resolve(__dirname, "../..");
const mainEntry = resolve(desktopDir, "out/main/index.js");
const require = createRequire(import.meta.url);
const electronExecutablePath = require("electron") as unknown as string;

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ESRCH") {
      return false;
    }
    throw err;
  }
}

test("Tranquility Electron E2E smoke test in mock mode", async () => {
  const tempUserData = mkdtempSync(join(tmpdir(), "tranquility-e2e-"));
  let workerPid: number | null = null;

  const electronApp = await electron.launch({
    executablePath: electronExecutablePath,
    args: [mainEntry],
    env: {
      ...process.env,
      TRANQUILITY_MOCK_MODE: "1",
      TRANQUILITY_USER_DATA_DIR: tempUserData,
    },
  });

  try {
    // Wait until both Settings (index.html) and Floating Overlay (overlay.html) windows are created.
    await expect
      .poll(() => electronApp.windows().length, { timeout: 15_000 })
      .toBeGreaterThanOrEqual(2);

    const findWindowByUrlSuffix = (suffix: string) =>
      electronApp.windows().find((win) => win.url().endsWith(suffix));

    await expect
      .poll(() => Boolean(findWindowByUrlSuffix("index.html")), { timeout: 10_000 })
      .toBe(true);
    await expect
      .poll(() => Boolean(findWindowByUrlSuffix("overlay.html")), { timeout: 10_000 })
      .toBe(true);

    const settingsPage = findWindowByUrlSuffix("index.html");
    const overlayPage = findWindowByUrlSuffix("overlay.html");
    expect(settingsPage).toBeDefined();
    expect(overlayPage).toBeDefined();
    if (!settingsPage || !overlayPage) {
      throw new Error("Expected both Settings and Overlay windows to exist.");
    }

    // Capture live Python worker PID for clean shutdown verification.
    await expect
      .poll(
        async () => {
          const state = await settingsPage.evaluate(() => window.tranquility.getState());
          if (state.workerHealth?.status === "ok" && state.workerHealth.pid > 0) {
            workerPid = state.workerHealth.pid;
            return workerPid;
          }
          return null;
        },
        { timeout: 15_000 },
      )
      .not.toBeNull();
    expect(isProcessAlive(workerPid as number)).toBe(true);

    // Verify Settings window renders general-section with no <header> and default menu-bar-only dock mode.
    await expect(settingsPage.getByTestId("general-section")).toBeVisible({ timeout: 15_000 });
    await expect(settingsPage.locator("header")).toHaveCount(0);
    await expect(settingsPage.getByTestId("general-dock-mode")).toHaveValue("menu-bar-only");

    // Verify floating overlay BrowserWindow flags (non-focusable, always-on-top).
    const overlayFlags = await electronApp.evaluate(({ BrowserWindow }) => {
      const overlayWin = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith("overlay.html"),
      );
      if (!overlayWin) {
        return null;
      }
      return {
        focusable: overlayWin.isFocusable(),
        alwaysOnTop: overlayWin.isAlwaysOnTop(),
      };
    });
    expect(overlayFlags).toEqual({ focusable: false, alwaysOnTop: true });
  } finally {
    await electronApp.close();
    if (workerPid !== null) {
      await expect.poll(() => isProcessAlive(workerPid as number), { timeout: 5_000 }).toBe(false);
    }
    rmSync(tempUserData, { recursive: true, force: true });
  }
});
