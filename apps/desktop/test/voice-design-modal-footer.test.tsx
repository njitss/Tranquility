// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { VoiceDesignView } from "../src/renderer/src/views/VoiceDesignView.js";
import {
  createTestCustomVoice,
  createTestVoiceDesignBridge,
} from "./helpers/voice-design-fixtures.js";

describe("VoiceDesignView modal footer", () => {
  it("shows the active Read-Aloud icon state and edit-mode footer icons", async () => {
    const voice = createTestCustomVoice({ id: "voice-active", name: "Active Voice" });
    const { bridge } = createTestVoiceDesignBridge({
      overrides: { listCustomVoices: vi.fn().mockResolvedValue([voice]) },
    });
    const activeSettings = {
      ...DEFAULT_APP_SETTINGS,
      tts: {
        ...DEFAULT_APP_SETTINGS.tts,
        providerId: "qwen3-tts-base",
        voiceId: "voice-active",
      },
    };

    render(
      <VoiceDesignView bridge={bridge} settings={activeSettings} onUpdateSettings={vi.fn()} />,
    );

    fireEvent.click(await screen.findByRole("button", { name: /^Active Voice\b/i }));
    const dialog = await screen.findByRole("dialog");
    const activeButton = within(dialog).getByRole("button", { name: "Active in Read-Aloud" });
    expect(activeButton).toBeDisabled();
    expect(activeButton.querySelector("svg.lucide-check")).not.toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Edit voice" }));
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }).querySelector("svg.lucide-x"),
    ).not.toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Save Changes" }).querySelector("svg.lucide-save"),
    ).not.toBeNull();
  });
});
