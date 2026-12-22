// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  type AppSettings,
  CUSTOM_VOICE_BASE_0_6B_MODEL_ID,
  CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
  CUSTOM_VOICE_BASE_PROVIDER_ID,
  DEFAULT_APP_SETTINGS,
  type DesktopAppState,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeFloat32To24kMonoWav } from "../src/renderer/src/lib/wav-encoder.js";
import { VoiceDesignView } from "../src/renderer/src/views/VoiceDesignView.js";
import {
  restoreAudioEnvironment,
  stubAudioContext,
  stubMediaDevices,
  stubPlaybackAudio,
} from "./helpers/audio-mocks.js";
import { createTestDesktopState } from "./helpers/bridge-factory.js";
import {
  createTestCustomVoice,
  createTestQwen3BaseProvider,
  createTestVoiceDesignBridge,
  createTestWorkerHealth,
} from "./helpers/voice-design-fixtures.js";

describe("VoiceDesignView & SavedVoiceModal (Stitch Voice Design — B parity)", () => {
  afterEach(() => {
    restoreAudioEnvironment();
  });

  it("renders the Saved Voices section, View mode modal, Edit toggle, and Discard flow", async () => {
    const voice = createTestCustomVoice();
    const listCustomVoices = vi.fn().mockResolvedValue([voice]);
    const updateCustomVoice = vi
      .fn()
      .mockResolvedValue({ ...voice, name: "Clara Updated", orbPalette: "terra" });
    const deleteCustomVoice = vi.fn().mockResolvedValue(true);
    const getCustomVoiceAudio = vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]));
    const onUpdateSettings = vi.fn().mockResolvedValue(undefined);

    const { bridge } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices,
        updateCustomVoice,
        deleteCustomVoice,
        getCustomVoiceAudio,
      },
    });

    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={onUpdateSettings}
      />,
    );

    const savedSection = screen.getByTestId("saved-voices-section");
    expect(within(savedSection).getByRole("button", { name: "Saved Voices" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(
      within(savedSection)
        .getByRole("button", { name: "Import Voice" })
        .querySelector("svg.lucide-upload"),
    ).not.toBeNull();

    const card = await screen.findByRole("button", { name: /^Calm Clara\b/i });
    expect(within(card).getByText("English")).toBeInTheDocument();
    expect(card.querySelector("canvas[data-voice-orb='sage']")).not.toBeNull();
    fireEvent.click(card);

    // View mode matches the compact voice detail dialog.
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/English · 00:07/i)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Designed/i)).toBeNull();
    expect(within(dialog).queryByText(/24 kHz/i)).toBeNull();
    expect(within(dialog).queryByText(/Created/i)).toBeNull();
    expect(within(dialog).getByText("Warm British studio voice")).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Name")).toBeNull();
    expect(within(dialog).queryByRole("tooltip")).toBeNull();

    const detailsButton = within(dialog).getByRole("button", { name: "Voice details" });
    fireEvent.focus(detailsButton);
    expect(within(dialog).getByRole("tooltip")).toHaveTextContent(
      "Designed · 24 kHz · Created with Qwen3-TTS Voice Design",
    );
    fireEvent.blur(detailsButton);

    const useButton = within(dialog).getByRole("button", { name: "Use voice" });
    expect(useButton.querySelector("svg.lucide-headphones")).not.toBeNull();
    const discardButton = within(dialog).getByRole("button", { name: "Discard" });
    expect(discardButton.querySelector("svg.lucide-trash-2")).not.toBeNull();
    expect(discardButton.textContent).toBe("");
    const exportButton = within(dialog).getByRole("button", { name: "Export “Calm Clara”" });
    expect(exportButton.querySelector("svg.lucide-share-2")).not.toBeNull();
    expect(exportButton.textContent).toBe("");
    expect(
      within(dialog)
        .getByRole("button", { name: "Edit voice" })
        .querySelector("svg.lucide-pen-line"),
    ).not.toBeNull();

    await act(async () => {
      fireEvent.click(useButton);
    });
    expect(onUpdateSettings).toHaveBeenCalledWith({
      tts: {
        providerId: "qwen3-tts-base",
        modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
        voiceId: "voice-1",
      },
    });

    // Switch into Edit mode via pencil icon button
    fireEvent.click(within(dialog).getByRole("button", { name: "Edit voice" }));
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Clara Updated" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Orb palette terra" }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /Save Changes/i }));
    });
    expect(updateCustomVoice).toHaveBeenCalledWith({
      id: "voice-1",
      name: "Clara Updated",
      language: "en",
      description: "Warm British studio voice",
      refText: "Good evening.",
      orbPalette: "terra",
    });

    // Reopen and Discard with confirmation
    fireEvent.click(await screen.findByRole("button", { name: /^Calm Clara\b/i }));
    const discardDialog = await screen.findByRole("dialog");
    fireEvent.click(within(discardDialog).getByRole("button", { name: /^Discard$/i }));
    await act(async () => {
      fireEvent.click(within(discardDialog).getByRole("button", { name: /Confirm Discard/i }));
    });
    expect(deleteCustomVoice).toHaveBeenCalledWith("voice-1");
  });

  it("shows passive missing-Model status without visible provenance text or downloads", async () => {
    const designed = createTestCustomVoice({ id: "voice-designed", name: "Designed Voice" });
    const clonedInstalled = createTestCustomVoice({
      id: "voice-cloned-installed",
      name: "Cloned Installed",
      source: "cloned",
      createdWith: {
        providerId: CUSTOM_VOICE_BASE_PROVIDER_ID,
        modelId: CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
      },
    });
    const clonedMissing = createTestCustomVoice({
      id: "voice-cloned-missing",
      name: "Cloned Missing",
      source: "cloned",
      createdWith: {
        providerId: CUSTOM_VOICE_BASE_PROVIDER_ID,
        modelId: CUSTOM_VOICE_BASE_0_6B_MODEL_ID,
      },
    });
    const clonedWithoutModel = createTestCustomVoice({
      id: "voice-cloned-no-model",
      name: "Cloned Without Model",
      source: "cloned",
      createdWith: null,
    });
    const clonedUnknown = createTestCustomVoice({
      id: "voice-cloned-unknown",
      name: "Cloned Unknown",
      source: "cloned",
      createdWith: { providerId: "other-engine", modelId: "other/model" },
    });

    const state = createTestDesktopState({
      workerHealth: createTestWorkerHealth({ voice_design_model_installed: true }),
      providers: {
        stt: [],
        tts: [createTestQwen3BaseProvider({ installed1_7B: true, installed0_6B: false })],
      },
    });
    const loadModel = vi.fn();
    const deleteModelCache = vi.fn();
    const onUpdateSettings = vi.fn().mockResolvedValue(undefined);
    const { bridge, emitState } = createTestVoiceDesignBridge({
      state,
      overrides: {
        listCustomVoices: vi
          .fn()
          .mockResolvedValue([
            designed,
            clonedInstalled,
            clonedMissing,
            clonedWithoutModel,
            clonedUnknown,
          ]),
        loadModel,
        deleteModelCache,
      },
    });

    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={onUpdateSettings}
      />,
    );

    const tooltipFor = async (card: HTMLElement) => {
      fireEvent.click(card);
      const dialog = await screen.findByRole("dialog");
      fireEvent.focus(within(dialog).getByRole("button", { name: "Voice details" }));
      const content = within(dialog).getByRole("tooltip").textContent;
      fireEvent.click(within(dialog).getByRole("button", { name: "Close voice details" }));
      return content;
    };

    const designedCard = await screen.findByRole("button", { name: /^Designed Voice\b/i });
    expect(within(designedCard).queryByText(/Created/i)).toBeNull();
    expect(within(designedCard).queryByText("Model not installed")).toBeNull();

    // Voice Design installation status comes from worker health, not a provider descriptor.
    act(() => {
      emitState(
        createTestDesktopState({
          ...state,
          workerHealth: createTestWorkerHealth({ voice_design_model_installed: false }),
        }),
      );
    });
    expect(
      within(screen.getByRole("button", { name: /^Designed Voice\b/i })).getByText(
        "Model not installed",
      ),
    ).toBeInTheDocument();
    act(() => {
      emitState(state);
    });
    expect(
      within(screen.getByRole("button", { name: /^Designed Voice\b/i })).queryByText(
        "Model not installed",
      ),
    ).toBeNull();

    const installedCard = screen.getByRole("button", { name: /^Cloned Installed\b/i });
    expect(within(installedCard).queryByText(/Created/i)).toBeNull();
    expect(within(installedCard).queryByText("Model not installed")).toBeNull();
    expect(await tooltipFor(installedCard)).toBe(
      "Cloned · 24 kHz · Created with Qwen3-TTS 1.7B Base",
    );

    const missingCard = screen.getByRole("button", { name: /^Cloned Missing\b/i });
    expect(within(missingCard).queryByText(/Created/i)).toBeNull();
    expect(within(missingCard).getByText("Model not installed")).toBeInTheDocument();

    const noModelCard = screen.getByRole("button", { name: /^Cloned Without Model\b/i });
    expect(within(noModelCard).queryByText(/Created/i)).toBeNull();
    expect(within(noModelCard).queryByText("Model not installed")).toBeNull();
    expect(await tooltipFor(noModelCard)).toBe("Cloned · 24 kHz · Created without a Base Model");

    const unknownCard = screen.getByRole("button", { name: /^Cloned Unknown\b/i });
    expect(within(unknownCard).queryByText(/Created/i)).toBeNull();
    expect(within(unknownCard).getByText("Model not installed")).toBeInTheDocument();
    expect(await tooltipFor(unknownCard)).toBe("Cloned · 24 kHz · Created with other/model");

    // Opening a voice with a missing Model shows the passive status and only activates through settings.
    fireEvent.click(missingCard);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/Created/i)).toBeNull();
    const detailsButton = within(dialog).getByRole("button", { name: "Voice details" });
    fireEvent.focus(detailsButton);
    expect(within(dialog).getByRole("tooltip")).toHaveTextContent(
      "Cloned · 24 kHz · Created with Qwen3-TTS 0.6B Base",
    );
    fireEvent.blur(detailsButton);
    expect(within(dialog).getByText("Model not installed")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /Use voice/i }));
    });
    expect(onUpdateSettings).toHaveBeenCalledWith({
      tts: {
        providerId: CUSTOM_VOICE_BASE_PROVIDER_ID,
        modelId: CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
        voiceId: "voice-cloned-missing",
      },
    });
    expect(loadModel).not.toHaveBeenCalled();
    expect(deleteModelCache).not.toHaveBeenCalled();
  });

  it("suppresses missing-Model status until worker Model availability is known", async () => {
    const designed = createTestCustomVoice({ id: "voice-designed", name: "Designed Voice" });
    const clonedMissing = createTestCustomVoice({
      id: "voice-cloned-missing",
      name: "Cloned Missing",
      source: "cloned",
      createdWith: {
        providerId: CUSTOM_VOICE_BASE_PROVIDER_ID,
        modelId: CUSTOM_VOICE_BASE_0_6B_MODEL_ID,
      },
    });
    const { bridge, emitState } = createTestVoiceDesignBridge({
      overrides: {
        getState: vi.fn(() => new Promise<DesktopAppState>(() => {})),
        listCustomVoices: vi.fn().mockResolvedValue([designed, clonedMissing]),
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
    expect(
      within(screen.getByRole("button", { name: /^Cloned Missing\b/i })).queryByText(
        "Model not installed",
      ),
    ).toBeNull();

    act(() => {
      emitState(
        createTestDesktopState({
          workerConnected: false,
          workerHealth: null,
        }),
      );
    });
    expect(
      within(screen.getByRole("button", { name: /^Designed Voice\b/i })).queryByText(
        "Model not installed",
      ),
    ).toBeNull();
    expect(
      within(screen.getByRole("button", { name: /^Cloned Missing\b/i })).queryByText(
        "Model not installed",
      ),
    ).toBeNull();

    const providers = {
      stt: [],
      tts: [createTestQwen3BaseProvider()],
    };

    // Older worker health without Voice Design availability suppresses that passive status.
    act(() => {
      emitState(
        createTestDesktopState({
          workerHealth: createTestWorkerHealth({ voice_design_model_installed: undefined }),
          providers,
        }),
      );
    });
    expect(
      within(screen.getByRole("button", { name: /^Designed Voice\b/i })).queryByText(
        "Model not installed",
      ),
    ).toBeNull();

    act(() => {
      emitState(
        createTestDesktopState({
          workerHealth: createTestWorkerHealth({ voice_design_model_installed: false }),
          providers,
        }),
      );
    });
    expect(
      within(screen.getByRole("button", { name: /^Designed Voice\b/i })).getByText(
        "Model not installed",
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("button", { name: /^Cloned Missing\b/i })).getByText(
        "Model not installed",
      ),
    ).toBeInTheDocument();
  });

  it("activates Custom Voice with mock-tts in mock mode and preserves 0.6B model when selected", async () => {
    const voice = createTestCustomVoice({ id: "voice-mock" });
    const mockOnlyState = createTestDesktopState({
      workerHealth: createTestWorkerHealth({ mock_mode: true }),
      providers: { stt: [], tts: [] },
    });
    const onUpdateSettings = vi.fn().mockResolvedValue(undefined);
    const activeSettings: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      tts: {
        ...DEFAULT_APP_SETTINGS.tts,
        providerId: "mock-tts",
        modelId: "mock-tts-qwen-warm",
        voiceId: "voice-mock",
      },
    };
    const { bridge } = createTestVoiceDesignBridge({
      state: mockOnlyState,
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([voice]),
      },
    });

    const { rerender } = render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={onUpdateSettings}
      />,
    );

    const card = await screen.findByRole("button", { name: /^Calm Clara\b/i });
    fireEvent.click(card);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Use voice/i }));
    });
    expect(onUpdateSettings).toHaveBeenCalledWith({
      tts: {
        providerId: "mock-tts",
        modelId: "mock-tts-qwen-warm",
        voiceId: "voice-mock",
      },
    });

    fireEvent.click(screen.getByRole("button", { name: /Close voice details/i }));
    rerender(
      <VoiceDesignView
        bridge={bridge}
        settings={activeSettings}
        onUpdateSettings={onUpdateSettings}
      />,
    );
    expect(await screen.findByLabelText("Active in Read-Aloud")).toBeInTheDocument();

    // Preserves 0.6B base model when user already selected qwen3-tts-base 0.6B
    onUpdateSettings.mockClear();
    const { bridge: baseModelBridge } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([voice]),
      },
    });
    rerender(
      <VoiceDesignView
        bridge={baseModelBridge}
        settings={{
          ...DEFAULT_APP_SETTINGS,
          tts: {
            ...DEFAULT_APP_SETTINGS.tts,
            providerId: "qwen3-tts-base",
            modelId: "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit",
            voiceId: "other-voice",
          },
        }}
        onUpdateSettings={onUpdateSettings}
      />,
    );
    // Allow async getState to resolve before clicking
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: /^Calm Clara\b/i }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Use voice/i }));
    });
    expect(onUpdateSettings).toHaveBeenCalledWith({
      tts: {
        providerId: "qwen3-tts-base",
        modelId: "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit",
        voiceId: "voice-mock",
      },
    });
  });

  it("supports Clone from Audio into Preview & Save and surfaces mic permission denial", async () => {
    const { wavBytes } = encodeFloat32To24kMonoWav(new Float32Array(24_000 * 4).fill(0.1), 24_000);
    const decodeAudioMock = vi.fn().mockResolvedValue({
      sampleRate: 24_000,
      numberOfChannels: 1,
      length: 24_000 * 4,
      getChannelData: () => new Float32Array(24_000 * 4).fill(0.1),
    });
    stubAudioContext({ decodeAudioData: decodeAudioMock });

    const createCustomVoice = vi
      .fn()
      .mockResolvedValue(createTestCustomVoice({ source: "cloned" }));
    const requestMicrophonePermission = vi.fn().mockResolvedValue("denied");
    const { bridge } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([]),
        createCustomVoice,
        requestMicrophonePermission,
      },
    });

    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={vi.fn()}
      />,
    );

    expect(await screen.findByText(/No saved Custom Voices yet/i)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Record$/i }));
    });
    expect(requestMicrophonePermission).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Microphone access is required/i)).toBeInTheDocument();

    // Upload WAV in Card 1; name populates & Preview & Save Card 3 handles saving
    const cloneSection = screen.getByTestId("clone-from-audio-section");
    const previewSaveSection = screen.getByTestId("preview-save-section");
    const fileInput = within(cloneSection).getByLabelText("Upload audio clip") as HTMLInputElement;
    const file = new File([wavBytes], "sample.wav", { type: "audio/wav" });
    Object.defineProperty(file, "arrayBuffer", {
      value: async () => wavBytes.buffer.slice(0),
    });
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [file] } });
    });

    expect(within(cloneSection).getByText("sample.wav")).toBeInTheDocument();
    expect(within(previewSaveSection).getByText("00:04")).toBeInTheDocument();
    expect(
      (within(previewSaveSection).getByLabelText("Voice Name") as HTMLInputElement).value,
    ).toBe("sample");

    fireEvent.change(within(previewSaveSection).getByLabelText("Voice Name"), {
      target: { value: "German Reader" },
    });
    fireEvent.change(screen.getByLabelText("Language"), {
      target: { value: "de" },
    });

    await act(async () => {
      fireEvent.click(within(previewSaveSection).getByRole("button", { name: /^Save$/i }));
    });
    expect(createCustomVoice).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "German Reader",
        language: "de",
        source: "cloned",
      }),
    );
    expect(createCustomVoice.mock.calls[0]?.[0]?.refText).toBeUndefined();
  });

  it("hides in-box suggestion pills on input, runs Design -> Generate Preview -> Save, and guards short previews", async () => {
    const { wavBytes } = encodeFloat32To24kMonoWav(new Float32Array(24_000 * 4).fill(0.1), 24_000);
    const previewB64 = Buffer.from(wavBytes).toString("base64");

    const previewVoiceDesign = vi
      .fn()
      .mockResolvedValueOnce({
        audio_base64: previewB64,
        sample_rate: 24_000,
        channels: 1,
        duration_sec: 1.5,
      })
      .mockResolvedValueOnce({
        audio_base64: previewB64,
        sample_rate: 24_000,
        channels: 1,
        duration_sec: 4.0,
      });
    const cancelModelDownload = vi.fn().mockResolvedValue({
      provider_id: "qwen3-tts-voice-design",
      model_id: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
      cancelled: true,
    });
    const createCustomVoice = vi.fn().mockResolvedValue(createTestCustomVoice());

    const { bridge, emitState } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([]),
        previewVoiceDesign,
        cancelModelDownload,
        createCustomVoice,
      },
    });

    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={vi.fn()}
      />,
    );

    const presetBtn = screen.getByRole("button", { name: "Warm Literary Baritone" });
    expect(presetBtn).toBeInTheDocument();
    fireEvent.click(presetBtn);

    // Suggestion pills disappear once description has content; Voice Name auto-populates
    expect(screen.queryByRole("button", { name: "Warm Literary Baritone" })).toBeNull();
    const previewSaveSection = screen.getByTestId("preview-save-section");
    expect(
      (within(previewSaveSection).getByLabelText("Voice Name") as HTMLInputElement).value,
    ).toBe("Warm Literary Baritone");

    fireEvent.change(screen.getByLabelText("Preview Sentence"), {
      target: { value: "Hello from Voice Design." },
    });

    // Simulate inline VoiceDesign download progress + Cancel button
    act(() => {
      emitState(
        createTestDesktopState({
          modelDownloads: {
            "qwen3-tts-voice-design:mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit": {
              type: "model_download_progress",
              kind: "tts",
              provider_id: "qwen3-tts-voice-design",
              model_id: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
              state: "downloading",
              downloaded_bytes: 500,
              total_bytes: 1000,
              percent: 50,
            },
          },
        }),
      );
    });
    expect(
      screen.getByRole("progressbar", { name: /Voice Design model download/i }),
    ).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(previewSaveSection).getByRole("button", { name: /^Cancel$/i }));
    });
    expect(cancelModelDownload).toHaveBeenCalledTimes(1);

    // First preview is < 3 s: Save stays disabled and warning surfaces
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Generate Preview/i }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/1\.5 s/i);
    expect(within(previewSaveSection).getByRole("button", { name: /^Save$/i })).toBeDisabled();

    // Second preview is 4.0 s: Save succeeds with auto-filled refText
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Generate Preview/i }));
    });
    expect(previewVoiceDesign).toHaveBeenCalledWith({
      text: "Hello from Voice Design.",
      instruct: expect.stringContaining("Calm, articulate British narrator"),
      language: "en",
      expressiveness: DEFAULT_APP_SETTINGS.tts.expressiveness,
    });

    fireEvent.change(within(previewSaveSection).getByLabelText("Voice Name"), {
      target: { value: "Arthur" },
    });
    await act(async () => {
      fireEvent.click(within(previewSaveSection).getByRole("button", { name: /^Save$/i }));
    });
    expect(createCustomVoice).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Arthur",
        source: "designed",
        description: expect.stringContaining("Calm, articulate British narrator"),
        refText: "Hello from Voice Design.",
      }),
    );
  });

  it("surfaces workspace errors for missing fields, invalid uploads/drops, preview/save failures, download cancellation, and audition playback", async () => {
    const { wavBytes } = encodeFloat32To24kMonoWav(new Float32Array(24_000 * 4).fill(0.1), 24_000);
    const previewB64 = Buffer.from(wavBytes).toString("base64");
    const previewVoiceDesign = vi
      .fn()
      .mockRejectedValueOnce(new Error("preview failed"))
      .mockResolvedValue({
        audio_base64: previewB64,
        sample_rate: 24_000,
        channels: 1,
        duration_sec: 4,
      });
    const createCustomVoice = vi.fn().mockRejectedValue(new Error("save failed"));
    const cancelModelDownload = vi.fn().mockRejectedValue(new Error("cancel failed"));
    const { bridge, emitState } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([]),
        previewVoiceDesign,
        createCustomVoice,
        cancelModelDownload,
      },
    });

    const { fakeAudio } = stubPlaybackAudio();
    fakeAudio.play.mockRejectedValueOnce(new Error("playback failed"));

    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={vi.fn()}
      />,
    );

    const previewSaveSection = await screen.findByTestId("preview-save-section");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Generate Preview/i }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter both a Voice Description and a Preview Sentence.",
    );

    const cloneSection = screen.getByTestId("clone-from-audio-section");
    const fileInput = within(cloneSection).getByLabelText("Upload audio clip");
    fireEvent.change(fileInput, { target: { files: [] } });

    const badFile = new File(["bad"], "bad.wav", { type: "audio/wav" });
    Object.defineProperty(badFile, "arrayBuffer", {
      value: async () => {
        throw new Error("decode failed");
      },
    });
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [badFile] } });
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("decode failed");

    const nonErrorFile = new File(["bad"], "non-error.wav", { type: "audio/wav" });
    Object.defineProperty(nonErrorFile, "arrayBuffer", {
      value: async () => {
        throw "raw decode failure";
      },
    });
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [nonErrorFile] } });
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to process selected audio file.",
    );

    const dropTarget = within(cloneSection).getByText("Drop audio or record a sample");
    fireEvent.dragOver(dropTarget);
    fireEvent.dragLeave(dropTarget);
    await act(async () => {
      fireEvent.drop(dropTarget, { dataTransfer: { files: [badFile] } });
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("decode failed");

    fireEvent.click(screen.getByRole("button", { name: "Warm Literary Baritone" }));
    fireEvent.change(screen.getByLabelText("Preview Sentence"), {
      target: { value: "Hello from Voice Design." },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Generate Preview/i }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("preview failed");

    act(() => {
      emitState(
        createTestDesktopState({
          modelDownloads: {
            "qwen3-tts-voice-design:mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit": {
              type: "model_download_progress",
              kind: "tts",
              provider_id: "qwen3-tts-voice-design",
              model_id: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
              state: "downloading",
              downloaded_bytes: 500,
              total_bytes: 1000,
              percent: 50,
            },
          },
        }),
      );
    });
    await act(async () => {
      fireEvent.click(within(previewSaveSection).getByRole("button", { name: /^Cancel$/i }));
    });
    expect(cancelModelDownload).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Generate Preview/i }));
    });
    expect(
      within(previewSaveSection).getByRole("button", { name: "Play audition take" }),
    ).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(
        within(previewSaveSection).getByRole("button", { name: "Play audition take" }),
      );
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("playback failed");

    await act(async () => {
      fireEvent.click(
        within(previewSaveSection).getByRole("button", { name: "Play audition take" }),
      );
    });
    await act(async () => {
      fireEvent.click(
        within(previewSaveSection).getByRole("button", { name: "Pause audition take" }),
      );
    });

    await act(async () => {
      fireEvent.click(within(previewSaveSection).getByRole("button", { name: /^Save$/i }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("save failed");
  });

  it("records a reference take, merges chunks on stop, and surfaces microphone start failures", async () => {
    const stopTrack = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
    stubMediaDevices({ getUserMedia });
    const audioContext = stubAudioContext();
    const { bridge } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([]),
        requestMicrophonePermission: vi.fn().mockResolvedValue("granted"),
      },
    });

    const { unmount } = render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={vi.fn()}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Record$/i }));
    });
    expect(await screen.findByText("Recording sample…")).toBeInTheDocument();
    const processor = audioContext.getProcessor();
    if (!processor) {
      throw new Error("Expected recording processor");
    }
    processor.onaudioprocess?.({
      inputBuffer: { getChannelData: () => new Float32Array(24_000 * 3).fill(0.1) },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Stop \(/i }));
    });
    expect(await screen.findByText("Recorded sample")).toBeInTheDocument();
    expect(stopTrack).toHaveBeenCalledTimes(1);
    unmount();

    getUserMedia.mockRejectedValueOnce(new Error("microphone exploded"));
    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={vi.fn()}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Record$/i }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("microphone exploded");
  });

  it("exercises SavedVoiceModal playback, edit cancel, and update/activate/delete failures", async () => {
    const voice = createTestCustomVoice({ description: undefined, refText: undefined });
    const { fakeAudio } = stubPlaybackAudio();
    const getCustomVoiceAudio = vi
      .fn()
      .mockRejectedValueOnce(new Error("load failed"))
      .mockResolvedValue(new Uint8Array([1, 2, 3]));
    const updateCustomVoice = vi.fn().mockRejectedValueOnce(new Error("update failed"));
    const deleteCustomVoice = vi.fn().mockRejectedValueOnce(new Error("delete failed"));
    const onUpdateSettings = vi.fn().mockRejectedValueOnce(new Error("activate failed"));
    const { bridge } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([voice]),
        getCustomVoiceAudio,
        updateCustomVoice,
        deleteCustomVoice,
      },
    });

    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={onUpdateSettings}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: /^Calm Clara\b/i }));
    const dialog = await screen.findByRole("dialog");

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Play voice preview" }));
    });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("load failed");

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Play voice preview" }));
    });
    expect(within(dialog).getByRole("button", { name: "Pause voice preview" })).toBeInTheDocument();
    act(() => {
      fakeAudio.onended?.();
    });
    expect(within(dialog).getByRole("button", { name: "Play voice preview" })).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /Use voice/i }));
    });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("activate failed");

    fireEvent.click(within(dialog).getByRole("button", { name: "Edit voice" }));
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Changed" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(within(dialog).queryByLabelText("Name")).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Edit voice" }));
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "New Name" } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /Save Changes/i }));
    });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("update failed");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    fireEvent.click(within(dialog).getByRole("button", { name: /^Discard$/i }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /^Discard$/i }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /Confirm Discard/i }));
    });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("delete failed");
  });

  it("handles missing optional Custom Voice bridges during modal playback, edit, and discard", async () => {
    const voice = createTestCustomVoice();
    const { bridge } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices: vi.fn().mockResolvedValue([voice]),
      },
    });

    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: /^Calm Clara\b/i }));
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Play voice preview" }));
    });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Audio playback bridge is unavailable.",
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "Edit voice" }));
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Renamed" } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /Save Changes/i }));
    });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Custom Voice update bridge is unavailable.",
    );
    expect(within(dialog).getByLabelText("Name")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    fireEvent.click(within(dialog).getByRole("button", { name: /^Discard$/i }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /Confirm Discard/i }));
    });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Custom Voice delete bridge is unavailable.",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("refreshes Saved Voices when a synced Library change arrives", async () => {
    const syncedVoice = createTestCustomVoice({
      id: "voice-synced",
      name: "Synced Voice",
    });
    let libraryListener: ((event: { kind: string }) => void) | null = null;
    const listCustomVoices = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([syncedVoice]);
    const { bridge } = createTestVoiceDesignBridge({
      overrides: {
        listCustomVoices,
        onLibraryChanged: vi.fn((listener) => {
          libraryListener = listener;
          return () => {};
        }),
      },
    });

    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(listCustomVoices).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole("group", { name: "Synced Voice Custom Voice" })).toBeNull();

    await act(async () => {
      libraryListener?.({ kind: "library" });
    });
    const syncedCard = await screen.findByRole("group", {
      name: "Synced Voice Custom Voice",
    });
    expect(within(syncedCard).queryByRole("button", { name: /^Export / })).toBeNull();
    fireEvent.click(within(syncedCard).getByRole("button", { name: /^Synced Voice\b/i }));
    const syncedDialog = await screen.findByRole("dialog");
    expect(
      within(syncedDialog).getByRole("button", { name: "Export “Synced Voice”" }),
    ).toBeInTheDocument();
    expect(listCustomVoices).toHaveBeenCalledTimes(2);
  });
});
