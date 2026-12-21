// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import {
  type AppSettings,
  CUSTOM_VOICE_BASE_0_6B_MODEL_ID,
  CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
  CUSTOM_VOICE_BASE_PROVIDER_ID,
  CUSTOM_VOICE_DESIGN_MODEL_ID,
  CUSTOM_VOICE_DESIGN_PROVIDER_ID,
  CUSTOM_VOICE_PLAYBACK_ENGINE,
  type CustomVoice,
  DEFAULT_APP_SETTINGS,
  type DesktopAppState,
  type ModelDescriptor,
  type ProviderDescriptor,
  type TranquilityBridge,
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

function makeBaseState(overrides?: Partial<DesktopAppState>): DesktopAppState {
  return {
    workerConnected: true,
    workerHealth: {
      status: "ok",
      version: "0.1.0",
      pid: 1,
      mock_mode: false,
      active_stt: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
      active_tts: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
      playback_state: "idle",
    },
    providers: {
      stt: [],
      tts: [
        {
          id: "qwen3-tts-base",
          name: "Custom Voices",
          kind: "tts",
          installed: true,
          capabilities: {
            streaming_input: false,
            streaming_output: true,
            native_speed: false,
            native_pitch: false,
            expressiveness: true,
            voice_cloning: true,
            offline: true,
          },
          supported_languages: ["en", "de"],
          voices: [],
          models: [],
        },
      ],
    },
    overlay: {
      phase: "idle",
      subtitle: null,
      sessionId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: null,
    },
    permissions: {
      microphone: "granted",
      accessibility: "granted",
      inputMonitoring: "granted",
      postEvent: "granted",
    },
    readAloudShortcut: {
      active: "Option+Fn",
      optionFnAvailable: true,
      fallbackAvailable: true,
      optionFnReason: null,
    },
    modelDownloads: {},
    ...overrides,
  };
}

function makeSampleVoice(overrides?: Partial<CustomVoice>): CustomVoice {
  return {
    id: "voice-1",
    name: "Calm Clara",
    language: "en",
    source: "designed",
    description: "Warm British studio voice",
    refText: "Good evening.",
    orbPalette: "sage",
    orbSeed: 4.2,
    durationSec: 7.0,
    createdAt: "2026-12-17T10:00:00.000Z",
    updatedAt: "2026-12-17T10:00:00.000Z",
    createdWith: {
      providerId: CUSTOM_VOICE_DESIGN_PROVIDER_ID,
      modelId: CUSTOM_VOICE_DESIGN_MODEL_ID,
    },
    playbackEngine: CUSTOM_VOICE_PLAYBACK_ENGINE,
    ...overrides,
  };
}

function makeTtsModel(
  providerId: string,
  id: string,
  name: string,
  installed: boolean,
): ModelDescriptor {
  return {
    id,
    name,
    provider_id: providerId,
    kind: "tts",
    installed,
    size_bytes: null,
    state: "unloaded",
    supported_languages: ["en"],
    voices: [],
    hardware: {
      cpu: true,
      cuda: false,
      mps: true,
      estimated_ram_mb: 100,
      compatible: true,
      reason: null,
    },
    settings_schema: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
  };
}

function makeTtsProvider(id: string, name: string, models: ModelDescriptor[]): ProviderDescriptor {
  return {
    id,
    name,
    kind: "tts",
    version: "1.0.0",
    description: `${name} Speech Engine`,
    capabilities: {
      streaming_input: false,
      streaming_output: true,
      native_speed: false,
      native_pitch: false,
      voice_cloning: true,
      offline: true,
      expressiveness: false,
    },
    supported_languages: ["en"],
    voices: [],
    settings_schema: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
    models,
    active_model_id: null,
    state: "unloaded",
    error_message: null,
  };
}

