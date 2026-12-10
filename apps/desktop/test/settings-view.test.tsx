// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  type AppSettings,
  DEFAULT_APP_SETTINGS,
  type DesktopAppState,
  type ProvidersResponse,
  type TranquilityBridge,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import providersFixture from "../../../packages/shared/fixtures/providers.json" with {
  type: "json",
};
import { SettingsView } from "../src/renderer/src/views/SettingsView.js";

function createTestProviders(): ProvidersResponse {
  return structuredClone(providersFixture) as ProvidersResponse;
}

function createTestState(overrides?: Partial<DesktopAppState>): DesktopAppState {
  return {
    workerConnected: true,
    workerHealth: {
      status: "ok",
      version: "0.1.0",
      pid: 4242,
      mock_mode: true,
      active_stt: {
        provider_id: "mock-stt",
        model_id: "mock-stt-base",
        state: "unloaded",
        error_message: null,
      },
      active_tts: {
        provider_id: "mock-tts",
        model_id: "mock-tts-qwen-warm",
        state: "unloaded",
        error_message: null,
      },
      playback_state: "idle",
    },
    providers: createTestProviders(),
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
      accessibility: "prompt",
    },
    ...overrides,
  };
}

function createBridgeMock(
  initialState: DesktopAppState = createTestState(),
  overrides?: Partial<TranquilityBridge>,
) {
  let stateListener: ((next: DesktopAppState) => void) | null = null;
  const unsubState = vi.fn(() => {
    stateListener = null;
  });

  const bridge: TranquilityBridge = {
    getSettings: vi.fn().mockResolvedValue(structuredClone(DEFAULT_APP_SETTINGS)),
    updateSettings: vi.fn().mockResolvedValue(structuredClone(DEFAULT_APP_SETTINGS)),
    getState: vi.fn().mockResolvedValue(structuredClone(initialState)),
    refreshWorker: vi.fn().mockResolvedValue(structuredClone(initialState)),
    listProviders: vi.fn().mockResolvedValue(structuredClone(initialState.providers)),
    loadModel: vi.fn().mockResolvedValue({
      kind: "stt",
      provider_id: "mock-stt",
      model_id: "mock-stt-base",
      state: "ready",
      error_message: null,
    }),
    unloadModel: vi.fn().mockResolvedValue({
      kind: "stt",
      provider_id: null,
      model_id: null,
      state: "unloaded",
      error_message: null,
    }),
    speak: vi.fn().mockResolvedValue({
      session_id: "sess-1",
      sentence_count: 1,
      status: "started",
    }),
    controlSpeech: vi.fn().mockResolvedValue({
      session_id: "sess-1",
      status: "paused",
      sentence_index: 0,
    }),
    toggleOverlay: vi.fn().mockResolvedValue(true),
    onSettingsChanged: vi.fn().mockReturnValue(() => {}),
    onStateChanged: vi.fn().mockImplementation((listener) => {
      stateListener = listener;
      return unsubState;
    }),
    onNavigate: vi.fn().mockReturnValue(() => {}),
    ...overrides,
  };

  return {
    bridge,
    emitState: (next: DesktopAppState) => {
      stateListener?.(next);
    },
    unsubState,
  };
}

