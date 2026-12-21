import { existsSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ElectronApplication,
  type Page,
  _electron as electron,
  expect,
} from "@playwright/test";

const __dirname = dirname(fileURLToPath(import.meta.url));
const desktopDir = resolve(__dirname, "../..");
const mainEntry = resolve(desktopDir, "out/main/index.js");
const require = createRequire(import.meta.url);
const electronExecutablePath = require("electron") as unknown as string;

export function isProcessAlive(pid: number): boolean {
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

export async function openLibrary(page: Page): Promise<void> {
  const libraryPill = page.locator("main").getByRole("button", { name: "Library", exact: true });
  await expect(libraryPill).toBeVisible({ timeout: 15_000 });
  await libraryPill.click();
  await expect(page.getByRole("region", { name: "Library" })).toBeVisible({ timeout: 15_000 });
  const expandButton = page.getByRole("button", { name: /Expand sidebar/i });
  if ((await expandButton.count()) > 0) {
    await expandButton.click();
  }
}

export async function waitForWindowByUrl(
  electronApp: ElectronApplication,
  predicate: (url: string) => boolean,
  description: string,
): Promise<Page> {
  let matched: Page | undefined;
  await expect
    .poll(
      () => {
        matched = electronApp.windows().find((win) => predicate(win.url()));
        return Boolean(matched);
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  if (!matched) {
    throw new Error(`Expected Electron window (${description}) to exist.`);
  }
  return matched;
}

export async function launchTranquilityApp(userDataDir: string): Promise<{
  electronApp: ElectronApplication;
  mainPage: Page;
  overlayPage: Page;
}> {
  const settingsPath = join(userDataDir, "settings.json");
  if (!existsSync(settingsPath)) {
    writeFileSync(
      settingsPath,
      JSON.stringify({
        stt: { providerId: "mock-stt", modelId: "mock-stt-base" },
        tts: { providerId: "mock-tts", modelId: "mock-tts-qwen-warm", voiceId: "alba-en" },
      }),
      "utf-8",
    );
  }
  const electronApp = await electron.launch({
    executablePath: electronExecutablePath,
    args: ["--mute-audio", mainEntry],
    env: {
      ...process.env,
      TRANQUILITY_MOCK_MODE: "1",
      TRANQUILITY_E2E_HEADLESS: "1",
      TRANQUILITY_USER_DATA_DIR: userDataDir,
    },
  });

  try {
    await expect
      .poll(() => electronApp.windows().length, { timeout: 15_000 })
      .toBeGreaterThanOrEqual(2);

    const mainPage = await waitForWindowByUrl(
      electronApp,
      (url) => url.endsWith("index.html"),
      'ending with "index.html"',
    );
    const overlayPage = await waitForWindowByUrl(
      electronApp,
      (url) => url.endsWith("overlay.html"),
      'ending with "overlay.html"',
    );
    return { electronApp, mainPage, overlayPage };
  } catch (error) {
    await electronApp.close().catch(() => {});
    throw error;
  }
}

export async function waitForLiveWorkerPid(page: Page): Promise<number> {
  let pid: number | null = null;
  await expect
    .poll(
      async () => {
        const state = await page.evaluate(() => window.tranquility.getState());
        if (state.workerHealth?.status === "ok" && state.workerHealth.pid > 0) {
          pid = state.workerHealth.pid;
          return pid;
        }
        return null;
      },
      { timeout: 15_000 },
    )
    .not.toBeNull();
  if (pid === null) {
    throw new Error("Expected live Python worker PID from getState().");
  }
  expect(isProcessAlive(pid)).toBe(true);
  return pid;
}

export async function closeAndVerifyWorkerShutdown(
  electronApp: ElectronApplication,
  workerPid: number | null,
): Promise<void> {
  await electronApp.close();
  if (workerPid !== null) {
    await expect.poll(() => isProcessAlive(workerPid), { timeout: 5_000 }).toBe(false);
  }
}
