import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ElectronApplication, type Locator, type Page, expect, test } from "@playwright/test";
import { createZipBuffer } from "../helpers/zip-test-helper.js";
import {
  closeAndVerifyWorkerShutdown,
  launchTranquilityApp,
  waitForLiveWorkerPid,
  waitForWindowByUrl,
} from "./harness.js";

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

async function clickFabButton(fab: Locator, name: string): Promise<void> {
  const btn = fab.getByRole("button", { name });
  await fab.hover();
  await btn.focus();
  await btn.click();
}

interface TransientHighlightSnapshot {
  rectCount: number;
  fill: string | null;
  groupOpacity: string;
  signature: string | null;
  firstRect: { x: number; y: number; width: number; height: number; rx: number | null } | null;
}

async function readTransientHighlight(readerPage: Page): Promise<TransientHighlightSnapshot> {
  return readerPage.evaluate(() => {
    const view = document.querySelector("foliate-view") as
      | (HTMLElement & {
          renderer?: {
            getContents?: () => Array<{
              index: number;
              overlayer?: { element?: SVGSVGElement };
            }>;
          };
        })
      | null;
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
        const x = Number(first?.getAttribute("x") ?? Number.NaN);
        const y = Number(first?.getAttribute("y") ?? Number.NaN);
        const width = Number(first?.getAttribute("width") ?? Number.NaN);
        const height = Number(first?.getAttribute("height") ?? Number.NaN);
        const rawRx = first?.getAttribute("rx");
        const rx = rawRx !== null && rawRx !== undefined ? Number(rawRx) : Number.NaN;
        const sig = `${entry.index}:${rects.length}:${first?.getAttribute("x")}:${first?.getAttribute("y")}:${first?.getAttribute("width")}`;
        return {
          rectCount: rects.length,
          fill: group.getAttribute("fill"),
          groupOpacity: window.getComputedStyle(group).opacity,
          signature: sig,
          firstRect:
            Number.isFinite(x) &&
            Number.isFinite(y) &&
            Number.isFinite(width) &&
            Number.isFinite(height)
              ? { x, y, width, height, rx: Number.isFinite(rx) ? rx : null }
              : null,
        };
      }
    }
    return { rectCount: 0, fill: null, groupOpacity: "", signature: null, firstRect: null };
  });
}

async function readParagraphFirstRect(
  readerPage: Page,
  prefix: string,
): Promise<{ x: number; y: number; width: number; height: number } | null> {
  return readerPage.evaluate((needle) => {
    const view = document.querySelector("foliate-view") as {
      renderer?: { getContents?: () => Array<{ doc?: Document }> };
    } | null;
    const doc = view?.renderer?.getContents?.()?.[0]?.doc;
    if (!doc) {
      return null;
    }
    const para = Array.from(doc.querySelectorAll("p")).find((el) =>
      (el.textContent ?? "").trim().startsWith(needle),
    );
    if (!para) {
      return null;
    }
    const range = doc.createRange();
    range.selectNodeContents(para);
    const rect = Array.from(range.getClientRects()).find((r) => r.width >= 1 && r.height >= 1);
    if (!rect) {
      return null;
    }
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  }, prefix);
}

async function readPaginatorMetrics(
  readerPage: Page,
): Promise<{ page: number; pages: number } | null> {
  return readerPage.evaluate(() => {
    const view = document.querySelector("foliate-view") as {
      renderer?: { page?: number; pages?: number };
    } | null;
    if (!view?.renderer || typeof view.renderer.page !== "number") {
      return null;
    }
    return {
      page: view.renderer.page,
      pages: view.renderer.pages ?? 0,
    };
  });
}

