import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ElectronApplication, expect, test } from "@playwright/test";
import { encodeFloat32To24kMonoWav } from "../../src/renderer/src/lib/wav-encoder.js";
import {
  closeAndVerifyWorkerShutdown,
  launchTranquilityApp,
  waitForLiveWorkerPid,
} from "./harness.js";

function readVoiceBundleDirs(userDataDir: string): string[] {
  const voicesDir = join(userDataDir, "voices");
  if (!existsSync(voicesDir)) {
    return [];
  }
  return readdirSync(voicesDir).filter((name) => !name.startsWith("."));
}

function readWavHeader(wavPath: string): {
  riff: string;
  wave: string;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
} {
  const buf = readFileSync(wavPath);
  return {
    riff: buf.subarray(0, 4).toString("ascii"),
    wave: buf.subarray(8, 12).toString("ascii"),
    channels: buf.readUInt16LE(22),
    sampleRate: buf.readUInt32LE(24),
    bitsPerSample: buf.readUInt16LE(34),
  };
}

test("Voice Design E2E: design, clone, edit, activate in Settings Read-Aloud, and discard", async () => {
  test.setTimeout(60_000);
  const tempUserData = mkdtempSync(join(tmpdir(), "tranquility-voice-e2e-"));
  const wavFixturePath = join(tempUserData, "upload-fixture.wav");
  let activeApp: ElectronApplication | null = null;
  let workerPid: number | null = null;

  try {
    const { electronApp, mainPage } = await launchTranquilityApp(tempUserData);
    activeApp = electronApp;
    workerPid = await waitForLiveWorkerPid(mainPage);

    const sidebar = mainPage.locator('aside[aria-label="Library sidebar"]');
    const sidebarNav = sidebar.getByRole("navigation", { name: "Library navigation" });
    await expect(sidebarNav).toBeVisible({ timeout: 15_000 });

    // 1. Navigate to Voice Design
    await sidebarNav.getByRole("button", { name: "Voice Design" }).click();
    const region = mainPage.getByRole("region", { name: "Voice Design" });
    await expect(region.getByRole("heading", { name: "Voice Design" })).toBeVisible();
    await expect(region.getByTestId("saved-voices-section")).toBeVisible();
    await expect(region.getByTestId("clone-from-audio-section")).toBeVisible();
    await expect(region.getByTestId("design-from-prompt-section")).toBeVisible();
    await expect(region.getByTestId("preview-save-section")).toBeVisible();

    // 2. Design from Prompt -> real worker preview -> Save to disk
    const presetButton = region.getByRole("button", { name: "Warm Literary Baritone" });
    await presetButton.click();
    await expect(presetButton).toHaveCount(0);

    const previewSaveSection = region.getByTestId("preview-save-section");
    await expect(previewSaveSection.getByLabel("Voice Name")).toHaveValue("Warm Literary Baritone");
    await previewSaveSection.getByRole("button", { name: "Generate Preview" }).click();

    const saveButton = previewSaveSection.getByRole("button", { name: /^Save$/i });
    await expect(saveButton).toBeEnabled({ timeout: 15_000 });
    await expect(
      previewSaveSection.getByRole("button", { name: "Play audition take" }),
    ).toBeEnabled();
    await saveButton.click();

    const savedSection = region.getByTestId("saved-voices-section");
    const designedCard = savedSection.getByRole("button", { name: /^Warm Literary Baritone\b/i });
    await expect(designedCard).toBeVisible({ timeout: 10_000 });
    await expect(designedCard.locator("canvas[data-voice-orb]")).toBeVisible();

    const bundlesAfterDesign = readVoiceBundleDirs(tempUserData);
    expect(bundlesAfterDesign).toHaveLength(1);
    const designedId = bundlesAfterDesign[0] ?? "";
    const designedWavPath = join(tempUserData, "voices", designedId, "reference.wav");
    expect(existsSync(designedWavPath)).toBe(true);
    expect(readWavHeader(designedWavPath)).toEqual({
      riff: "RIFF",
      wave: "WAVE",
      channels: 1,
      sampleRate: 24_000,
      bitsPerSample: 16,
    });

    // 3. Clone from Audio -> upload real 4 s WAV without Spoken Transcript -> Save
    const { wavBytes } = encodeFloat32To24kMonoWav(new Float32Array(24_000 * 4).fill(0.1), 24_000);
    writeFileSync(wavFixturePath, wavBytes);

    const cloneSection = region.getByTestId("clone-from-audio-section");
    await cloneSection.getByLabel("Upload audio clip").setInputFiles(wavFixturePath);
    await expect(cloneSection.getByText("upload-fixture.wav")).toBeVisible({ timeout: 10_000 });
    await previewSaveSection.getByLabel("Voice Name").fill("Cloned Reader");
    await saveButton.click();

    await expect(savedSection.getByRole("button", { name: /^Cloned Reader\b/i })).toBeVisible({
      timeout: 10_000,
    });
    expect(readVoiceBundleDirs(tempUserData)).toHaveLength(2);

    // 4. Open modal (View mode -> Edit mode -> Save Changes)
    await designedCard.click();
    const modal = mainPage.getByRole("dialog");
    await expect(modal).toBeVisible();
    await expect(modal.getByText(/English · \d{2}:\d{2}/)).toBeVisible();
    await expect(modal.getByText(/Designed|24 kHz|Created with/)).toHaveCount(0);

    await modal.getByRole("button", { name: "Edit voice" }).click();
    await modal.getByLabel("Name").fill("Warm Narrator");
    await modal.getByRole("button", { name: "Orb palette terra" }).click();
    await modal.getByRole("button", { name: "Save Changes" }).click();

    const renamedCard = savedSection.getByRole("button", { name: /^Warm Narrator\b/i });
    await expect(renamedCard).toBeVisible({ timeout: 10_000 });
    const updatedMeta = JSON.parse(
      readFileSync(join(tempUserData, "voices", designedId, "voice.json"), "utf-8"),
    ) as { name: string; orbPalette: string };
    expect(updatedMeta.name).toBe("Warm Narrator");
    expect(updatedMeta.orbPalette).toBe("terra");

    // 5. Activate in Read-Aloud -> verify in Settings & Test Playback against live worker
    await renamedCard.click();
    const activateModal = mainPage.getByRole("dialog");
    await activateModal.getByRole("button", { name: "Use voice" }).click();
    await expect(activateModal.getByText("Active", { exact: true })).toBeVisible();
    await activateModal.getByRole("button", { name: "Close voice details" }).click();

    await sidebar.getByRole("button", { name: "Settings" }).click();
    const settingsDialog = mainPage.getByRole("dialog", { name: "Settings" });
    await expect(settingsDialog).toBeVisible();
    await settingsDialog.getByRole("button", { name: "Read-Aloud (TTS)" }).click();
    const readAloudSection = settingsDialog.getByTestId("read-aloud-section");
    await readAloudSection.getByRole("button", { name: "Provider & Voice" }).click();

    const voiceSelect = readAloudSection.locator("#tts-voice");
    await expect(voiceSelect).toHaveValue(designedId);

    await readAloudSection.getByRole("button", { name: "Tune your model" }).click();
    const testPlayback = settingsDialog.getByTestId("test-playback-card");
    await testPlayback.getByRole("button", { name: "Play" }).click();
    await expect
      .poll(
        async () => {
          const state = await mainPage.evaluate(() => window.tranquility.getState());
          return state.workerHealth?.active_tts.state;
        },
        { timeout: 15_000 },
      )
      .toBe("ready");

    // Close the Settings modal before navigating back to Voice Design via the sidebar.
    await settingsDialog.getByRole("button", { name: "Close Settings" }).click();
    await expect(settingsDialog).toHaveCount(0);

    // 6. Return to Voice Design -> Discard active Custom Voice -> verify fallback & disk deletion
    await sidebarNav.getByRole("button", { name: "Voice Design" }).click();
    await savedSection.getByRole("button", { name: /^Warm Narrator\b/i }).click();
    const discardModal = mainPage.getByRole("dialog");
    await discardModal.getByRole("button", { name: "Discard" }).click();
    await discardModal.getByRole("button", { name: "Confirm Discard" }).click();

    await expect(savedSection.getByRole("button", { name: /^Warm Narrator\b/i })).toHaveCount(0);
    expect(existsSync(join(tempUserData, "voices", designedId))).toBe(false);

    const fallbackSettings = await mainPage.evaluate(() => window.tranquility.getSettings());
    expect(fallbackSettings.tts.voiceId).toBe("alba-en");

    await closeAndVerifyWorkerShutdown(activeApp, workerPid);
    activeApp = null;
  } finally {
    if (activeApp) {
      await closeAndVerifyWorkerShutdown(activeApp, workerPid).catch(() => {});
    }
    rmSync(tempUserData, { recursive: true, force: true });
  }
});
