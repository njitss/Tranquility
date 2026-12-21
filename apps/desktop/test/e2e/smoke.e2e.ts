import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ElectronApplication, type Page, expect, test } from "@playwright/test";
import { createZipBuffer } from "../helpers/zip-test-helper.js";
import {
  closeAndVerifyWorkerShutdown,
  launchTranquilityApp,
  openLibrary,
  waitForLiveWorkerPid,
  waitForWindowByUrl,
} from "./harness.js";

async function assertSidebarLockedToViewport(page: Page): Promise<void> {
  const viewportHeight = await page.evaluate(() => window.innerHeight);
  const sidebar = page.locator('aside[aria-label="Library sidebar"]');
  await expect(sidebar).toBeVisible();
  const box = await sidebar.boundingBox();
  expect(box).not.toBeNull();
  expect(box?.y).toBe(0);
  expect(Math.abs((box?.height ?? 0) - viewportHeight)).toBeLessThanOrEqual(1);
  const paddingTop = await sidebar.evaluate((el) =>
    Number.parseFloat(window.getComputedStyle(el).paddingTop),
  );
  expect(paddingTop).toBeGreaterThanOrEqual(38);
  expect(paddingTop).toBeLessThanOrEqual(40);
}

async function captureScreenshotIfEnabled(page: Page, filename: string): Promise<void> {
  const screenshotDir = process.env.TRANQUILITY_E2E_SCREENSHOT_DIR;
  if (!screenshotDir) {
    return;
  }
  mkdirSync(screenshotDir, { recursive: true });
  await page.screenshot({ path: join(screenshotDir, filename) });
}

