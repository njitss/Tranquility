import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
import { createZipBuffer } from "../helpers/zip-test-helper.js";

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

async function waitForWindowByUrl(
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

async function launchTranquilityApp(userDataDir: string): Promise<{
  electronApp: ElectronApplication;
  mainPage: Page;
  overlayPage: Page;
}> {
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

async function getOverlayWindowState(electronApp: ElectronApplication): Promise<{
  visible: boolean;
  focusable: boolean;
  alwaysOnTop: boolean;
} | null> {
  return electronApp.evaluate(({ BrowserWindow }) => {
    const overlayWin = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith("overlay.html"),
    );
    if (!overlayWin) {
      return null;
    }
    return {
      visible: overlayWin.isVisible(),
      focusable: overlayWin.isFocusable(),
      alwaysOnTop: overlayWin.isAlwaysOnTop(),
    };
  });
}

async function focusWindow(
  electronApp: ElectronApplication,
  kind: "main" | "reader",
): Promise<void> {
  await electronApp.evaluate(({ BrowserWindow }, targetKind) => {
    const readerWin = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes("view=reader"),
    );
    if (!readerWin) {
      return;
    }
    // Emit BrowserWindow focus/blur events directly so headless E2E never steals macOS foreground focus.
    if (targetKind === "main") {
      readerWin.emit("blur");
    } else {
      readerWin.emit("focus");
    }
  }, kind);
}

interface TransientHighlightSnapshot {
  rectCount: number;
  fill: string | null;
  signature: string | null;
}

async function readTransientHighlight(readerPage: Page): Promise<TransientHighlightSnapshot> {
  return readerPage.evaluate(() => {
    const view = document.querySelector("foliate-view") as {
      renderer?: {
        getContents?: () => Array<{
          index: number;
          overlayer?: { element?: SVGSVGElement };
        }>;
      };
    } | null;
    const contents = view?.renderer?.getContents?.() ?? [];
    for (const entry of contents) {
      const svg = entry.overlayer?.element;
      if (!svg) {
        continue;
      }
      const groups = Array.from(svg.querySelectorAll("g"));
      for (const group of groups) {
        const rects = Array.from(group.querySelectorAll("rect"));
        if (rects.length === 0) {
          continue;
        }
        const first = rects[0];
        const sig = `${entry.index}:${rects.length}:${first?.getAttribute("x")}:${first?.getAttribute("y")}:${first?.getAttribute("width")}`;
        return {
          rectCount: rects.length,
          fill: group.getAttribute("fill"),
          signature: sig,
        };
      }
    }
    return { rectCount: 0, fill: null, signature: null };
  });
}

function buildMultiPageEpub(targetPath: string): void {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

  const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Read-Aloud E2E Primer</dc:title>
    <dc:creator>Seneca</dc:creator>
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

  // Put 3 sentences on page 1 (forced break after paragraph 1) and plenty of following paragraphs
  // so natural Read-Aloud advances across both sentences and pages quickly without running out of text.
  const ch1Paragraphs = Array.from({ length: 24 }, (_, idx) => {
    const num = idx + 1;
    const filler =
      "Quiet focus turns ordinary pages into calm study and steady reflection across the room.";
    const pageBreakStyle =
      idx === 0
        ? "break-after: column; page-break-after: always; margin-bottom: 120px;"
        : "margin-bottom: 120px;";
    return `<p style="${pageBreakStyle}">Sentence alpha ${num} begins this passage clearly. ${filler} Sentence beta ${num} follows with calm cadence.</p>`;
  }).join("\n");

  const ch1Xhtml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en" lang="en">
  <body><h1>Chapter One</h1>${ch1Paragraphs}</body>
</html>`;

  const ch2Xhtml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en" lang="en">
  <body><h1>Chapter Two</h1><p>Chapter two opens with a clear breath and steady pace. A second sentence continues calmly. A third sentence concludes the chapter.</p></body>
</html>`;

  writeFileSync(
    targetPath,
    createZipBuffer([
      { name: "META-INF/container.xml", data: containerXml },
      { name: "content.opf", data: opfXml },
      { name: "nav.xhtml", data: navXhtml },
      { name: "ch1.xhtml", data: ch1Xhtml },
      { name: "ch2.xhtml", data: ch2Xhtml },
    ]),
  );
}

