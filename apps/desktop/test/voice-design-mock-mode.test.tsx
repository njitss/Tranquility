// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import {
  CUSTOM_VOICE_BASE_0_6B_MODEL_ID,
  CUSTOM_VOICE_BASE_PROVIDER_ID,
  DEFAULT_APP_SETTINGS,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { VoiceDesignView } from "../src/renderer/src/views/VoiceDesignView.js";
import { createTestDesktopState } from "./helpers/bridge-factory.js";
import {
  createTestCustomVoice,
  createTestVoiceDesignBridge,
  createTestWorkerHealth,
} from "./helpers/voice-design-fixtures.js";

describe("VoiceDesignView mock mode provenance", () => {
  it("suppresses missing-Model status for designed and cloned Base-Model Custom Voices in mock mode", async () => {
    const designed = createTestCustomVoice({ id: "voice-designed", name: "Designed Voice" });
    const cloned = createTestCustomVoice({
      id: "voice-cloned",
      name: "Cloned Base",
      source: "cloned",
      createdWith: {
        providerId: CUSTOM_VOICE_BASE_PROVIDER_ID,
        modelId: CUSTOM_VOICE_BASE_0_6B_MODEL_ID,
      },
    });
    const state = createTestDesktopState({
      workerHealth: createTestWorkerHealth({
        mock_mode: true,
        voice_design_model_installed: false,
      }),
      providers: { stt: [], tts: [] },
    });
    const { bridge, emitState } = createTestVoiceDesignBridge({
      state,
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([designed, cloned]),
      },
    });

    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={vi.fn()}
      />,
    );

    const designedCard = await screen.findByRole("button", { name: /^Designed Voice\b/i });
    expect(within(designedCard).queryByText("Model not installed")).toBeNull();
    const clonedCard = screen.getByRole("button", { name: /^Cloned Base\b/i });
    expect(within(clonedCard).queryByText("Model not installed")).toBeNull();

    fireEvent.click(designedCard);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText("Model not installed")).toBeNull();

    act(() => {
      emitState(
        createTestDesktopState({
          workerHealth: createTestWorkerHealth({
            mock_mode: false,
            voice_design_model_installed: false,
          }),
          providers: { stt: [], tts: [] },
        }),
      );
    });
    expect(within(dialog).getByText("Model not installed")).toBeInTheDocument();
    expect(
      within(screen.getByRole("button", { name: /^Cloned Base\b/i })).getByText(
        "Model not installed",
      ),
    ).toBeInTheDocument();
  });
});
