import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ElectronApplication,
  type Page,
  _electron as electron,
  expect,
  test,
} from "@playwright/test";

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

async function waitForWindowByUrlSuffix(
  electronApp: ElectronApplication,
  suffix: string,
): Promise<Page> {
  let matched: Page | undefined;
  await expect
    .poll(
      () => {
        matched = electronApp.windows().find((win) => win.url().endsWith(suffix));
        return Boolean(matched);
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  if (!matched) {
    throw new Error(`Expected Electron window ending with "${suffix}" to exist.`);
  }
  return matched;
}

async function launchTranquilityApp(userDataDir: string): Promise<{
  electronApp: ElectronApplication;
  mainPage: Page;
  overlayPage: Page;
}> {
  const electronApp = await electron.launch({
    executablePath: electronExecutablePath,
    args: [mainEntry],
    env: {
      ...process.env,
      TRANQUILITY_MOCK_MODE: "1",
      TRANQUILITY_USER_DATA_DIR: userDataDir,
    },
  });

  await expect
    .poll(() => electronApp.windows().length, { timeout: 15_000 })
    .toBeGreaterThanOrEqual(2);

  const mainPage = await waitForWindowByUrlSuffix(electronApp, "index.html");
  const overlayPage = await waitForWindowByUrlSuffix(electronApp, "overlay.html");
  return { electronApp, mainPage, overlayPage };
}

async function waitForLiveWorkerPid(page: Page): Promise<number> {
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

async function closeAndVerifyWorkerShutdown(
  electronApp: ElectronApplication,
  workerPid: number | null,
): Promise<void> {
  await electronApp.close();
  if (workerPid !== null) {
    await expect.poll(() => isProcessAlive(workerPid), { timeout: 5_000 }).toBe(false);
  }
}

test("Tranquility Electron E2E smoke test in mock mode", async () => {
  const tempUserData = mkdtempSync(join(tmpdir(), "tranquility-e2e-"));
  let activeApp: ElectronApplication | null = null;
  let activeWorkerPid: number | null = null;

  try {
    const firstSession = await launchTranquilityApp(tempUserData);
    activeApp = firstSession.electronApp;
    const { mainPage, overlayPage } = firstSession;

    // Verify Library launches as the default dashboard with LibrarySidebar and Continue Reading.
    const sidebarNav = mainPage.getByRole("navigation", { name: "Library navigation" });
    await expect(sidebarNav).toBeVisible({ timeout: 15_000 });
    await expect(sidebarNav.getByRole("button", { name: /All Books/i })).toHaveAttribute(
      "aria-current",
      "page",
    );

    const librarySection = mainPage.getByRole("region", { name: "Library" });
    await expect(librarySection).toBeVisible();
    const continueReading = mainPage.getByRole("region", { name: "Continue Reading" });
    await expect(continueReading).toBeVisible();
    await expect(continueReading.getByText("The Poetics of Space")).toBeVisible();

    // Open a book into Reading Room, advance a spread, toggle Bookmark and Formatting (Aa), and return to Library.
    await continueReading.getByRole("button", { name: "Resume The Poetics of Space" }).click();

    const readingRoom = mainPage.getByRole("region", { name: "Reading Room" });
    await expect(readingRoom).toBeVisible();
    await expect(readingRoom.getByRole("heading", { name: "The Poetics of Space" })).toBeVisible();
    await expect(readingRoom.locator("#reader-footer").getByText("142 / 143")).toBeVisible();

    await readingRoom.getByRole("button", { name: "Next spread" }).click();
    await expect(
      readingRoom.locator("#reader-header").getByText("VIII. Intimate Immensity"),
    ).toBeVisible();
    await expect(readingRoom.locator("#reader-footer").getByText("183")).toBeVisible();

    const bookmarkBtn = readingRoom.getByRole("button", { name: "Bookmark" });
    await expect(bookmarkBtn).toHaveAttribute("aria-pressed", "false");
    await bookmarkBtn.click();
    await expect(bookmarkBtn).toHaveAttribute("aria-pressed", "true");

    const formattingBtn = readingRoom.getByRole("button", { name: "Formatting (Aa)" });
    await formattingBtn.click();
    const formattingDialog = mainPage.getByRole("dialog", { name: "Themes and Settings" });
    await expect(formattingDialog).toBeVisible();
    await formattingBtn.click();
    await expect(formattingDialog).not.toBeVisible();

    await readingRoom.locator("#reader-header").getByRole("button", { name: "Library" }).click();
    await expect(librarySection).toBeVisible();
    await expect(sidebarNav).toBeVisible();

    // Navigate via LibrarySidebar to Settings, verify live Python worker status, and update a General setting.
    await mainPage.getByRole("button", { name: "Settings", exact: true }).click();
    const settingsSection = mainPage.getByRole("region", { name: "Settings" });
    await expect(settingsSection).toBeVisible({ timeout: 15_000 });
    await expect(mainPage.getByTestId("general-section")).toBeVisible();
    await expect(mainPage.locator("header")).toHaveCount(0);

    activeWorkerPid = await waitForLiveWorkerPid(mainPage);
    await expect(settingsSection.getByText("Connected", { exact: true })).toBeVisible();
    await expect(settingsSection.getByText(String(activeWorkerPid), { exact: true })).toBeVisible();

    // Verify Overlay Pill remains non-focusable and always-on-top.
    await expect(overlayPage.getByTestId("overlay-pill")).toBeVisible();
    const overlayFlags = await activeApp.evaluate(({ BrowserWindow }) => {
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

    const dockSelect = mainPage.getByTestId("general-dock-mode");
    await expect(dockSelect).toHaveValue("menu-bar-only");
    await dockSelect.selectOption("show-when-open");
    await expect(dockSelect).toHaveValue("show-when-open");

    await expect
      .poll(async () => {
        const current = await mainPage.evaluate(() => window.tranquility.getSettings());
        return current.general.dockMode;
      })
      .toBe("show-when-open");

    const persistedJson = JSON.parse(
      readFileSync(join(tempUserData, "settings.json"), "utf-8"),
    ) as {
      general: { dockMode: string };
    };
    expect(persistedJson.general.dockMode).toBe("show-when-open");

    // Close and confirm clean Python worker shutdown (ESRCH) before relaunching to verify persistence.
    await closeAndVerifyWorkerShutdown(activeApp, activeWorkerPid);
    activeApp = null;
    activeWorkerPid = null;

    const secondSession = await launchTranquilityApp(tempUserData);
    activeApp = secondSession.electronApp;
    const relaunchedPage = secondSession.mainPage;

    await expect(
      relaunchedPage.getByRole("navigation", { name: "Library navigation" }),
    ).toBeVisible({ timeout: 15_000 });
    await relaunchedPage.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(relaunchedPage.getByTestId("general-dock-mode")).toHaveValue("show-when-open");

    activeWorkerPid = await waitForLiveWorkerPid(relaunchedPage);
  } finally {
    if (activeApp) {
      await closeAndVerifyWorkerShutdown(activeApp, activeWorkerPid);
    }
    rmSync(tempUserData, { recursive: true, force: true });
  }
});