test("Tranquility Electron E2E smoke test in mock mode", async () => {
  test.setTimeout(60_000);
  const tempUserData = mkdtempSync(join(tmpdir(), "tranquility-e2e-"));
  let activeApp: ElectronApplication | null = null;
  let activeWorkerPid: number | null = null;

  try {
    const firstSession = await launchTranquilityApp(tempUserData);
    activeApp = firstSession.electronApp;
    const { mainPage, overlayPage } = firstSession;

    // Verify main window native title is "Tranquility" and Home is the default view.
    const mainWindowTitle = await activeApp.evaluate(({ BrowserWindow }) => {
      const mainWin = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith("index.html"),
      );
      return mainWin?.getTitle() ?? null;
    });
    expect(mainWindowTitle).toBe("Tranquility");

    await expect(mainPage.getByRole("heading", { level: 1, name: "Tranquility" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(mainPage.getByText("Select a space to begin")).toBeVisible();
    const sidebarNav = mainPage.getByRole("navigation", { name: "Library navigation" });
    await expect(sidebarNav).toBeVisible();
    await expect(sidebarNav.getByRole("button", { name: "Home" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(mainPage.getByRole("button", { name: /Expand sidebar/i })).toBeVisible();
    await captureScreenshotIfEnabled(mainPage, "home.png");

    await openLibrary(mainPage);
    await expect(sidebarNav.getByRole("button", { name: /All Books/i })).toHaveAttribute(
      "aria-current",
      "page",
    );

    const librarySection = mainPage.getByRole("region", { name: "Library" });
    await expect(librarySection).toBeVisible();
    await expect(mainPage.getByRole("region", { name: "Continue Reading" })).toHaveCount(0);

    const bookCovers = librarySection.getByRole("region", { name: "Book covers" });
    await expect(bookCovers).toBeVisible();
    await expect(bookCovers).toHaveClass(/lg:grid-cols-6/);
    const welcomeCard = bookCovers.getByRole("article", { name: "Welcome to Tranquility" });
    await expect(welcomeCard).toBeVisible();

    // Verify LibrarySidebar is locked at 100% viewport height before and after scrolling <main>.
    await assertSidebarLockedToViewport(mainPage);
    await mainPage.locator("main").evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await assertSidebarLockedToViewport(mainPage);
    await mainPage.locator("main").evaluate((el) => {
      el.scrollTop = 0;
    });

    await captureScreenshotIfEnabled(mainPage, "library.png");

    // Open "Welcome to Tranquility" into a separate Reading Room window while keeping the Library window open.
    await welcomeCard.getByRole("button", { name: /Welcome to Tranquility/i }).click();

    const readerPage = await waitForWindowByUrl(
      activeApp,
      (url) => url.includes("view=reader"),
      'containing "view=reader"',
    );
    await expect(librarySection).toBeVisible();

    const readerWindowTitle = await activeApp.evaluate(({ BrowserWindow }) => {
      const readerWin = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes("view=reader"),
      );
      return readerWin?.getTitle() ?? null;
    });
    expect(readerWindowTitle).toBe("Welcome to Tranquility");

    const readingRoom = readerPage.getByRole("region", { name: "Reading Room" });
    await expect(readingRoom).toBeVisible({ timeout: 15_000 });
    await expect(readingRoom.getByTestId("reader-spread-grid")).toBeVisible({ timeout: 15_000 });

    // Verify Reading Room canvas never overflows vertically and titlebar center remains draggable.
    const layoutMetrics = await readerPage.evaluate(() => {
      const canvas = document.querySelector("[data-testid='reader-canvas']") as HTMLElement;
      const titlebar = document.querySelector("[data-testid='window-titlebar']") as HTMLElement;
      const titlebarStyle = window.getComputedStyle(titlebar) as CSSStyleDeclaration & {
        webkitAppRegion?: string;
      };
      return {
        overflowY: canvas.scrollHeight > canvas.clientHeight,
        titlebarDrag: titlebarStyle.webkitAppRegion ?? "",
      };
    });
    expect(layoutMetrics.overflowY).toBe(false);
    expect(layoutMetrics.titlebarDrag).toBe("drag");

    const readerHeader = readingRoom.locator("#reader-header");
    const readerFooter = readingRoom.locator("#reader-footer");
    await expect(readerHeader).toHaveAttribute("data-visible", "false");
    await expect(readerFooter).toHaveAttribute("data-visible", "false");
    await captureScreenshotIfEnabled(readerPage, "reading-room-idle.png");

    // Hover top zone to reveal #reader-header and verify Library/Focus buttons are absent.
    await readingRoom.getByTestId("reader-header-zone").hover({ position: { x: 128, y: 44 } });
    await expect(readerHeader).toHaveAttribute("data-visible", "true");
    await expect(readerHeader.getByRole("button", { name: "Library" })).toHaveCount(0);
    await expect(readerHeader.getByRole("button", { name: /Focus/i })).toHaveCount(0);

    // Verify revealed header actions are marked no-drag for reliable clicking.
    const formattingBtn = readerHeader.getByRole("button", { name: "Formatting (Aa)" });
    const actionsDrag = await readerPage.evaluate(() => {
      const actions = document.querySelector(
        "[data-testid='reader-header-actions']",
      ) as HTMLElement;
      const style = window.getComputedStyle(actions) as CSSStyleDeclaration & {
        webkitAppRegion?: string;
      };
      return style.webkitAppRegion ?? "";
    });
    expect(actionsDrag).toBe("no-drag");

    // Open Formatting (Aa), verify Zen Mode switch is present, and verify header stays pinned when pointer leaves.
    await formattingBtn.focus();
    await formattingBtn.click();
    const formattingDialog = readerPage.getByRole("dialog", { name: "Themes and Settings" });
    await expect(formattingDialog).toBeVisible();
    await expect(formattingDialog.getByRole("switch", { name: /Zen Mode/i })).toBeVisible();
    await readingRoom.getByTestId("reader-canvas").hover({ position: { x: 200, y: 200 } });
    await expect(readerHeader).toHaveAttribute("data-visible", "true");
    await formattingBtn.click();
    await expect(formattingDialog).not.toBeVisible();
    await readerPage.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    // Hover bottom zone to reveal #reader-footer (without Previous/Next buttons) and advance via side-edge Next page.
    await readingRoom.getByTestId("reader-footer-zone").hover();
    await expect(readerFooter).toHaveAttribute("data-visible", "true");
    await expect(readerFooter).toHaveCSS("opacity", "1");
    await expect(readerFooter.getByRole("button")).toHaveCount(0);
    await expect(readerFooter.getByText("1", { exact: true })).toBeVisible();
    await expect(readerFooter.getByText(/%/)).toHaveCount(0);
    await captureScreenshotIfEnabled(readerPage, "reading-room-hover.png");

    await readingRoom.getByTestId("reader-next-zone").hover();
    const nextPageBtn = readingRoom.getByRole("button", { name: "Next page" });
    await expect(nextPageBtn).toHaveAttribute("data-visible", "true");
    await nextPageBtn.click();

    await readingRoom.getByTestId("reader-footer-zone").hover();
    await expect(readerFooter.getByText("2", { exact: true })).toBeVisible();
    await expect(readerFooter.getByText(/%/)).toHaveCount(0);

    const continueReading = mainPage.getByRole("region", { name: "Continue Reading" });
    await expect(continueReading).toBeVisible({ timeout: 15_000 });
    await expect(continueReading.getByText("Welcome to Tranquility")).toBeVisible();
    await expect(continueReading.getByText(/p\. 2 of 3/)).toBeVisible({ timeout: 15_000 });

    // Close the Reading Room window cleanly while main Library window remains open.
    await readerPage.close();
    await expect
      .poll(() => activeApp?.windows().some((win) => win.url().includes("view=reader")) ?? false, {
        timeout: 10_000,
      })
      .toBe(false);
    await expect(librarySection).toBeVisible();
    await expect(sidebarNav).toBeVisible();

    // Navigate via LibrarySidebar to the Settings modal, verify sidebar height, and check worker status.
    await mainPage.getByRole("button", { name: "Settings", exact: true }).click();
    const settingsDialog = mainPage.getByRole("dialog", { name: "Settings" });
    await expect(settingsDialog).toBeVisible({ timeout: 15_000 });
    await expect(
      settingsDialog.getByRole("navigation", { name: "Settings sections" }),
    ).toBeVisible();
    await expect(settingsDialog.getByTestId("general-section")).toBeVisible();
    await expect(settingsDialog.getByRole("heading", { name: "General" })).toBeVisible();
    await expect(settingsDialog.getByRole("button", { name: "Close Settings" })).toBeVisible();
    // Settings is a modal over the current route: the modal itself has no page header,
    // while the Library workspace remains mounted behind the overlay.
    await expect(settingsDialog.locator("header")).toHaveCount(0);
    await expect(librarySection).toBeVisible();

    await settingsDialog.getByTestId("settings-content").evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await assertSidebarLockedToViewport(mainPage);

    activeWorkerPid = await waitForLiveWorkerPid(mainPage);
    await expect(settingsDialog.getByTestId("worker-offline-banner")).toHaveCount(0);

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
    await openLibrary(relaunchedPage);
    const relaunchedContinue = relaunchedPage.getByRole("region", { name: "Continue Reading" });
    await expect(relaunchedContinue).toBeVisible({ timeout: 15_000 });
    await expect(relaunchedContinue.getByText(/p\. 2 of 3/)).toBeVisible();
    await relaunchedPage.getByRole("button", { name: "Settings", exact: true }).click();
    const relaunchedSettings = relaunchedPage.getByRole("dialog", { name: "Settings" });
    await expect(relaunchedSettings).toBeVisible();
    await expect(relaunchedSettings.getByTestId("general-dock-mode")).toHaveValue("show-when-open");

    activeWorkerPid = await waitForLiveWorkerPid(relaunchedPage);
  } finally {
    try {
      if (activeApp) {
        await closeAndVerifyWorkerShutdown(activeApp, activeWorkerPid);
      }
    } finally {
      rmSync(tempUserData, { recursive: true, force: true });
    }
  }
});

test("real EPUB import, foliate-js Reading Room, formatting, bookmark, and removal", async () => {
  const tempUserData = mkdtempSync(join(tmpdir(), "tranquility-epub-e2e-"));
  const epubPath = join(tempUserData, "e2e-stoic.epub");
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;
  const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>E2E Stoic Notes</dc:title>
    <dc:creator>Zeno</dc:creator>
    <dc:subject>Philosophy</dc:subject>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/><itemref idref="ch2"/></spine>
</package>`;
  const navXhtml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">Chapter One</a></li><li><a href="ch2.xhtml">Chapter Two</a></li></ol></nav></body>
</html>`;
  const para = "Tranquility begins with attention to the present moment. ".repeat(120);
  const ch1Xhtml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <body><h1>Chapter One</h1><p>${para}</p></body>
</html>`;
  const ch2Xhtml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <body><h1>Chapter Two</h1><p>${para}</p></body>
</html>`;
  writeFileSync(
    epubPath,
    createZipBuffer([
      { name: "META-INF/container.xml", data: containerXml },
      { name: "content.opf", data: opfXml },
      { name: "nav.xhtml", data: navXhtml },
      { name: "ch1.xhtml", data: ch1Xhtml },
      { name: "ch2.xhtml", data: ch2Xhtml },
    ]),
  );

  let activeApp: ElectronApplication | null = null;
  let activeWorkerPid: number | null = null;

  try {
    const first = await launchTranquilityApp(tempUserData);
    activeApp = first.electronApp;
    const { mainPage } = first;

    await openLibrary(mainPage);

    const importRes = await mainPage.evaluate(
      (path) => window.tranquility.libraryCall({ method: "importEpub", filePath: path }),
      epubPath,
    );
    expect((importRes as { status: string }).status).toBe("imported");

    const importedCard = mainPage.getByRole("article", { name: "E2E Stoic Notes" });
    await expect(importedCard).toBeVisible({ timeout: 10_000 });

    const readerWindowPromise = activeApp.waitForEvent("window", {
      predicate: (win) => win.url().includes("view=reader"),
    });
    await importedCard.getByRole("button", { name: /E2E Stoic Notes/i }).click();
    const readerPage = await readerWindowPromise;
    await readerPage.waitForLoadState("domcontentloaded");

    const foliateHost = readerPage.getByTestId("foliate-host");
    await expect(foliateHost).toBeVisible({ timeout: 15_000 });
    await expect(foliateHost.locator("foliate-view")).toBeAttached({ timeout: 15_000 });

    // Wait for foliate-view to paginate and emit relocate (viewport-adaptive page counter appears in footer)
    const readerFooter = readerPage.locator("#reader-footer");
    await readerPage.getByTestId("reader-footer-zone").hover();
    await expect(readerFooter.getByRole("button")).toHaveCount(0);
    await expect(readerFooter.getByText(/^1 of \d+$/)).toBeVisible({ timeout: 15_000 });

    // Verify strict renderer CSP meta tag and non-collapsed foliate-view column geometry
    const readerChecks = await readerPage.evaluate(() => {
      const csp =
        document
          .querySelector('meta[http-equiv="Content-Security-Policy"]')
          ?.getAttribute("content") ?? "";
      const view = document.querySelector("foliate-view") as {
        renderer?: { getContents?: () => Array<{ doc?: Document }> };
      } | null;
      const bodyWidth =
        view?.renderer?.getContents?.()?.[0]?.doc?.body?.getBoundingClientRect().width ?? 0;
      return { csp, bodyWidth };
    });
    expect(readerChecks.csp).toContain("script-src 'self'");
    expect(readerChecks.bodyWidth).toBeGreaterThan(200);

    // Jump to Chapter Two via TOC (cross-chapter navigation) and verify section + progress update
    await readerPage.getByTestId("reader-header-zone").hover();
    await readerPage.getByRole("button", { name: "TOC" }).click();
    await readerPage.getByRole("button", { name: /Chapter Two/i }).click();
    await expect
      .poll(
        () =>
          readerPage.evaluate(() => {
            const view = document.querySelector("foliate-view") as {
              renderer?: { getContents?: () => Array<{ index?: number }> };
            } | null;
            return view?.renderer?.getContents?.()?.[0]?.index ?? -1;
          }),
        { timeout: 10_000 },
      )
      .toBe(1);
    await readerPage.getByTestId("reader-footer-zone").hover();
    await expect
      .poll(
        async () => {
          const label = ((await readerFooter.textContent()) ?? "").trim();
          const match = /^(\d+) of (\d+)$/.exec(label);
          return match ? Number(match[1]) : -1;
        },
        { timeout: 10_000 },
      )
      .toBeGreaterThan(1);
    await expect(readerFooter.getByText(/^\d+ of \d+$/)).toBeVisible();

    // Open Formatting (Aa), switch to Obsidian surface, and toggle Bookmark
    await readerPage.getByRole("button", { name: "Formatting (Aa)" }).click();
    const formattingDialog = readerPage.getByRole("dialog", { name: "Themes and Settings" });
    await expect(formattingDialog).toBeVisible();
    const obsidianRadio = formattingDialog.getByRole("radio", { name: /Obsidian/i });
    await expect(obsidianRadio).not.toBeChecked();
    await formattingDialog.getByText("Obsidian", { exact: true }).click();
    await expect(obsidianRadio).toBeChecked();
    await expect(readerPage.getByRole("region", { name: "Reading Room" })).toHaveAttribute(
      "data-reader-surface",
      "obsidian",
    );
    await readerPage.getByRole("button", { name: "Formatting (Aa)" }).click();

    const bookmarkBtn = readerPage.getByRole("button", { name: "Bookmark" });
    await bookmarkBtn.click();
    await expect(bookmarkBtn).toHaveAttribute("aria-pressed", "true");

    await readerPage.close();

    // Delete the imported book immediately via BookOptionsMenu and restore it with Undo
    await importedCard.getByRole("button", { name: "Book options" }).click();
    await mainPage.getByRole("button", { name: "Delete Book" }).click();
    await expect(mainPage.getByRole("alertdialog")).toHaveCount(0);
    await expect(importedCard).toHaveCount(0, { timeout: 10_000 });
    const undoBanner = mainPage.getByRole("status").filter({ hasText: "Deleted 1 book." });
    await expect(undoBanner).toBeVisible();
    await undoBanner.getByRole("button", { name: "Undo" }).click();
    await expect(importedCard).toHaveCount(1, { timeout: 10_000 });
    await expect(mainPage.getByRole("status")).toHaveCount(0);

    activeWorkerPid = await waitForLiveWorkerPid(mainPage);
  } finally {
    try {
      if (activeApp) {
        await closeAndVerifyWorkerShutdown(activeApp, activeWorkerPid);
      }
    } finally {
      rmSync(tempUserData, { recursive: true, force: true });
    }
  }
});
