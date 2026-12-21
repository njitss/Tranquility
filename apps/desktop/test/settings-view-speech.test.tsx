// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type AppSettings, DEFAULT_APP_SETTINGS, type DesktopAppState } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/renderer/src/views/SettingsView.js";
import { createTestProviders } from "./helpers/provider-fixtures.js";
import {
  createBridgeMock,
  createTestState,
  expandSettingsDisclosure,
  selectSettingsSection,
} from "./helpers/settings-view-fixtures.js";

describe("SettingsView — speech", () => {
  it("renders the flat Dictation (STT) section without legacy placeholder or provider controls", () => {
    const { bridge } = createBridgeMock();
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );
    selectSettingsSection("Dictation (STT)");

    const dictationSection = screen.getByTestId("dictation-section");
    expect(
      within(dictationSection).getByRole("heading", { name: "Dictation (STT)" }),
    ).toBeVisible();
    expect(within(dictationSection).queryByText("Coming soon")).not.toBeInTheDocument();
    expect(
      within(dictationSection).queryByText("On-device Dictation in development."),
    ).not.toBeInTheDocument();
    expect(within(dictationSection).queryByLabelText("Provider")).not.toBeInTheDocument();
    expect(
      within(dictationSection).queryByRole("button", { name: /Load STT Model/i }),
    ).not.toBeInTheDocument();
    expect(
      within(dictationSection).queryByRole("button", { name: /Toggle Dictation section/i }),
    ).not.toBeInTheDocument();
  });

  it("wires Dictation settings updates and essential search terms through the fake bridge", async () => {
    const readyDictation: DesktopAppState["dictation"] = {
      engine: "apple-speech",
      api: "speech-analyzer",
      state: "ready",
      reason: null,
      requestedLanguage: "auto",
      resolvedLocale: "en-US",
      supportedLanguages: [
        {
          id: "en-US",
          label: "English (United States)",
          onDevice: true,
          assetStatus: "installed",
        },
        {
          id: "de-DE",
          label: "German (Germany)",
          onDevice: true,
          assetStatus: "installed",
        },
      ],
      shortcut: {
        status: "registered",
        accelerator: "Alt+Space",
        unavailableReason: null,
      },
    };
    const { bridge } = createBridgeMock(
      createTestState({
        dictation: readyDictation,
      }),
    );
    const onUpdateSettings = vi.fn();

    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={onUpdateSettings}
      />,
    );
    selectSettingsSection("Dictation (STT)");

    const section = await screen.findByTestId("dictation-section");
    await waitFor(() =>
      expect(within(section).getByTestId("dictation-status-badge")).toHaveTextContent("ready"),
    );
    expect(within(section).getByText("Apple Speech · On-device · Ready")).toBeInTheDocument();
    expect(
      within(section).getByRole("button", { name: "On-Device Speech Engine" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(within(section).queryByLabelText("Language")).not.toBeInTheDocument();

    const searchInput = screen.getByLabelText("Search settings");
    for (const term of [
      "Dictation",
      "Speech-to-Text",
      "STT",
      "Apple Speech",
      "On-device",
      "Hold",
      "Toggle",
      "Language",
      "Alt+Space",
      "Download Language",
      "Mock Dictation",
      "Test mode",
      "Unavailable",
      "Ready",
    ]) {
      fireEvent.change(searchInput, { target: { value: term } });
      expect(screen.getByTestId("dictation-section")).toBeVisible();
    }

    fireEvent.change(searchInput, { target: { value: "Language" } });
    expect(screen.getByLabelText("Language")).toBeVisible();
    expect(screen.queryByText("Shortcut")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "de-DE" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ stt: { language: "de-DE" } });

    fireEvent.change(searchInput, { target: { value: "Dictation" } });
    expect(screen.getByText("Shortcut")).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: "Toggle" }));
    expect(onUpdateSettings).toHaveBeenCalledWith({ stt: { activationMode: "toggle" } });

    for (const term of ["Shortcut", "Auto-detect"]) {
      fireEvent.change(searchInput, { target: { value: term } });
      expect(screen.getByTestId("dictation-section")).toBeVisible();
    }
    fireEvent.change(searchInput, { target: { value: "Activation" } });
    expect(screen.queryByTestId("dictation-section")).not.toBeInTheDocument();
    expect(screen.getByText(/No settings match/i)).toBeInTheDocument();
  });

  it("renders unified Speech Engine & Voice card with state-specific Load or Unload, Apple-percentage & seconds Prosody grid, and Test Playback with Play/Stop only", async () => {
    const speakMock = vi.fn().mockResolvedValue({
      session_id: "tts-session-9",
      sentence_count: 2,
      status: "started",
    });
    const controlSpeechMock = vi.fn().mockResolvedValue({
      session_id: null,
      status: "cancelled",
      sentence_index: 0,
    });
    const stopReadAloudMock = vi.fn().mockResolvedValue(undefined);

    const { bridge } = createBridgeMock(createTestState(), {
      loadModel: vi.fn().mockResolvedValue({
        kind: "tts",
        provider_id: "mock-tts",
        model_id: "mock-tts-qwen-warm",
        state: "ready",
        error_message: null,
      }),
      unloadModel: vi.fn().mockResolvedValue({
        kind: "tts",
        provider_id: null,
        model_id: null,
        state: "unloaded",
        error_message: null,
      }),
      speak: speakMock,
      controlSpeech: controlSpeechMock,
      stopReadAloud: stopReadAloudMock,
    });

    const onUpdateSettings = vi.fn();
    const settings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.tts.expressiveness = 0.5;

    render(
      <SettingsView bridge={bridge} settings={settings} onUpdateSettings={onUpdateSettings} />,
    );
    selectSettingsSection("Read-Aloud (TTS)");
    expandSettingsDisclosure("Provider & Voice");
    expandSettingsDisclosure("Tune your model");

    const ttsSection = await screen.findByTestId("read-aloud-section");

    // Real model status badge in the header; no separate Model dropdown or legacy Idle copy
    expect(within(ttsSection).getByTestId("tts-status-badge")).toHaveTextContent("unloaded");
    expect(within(ttsSection).queryByText("Idle")).not.toBeInTheDocument();
    expect(within(ttsSection).queryByLabelText(/^Model$/i)).not.toBeInTheDocument();
    expect(within(ttsSection).queryByText(/Keep model warm/i)).not.toBeInTheDocument();

    // Unified Speech Engine + Voice dropdowns
    expect(within(ttsSection).getByLabelText("Speech Engine")).toHaveValue(
      "mock-tts::mock-tts-qwen-warm",
    );
    fireEvent.change(within(ttsSection).getByLabelText("Voice"), {
      target: { value: "stijn-nl" },
    });
    expect(onUpdateSettings).toHaveBeenCalledWith({ tts: { voiceId: "stijn-nl" } });

    // Prosody & Pacing 2-column grid with Apple % and tenths of a second readouts
    expect(within(ttsSection).getAllByText("100%")).toHaveLength(3);
    expect(within(ttsSection).getByText("50%")).toBeInTheDocument();
    expect(within(ttsSection).getByText("0.2 s")).toBeInTheDocument();

    fireEvent.change(within(ttsSection).getByLabelText("Speed"), { target: { value: "1.25" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ tts: { speed: 1.25 } });

    fireEvent.change(within(ttsSection).getByLabelText("Pitch"), { target: { value: "1.1" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ tts: { pitch: 1.1 } });

    fireEvent.change(within(ttsSection).getByLabelText("Volume"), { target: { value: "0.8" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ tts: { volume: 0.8 } });

    fireEvent.change(within(ttsSection).getByLabelText("Expressiveness"), {
      target: { value: "0.75" },
    });
    expect(onUpdateSettings).toHaveBeenCalledWith({ tts: { expressiveness: 0.75 } });

    fireEvent.change(within(ttsSection).getByLabelText("Sentence Pause"), {
      target: { value: "300" },
    });
    expect(onUpdateSettings).toHaveBeenCalledWith({ tts: { sentencePauseMs: 300 } });

    // Only the Load action is shown while the selected Model is unloaded.
    const loadBtn = within(ttsSection).getByRole("button", { name: /^Load$/i });
    expect(loadBtn).toBeEnabled();
    expect(within(ttsSection).queryByRole("button", { name: /^Unload$/i })).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(loadBtn);
    });
    expect(bridge.loadModel).toHaveBeenCalledWith({
      kind: "tts",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      config: { expressiveness: 0.5 },
    });
    // Once ready, only Unload remains available.
    const unloadBtn = within(ttsSection).getByRole("button", { name: /^Unload$/i });
    expect(unloadBtn).toBeEnabled();
    expect(within(ttsSection).queryByRole("button", { name: /^Load$/i })).not.toBeInTheDocument();

    // Test Playback: only Play and Stop buttons + input
    const playbackRegion = within(ttsSection).getByTestId("test-playback-card");
    expect(
      within(playbackRegion).queryByRole("button", { name: /Pause/i }),
    ).not.toBeInTheDocument();
    expect(within(playbackRegion).queryByRole("button", { name: /Skip/i })).not.toBeInTheDocument();
    expect(within(playbackRegion).queryByText("Idle")).not.toBeInTheDocument();

    const textInput = within(playbackRegion).getByLabelText(/Test Playback/i);
    fireEvent.change(textInput, { target: { value: "First sentence. Second sentence." } });

    await act(async () => {
      fireEvent.click(within(playbackRegion).getByRole("button", { name: /^Play$/i }));
    });
    expect(speakMock).toHaveBeenCalledWith({
      text: "First sentence. Second sentence.",
      voice_id: "alba-en",
      speed: 1,
      pitch: 1,
      volume: 1,
      sentence_pause_ms: 200,
      options: { expressiveness: 0.5 },
    });

    await act(async () => {
      fireEvent.click(within(playbackRegion).getByRole("button", { name: /^Stop$/i }));
    });
    expect(stopReadAloudMock).toHaveBeenCalledWith({ expectedSessionId: "tts-session-9" });
    expect(controlSpeechMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: "cancel" }),
    );

    await act(async () => {
      fireEvent.click(unloadBtn);
    });
    expect(bridge.unloadModel).toHaveBeenCalledWith({ kind: "tts" });
    expect(within(ttsSection).queryByRole("button", { name: /^Unload$/i })).not.toBeInTheDocument();
    expect(within(ttsSection).getByRole("button", { name: /^Load$/i })).toBeEnabled();
  });

  it("shows Expressiveness when the effective Speech Engine settings_schema declares it even if the capability flag is false", async () => {
    const providers = createTestProviders();
    const mockProvider = providers.tts.find((provider) => provider.id === "mock-tts");
    if (!mockProvider) {
      throw new Error("Expected Mock TTS provider");
    }
    mockProvider.capabilities.expressiveness = false;
    const { bridge } = createBridgeMock(createTestState({ providers }));
    const settings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.tts.providerId = "mock-tts";
    settings.tts.modelId = "mock-tts-qwen-warm";
    settings.tts.expressiveness = 0.5;
    const onUpdateSettings = vi.fn();

    render(
      <SettingsView bridge={bridge} settings={settings} onUpdateSettings={onUpdateSettings} />,
    );
    selectSettingsSection("Read-Aloud (TTS)");
    expandSettingsDisclosure("Tune your model");

    const ttsSection = await screen.findByTestId("read-aloud-section");
    const expressiveness = within(ttsSection).getByLabelText("Expressiveness");
    expect(expressiveness).toHaveValue("0.5");
    fireEvent.change(expressiveness, { target: { value: "0.7" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ tts: { expressiveness: 0.7 } });
  });

  it("sends a payload-free owner-aware Stop during pending speech preparation", async () => {
    const stopReadAloudMock = vi.fn().mockResolvedValue(undefined);
    const controlSpeechMock = vi.fn().mockResolvedValue({
      session_id: null,
      status: "cancelled",
      sentence_index: 0,
    });
    const preparingState = createTestState({
      overlay: {
        phase: "speaking",
        subtitle: "Preparing speech…",
        sessionId: null,
        ownerBookId: null,
        sentenceIndex: null,
        totalSentences: null,
        activeWord: null,
        errorMessage: null,
      },
    });
    const { bridge } = createBridgeMock(preparingState, {
      stopReadAloud: stopReadAloudMock,
      controlSpeech: controlSpeechMock,
    });

    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );
    selectSettingsSection("Read-Aloud (TTS)");
    expandSettingsDisclosure("Tune your model");

    const playbackRegion = await screen.findByTestId("test-playback-card");
    const stopButton = within(playbackRegion).getByRole("button", { name: /^Stop$/i });
    expect(stopButton).toBeEnabled();
    await act(async () => {
      fireEvent.click(stopButton);
    });
    expect(stopReadAloudMock).toHaveBeenCalledWith({});
    expect(controlSpeechMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: "cancel" }),
    );
  });

  it("dynamically toggles Pitch/Expressiveness and Style Instruction across Speech Engines, handles download Cancel and Delete Cache, and supports omitted bridge", async () => {
    const providers = createTestProviders();
    providers.tts = [
      {
        id: "kokoro-tts",
        name: "Kokoro-82M",
        kind: "tts",
        version: "1.0.0",
        description: "Fast local Speech Engine.",
        capabilities: {
          streaming_input: false,
          streaming_output: true,
          native_speed: true,
          voice_cloning: false,
          offline: true,
          native_pitch: false,
          expressiveness: false,
        },
        supported_languages: ["en"],
        voices: [{ id: "af_heart", name: "Heart (US English)", language: "en", gender: "female" }],
        settings_schema: {
          type: "object",
          properties: {},
          required: [],
          additionalProperties: false,
        },
        models: [
          {
            id: "mlx-community/Kokoro-82M-bf16",
            name: "Kokoro-82M (BF16)",
            provider_id: "kokoro-tts",
            kind: "tts",
            installed: true,
            size_bytes: 167_772_160,
            state: "unloaded",
            supported_languages: ["en"],
            voices: [
              { id: "af_heart", name: "Heart (US English)", language: "en", gender: "female" },
            ],
            hardware: {
              cpu: false,
              cuda: false,
              mps: true,
              estimated_ram_mb: 800,
              compatible: true,
              reason: null,
            },
            settings_schema: {
              type: "object",
              properties: {},
              required: [],
              additionalProperties: false,
            },
          },
        ],
        active_model_id: null,
        state: "unloaded",
        error_message: null,
      },
      {
        id: "qwen3-tts",
        name: "Qwen3-TTS CustomVoice",
        kind: "tts",
        version: "1.0.0",
        description: "Expressive multilingual Speech Engine.",
        capabilities: {
          streaming_input: false,
          streaming_output: true,
          native_speed: false,
          voice_cloning: false,
          offline: true,
          native_pitch: false,
          expressiveness: true,
        },
        supported_languages: ["en"],
        voices: [{ id: "Ryan", name: "Ryan (English)", language: "en", gender: "male" }],
        settings_schema: {
          type: "object",
          properties: {
            expressiveness: {
              type: "number",
              title: "Expressiveness",
              default: 0.35,
              minimum: 0,
              maximum: 1,
              step: 0.05,
            },
          },
          required: [],
          additionalProperties: false,
        },
        models: [
          {
            id: "mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit",
            name: "Qwen3-TTS 0.6B CustomVoice (8-bit)",
            provider_id: "qwen3-tts",
            kind: "tts",
            installed: false,
            size_bytes: null,
            state: "unloaded",
            supported_languages: ["en"],
            voices: [{ id: "Ryan", name: "Ryan (English)", language: "en", gender: "male" }],
            hardware: {
              cpu: false,
              cuda: false,
              mps: true,
              estimated_ram_mb: 3200,
              compatible: true,
              reason: null,
            },
            settings_schema: {
              type: "object",
              properties: {},
              required: [],
              additionalProperties: false,
            },
          },
          {
            id: "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit",
            name: "Qwen3-TTS 1.7B CustomVoice (8-bit)",
            provider_id: "qwen3-tts",
            kind: "tts",
            version: undefined,
            description: undefined,
            installed: false,
            size_bytes: null,
            state: "unloaded",
            supported_languages: ["en"],
            voices: [{ id: "Ryan", name: "Ryan (English)", language: "en", gender: "male" }],
            hardware: {
              cpu: false,
              cuda: false,
              mps: true,
              estimated_ram_mb: 5500,
              compatible: true,
              reason: null,
            },
            settings_schema: {
              type: "object",
              properties: {
                instruct: {
                  type: "string",
                  title: "Style Instruction",
                  description: "Optional tone or pacing guidance.",
                  default: "",
                },
              },
              required: [],
              additionalProperties: false,
            },
          } as never,
        ],
        active_model_id: null,
        state: "unloaded",
        error_message: null,
      },
      {
        id: "apple-tts",
        name: "Apple System Voices",
        kind: "tts",
        version: "1.0.0",
        description: "Native macOS voices.",
        capabilities: {
          streaming_input: false,
          streaming_output: true,
          native_speed: true,
          voice_cloning: false,
          offline: true,
          native_pitch: true,
          expressiveness: false,
        },
        supported_languages: ["en"],
        voices: [{ id: "samantha", name: "Samantha", language: "en-US", gender: "female" }],
        settings_schema: {
          type: "object",
          properties: {},
          required: [],
          additionalProperties: false,
        },
        models: [
          {
            id: "apple-system-voices",
            name: "Apple System Voices",
            provider_id: "apple-tts",
            kind: "tts",
            installed: true,
            size_bytes: null,
            state: "unloaded",
            supported_languages: ["en"],
            voices: [{ id: "samantha", name: "Samantha", language: "en-US", gender: "female" }],
            hardware: {
              cpu: true,
              cuda: false,
              mps: false,
              estimated_ram_mb: 64,
              compatible: true,
              reason: null,
            },
            settings_schema: {
              type: "object",
              properties: {},
              required: [],
              additionalProperties: false,
            },
          },
        ],
        active_model_id: null,
        state: "unloaded",
        error_message: null,
      },
      {
        id: "qwen3-tts-base",
        name: "Qwen3-TTS Custom Voice",
        kind: "tts",
        version: "1.0.0",
        description: "Custom Voice Speech Engine.",
        capabilities: {
          streaming_input: false,
          streaming_output: true,
          native_speed: false,
          voice_cloning: true,
          offline: true,
          native_pitch: false,
          expressiveness: true,
        },
        supported_languages: ["en"],
        voices: [{ id: "clara", name: "Clara", language: "en", gender: "female" }],
        settings_schema: {
          type: "object",
          properties: {
            expressiveness: {
              type: "number",
              title: "Expressiveness",
              default: 0.35,
              minimum: 0,
              maximum: 1,
              step: 0.05,
            },
          },
          required: [],
          additionalProperties: false,
        },
        models: [
          {
            id: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
            name: "Qwen3-TTS 1.7B Base (8-bit)",
            provider_id: "qwen3-tts-base",
            kind: "tts",
            installed: false,
            size_bytes: null,
            state: "unloaded",
            supported_languages: ["en"],
            voices: [{ id: "clara", name: "Clara", language: "en", gender: "female" }],
            hardware: {
              cpu: false,
              cuda: false,
              mps: true,
              estimated_ram_mb: 5500,
              compatible: true,
              reason: null,
            },
            settings_schema: {
              type: "object",
              properties: {},
              required: [],
              additionalProperties: false,
            },
          },
        ],
        active_model_id: null,
        state: "unloaded",
        error_message: null,
      },
    ];

    const cancelModelDownload = vi.fn().mockResolvedValue({
      provider_id: "kokoro-tts",
      model_id: "mlx-community/Kokoro-82M-bf16",
      cancelled: true,
    });
    const deleteModelCache = vi.fn().mockResolvedValue({
      provider_id: "kokoro-tts",
      model_id: "mlx-community/Kokoro-82M-bf16",
      deleted: true,
      freed_bytes: 167_772_160,
    });
    const speakMock = vi.fn().mockResolvedValue({
      session_id: "sess-qwen",
      sentence_count: 1,
      status: "started",
    });

    const initialState = createTestState({
      providers,
      workerHealth: {
        status: "ok",
        version: "0.1.0",
        pid: 4242,
        mock_mode: false,
        active_stt: {
          provider_id: null,
          model_id: null,
          state: "unloaded",
          error_message: null,
        },
        active_tts: {
          provider_id: null,
          model_id: null,
          state: "unloaded",
          error_message: null,
        },
        playback_state: "idle",
      },
    });

    const { bridge, emitState } = createBridgeMock(initialState, {
      cancelModelDownload,
      deleteModelCache,
      speak: speakMock,
    });

    const settings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.tts.providerId = "kokoro-tts";
    settings.tts.modelId = "mlx-community/Kokoro-82M-bf16";
    settings.tts.voiceId = "af_heart";

    const onUpdateSettings = vi.fn();
    const { rerender } = render(
      <SettingsView bridge={bridge} settings={settings} onUpdateSettings={onUpdateSettings} />,
    );
    selectSettingsSection("Read-Aloud (TTS)");
    expandSettingsDisclosure("Provider & Voice");
    expandSettingsDisclosure("Tune your model");

    const ttsSection = await screen.findByTestId("read-aloud-section");
    const engineSelect = within(ttsSection).getByLabelText("Speech Engine");
    const optionTexts = Array.from(engineSelect.querySelectorAll("option")).map(
      (o) => o.textContent,
    );
    expect(optionTexts).toEqual([
      "Kokoro 82M",
      "Qwen3-TTS 0.6B",
      "Qwen3-TTS 1.7B",
      "Apple Voices",
      "Custom Voices (1.7B)",
    ]);

    // Kokoro 82M: neither Pitch nor Expressiveness nor Style Instruction
    expect(within(ttsSection).queryByLabelText("Pitch")).not.toBeInTheDocument();
    expect(within(ttsSection).queryByLabelText("Expressiveness")).not.toBeInTheDocument();
    expect(within(ttsSection).queryByLabelText("Style Instruction")).not.toBeInTheDocument();

    // Cached model shows quiet Delete Cache icon button
    expect(within(ttsSection).getByText(/160\.0 MB/i)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(ttsSection).getByRole("button", { name: /Delete Cache/i }));
    });
    expect(deleteModelCache).toHaveBeenCalledWith({
      provider_id: "kokoro-tts",
      model_id: "mlx-community/Kokoro-82M-bf16",
    });

    // Live download progress + Cancel button
    act(() => {
      emitState({
        ...initialState,
        modelDownloads: {
          "kokoro-tts:mlx-community/Kokoro-82M-bf16": {
            type: "model_download_progress",
            provider_id: "kokoro-tts",
            model_id: "mlx-community/Kokoro-82M-bf16",
            downloaded_bytes: 52_428_800,
            total_bytes: 104_857_600,
            percent: 50,
            state: "downloading",
          },
        },
      });
    });

    const progressBar = within(ttsSection).getByRole("progressbar");
    expect(progressBar).toHaveAttribute("aria-valuenow", "50");
    await act(async () => {
      fireEvent.click(within(ttsSection).getByRole("button", { name: /Cancel/i }));
    });
    expect(cancelModelDownload).toHaveBeenCalledWith({
      provider_id: "kokoro-tts",
      model_id: "mlx-community/Kokoro-82M-bf16",
    });

    // Switching unified Speech Engine updates providerId, modelId, and voiceId
    fireEvent.change(engineSelect, {
      target: { value: "qwen3-tts::mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit" },
    });
    expect(onUpdateSettings).toHaveBeenCalledWith({
      tts: {
        providerId: "qwen3-tts",
        modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit",
        voiceId: "Ryan",
      },
    });

    // Qwen3-TTS 1.7B: shows Expressiveness + Style Instruction, hides Pitch
    const qwen17Settings: AppSettings = structuredClone(settings);
    qwen17Settings.tts.providerId = "qwen3-tts";
    qwen17Settings.tts.modelId = "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit";
    qwen17Settings.tts.voiceId = "Ryan";
    qwen17Settings.tts.expressiveness = 0.6;
    qwen17Settings.tts.providerConfig["qwen3-tts"] = { instruct: "Warm literary narration" };

    rerender(
      <SettingsView
        bridge={bridge}
        settings={qwen17Settings}
        onUpdateSettings={onUpdateSettings}
      />,
    );

    expect(within(ttsSection).queryByLabelText("Pitch")).not.toBeInTheDocument();
    expect(within(ttsSection).getAllByLabelText("Expressiveness")).toHaveLength(1);
    const instructInput = within(ttsSection).getByLabelText("Style Instruction");
    expect(instructInput).toHaveValue("Warm literary narration");

    fireEvent.change(instructInput, { target: { value: "Calm and measured" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({
      tts: {
        providerConfig: {
          "qwen3-tts": { instruct: "Calm and measured" },
        },
      },
    });

    await act(async () => {
      fireEvent.click(within(ttsSection).getByRole("button", { name: /^Play$/i }));
    });
    expect(speakMock).toHaveBeenCalledWith(
      expect.objectContaining({
        options: {
          instruct: "Warm literary narration",
          expressiveness: 0.6,
        },
      }),
    );

    // Qwen3-TTS 0.6B: keeps Expressiveness, hides Style Instruction and Pitch
    const qwen06Settings: AppSettings = structuredClone(qwen17Settings);
    qwen06Settings.tts.modelId = "mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit";
    rerender(
      <SettingsView
        bridge={bridge}
        settings={qwen06Settings}
        onUpdateSettings={onUpdateSettings}
      />,
    );
    expect(within(ttsSection).queryByLabelText("Style Instruction")).not.toBeInTheDocument();
    expect(within(ttsSection).getByLabelText("Expressiveness")).toBeInTheDocument();
    expect(within(ttsSection).queryByLabelText("Pitch")).not.toBeInTheDocument();

    // Apple Voices: shows Pitch, hides Expressiveness and Style Instruction
    const appleSettings: AppSettings = structuredClone(settings);
    appleSettings.tts.providerId = "apple-tts";
    appleSettings.tts.modelId = "apple-system-voices";
    appleSettings.tts.voiceId = "samantha";
    rerender(
      <SettingsView bridge={bridge} settings={appleSettings} onUpdateSettings={onUpdateSettings} />,
    );
    expect(within(ttsSection).getByLabelText("Pitch")).toBeInTheDocument();
    expect(within(ttsSection).queryByLabelText("Expressiveness")).not.toBeInTheDocument();
    expect(within(ttsSection).queryByLabelText("Style Instruction")).not.toBeInTheDocument();

    // Custom Voices (1.7B): shows Expressiveness, hides Pitch and Style Instruction
    const customSettings: AppSettings = structuredClone(settings);
    customSettings.tts.providerId = "qwen3-tts-base";
    customSettings.tts.modelId = "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit";
    customSettings.tts.voiceId = "clara";
    rerender(
      <SettingsView
        bridge={bridge}
        settings={customSettings}
        onUpdateSettings={onUpdateSettings}
      />,
    );
    expect(within(ttsSection).getByLabelText("Expressiveness")).toBeInTheDocument();
    expect(within(ttsSection).queryByLabelText("Pitch")).not.toBeInTheDocument();
    expect(within(ttsSection).queryByLabelText("Style Instruction")).not.toBeInTheDocument();

    // Omitted bridge disables Play and shows offline banner
    cleanup();
    render(
      <SettingsView settings={structuredClone(DEFAULT_APP_SETTINGS)} onUpdateSettings={vi.fn()} />,
    );
    expect(screen.getByTestId("worker-offline-banner")).toBeInTheDocument();
    selectSettingsSection("Read-Aloud (TTS)");
    expandSettingsDisclosure("Tune your model");
    expect(screen.getByRole("button", { name: /^Play$/i })).toBeDisabled();
  });
});
