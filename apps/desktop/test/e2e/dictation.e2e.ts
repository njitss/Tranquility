import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ElectronApplication, expect, test } from "@playwright/test";
import {
  closeAndVerifyWorkerShutdown,
  launchTranquilityApp,
  waitForLiveWorkerPid,
} from "./harness.js";

async function triggerDictationHotkey(
  electronApp: ElectronApplication,
  event: "down" | "up",
): Promise<void> {
  await electronApp.evaluate((_electron, hotkeyEvent) => {
    const hook = (
      globalThis as unknown as {
        __tranquilityE2e?: {
          triggerDictationHotkey(event: "down" | "up"): void;
        };
      }
    ).__tranquilityE2e;
    if (!hook?.triggerDictationHotkey) {
      throw new Error("Expected headless E2E Dictation hotkey hook");
    }
    hook.triggerDictationHotkey(hotkeyEvent);
  }, event);
}

async function readDictationInjectedTexts(electronApp: ElectronApplication): Promise<string[]> {
  return await electronApp.evaluate(() => {
    const hook = (
      globalThis as unknown as {
        __tranquilityE2e?: {
          readDictationInjectedTexts(): string[];
        };
      }
    ).__tranquilityE2e;
    if (!hook?.readDictationInjectedTexts) {
      throw new Error("Expected headless E2E Dictation injected text hook");
    }
    return hook.readDictationInjectedTexts();
  });
}

test("deterministic mock Dictation E2E in headless mock mode", async () => {
  test.setTimeout(60_000);
  const tempUserData = mkdtempSync(join(tmpdir(), "tranquility-dictation-e2e-"));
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

    const initialState = await mainPage.evaluate(() => window.tranquility.getState());
    expect(initialState.dictation).toMatchObject({
      engine: "mock",
      api: "mock",
      state: "ready",
      reason: null,
      requestedLanguage: "auto",
      resolvedLocale: "en-US",
      supportedLanguages: [],
      shortcut: {
        status: "registered",
        accelerator: "Alt+Space",
        unavailableReason: null,
      },
    });
    expect(initialState.permissions.speechRecognition).toBe("granted");

    await triggerDictationHotkey(activeApp, "down");
    await expect
      .poll(async () => (await mainPage.evaluate(() => window.tranquility.getState())).overlay, {
        timeout: 10_000,
      })
      .toMatchObject({
        phase: "recording",
        subtitle: "Listening...",
        sessionId: null,
        source: "dictation",
      });
    await expect(overlayPage.getByTestId("overlay-pill")).toHaveAttribute("role", "status");
    await expect(overlayPage.getByTestId("overlay-subtitle")).toHaveText("Listening...");
    await expect(overlayPage.getByRole("button")).toHaveCount(0);

    await triggerDictationHotkey(activeApp, "up");
    await expect
      .poll(
        async () => (await mainPage.evaluate(() => window.tranquility.getState())).overlay.phase,
        {
          timeout: 10_000,
        },
      )
      .toBe("idle");
    expect(await readDictationInjectedTexts(activeApp)).toEqual(["Injected dictation transcript"]);

    // Rapid key-down/key-up exercises pending-start stop and deterministic transcript injection.
    await activeApp.evaluate((_electron) => {
      const hook = (
        globalThis as unknown as {
          __tranquilityE2e?: {
            triggerDictationHotkey(event: "down" | "up"): void;
          };
        }
      ).__tranquilityE2e;
      if (!hook?.triggerDictationHotkey) {
        throw new Error("Expected headless E2E Dictation hotkey hook");
      }
      hook.triggerDictationHotkey("down");
      hook.triggerDictationHotkey("up");
    });
    await expect
      .poll(() => readDictationInjectedTexts(activeApp as ElectronApplication), { timeout: 10_000 })
      .toEqual(["Injected dictation transcript", "Injected dictation transcript"]);
    await expect
      .poll(
        async () => (await mainPage.evaluate(() => window.tranquility.getState())).overlay.phase,
        {
          timeout: 10_000,
        },
      )
      .toBe("idle");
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