describe("VoiceDesignView & SavedVoiceModal (Stitch Voice Design — B parity)", () => {
  afterEach(() => {
    restoreAudioEnvironment();
  });

  it("renders borderless SAVED VOICES grid, View mode modal, Edit toggle, and Discard flow", async () => {
    const voice = makeSampleVoice();
    const listCustomVoices = vi.fn().mockResolvedValue([voice]);
    const updateCustomVoice = vi
      .fn()
      .mockResolvedValue({ ...voice, name: "Clara Updated", orbPalette: "terra" });
    const deleteCustomVoice = vi.fn().mockResolvedValue(true);
    const getCustomVoiceAudio = vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]));
    const onUpdateSettings = vi.fn().mockResolvedValue(undefined);

    const bridge = {
      getState: vi.fn().mockResolvedValue(makeBaseState()),
      onStateChanged: vi.fn().mockReturnValue(() => {}),
      listCustomVoices,
      updateCustomVoice,
      deleteCustomVoice,
      getCustomVoiceAudio,
    } as unknown as TranquilityBridge;

    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={onUpdateSettings}
      />,
    );

    const savedSection = screen.getByTestId("saved-voices-section");
    expect(within(savedSection).getByRole("button", { name: "SAVED VOICES" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    const card = await screen.findByRole("button", { name: /Calm Clara/i });
    expect(within(card).getByText("English")).toBeInTheDocument();
    expect(card.querySelector("canvas[data-voice-orb='sage']")).not.toBeNull();
    fireEvent.click(card);

    // View mode matches Stitch Voice Design — B compact dialog
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Designed · English · 24 kHz · 00:07/i)).toBeInTheDocument();
    expect(within(dialog).getByText("Warm British studio voice")).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Name")).toBeNull();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /Use in Read-Aloud/i }));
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
    fireEvent.click(await screen.findByRole("button", { name: /Calm Clara/i }));
    const discardDialog = await screen.findByRole("dialog");
    fireEvent.click(within(discardDialog).getByRole("button", { name: /^Discard$/i }));
    await act(async () => {
      fireEvent.click(within(discardDialog).getByRole("button", { name: /Confirm Discard/i }));
    });
    expect(deleteCustomVoice).toHaveBeenCalledWith("voice-1");
  });

  it("shows Custom Voice provenance labels and passive missing-Model status without starting downloads", async () => {
    const designed = makeSampleVoice({ id: "voice-designed", name: "Designed Voice" });
    const clonedInstalled = makeSampleVoice({
      id: "voice-cloned-installed",
      name: "Cloned Installed",
      source: "cloned",
      createdWith: {
        providerId: CUSTOM_VOICE_BASE_PROVIDER_ID,
        modelId: CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
      },
    });
    const clonedMissing = makeSampleVoice({
      id: "voice-cloned-missing",
      name: "Cloned Missing",
      source: "cloned",
      createdWith: {
        providerId: CUSTOM_VOICE_BASE_PROVIDER_ID,
        modelId: CUSTOM_VOICE_BASE_0_6B_MODEL_ID,
      },
    });
    const clonedWithoutModel = makeSampleVoice({
      id: "voice-cloned-no-model",
      name: "Cloned Without Model",
      source: "cloned",
      createdWith: null,
    });
    const clonedUnknown = makeSampleVoice({
      id: "voice-cloned-unknown",
      name: "Cloned Unknown",
      source: "cloned",
      createdWith: { providerId: "other-engine", modelId: "other/model" },
    });

    const state = makeBaseState({
      providers: {
        stt: [],
        tts: [
          makeTtsProvider(CUSTOM_VOICE_BASE_PROVIDER_ID, "Custom Voices", [
            makeTtsModel(
              CUSTOM_VOICE_BASE_PROVIDER_ID,
              CUSTOM_VOICE_BASE_1_7B_MODEL_ID,
              "Qwen3-TTS 1.7B Base",
              true,
            ),
            makeTtsModel(
              CUSTOM_VOICE_BASE_PROVIDER_ID,
              CUSTOM_VOICE_BASE_0_6B_MODEL_ID,
              "Qwen3-TTS 0.6B Base",
              false,
            ),
          ]),
          makeTtsProvider(CUSTOM_VOICE_DESIGN_PROVIDER_ID, "Voice Design", [
            makeTtsModel(
              CUSTOM_VOICE_DESIGN_PROVIDER_ID,
              CUSTOM_VOICE_DESIGN_MODEL_ID,
              "Qwen3-TTS Voice Design",
              true,
            ),
          ]),
        ],
      },
    });
    const loadModel = vi.fn();
    const deleteModelCache = vi.fn();
    const onUpdateSettings = vi.fn().mockResolvedValue(undefined);
    const bridge = {
      getState: vi.fn().mockResolvedValue(state),
      onStateChanged: vi.fn().mockReturnValue(() => {}),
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
    } as unknown as TranquilityBridge;

    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={onUpdateSettings}
      />,
    );

    const designedCard = await screen.findByRole("button", { name: /Designed Voice/i });
    expect(
      within(designedCard).getByText("Created with Qwen3-TTS Voice Design"),
    ).toBeInTheDocument();
    expect(within(designedCard).queryByText("Model not installed")).toBeNull();

    const installedCard = screen.getByRole("button", { name: /Cloned Installed/i });
    expect(within(installedCard).getByText("Created with Qwen3-TTS 1.7B Base")).toBeInTheDocument();
    expect(within(installedCard).queryByText("Model not installed")).toBeNull();

    const missingCard = screen.getByRole("button", { name: /Cloned Missing/i });
    expect(within(missingCard).getByText("Created with Qwen3-TTS 0.6B Base")).toBeInTheDocument();
    expect(within(missingCard).getByText("Model not installed")).toBeInTheDocument();

    const noModelCard = screen.getByRole("button", { name: /Cloned Without Model/i });
    expect(within(noModelCard).getByText("Created without a Base Model")).toBeInTheDocument();
    expect(within(noModelCard).queryByText("Model not installed")).toBeNull();

    const unknownCard = screen.getByRole("button", { name: /Cloned Unknown/i });
    expect(within(unknownCard).getByText("Created with other/model")).toBeInTheDocument();
    expect(within(unknownCard).getByText("Model not installed")).toBeInTheDocument();

    // Opening a voice with a missing Model shows the passive status and only activates through settings.
    fireEvent.click(missingCard);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Created with Qwen3-TTS 0.6B Base")).toBeInTheDocument();
    expect(within(dialog).getByText("Model not installed")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /Use in Read-Aloud/i }));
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

  it("activates Custom Voice with mock-tts in mock mode and preserves 0.6B model when selected", async () => {
    const voice = makeSampleVoice({ id: "voice-mock" });
    const mockOnlyState = makeBaseState({
      workerHealth: {
        status: "ok",
        version: "0.1.0",
        pid: 1,
        mock_mode: true,
        active_stt: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
        active_tts: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
        playback_state: "idle",
      },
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
    const bridge = {
      getState: vi.fn().mockResolvedValue(mockOnlyState),
      onStateChanged: vi.fn().mockReturnValue(() => {}),
      listCustomVoices: vi.fn().mockResolvedValue([voice]),
    } as unknown as TranquilityBridge;

    const { rerender } = render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={onUpdateSettings}
      />,
    );

    const card = await screen.findByRole("button", { name: /Calm Clara/i });
    fireEvent.click(card);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Use in Read-Aloud/i }));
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
    rerender(
      <VoiceDesignView
        bridge={
          {
            getState: vi.fn().mockResolvedValue(makeBaseState()),
            onStateChanged: vi.fn().mockReturnValue(() => {}),
            listCustomVoices: vi.fn().mockResolvedValue([voice]),
          } as unknown as TranquilityBridge
        }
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
    fireEvent.click(screen.getByRole("button", { name: /Calm Clara/i }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Use in Read-Aloud/i }));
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

    const createCustomVoice = vi.fn().mockResolvedValue(makeSampleVoice({ source: "cloned" }));
    const requestMicrophonePermission = vi.fn().mockResolvedValue("denied");
    const bridge = {
      getState: vi.fn().mockResolvedValue(makeBaseState()),
      onStateChanged: vi.fn().mockReturnValue(() => {}),
      listCustomVoices: vi.fn().mockResolvedValue([]),
      createCustomVoice,
      requestMicrophonePermission,
    } as unknown as TranquilityBridge;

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
    let stateListener: ((state: DesktopAppState) => void) | null = null;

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
    const createCustomVoice = vi.fn().mockResolvedValue(makeSampleVoice());

    const bridge = {
      getState: vi.fn().mockResolvedValue(makeBaseState()),
      onStateChanged: vi.fn().mockImplementation((listener) => {
        stateListener = listener;
        return () => {};
      }),
      listCustomVoices: vi.fn().mockResolvedValue([]),
      previewVoiceDesign,
      cancelModelDownload,
      createCustomVoice,
    } as unknown as TranquilityBridge;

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
      stateListener?.(
        makeBaseState({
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
    let stateListener: ((state: DesktopAppState) => void) | null = null;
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
    const bridge = {
      getState: vi.fn().mockResolvedValue(makeBaseState()),
      onStateChanged: vi.fn().mockImplementation((listener) => {
        stateListener = listener;
        return () => {};
      }),
      listCustomVoices: vi.fn().mockResolvedValue([]),
      previewVoiceDesign,
      createCustomVoice,
      cancelModelDownload,
    } as unknown as TranquilityBridge;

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
      stateListener?.(
        makeBaseState({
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
    const bridge = {
      getState: vi.fn().mockResolvedValue(makeBaseState()),
      onStateChanged: vi.fn().mockReturnValue(() => {}),
      listCustomVoices: vi.fn().mockResolvedValue([]),
      requestMicrophonePermission: vi.fn().mockResolvedValue("granted"),
    } as unknown as TranquilityBridge;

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
    const voice = makeSampleVoice({ description: undefined, refText: undefined });
    const { fakeAudio } = stubPlaybackAudio();
    const getCustomVoiceAudio = vi
      .fn()
      .mockRejectedValueOnce(new Error("load failed"))
      .mockResolvedValue(new Uint8Array([1, 2, 3]));
    const updateCustomVoice = vi.fn().mockRejectedValueOnce(new Error("update failed"));
    const deleteCustomVoice = vi.fn().mockRejectedValueOnce(new Error("delete failed"));
    const onUpdateSettings = vi.fn().mockRejectedValueOnce(new Error("activate failed"));
    const bridge = {
      getState: vi.fn().mockResolvedValue(makeBaseState()),
      onStateChanged: vi.fn().mockReturnValue(() => {}),
      listCustomVoices: vi.fn().mockResolvedValue([voice]),
      getCustomVoiceAudio,
      updateCustomVoice,
      deleteCustomVoice,
    } as unknown as TranquilityBridge;

    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={onUpdateSettings}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Calm Clara/i }));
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
      fireEvent.click(within(dialog).getByRole("button", { name: /Use in Read-Aloud/i }));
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
    const voice = makeSampleVoice();
    const bridge = {
      getState: vi.fn().mockResolvedValue(makeBaseState()),
      onStateChanged: vi.fn().mockReturnValue(() => {}),
      listCustomVoices: vi.fn().mockResolvedValue([voice]),
    } as unknown as TranquilityBridge;

    render(
      <VoiceDesignView
        bridge={bridge}
        settings={DEFAULT_APP_SETTINGS}
        onUpdateSettings={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Calm Clara/i }));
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
});