async function expectTransientHighlightAtPrefix(
  readerPage: Page,
  prefix: string,
  timeout = 10_000,
): Promise<{
  highlight: TransientHighlightSnapshot;
  targetRect: { x: number; y: number; width: number; height: number };
}> {
  let highlight: TransientHighlightSnapshot | null = null;
  let targetRect: { x: number; y: number; width: number; height: number } | null = null;
  await expect
    .poll(
      async () => {
        highlight = await readTransientHighlight(readerPage);
        targetRect = await readParagraphFirstRect(readerPage, prefix);
        if (!highlight.firstRect || !targetRect) {
          return false;
        }
        return (
          Math.abs(highlight.firstRect.x - (targetRect.x - 4)) <= 2 &&
          Math.abs(highlight.firstRect.y - (targetRect.y - 3)) <= 2
        );
      },
      { timeout },
    )
    .toBe(true);
  if (!highlight?.firstRect || !targetRect) {
    throw new Error(`Expected transient Read-Aloud Highlight near "${prefix}".`);
  }
  return { highlight, targetRect };
}

function buildSingleChapterMultiPageEpub(targetPath: string): void {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

  const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Single Chapter Multi-Page Study</dc:title>
    <dc:creator>Marcus</dc:creator>
    <dc:subject>Philosophy</dc:subject>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;

  const navXhtml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">Chapter One</a></li></ol></nav></body>
</html>`;

  const paragraphs = Array.from({ length: 28 }, (_, idx) => {
    const num = idx + 1;
    return `<p style="min-height: 40vh; padding-bottom: 48px;">Passage ${num} describes steady attention along the quiet cedar desk while daylight shifts slowly across the wooden floor and brass lamp.</p>`;
  }).join("\n");

  const ch1Xhtml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en" lang="en">
  <body>${paragraphs}</body>
</html>`;

  writeFileSync(
    targetPath,
    createZipBuffer([
      { name: "META-INF/container.xml", data: containerXml },
      { name: "content.opf", data: opfXml },
      { name: "nav.xhtml", data: navXhtml },
      { name: "ch1.xhtml", data: ch1Xhtml },
    ]),
  );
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
  <body>${ch1Paragraphs}</body>
</html>`;

  const ch2Xhtml = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en" lang="en">
  <body><p>Chapter two opens with a clear breath and steady pace. A second sentence continues calmly. A third sentence concludes the chapter.</p></body>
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

test("EPUB Reading Room Read-Aloud Paragraph FAB controls jump by Paragraph while playing and paused", async () => {
  test.setTimeout(60_000);
  const tempUserData = mkdtempSync(join(tmpdir(), "tranquility-read-aloud-paragraph-e2e-"));
  const epubPath = join(tempUserData, "read-aloud-paragraphs.epub");
  buildMultiPageEpub(epubPath);

  let activeApp: ElectronApplication | null = null;
  let activeWorkerPid: number | null = null;

  try {
    const session = await launchTranquilityApp(tempUserData);
    activeApp = session.electronApp;
    const { mainPage } = session;

    await expect(mainPage.getByRole("region", { name: "Library" })).toBeVisible({
      timeout: 15_000,
    });
    activeWorkerPid = await waitForLiveWorkerPid(mainPage);

    await mainPage.evaluate(() =>
      window.tranquility.updateSettings({
        tts: {
          sentencePauseMs: 5000,
          providerConfig: {
            "mock-tts": { simulated_latency_ms: 40, hold_sentences: true },
          },
        },
      }),
    );

    const importRes = (await mainPage.evaluate(
      (path) => window.tranquility.libraryCall({ method: "importEpub", filePath: path }),
      epubPath,
    )) as { status: string };
    expect(importRes.status).toBe("imported");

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

    const fab = readerPage.getByTestId("read-aloud-fab");
    await expect(fab).toBeVisible();
    await expect(fab).toHaveAttribute("data-status", "idle");
    await fab.hover();

    const prevParagraphBtn = fab.getByRole("button", { name: "Previous paragraph" });
    const nextParagraphBtn = fab.getByRole("button", { name: "Next paragraph" });
    await expect(prevParagraphBtn).toBeVisible();
    await expect(prevParagraphBtn).toHaveAttribute("title", "Previous paragraph");
    await expect(nextParagraphBtn).toHaveAttribute("title", "Next paragraph");
    await expect(prevParagraphBtn).toBeDisabled();
    await expect(nextParagraphBtn).toBeDisabled();

    await focusWindow(activeApp, "reader");
    await clickFabButton(fab, "Play Read-Aloud");
    await expect(fab).toHaveAttribute("data-status", "playing", { timeout: 15_000 });
    await expect(prevParagraphBtn).toBeEnabled();
    await expect(nextParagraphBtn).toBeEnabled();

    const readOverlaySubtitle = async (): Promise<string> =>
      (
        (await mainPage.evaluate(() => window.tranquility.getState())).overlay.subtitle ?? ""
      ).trim();

    let initialParagraph = 0;
    await expect
      .poll(
        async () => {
          const match = /^Sentence alpha (\d+) begins/.exec(await readOverlaySubtitle());
          if (match?.[1]) {
            initialParagraph = Number(match[1]);
          }
          return initialParagraph;
        },
        { timeout: 10_000 },
      )
      .toBeGreaterThan(0);

    // Next Paragraph while playing interrupts and speaks the next Paragraph's first sentence.
    await clickFabButton(fab, "Next paragraph");
    const paragraphNumber = initialParagraph + 1;
    await expect
      .poll(readOverlaySubtitle, { timeout: 10_000 })
      .toContain(`Sentence alpha ${paragraphNumber} begins`);

    // Advance mid-Paragraph to the filler sentence, then Next Paragraph skips the remaining sentence.
    await clickFabButton(fab, "Next sentence");
    await expect
      .poll(readOverlaySubtitle, { timeout: 10_000 })
      .toContain("Quiet focus turns ordinary pages");

    await clickFabButton(fab, "Next paragraph");
    const nextParagraphStart = `Sentence alpha ${paragraphNumber + 1} begins`;
    await expect.poll(readOverlaySubtitle, { timeout: 10_000 }).toContain(nextParagraphStart);

    // Previous Paragraph while playing steps back to the prior Paragraph start.
    await clickFabButton(fab, "Previous paragraph");
    await expect
      .poll(readOverlaySubtitle, { timeout: 10_000 })
      .toContain(`Sentence alpha ${paragraphNumber} begins`);
    await expect(fab).toHaveAttribute("data-status", "playing");
    await clickFabButton(fab, "Next paragraph");
    await expect.poll(readOverlaySubtitle, { timeout: 10_000 }).toContain(nextParagraphStart);

    // Paused Next Paragraph moves highlight/position to the target first sentence and stays paused.
    await clickFabButton(fab, "Pause Read-Aloud");
    await expect(fab).toHaveAttribute("data-status", "paused", { timeout: 10_000 });
    await clickFabButton(fab, "Next paragraph");
    await expect(fab).toHaveAttribute("data-status", "paused");
    const pausedTargetPrefix = `Sentence alpha ${paragraphNumber + 2} `;
    await expectTransientHighlightAtPrefix(readerPage, pausedTargetPrefix);

    // Paused Previous Paragraph steps back to the prior Paragraph start without leaving paused.
    await clickFabButton(fab, "Previous paragraph");
    await expect(fab).toHaveAttribute("data-status", "paused");
    await expectTransientHighlightAtPrefix(readerPage, `Sentence alpha ${paragraphNumber + 1} `);

    // Play resumes from the paused-Paragraph target.
    await clickFabButton(fab, "Resume Read-Aloud");
    await expect(fab).toHaveAttribute("data-status", "playing", { timeout: 10_000 });
    await expect
      .poll(readOverlaySubtitle, { timeout: 10_000 })
      .toContain(`Sentence alpha ${paragraphNumber + 1} begins`);

    await clickFabButton(fab, "Stop Read-Aloud");
    await expect(fab).toHaveAttribute("data-status", "idle", { timeout: 10_000 });
    await expect(prevParagraphBtn).toBeDisabled();
    await expect(nextParagraphBtn).toBeDisabled();
    await readerPage.close();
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
    const bookCovers = mainPage.getByRole("region", { name: "Book covers" });
    await bookCovers.getByRole("button", { name: /Welcome to Tranquility/i }).click();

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

    // 3. Settings modal displays unified Speech Engine, Voice, and cache/lifecycle controls cleanly.
    await mainPage.getByRole("button", { name: "Settings", exact: true }).click();
    const settingsDialog = mainPage.getByRole("dialog", { name: "Settings" });
    await expect(settingsDialog).toBeVisible({ timeout: 15_000 });
    await settingsDialog.getByRole("button", { name: "Read-Aloud (TTS)" }).click();

    const readAloudSection = settingsDialog.getByTestId("read-aloud-section");
    await expect(readAloudSection).toBeVisible();
    await readAloudSection.getByRole("button", { name: "Provider & Voice" }).click();

    const engineSelect = readAloudSection.getByLabel("Speech Engine");
    const voiceSelect = readAloudSection.getByLabel("Voice", { exact: true });

    await expect(engineSelect).toBeVisible();
    await expect(engineSelect).toHaveValue("mock-tts::mock-tts-qwen-warm");
    await expect(readAloudSection.getByLabel("Model", { exact: true })).toHaveCount(0);
    await expect(voiceSelect).toBeVisible();
    await expect(voiceSelect).toHaveValue("alba-en");

    // Verify lifecycle load/unload controls show only the applicable action and that in-memory mock models do not show a broken cache row.
    const loadBtn = readAloudSection.getByRole("button", { name: "Load", exact: true });
    await expect(readAloudSection.getByRole("button", { name: "Unload", exact: true })).toHaveCount(
      0,
    );
    await loadBtn.click();
    const unloadBtn = readAloudSection.getByRole("button", { name: "Unload", exact: true });
    await expect(unloadBtn).toBeEnabled({ timeout: 10_000 });
    await expect(readAloudSection.getByRole("button", { name: "Load", exact: true })).toHaveCount(
      0,
    );
    await expect(readAloudSection.getByText(/Cached/i)).toHaveCount(0);
    await expect(readAloudSection.getByRole("button", { name: "Delete Cache" })).toHaveCount(0);

    await unloadBtn.click();
    await expect(readAloudSection.getByRole("button", { name: "Load", exact: true })).toBeEnabled({
      timeout: 10_000,
    });
    await expect(unloadBtn).toHaveCount(0);

    // Verify switching unified Speech Engine and Voice persists cleanly.
    await engineSelect.selectOption("mock-tts::mock-tts-light");
    await expect(engineSelect).toHaveValue("mock-tts::mock-tts-light");
    await voiceSelect.selectOption("stijn-nl");
    await expect(voiceSelect).toHaveValue("stijn-nl");
    await engineSelect.selectOption("mock-tts::mock-tts-qwen-warm");
    await voiceSelect.selectOption("alba-en");

    // 4. Overlay Pill appears during Settings Read-Aloud with working Play/Pause and Stop controls.
    await mainPage.evaluate(() =>
      window.tranquility.updateSettings({
        tts: {
          sentencePauseMs: 500,
          providerConfig: {
            "mock-tts": { simulated_latency_ms: 80, hold_sentences: true },
          },
        },
      }),
    );
    await readAloudSection.getByRole("button", { name: "Tune your model" }).click();
    const playbackPanel = settingsDialog.getByTestId("test-playback-card");
    const testTextInput = playbackPanel.getByLabel("Test Playback");
    await testTextInput.fill(
      "First sentence in Settings playback. Second sentence keeps the queue active. Third sentence continues smoothly. Fourth sentence maintains steady cadence. Fifth sentence provides generous runway. Sixth sentence finishes the test.",
    );
    await playbackPanel.getByRole("button", { name: "Play", exact: true }).click();

    await expect
      .poll(() => getOverlayWindowState(activeApp as ElectronApplication), { timeout: 10_000 })
      .toEqual({ visible: true, focusable: false, alwaysOnTop: true });
    await expect(overlayPage.getByTestId("overlay-phase")).toHaveText("speaking", {
      timeout: 10_000,
    });
    await expect(overlayPage.getByTestId("overlay-subtitle")).toContainText(/sentence/i);

    // Pause via Overlay Pill button and verify Overlay Pill reflects paused state.
    await overlayPage.getByRole("button", { name: "Pause Read-Aloud" }).click();
    await expect(overlayPage.getByTestId("overlay-phase")).toHaveText("paused", {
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
    try {
      if (activeApp) {
        await closeAndVerifyWorkerShutdown(activeApp, activeWorkerPid);
      }
    } finally {
      rmSync(tempUserData, { recursive: true, force: true });
    }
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

    // Give mock synthesis realistic chunk latency so 4-sentence lookahead appends into one continuous session.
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
    await expect(readerFooter.getByText(/^1 of \d+$/)).toBeVisible({ timeout: 15_000 });

    // Floating Read-Aloud FAB is visible on real EPUBs.
    const fab = readerPage.getByTestId("read-aloud-fab");
    await expect(fab).toBeVisible();
    await expect(fab).toHaveAttribute("data-status", "idle");

    // Ensure Reading Room window is focused, then start Read-Aloud from the floating FAB.
    await focusWindow(activeApp, "reader");
    await clickFabButton(fab, "Play Read-Aloud");
    await expect(fab).toHaveAttribute("data-status", "playing", { timeout: 15_000 });

    // Overlay Pill stays hidden while the owning Reading Room window is focused.
    await expect
      .poll(() => getOverlayWindowState(activeApp as ElectronApplication), { timeout: 10_000 })
      .toEqual({ visible: false, focusable: false, alwaysOnTop: true });

    // Transient active-sentence highlight renders in foliate-view's overlayer SVG.
    let initialHighlight: TransientHighlightSnapshot = {
      rectCount: 0,
      fill: null,
      groupOpacity: "",
      signature: null,
      firstRect: null,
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
    expect(["#597D58", "#A9D1A6"]).toContain(initialHighlight.fill);
    expect(["0.32", "0.3"]).toContain(initialHighlight.groupOpacity);
    expect(initialHighlight.firstRect?.rx).toBe(4);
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
    await expect(readerFooter.getByText(/^1 of \d+$/)).not.toBeVisible({ timeout: 15_000 });

    // Verify FAB Pause, Speed adjustment, and Play resume.
    await clickFabButton(fab, "Pause Read-Aloud");
    await expect(fab).toHaveAttribute("data-status", "paused", { timeout: 10_000 });

    const speedBtn = fab.getByRole("button", { name: "Read-Aloud playback speed" });
    await expect(speedBtn).toHaveText("1.0×");
    await clickFabButton(fab, "Read-Aloud playback speed");
    await expect(speedBtn).toHaveText("1.25×");
    // FAB speed cycles a per-book override and leaves global Settings speed untouched.
    const settingsAfterSpeed = await mainPage.evaluate(() => window.tranquility.getSettings());
    expect(settingsAfterSpeed.tts.speed).toBe(1.0);
    await expect
      .poll(async () =>
        mainPage.evaluate(
          (id) =>
            window.tranquility.libraryCall?.({
              method: "getNarrationSettings",
              bookId: id,
            }),
          bookId as string,
        ),
      )
      .toMatchObject({ speed: 1.25 });

    await clickFabButton(fab, "Resume Read-Aloud");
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
    await clickFabButton(fab, "Stop Read-Aloud");
    await expect(fab).toHaveAttribute("data-status", "idle", { timeout: 10_000 });
    await expect
      .poll(async () => (await readTransientHighlight(readerPage)).rectCount, { timeout: 10_000 })
      .toBe(0);

    // Hold the selected Passage sentence during verification instead of racing short pause timers.
    await mainPage.evaluate(() =>
      window.tranquility.updateSettings({
        tts: {
          providerConfig: {
            "mock-tts": { simulated_latency_ms: 60, hold_sentences: true },
          },
        },
      }),
    );

    // Start Read-Aloud from the Passage popover ("Start dictation from here").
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
    await selectionPopover.getByRole("button", { name: "Start dictation from here" }).click();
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

    await clickFabButton(fab, "Stop Read-Aloud");
    await expect(fab).toHaveAttribute("data-status", "idle", { timeout: 10_000 });

    // Confirm Read-Aloud created zero persisted Annotations.
    const persistedAnnotations = (await mainPage.evaluate(
      (id) => window.tranquility.libraryCall({ method: "listAnnotations", bookId: id }),
      bookId,
    )) as unknown[];
    expect(persistedAnnotations).toEqual([]);

    await readerPage.close();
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

test("multi-page single-chapter EPUB updates live page counter, auto-turns page on Read-Aloud, and steps back directly on Previous sentence", async () => {
  test.setTimeout(60_000);
  const tempUserData = mkdtempSync(join(tmpdir(), "tranquility-read-aloud-multipage-e2e-"));
  const epubPath = join(tempUserData, "single-chapter-multipage.epub");
  buildSingleChapterMultiPageEpub(epubPath);

  let activeApp: ElectronApplication | null = null;
  let activeWorkerPid: number | null = null;

  try {
    const session = await launchTranquilityApp(tempUserData);
    activeApp = session.electronApp;
    const { mainPage } = session;

    await expect(mainPage.getByRole("region", { name: "Library" })).toBeVisible({
      timeout: 15_000,
    });
    activeWorkerPid = await waitForLiveWorkerPid(mainPage);

    await mainPage.evaluate(() =>
      window.tranquility.updateSettings({
        tts: {
          sentencePauseMs: 500,
          providerConfig: {
            "mock-tts": { simulated_latency_ms: 40 },
          },
        },
      }),
    );

    const importRes = (await mainPage.evaluate(
      (path) => window.tranquility.libraryCall({ method: "importEpub", filePath: path }),
      epubPath,
    )) as { status: string };
    expect(importRes.status).toBe("imported");

    const importedCard = mainPage.getByRole("article", { name: "Single Chapter Multi-Page Study" });
    await expect(importedCard).toBeVisible({ timeout: 10_000 });

    const readerWindowPromise = activeApp.waitForEvent("window", {
      predicate: (win) => win.url().includes("view=reader"),
    });
    await importedCard.getByRole("button", { name: /Single Chapter Multi-Page Study/i }).click();
    const readerPage = await readerWindowPromise;
    await readerPage.waitForLoadState("domcontentloaded");

    const foliateHost = readerPage.getByTestId("foliate-host");
    await expect(foliateHost).toBeVisible({ timeout: 15_000 });
    await expect(foliateHost.locator("foliate-view")).toBeAttached({ timeout: 15_000 });

    // 1. Footer shows live whole-book "X of Y" and increments by exactly 1 on Next page turn.
    const readerFooter = readerPage.locator("#reader-footer");
    await readerPage.getByTestId("reader-footer-zone").hover();
    const pageLabel = readerFooter.getByText(/^1 of \d+$/);
    await expect(pageLabel).toBeVisible({ timeout: 15_000 });

    const initialLabelText = (await pageLabel.textContent()) ?? "";
    const totalMatch = /^1 of (\d+)$/.exec(initialLabelText.trim());
    expect(totalMatch).not.toBeNull();
    const totalBookPages = Number(totalMatch?.[1]);
    expect(totalBookPages).toBeGreaterThanOrEqual(2);

    const initialMetrics = await readPaginatorMetrics(readerPage);
    expect(initialMetrics?.page).toBe(1);
    expect((initialMetrics?.pages ?? 0) - 2).toBe(totalBookPages);

    await readerPage.getByTestId("reader-next-zone").hover();
    await readerPage.getByRole("button", { name: "Next page" }).click();

    await readerPage.getByTestId("reader-footer-zone").hover();
    await expect(readerFooter.getByText(`2 of ${totalBookPages}`, { exact: true })).toBeVisible({
      timeout: 10_000,
    });
    await expect
      .poll(async () => (await readPaginatorMetrics(readerPage))?.page, { timeout: 10_000 })
      .toBe(2);

    // Return to page 1 before starting Read-Aloud (foliate-paginator locks rapid turns for 100ms).
    await readerPage.getByTestId("reader-prev-zone").hover();
    const prevPageBtn = readerPage.getByRole("button", { name: "Previous page" });
    await expect(async () => {
      if ((await readPaginatorMetrics(readerPage))?.page !== 1) {
        await prevPageBtn.click();
      }
      expect((await readPaginatorMetrics(readerPage))?.page).toBe(1);
    }).toPass({ timeout: 10_000 });

    // 2. Playing Read-Aloud across the page boundary inside ch1.xhtml turns foliate-paginator from page 1 to >= 2.
    const fab = readerPage.getByTestId("read-aloud-fab");
    await focusWindow(activeApp, "reader");
    await clickFabButton(fab, "Play Read-Aloud");
    await expect(fab).toHaveAttribute("data-status", "playing", { timeout: 15_000 });

    await expect
      .poll(async () => (await readPaginatorMetrics(readerPage))?.page ?? 0, { timeout: 25_000 })
      .toBeGreaterThanOrEqual(2);

    await readerPage.getByTestId("reader-footer-zone").hover();
    await expect(
      readerFooter.getByText(new RegExp(`^(?:[2-9]|[1-9]\\d+) of ${totalBookPages}$`)),
    ).toBeVisible({ timeout: 10_000 });

    // 3. Transient highlight matches the playing sentence and Previous sentence steps directly back to K - 1.
    await clickFabButton(fab, "Pause Read-Aloud");
    await expect(fab).toHaveAttribute("data-status", "paused", { timeout: 10_000 });

    // Hold sentences until explicit navigation so Next -> verify -> Previous cannot race timers.
    await mainPage.evaluate(() =>
      window.tranquility.updateSettings({
        tts: {
          sentencePauseMs: 2500,
          providerConfig: {
            "mock-tts": { simulated_latency_ms: 40, hold_sentences: true },
          },
        },
      }),
    );

    await clickFabButton(fab, "Next sentence");
    await expect(fab).toHaveAttribute("data-status", "playing", { timeout: 10_000 });

    let playingSubtitle = "";
    await expect
      .poll(
        async () => {
          const state = await mainPage.evaluate(() => window.tranquility.getState());
          playingSubtitle = state.overlay.subtitle ?? "";
          return /^Passage \d+ /.test(playingSubtitle);
        },
        { timeout: 10_000 },
      )
      .toBe(true);

    const playingNumMatch = /^Passage (\d+) /.exec(playingSubtitle);
    const playingNum = Number(playingNumMatch?.[1]);
    expect(playingNum).toBeGreaterThanOrEqual(2);

    const { highlight: activeHighlight, targetRect: playingDomRect } =
      await expectTransientHighlightAtPrefix(readerPage, `Passage ${playingNum} `);
    expect(["#597D58", "#A9D1A6"]).toContain(activeHighlight.fill);
    expect(["0.32", "0.3"]).toContain(activeHighlight.groupOpacity);
    expect(activeHighlight.firstRect?.rx).toBe(4);
    expect(
      Math.abs((activeHighlight.firstRect?.x ?? 0) - (playingDomRect.x - 4)),
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs((activeHighlight.firstRect?.y ?? 0) - (playingDomRect.y - 3)),
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs((activeHighlight.firstRect?.width ?? 0) - (playingDomRect.width + 8)),
    ).toBeLessThanOrEqual(2);
    expect(activeHighlight.firstRect?.height ?? 0).toBeGreaterThan(playingDomRect.height + 4);

    // Click FAB Previous sentence -> must step directly back to Passage (K - 1), not repeat Passage K.
    await clickFabButton(fab, "Previous sentence");

    const expectedPrevPrefix = `Passage ${playingNum - 1} `;
    await expect
      .poll(
        async () => {
          const state = await mainPage.evaluate(() => window.tranquility.getState());
          return state.overlay.subtitle ?? "";
        },
        { timeout: 10_000 },
      )
      .toContain(expectedPrevPrefix);

    const { highlight: prevHighlight, targetRect: prevDomRect } =
      await expectTransientHighlightAtPrefix(readerPage, expectedPrevPrefix);
    expect(prevHighlight.firstRect?.rx).toBe(4);
    expect(Math.abs((prevHighlight.firstRect?.x ?? 0) - (prevDomRect.x - 4))).toBeLessThanOrEqual(
      2,
    );
    expect(Math.abs((prevHighlight.firstRect?.y ?? 0) - (prevDomRect.y - 3))).toBeLessThanOrEqual(
      2,
    );

    await clickFabButton(fab, "Stop Read-Aloud");
    await expect(fab).toHaveAttribute("data-status", "idle", { timeout: 10_000 });
    await readerPage.close();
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

test("tray dispatcher routes Paragraph commands through real IPC to the Reading Room owner", async () => {
  test.setTimeout(60_000);
  const tempUserData = mkdtempSync(join(tmpdir(), "tranquility-tray-routing-e2e-"));
  const epubPath = join(tempUserData, "tray-routing.epub");
  buildMultiPageEpub(epubPath);

  let activeApp: ElectronApplication | null = null;
  let activeWorkerPid: number | null = null;

  try {
    const session = await launchTranquilityApp(tempUserData);
    activeApp = session.electronApp;
    const { mainPage } = session;

    await expect(mainPage.getByRole("region", { name: "Library" })).toBeVisible({
      timeout: 15_000,
    });
    activeWorkerPid = await waitForLiveWorkerPid(mainPage);

    await mainPage.evaluate(() =>
      window.tranquility.updateSettings({
        tts: {
          sentencePauseMs: 5000,
          providerConfig: {
            "mock-tts": { simulated_latency_ms: 40, hold_sentences: true },
          },
        },
      }),
    );

    const importRes = (await mainPage.evaluate(
      (path) => window.tranquility.libraryCall({ method: "importEpub", filePath: path }),
      epubPath,
    )) as { status: string };
    expect(importRes.status).toBe("imported");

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

    const fab = readerPage.getByTestId("read-aloud-fab");
    await expect(fab).toBeVisible();
    await expect(fab).toHaveAttribute("data-status", "idle");
    await focusWindow(activeApp, "reader");
    await clickFabButton(fab, "Play Read-Aloud");
    await expect(fab).toHaveAttribute("data-status", "playing", { timeout: 15_000 });

    const readSubtitle = async (): Promise<string> =>
      (
        (await mainPage.evaluate(() => window.tranquility.getState())).overlay.subtitle ?? ""
      ).trim();

    let currentParagraph = 0;
    await expect
      .poll(
        async () => {
          const match = /^Sentence alpha (\d+) begins/.exec(await readSubtitle());
          if (match?.[1]) {
            currentParagraph = Number(match[1]);
          }
          return currentParagraph;
        },
        { timeout: 10_000 },
      )
      .toBeGreaterThan(0);

    await activeApp.evaluate(async (_electron, command) => {
      const hook = (
        globalThis as unknown as {
          __tranquilityE2e?: {
            dispatchReadAloudCommand(command: string): Promise<void>;
          };
        }
      ).__tranquilityE2e;
      if (!hook) {
        throw new Error("Expected headless E2E Read-Aloud dispatcher hook");
      }
      await hook.dispatchReadAloudCommand(command);
    }, "next_paragraph");

    await expect
      .poll(readSubtitle, { timeout: 10_000 })
      .toContain(`Sentence alpha ${currentParagraph + 1} begins`);

    await clickFabButton(fab, "Stop Read-Aloud");
    await expect(fab).toHaveAttribute("data-status", "idle", { timeout: 10_000 });
    await readerPage.close();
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