describe("SettingsView", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders category sidebar with live permissions summary and filters visible sections", async () => {
    const { bridge } = createBridgeMock(
      createTestState({
        permissions: { microphone: "granted", accessibility: "denied" },
      }),
    );
    const settings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);

    render(<SettingsView bridge={bridge} settings={settings} onUpdateSettings={vi.fn()} />);

    const sidebar = screen.getByRole("navigation", { name: /Settings categories/i });
    expect(within(sidebar).getByPlaceholderText("Search settings…")).toBeInTheDocument();

    expect(within(sidebar).getByRole("button", { name: /All Settings/i })).toBeInTheDocument();
    expect(within(sidebar).getByRole("button", { name: /Worker & Status/i })).toBeInTheDocument();
    expect(within(sidebar).getByRole("button", { name: /^General$/i })).toBeInTheDocument();
    expect(within(sidebar).getByRole("button", { name: /Dictation \(STT\)/i })).toBeInTheDocument();
    expect(
      within(sidebar).getByRole("button", { name: /Read-Aloud \(TTS\)/i }),
    ).toBeInTheDocument();

    const permissionsBox = within(sidebar).getByRole("region", { name: /Permissions/i });
    expect(await within(permissionsBox).findByText("granted")).toBeInTheDocument();
    expect(within(permissionsBox).getByText("denied")).toBeInTheDocument();

    expect(screen.getByRole("button", { name: /Inference Worker & System Status/i })).toBeVisible();
    expect(screen.getByTestId("general-section")).toBeVisible();
    expect(screen.getByRole("button", { name: /Dictation \(Speech-to-Text\)/i })).toBeVisible();
    expect(screen.getByRole("button", { name: /Read-Aloud \(Text-to-Speech\)/i })).toBeVisible();

    fireEvent.click(within(sidebar).getByRole("button", { name: /^General$/i }));
    expect(screen.getByTestId("general-section")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Inference Worker & System Status/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Dictation \(Speech-to-Text\)/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Read-Aloud \(Text-to-Speech\)/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(sidebar).getByRole("button", { name: /All Settings/i }));
    expect(screen.getByRole("button", { name: /Inference Worker & System Status/i })).toBeVisible();
    expect(screen.getByTestId("general-section")).toBeVisible();
    expect(screen.getByRole("button", { name: /Dictation \(Speech-to-Text\)/i })).toBeVisible();
    expect(screen.getByRole("button", { name: /Read-Aloud \(Text-to-Speech\)/i })).toBeVisible();
  });

  it("filters visible sections and rows via Search settings input and shows empty state on no match", async () => {
    const { bridge } = createBridgeMock();
    const settings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);

    render(<SettingsView bridge={bridge} settings={settings} onUpdateSettings={vi.fn()} />);
    const searchInput = screen.getByPlaceholderText("Search settings…");

    fireEvent.change(searchInput, { target: { value: "Dock" } });
    expect(screen.getByTestId("general-section")).toBeVisible();
    expect(screen.getByTestId("general-dock-mode")).toBeVisible();
    expect(screen.queryByTestId("general-theme-select")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Inference Worker & System Status/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Dictation \(Speech-to-Text\)/i }),
    ).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: "nonexistent-setting-xyz" } });
    expect(screen.getByText(/No settings match/i)).toBeInTheDocument();
    expect(screen.queryByTestId("general-section")).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: "" } });
    expect(screen.getByTestId("general-theme-select")).toBeVisible();
    expect(screen.getByRole("button", { name: /Inference Worker & System Status/i })).toBeVisible();
  });

  it("displays worker telemetry, updates on onStateChanged, refreshes worker, and unsubscribes on unmount", async () => {
    const initial = createTestState();
    const refreshed = createTestState({
      workerConnected: true,
      workerHealth: {
        status: "ok",
        version: "0.1.0",
        pid: 9876,
        mock_mode: false,
        active_stt: {
          provider_id: "mock-stt",
          model_id: "mock-stt-base",
          state: "ready",
          error_message: null,
        },
        active_tts: {
          provider_id: "mock-tts",
          model_id: "mock-tts-qwen-warm",
          state: "ready",
          error_message: null,
        },
        playback_state: "idle",
      },
      permissions: { microphone: "granted", accessibility: "granted" },
    });

    const { bridge, emitState, unsubState } = createBridgeMock(initial, {
      refreshWorker: vi.fn().mockResolvedValue(refreshed),
    });

    const { unmount } = render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );

    expect(await screen.findByText("4242")).toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.getByText("Mock")).toBeInTheDocument();

    act(() => {
      emitState(
        createTestState({
          workerConnected: false,
          workerHealth: null,
        }),
      );
    });
    expect(screen.getByText("Disconnected")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Refresh Worker/i }));
    });
    expect(bridge.refreshWorker).toHaveBeenCalledTimes(1);
    expect(screen.getByText("9876")).toBeInTheDocument();
    expect(screen.getByText("Live")).toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();

    unmount();
    expect(unsubState).toHaveBeenCalledTimes(1);
  });

  it("updates General Preferences via Dock selector, Theme selector, and Switch controls", () => {
    const { bridge } = createBridgeMock();
    const onUpdateSettings = vi.fn();
    const settings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);

    render(
      <SettingsView bridge={bridge} settings={settings} onUpdateSettings={onUpdateSettings} />,
    );

    fireEvent.change(screen.getByTestId("general-dock-mode"), { target: { value: "always" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ general: { dockMode: "always" } });

    fireEvent.change(screen.getByTestId("general-theme-select"), { target: { value: "dark" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ general: { theme: "dark" } });

    const startMinSwitch = screen.getByRole("switch", { name: /Start minimized to menu bar/i });
    expect(startMinSwitch).toHaveAttribute("aria-checked", "false");
    fireEvent.click(startMinSwitch);
    expect(onUpdateSettings).toHaveBeenCalledWith({ general: { startMinimizedToTray: true } });

    const overlaySwitch = screen.getByRole("switch", { name: /Show floating status overlay/i });
    expect(overlaySwitch).toHaveAttribute("aria-checked", "true");
    fireEvent.click(overlaySwitch);
    expect(onUpdateSettings).toHaveBeenCalledWith({ general: { showOverlay: false } });

    const launchSwitch = screen.getByRole("switch", { name: /Launch at login/i });
    expect(launchSwitch).toHaveAttribute("aria-checked", "false");
    fireEvent.click(launchSwitch);
    expect(onUpdateSettings).toHaveBeenCalledWith({ general: { launchAtLogin: true } });
  });

  it("wires Dictation (STT) model lifecycle, provider/activation controls, dynamic settings_schema, and mock transcript override", async () => {
    const { bridge } = createBridgeMock(createTestState());
    const onUpdateSettings = vi.fn();
    const settings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.stt.providerConfig["mock-stt"] = {
      temperature: 0.2,
      beam_size: 5,
      vad_filter: true,
    };

    render(
      <SettingsView bridge={bridge} settings={settings} onUpdateSettings={onUpdateSettings} />,
    );

    expect(await screen.findByLabelText("Temperature")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "nl" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ stt: { language: "nl" } });

    fireEvent.click(screen.getByRole("radio", { name: /Toggle/i }));
    expect(onUpdateSettings).toHaveBeenCalledWith({ stt: { activationMode: "toggle" } });

    fireEvent.change(screen.getByLabelText("Temperature"), { target: { value: "0.7" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({
      stt: {
        providerConfig: {
          "mock-stt": { temperature: 0.7, beam_size: 5, vad_filter: true },
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: /Increase Beam Size/i }));
    expect(onUpdateSettings).toHaveBeenCalledWith({
      stt: {
        providerConfig: {
          "mock-stt": { temperature: 0.2, beam_size: 6, vad_filter: true },
        },
      },
    });

    fireEvent.click(screen.getByRole("switch", { name: /VAD Filter/i }));
    expect(onUpdateSettings).toHaveBeenCalledWith({
      stt: {
        providerConfig: {
          "mock-stt": { temperature: 0.2, beam_size: 5, vad_filter: false },
        },
      },
    });

    fireEvent.change(screen.getByLabelText("Mock Transcript Override"), {
      target: { value: "Custom dictation phrase." },
    });
    expect(onUpdateSettings).toHaveBeenCalledWith({
      stt: {
        providerConfig: {
          "mock-stt": {
            temperature: 0.2,
            beam_size: 5,
            vad_filter: true,
            mock_transcript: "Custom dictation phrase.",
          },
        },
      },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Load STT Model/i }));
    });
    expect(bridge.loadModel).toHaveBeenCalledWith({
      kind: "stt",
      provider_id: "mock-stt",
      model_id: "mock-stt-base",
      config: { temperature: 0.2, beam_size: 5, vad_filter: true },
    });

    const sttCard = screen
      .getByRole("button", { name: /Dictation \(Speech-to-Text\)/i })
      .closest("section");
    expect(sttCard).not.toBeNull();
    expect(within(sttCard as HTMLElement).getByText("ready")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(sttCard as HTMLElement).getByRole("button", { name: /^Unload$/i }));
    });
    expect(bridge.unloadModel).toHaveBeenCalledWith({ kind: "stt" });
    expect(within(sttCard as HTMLElement).getByText("unloaded")).toBeInTheDocument();
  });

  it("wires Read-Aloud (TTS) controls, dynamic Expressiveness schema, and Test Streaming Playback Queue", async () => {
    const speakMock = vi.fn().mockResolvedValue({
      session_id: "tts-session-9",
      sentence_count: 2,
      status: "started",
    });
    const controlSpeechMock = vi
      .fn()
      .mockResolvedValueOnce({
        session_id: "tts-session-9",
        status: "paused",
        sentence_index: 0,
      })
      .mockResolvedValueOnce({
        session_id: "tts-session-9",
        status: "speaking",
        sentence_index: 0,
      })
      .mockResolvedValueOnce({
        session_id: "tts-session-9",
        status: "speaking",
        sentence_index: 1,
      })
      .mockResolvedValueOnce({
        session_id: null,
        status: "cancelled",
        sentence_index: 1,
      });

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
    });

    const onUpdateSettings = vi.fn();
    const settings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.tts.providerConfig["mock-tts"] = { expressiveness: 0.5 };

    render(
      <SettingsView bridge={bridge} settings={settings} onUpdateSettings={onUpdateSettings} />,
    );

    expect(await screen.findByLabelText("Expressiveness")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Voice"), { target: { value: "stijn-nl" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ tts: { voiceId: "stijn-nl" } });

    fireEvent.change(screen.getByLabelText("Speed"), { target: { value: "1.25" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ tts: { speed: 1.25 } });

    fireEvent.change(screen.getByLabelText("Pitch"), { target: { value: "1.1" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ tts: { pitch: 1.1 } });

    fireEvent.change(screen.getByLabelText("Volume"), { target: { value: "0.8" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ tts: { volume: 0.8 } });

    fireEvent.click(screen.getByRole("button", { name: /Increase Sentence Pause/i }));
    expect(onUpdateSettings).toHaveBeenCalledWith({ tts: { sentencePauseMs: 250 } });

    fireEvent.change(screen.getByLabelText("Expressiveness"), { target: { value: "0.9" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({
      tts: {
        providerConfig: {
          "mock-tts": { expressiveness: 0.9 },
        },
      },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Load TTS Model/i }));
    });
    expect(bridge.loadModel).toHaveBeenCalledWith({
      kind: "tts",
      provider_id: "mock-tts",
      model_id: "mock-tts-qwen-warm",
      config: { expressiveness: 0.5 },
    });

    const queueRegion = screen.getByRole("region", { name: /Test Streaming Playback Queue/i });
    expect(within(queueRegion).getByText("Idle")).toBeInTheDocument();

    const textInput = within(queueRegion).getByLabelText(/Test speech text/i);
    fireEvent.change(textInput, { target: { value: "First sentence. Second sentence." } });

    await act(async () => {
      fireEvent.click(within(queueRegion).getByRole("button", { name: /^Speak$/i }));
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
    expect(within(queueRegion).getByText("Speaking")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(queueRegion).getByRole("button", { name: /^Pause$/i }));
    });
    expect(controlSpeechMock).toHaveBeenNthCalledWith(1, {
      action: "pause",
      session_id: "tts-session-9",
    });
    expect(within(queueRegion).getByText("Paused")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(queueRegion).getByRole("button", { name: /^Resume$/i }));
    });
    expect(controlSpeechMock).toHaveBeenNthCalledWith(2, {
      action: "resume",
      session_id: "tts-session-9",
    });
    expect(within(queueRegion).getByText("Speaking")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(queueRegion).getByRole("button", { name: /^Skip$/i }));
    });
    expect(controlSpeechMock).toHaveBeenNthCalledWith(3, {
      action: "skip_next",
      session_id: "tts-session-9",
    });

    await act(async () => {
      fireEvent.click(within(queueRegion).getByRole("button", { name: /^Cancel$/i }));
    });
    expect(controlSpeechMock).toHaveBeenNthCalledWith(4, {
      action: "cancel",
      session_id: "tts-session-9",
    });
    expect(within(queueRegion).getByText("Idle")).toBeInTheDocument();

    const ttsCard = screen
      .getByRole("button", { name: /Read-Aloud \(Text-to-Speech\)/i })
      .closest("section");
    expect(ttsCard).not.toBeNull();
    expect(within(ttsCard as HTMLElement).getByText("ready")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(ttsCard as HTMLElement).getByRole("button", { name: /^Unload$/i }));
    });
    expect(bridge.unloadModel).toHaveBeenCalledWith({ kind: "tts" });
    expect(within(ttsCard as HTMLElement).getByText("unloaded")).toBeInTheDocument();
  });

  it("handles collapsible sections, live mode hiding mock transcript, provider switching, and omitted bridge", async () => {
    const providers = createTestProviders();
    providers.stt[0].settings_schema.properties.compute_type = {
      type: "string",
      title: "Compute Type",
      default: "int8",
      enum: ["int8", "float16"],
    };
    providers.stt[0].settings_schema.properties.mock_transcript = {
      type: "string",
      title: "Mock Transcript Override",
      default: "Hello",
    };
    providers.stt.push({
      ...structuredClone(providers.stt[0]),
      id: "whisper-local",
      name: "Whisper Local",
      models: [
        {
          ...structuredClone(providers.stt[0].models[0]),
          id: "whisper-small",
          name: "Whisper Small",
          provider_id: "whisper-local",
          supported_languages: ["en"],
        },
      ],
      supported_languages: ["en"],
    });

    const liveState = createTestState({
      providers,
      workerHealth: {
        status: "ok",
        version: "0.1.0",
        pid: 1234,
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

    const { bridge } = createBridgeMock(liveState);
    const onUpdateSettings = vi.fn();

    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={onUpdateSettings}
      />,
    );

    expect(await screen.findByLabelText("Compute Type")).toBeInTheDocument();
    expect(screen.queryByLabelText("Mock Transcript Override")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Compute Type"), { target: { value: "float16" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({
      stt: { providerConfig: { "mock-stt": { compute_type: "float16" } } },
    });

    const sttCard = screen
      .getByRole("button", { name: /Dictation \(Speech-to-Text\)/i })
      .closest("section") as HTMLElement;
    fireEvent.change(within(sttCard).getByLabelText("Provider"), {
      target: { value: "whisper-local" },
    });
    expect(onUpdateSettings).toHaveBeenCalledWith({
      stt: {
        providerId: "whisper-local",
        modelId: "whisper-small",
        language: "en",
      },
    });

    const generalTrigger = screen.getByRole("button", { name: /General Preferences/i });
    expect(generalTrigger).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(generalTrigger);
    expect(generalTrigger).toHaveAttribute("aria-expanded", "false");

    cleanup();

    render(
      <SettingsView settings={structuredClone(DEFAULT_APP_SETTINGS)} onUpdateSettings={vi.fn()} />,
    );
    expect(screen.getByText("Disconnected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Speak$/i })).toBeDisabled();
  });
});
