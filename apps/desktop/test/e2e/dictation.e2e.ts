import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ElectronApplication, expect, test } from "@playwright/test";
import {
  closeAndVerifyWorkerShutdown,
  launchTranquilityApp,
  openLibrary,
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

test("Dictation stays Coming soon and a gated-off hotkey cannot start Dictation in headless mock mode", async () => {
  test.setTimeout(60_000);
  const tempUserData = mkdtempSync(join(tmpdir(), "tranquility-dictation-e2e-"));
  let activeApp: ElectronApplication | null = null;
  let activeWorkerPid: number | null = null;

  try {
    const session = await launchTranquilityApp(tempUserData);
    activeApp = session.electronApp;
    const { mainPage } = session;

    await openLibrary(mainPage);
    activeWorkerPid = await waitForLiveWorkerPid(mainPage);

    const initialState = await mainPage.evaluate(() => window.tranquility.getState());
    expect(initialState.dictation.shortcut).toEqual({
      status: "unavailable",
      accelerator: "Alt+Space",
      unavailableReason: null,
    });
    expect(initialState.permissions.speechRecognition).toBe("granted");

    await mainPage.getByRole("button", { name: "Settings", exact: true }).click();
    const settingsDialog = mainPage.getByRole("dialog", { name: "Settings" });
    await settingsDialog.getByRole("button", { name: "Dictation (STT)" }).click();
    const section = mainPage.getByTestId("dictation-section");
    await expect(section).toBeVisible();
    await expect(section.getByRole("heading", { name: "Dictation (STT)" })).toBeVisible();
    await expect(section.getByTestId("dictation-status-badge")).toHaveText("Coming soon");
    await expect(section.getByTestId("dictation-coming-soon-copy")).toHaveText(
      "Dictation is coming soon. On-device speech recognition isn’t available yet.",
    );
    await expect(section.getByRole("button")).toHaveCount(0);
    await expect(section.getByRole("combobox")).toHaveCount(0);

    await triggerDictationHotkey(activeApp, "down");
    await triggerDictationHotkey(activeApp, "up");
    expect((await mainPage.evaluate(() => window.tranquility.getState())).overlay.phase).toBe(
      "idle",
    );
    expect(await readDictationInjectedTexts(activeApp)).toEqual([]);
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
