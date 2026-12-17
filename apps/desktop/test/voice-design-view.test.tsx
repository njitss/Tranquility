// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  type AppSettings,
  type CustomVoice,
  DEFAULT_APP_SETTINGS,
  type DesktopAppState,
  type TranquilityBridge,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeFloat32To24kMonoWav } from "../src/renderer/src/lib/wav-encoder.js";
import { VoiceDesignView } from "../src/renderer/src/views/VoiceDesignView.js";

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
    permissions: { microphone: "granted", accessibility: "granted" },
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
    durationSec: 4.0,
    createdAt: "2026-12-17T10:00:00.000Z",
    updatedAt: "2026-12-17T10:00:00.000Z",
    ...overrides,
  };
}

describe("VoiceDesignView & SavedVoiceModal", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders Saved Voices grid, opens SavedVoiceModal, and activates/edits/deletes a voice", async () => {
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

    const card = await screen.findByRole("button", { name: /Calm Clara/i });
    fireEvent.click(card);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Designed/i)).toBeInTheDocument();

    // Activate in Read-Aloud switches Settings to qwen3-tts-base + voice.id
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

    // Edit name and orb palette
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

    // Reopen and delete with confirmation
    fireEvent.click(await screen.findByRole("button", { name: /Calm Clara/i }));
    const deleteDialog = await screen.findByRole("dialog");
    fireEvent.click(within(deleteDialog).getByRole("button", { name: /^Delete$/i }));
    await act(async () => {
      fireEvent.click(within(deleteDialog).getByRole("button", { name: /Confirm Delete/i }));
    });
    expect(deleteCustomVoice).toHaveBeenCalledWith("voice-1");
  });

  it("activates Custom Voice with mock-tts when running in mock mode without qwen3-tts-base", async () => {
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
  });

  it("supports Clone from Audio with optional transcript and shows mic permission error when denied", async () => {
    const { wavBytes } = encodeFloat32To24kMonoWav(new Float32Array(24_000 * 4).fill(0.1), 24_000);
    const decodeAudioMock = vi.fn().mockResolvedValue({
      sampleRate: 24_000,
      numberOfChannels: 1,
      length: 24_000 * 4,
      getChannelData: () => new Float32Array(24_000 * 4).fill(0.1),
    });
    vi.stubGlobal(
      "AudioContext",
      vi.fn().mockImplementation(() => ({
        decodeAudioData: decodeAudioMock,
        close: vi.fn().mockResolvedValue(undefined),
      })),
    );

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

    // Denied microphone request surfaces guidance without throwing
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Record$/i }));
    });
    expect(requestMicrophonePermission).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Microphone access is required/i)).toBeInTheDocument();

    // Upload WAV and save with blank optional Spoken Transcript
    const cloneSection = screen.getByTestId("clone-from-audio-section");
    const fileInput = within(cloneSection).getByLabelText("Upload audio clip") as HTMLInputElement;
    const file = new File([wavBytes], "sample.wav", { type: "audio/wav" });
    Object.defineProperty(file, "arrayBuffer", {
      value: async () => wavBytes.buffer.slice(0),
    });
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [file] } });
    });

    expect((within(cloneSection).getByLabelText("Voice Name") as HTMLInputElement).value).toBe(
      "sample",
    );
    fireEvent.change(within(cloneSection).getByLabelText("Voice Name"), {
      target: { value: "German Reader" },
    });
    fireEvent.change(within(cloneSection).getByLabelText("Language"), {
      target: { value: "de" },
    });

    await act(async () => {
      fireEvent.click(within(cloneSection).getByRole("button", { name: /Save Custom Voice/i }));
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

  it("handles Design from Prompt preview, download progress/cancel, and auto-filled refText save", async () => {
    const { wavBytes } = encodeFloat32To24kMonoWav(new Float32Array(24_000 * 4).fill(0.1), 24_000);
    const previewB64 = Buffer.from(wavBytes).toString("base64");
    let stateListener: ((state: DesktopAppState) => void) | null = null;

    const previewVoiceDesign = vi.fn().mockResolvedValue({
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

    fireEvent.click(screen.getByRole("button", { name: /Warm, composed British narrator/i }));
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
      fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    });
    expect(cancelModelDownload).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Generate Preview/i }));
    });
    expect(previewVoiceDesign).toHaveBeenCalledWith({
      text: "Hello from Voice Design.",
      instruct: "Warm, composed British narrator with gentle studio resonance",
      language: "en",
      expressiveness: DEFAULT_APP_SETTINGS.tts.expressiveness,
    });

    const designSection = screen.getByTestId("design-from-prompt-section");
    fireEvent.change(await within(designSection).findByLabelText("Voice Name"), {
      target: { value: "Arthur" },
    });
    await act(async () => {
      fireEvent.click(within(designSection).getByRole("button", { name: /Save Custom Voice/i }));
    });
    expect(createCustomVoice).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Arthur",
        source: "designed",
        description: "Warm, composed British narrator with gentle studio resonance",
        refText: "Hello from Voice Design.",
      }),
    );
  });
});