test("non-EPUB hides Read-Aloud FAB, Settings displays Speech Engine/Model/Voice/cache controls, and Overlay Pill handles Settings Read-Aloud", async () => {
  test.setTimeout(60_000);
  const tempUserData = mkdtempSync(join(tmpdir(), "tranquility-read-aloud-settings-e2e-"));
  let activeApp: ElectronApplication | null = null;
  let activeWorkerPid: number | null = null;

  try {
    const session = await launchTranquilityApp(tempUserData);
    activeApp = session.electronApp;
    const { mainPage, overlayPage } = session;

    await expect(mainPage.getByRole("region", { name: "Library" })).toBeVisible({
      timeout: 15_000,
    });
    activeWorkerPid = await waitForLiveWorkerPid(mainPage);

    // 1. Overlay Pill stays hidden when idle, non-focusable, and always-on-top.
    await expect
      .poll(() => getOverlayWindowState(activeApp as ElectronApplication), { timeout: 10_000 })
      .toEqual({ visible: false, focusable: false, alwaysOnTop: true });

    // 2. Non-EPUB fixture hides the floating Read-Aloud FAB.
    const continueReading = mainPage.getByRole("region", { name: "Continue Reading" });
    await continueReading.getByRole("button", { name: "Resume The Poetics of Space" }).click();

    const fixtureReaderPage = await waitForWindowByUrl(
      activeApp,
      (url) => url.includes("view=reader"),
      'containing "view=reader"',
    );
    await expect(fixtureReaderPage.getByRole("region", { name: "Reading Room" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(fixtureReaderPage.getByTestId("reader-spread-grid")).toBeVisible({
      timeout: 15_000,
    });
    await expect(fixtureReaderPage.getByTestId("read-aloud-fab")).toHaveCount(0);
    await fixtureReaderPage.close();

    // 3. Settings displays Speech Engine, Model, Voice, and cache/lifecycle controls cleanly.
    await mainPage.getByRole("button", { name: "Settings", exact: true }).click();
    const settingsSection = mainPage.getByRole("region", { name: "Settings" });
    await expect(settingsSection).toBeVisible({ timeout: 15_000 });

    const readAloudSection = settingsSection.getByRole("region", {
      name: "Read-Aloud (Text-to-Speech)",
    });
    await expect(readAloudSection).toBeVisible();

    const engineSelect = readAloudSection.getByLabel("Speech Engine");
    const modelSelect = readAloudSection.getByLabel("Model", { exact: true });
    const voiceSelect = readAloudSection.getByLabel("Voice", { exact: true });

    await expect(engineSelect).toBeVisible();
    await expect(engineSelect).toHaveValue("mock-tts");
    await expect(modelSelect).toBeVisible();
    await expect(modelSelect).toHaveValue("mock-tts-qwen-warm");
    await expect(voiceSelect).toBeVisible();
    await expect(voiceSelect).toHaveValue("alba-en");

    // Verify lifecycle load/unload controls and that in-memory mock models do not show a broken cache row.
    const loadBtn = readAloudSection.getByRole("button", { name: "Load TTS Model" });
    const unloadBtn = readAloudSection.getByRole("button", { name: "Unload" });
    await loadBtn.click();
    await expect(unloadBtn).toBeEnabled({ timeout: 10_000 });
    await expect(readAloudSection.getByText(/Cached Model size:/i)).toHaveCount(0);
    await expect(readAloudSection.getByRole("button", { name: "Delete Cache" })).toHaveCount(0);

    await unloadBtn.click();
    await expect(unloadBtn).toBeDisabled({ timeout: 10_000 });

    // Verify switching Model and Voice persists cleanly.
    await modelSelect.selectOption("mock-tts-light");
    await expect(modelSelect).toHaveValue("mock-tts-light");
    await voiceSelect.selectOption("stijn-nl");
    await expect(voiceSelect).toHaveValue("stijn-nl");
    await modelSelect.selectOption("mock-tts-qwen-warm");
    await voiceSelect.selectOption("alba-en");

    // 4. Overlay Pill appears during Settings Read-Aloud with working Play/Pause and Stop controls.
    await mainPage.evaluate(() =>
      window.tranquility.updateSettings({ tts: { sentencePauseMs: 500 } }),
    );
    const playbackPanel = settingsSection.getByRole("region", {
      name: "Test Streaming Playback Queue",
    });
    const testTextInput = playbackPanel.getByLabel("Test speech text");
    await testTextInput.fill(
      "First sentence in Settings playback. Second sentence keeps the queue active. Third sentence continues smoothly. Fourth sentence finishes the test.",
    );
    await playbackPanel.getByRole("button", { name: "Speak", exact: true }).click();

    await expect
      .poll(() => getOverlayWindowState(activeApp as ElectronApplication), { timeout: 10_000 })
      .toEqual({ visible: true, focusable: false, alwaysOnTop: true });
    await expect(overlayPage.getByTestId("overlay-phase")).toHaveText("speaking", {
      timeout: 10_000,
    });
    await expect(overlayPage.getByTestId("overlay-subtitle")).toContainText(/sentence/i);

    // Pause via Overlay Pill button and verify both Overlay Pill and Settings reflect paused state.
    await overlayPage.getByRole("button", { name: "Pause Read-Aloud" }).click();
    await expect(overlayPage.getByTestId("overlay-phase")).toHaveText("paused", {
      timeout: 10_000,
    });
    await expect(playbackPanel.getByText("Paused", { exact: true })).toBeVisible({
      timeout: 10_000,
    });

    // Resume via Overlay Pill button.
    await overlayPage.getByRole("button", { name: "Play Read-Aloud" }).click();
    await expect(overlayPage.getByTestId("overlay-phase")).toHaveText("speaking", {
      timeout: 10_000,
    });

    // Stop via Overlay Pill button and verify Overlay Pill auto-hides.
    await overlayPage.getByRole("button", { name: "Stop Read-Aloud" }).click();
    await expect(overlayPage.getByTestId("overlay-phase")).toHaveText("idle", {
      timeout: 10_000,
    });
    await expect
      .poll(() => getOverlayWindowState(activeApp as ElectronApplication), { timeout: 10_000 })
      .toEqual({ visible: false, focusable: false, alwaysOnTop: true });
  } finally {
    if (activeApp) {
      await closeAndVerifyWorkerShutdown(activeApp, activeWorkerPid);
    }
    rmSync(tempUserData, { recursive: true, force: true });
  }
});

test("EPUB Reading Room Read-Aloud via FAB and Passage popover with transient highlight, page advance, controls, and Overlay Pill focus rules", async () => {
  test.setTimeout(60_000);
  const tempUserData = mkdtempSync(join(tmpdir(), "tranquility-read-aloud-epub-e2e-"));
  const epubPath = join(tempUserData, "read-aloud-primer.epub");
  buildMultiPageEpub(epubPath);

  let activeApp: ElectronApplication | null = null;
  let activeWorkerPid: number | null = null;

  try {
    const session = await launchTranquilityApp(tempUserData);
    activeApp = session.electronApp;
    const { mainPage, overlayPage } = session;

    await expect(mainPage.getByRole("region", { name: "Library" })).toBeVisible({
      timeout: 15_000,
    });
    activeWorkerPid = await waitForLiveWorkerPid(mainPage);

    // Give mock synthesis realistic chunk latency so 2-sentence lookahead appends into one continuous session.
    await mainPage.evaluate(() =>
      window.tranquility.updateSettings({
        tts: {
          sentencePauseMs: 150,
          providerConfig: {
            "mock-tts": { simulated_latency_ms: 60 },
          },
        },
      }),
    );

    const importRes = (await mainPage.evaluate(
      (path) => window.tranquility.libraryCall({ method: "importEpub", filePath: path }),
      epubPath,
    )) as { status: string; book?: { id: string } };
    expect(importRes.status).toBe("imported");
    const bookId = importRes.book?.id;
    expect(bookId).toBeTruthy();

    const importedCard = mainPage.getByRole("article", { name: "Read-Aloud E2E Primer" });
    await expect(importedCard).toBeVisible({ timeout: 10_000 });

    const readerWindowPromise = activeApp.waitForEvent("window", {
      predicate: (win) => win.url().includes("view=reader"),
    });
    await importedCard.getByRole("button", { name: /Read-Aloud E2E Primer/i }).click();
    const readerPage = await readerWindowPromise;
    await readerPage.waitForLoadState("domcontentloaded");

    const foliateHost = readerPage.getByTestId("foliate-host");
    await expect(foliateHost).toBeVisible({ timeout: 15_000 });
    await expect(foliateHost.locator("foliate-view")).toBeAttached({ timeout: 15_000 });

    const readerFooter = readerPage.locator("#reader-footer");
    await readerPage.getByTestId("reader-footer-zone").hover();
    await expect(readerFooter.getByText(/1 \//)).toBeVisible({ timeout: 15_000 });

    // Floating Read-Aloud FAB is visible on real EPUBs.
    const fab = readerPage.getByTestId("read-aloud-fab");
    await expect(fab).toBeVisible();
    await expect(fab).toHaveAttribute("data-status", "idle");

    // Ensure Reading Room window is focused, then start Read-Aloud from the floating FAB.
    await focusWindow(activeApp, "reader");
    await fab.hover();
    await fab.getByRole("button", { name: "Play Read-Aloud" }).click();
    await expect(fab).toHaveAttribute("data-status", "playing", { timeout: 15_000 });

    // Overlay Pill stays hidden while the owning Reading Room window is focused.
    await expect
      .poll(() => getOverlayWindowState(activeApp as ElectronApplication), { timeout: 10_000 })
      .toEqual({ visible: false, focusable: false, alwaysOnTop: true });

    // Transient active-sentence highlight renders in foliate-view's overlayer SVG.
    let initialHighlight: TransientHighlightSnapshot = {
      rectCount: 0,
      fill: null,
      signature: null,
    };
    await expect
      .poll(
        async () => {
          initialHighlight = await readTransientHighlight(readerPage);
          return initialHighlight.rectCount;
        },
        { timeout: 10_000 },
      )
      .toBeGreaterThan(0);
    expect(initialHighlight.fill).toContain("rgba(");
    expect(initialHighlight.signature).not.toBeNull();

    // Verify transient highlight advances across sentences and turns past page 1 automatically.
    await expect
      .poll(
        async () => {
          const current = await readTransientHighlight(readerPage);
          return current.signature !== null && current.signature !== initialHighlight.signature;
        },
        { timeout: 10_000 },
      )
      .toBe(true);

    await readerPage.getByTestId("reader-footer-zone").hover();
    await expect(readerFooter.getByText(/1 \//)).not.toBeVisible({ timeout: 15_000 });

    // Verify FAB Pause, Speed adjustment, and Play resume.
    await fab.hover();
    await fab.getByRole("button", { name: "Pause Read-Aloud" }).click();
    await expect(fab).toHaveAttribute("data-status", "paused", { timeout: 10_000 });

    const speedBtn = fab.getByRole("button", { name: "Read-Aloud playback speed" });
    await expect(speedBtn).toHaveText("1.0×");
    await speedBtn.click();
    await expect(speedBtn).toHaveText("1.25×");
    await expect
      .poll(async () => (await mainPage.evaluate(() => window.tranquility.getSettings())).tts.speed)
      .toBe(1.25);

    await fab.getByRole("button", { name: "Play Read-Aloud" }).click();
    await expect(fab).toHaveAttribute("data-status", "playing", { timeout: 10_000 });

    // Focusing the main window puts Reading Room Read-Aloud in the background -> Overlay Pill appears.
    await focusWindow(activeApp, "main");
    await expect
      .poll(() => getOverlayWindowState(activeApp as ElectronApplication), { timeout: 10_000 })
      .toEqual({ visible: true, focusable: false, alwaysOnTop: true });
    await expect(overlayPage.getByTestId("overlay-phase")).toHaveText("speaking", {
      timeout: 10_000,
    });

    // Returning focus to the Reading Room hides the Overlay Pill again.
    await focusWindow(activeApp, "reader");
    await expect
      .poll(() => getOverlayWindowState(activeApp as ElectronApplication), { timeout: 10_000 })
      .toEqual({ visible: false, focusable: false, alwaysOnTop: true });

    // Verify FAB Stop returns to idle and clears the transient highlight.
    await fab.hover();
    await fab.getByRole("button", { name: "Stop Read-Aloud" }).click();
    await expect(fab).toHaveAttribute("data-status", "idle", { timeout: 10_000 });
    await expect
      .poll(async () => (await readTransientHighlight(readerPage)).rectCount, { timeout: 10_000 })
      .toBe(0);

    // Start Read-Aloud from the Passage popover ("Read aloud from here").
    const selectedText = await readerPage.evaluate(() => {
      const view = document.querySelector("foliate-view") as {
        renderer?: { getContents?: () => Array<{ doc?: Document }> };
      } | null;
      const doc = view?.renderer?.getContents?.()?.[0]?.doc;
      if (!doc || !doc.defaultView) {
        return null;
      }
      const paragraphs = Array.from(doc.querySelectorAll("p"));
      const targetPara = paragraphs.find((p) => p.textContent?.includes("Sentence beta 2"));
      const textNode = targetPara?.firstChild;
      if (!targetPara || !textNode || textNode.nodeType !== Node.TEXT_NODE) {
        return null;
      }
      const content = textNode.textContent ?? "";
      const marker = "Sentence beta 2";
      const startOffset = content.indexOf(marker);
      if (startOffset < 0) {
        return null;
      }
      const range = doc.createRange();
      range.setStart(textNode, startOffset);
      range.setEnd(textNode, startOffset + marker.length);
      const sel = doc.defaultView.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      doc.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      return marker;
    });
    expect(selectedText).toBe("Sentence beta 2");

    const selectionPopover = readerPage.getByRole("dialog", { name: "Text selection actions" });
    await expect(selectionPopover).toBeVisible({ timeout: 10_000 });
    await selectionPopover.getByRole("button", { name: "Read aloud from here" }).click();
    await expect(selectionPopover).not.toBeVisible({ timeout: 10_000 });
    await expect(fab).toHaveAttribute("data-status", "playing", { timeout: 10_000 });

    // Confirm playback started from the chosen Passage sentence and rendered the transient highlight.
    await expect
      .poll(
        async () => {
          const state = await mainPage.evaluate(() => window.tranquility.getState());
          return state.overlay.subtitle ?? "";
        },
        { timeout: 10_000 },
      )
      .toContain("Sentence beta 2");
    await expect
      .poll(async () => (await readTransientHighlight(readerPage)).rectCount, { timeout: 10_000 })
      .toBeGreaterThan(0);

    await fab.hover();
    await fab.getByRole("button", { name: "Stop Read-Aloud" }).click();
    await expect(fab).toHaveAttribute("data-status", "idle", { timeout: 10_000 });

    // Confirm Read-Aloud created zero persisted Annotations.
    const persistedAnnotations = (await mainPage.evaluate(
      (id) => window.tranquility.libraryCall({ method: "listAnnotations", bookId: id }),
      bookId,
    )) as unknown[];
    expect(persistedAnnotations).toEqual([]);

    await readerPage.close();
  } finally {
    if (activeApp) {
      await closeAndVerifyWorkerShutdown(activeApp, activeWorkerPid);
    }
    rmSync(tempUserData, { recursive: true, force: true });
  }
});
