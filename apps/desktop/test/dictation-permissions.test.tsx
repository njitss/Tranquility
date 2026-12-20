// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  type AppSettings,
  DEFAULT_APP_SETTINGS,
  type DesktopAppState,
  type TranquilityBridge,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/renderer/src/views/SettingsView.js";

const DICTATION_PERMISSIONS_CAVEAT =
  "In development builds, macOS may attribute permission prompts to your terminal or Electron instead of Tranquility. Packaged prompts for Tranquility itself. Restart Tranquility after changing permissions.";

function createState(overrides?: Partial<DesktopAppState>): DesktopAppState {
  return {
    workerConnected: true,
    workerHealth: null,
    providers: { stt: [], tts: [] },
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
      microphone: "prompt",
      accessibility: "granted",
      speechRecognition: "prompt",
      inputMonitoring: "granted",
      postEvent: "granted",
    },
    readAloudShortcut: {
      active: "Option+Fn",
      optionFnAvailable: true,
      fallbackAvailable: true,
      optionFnReason: null,
    },
    dictation: {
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
      ],
      shortcut: {
        status: "registered",
        accelerator: "Alt+Space",
        unavailableReason: null,
      },
      downloadProgress: null,
      downloadError: false,
    },
    ...overrides,
  };
}

function createBridge(
  initialState: DesktopAppState = createState(),
  overrides: Partial<TranquilityBridge> = {},
) {
  let stateListener: ((next: DesktopAppState) => void) | null = null;
  const refreshPermissions = vi.fn().mockResolvedValue(structuredClone(initialState));
  const requestMicrophonePermission = vi.fn().mockResolvedValue("granted");
  const requestSpeechRecognitionPermission = vi.fn().mockResolvedValue("granted");
  const requestAccessibilityPermission = vi.fn().mockResolvedValue("granted");
  const requestInputMonitoringPermission = vi.fn().mockResolvedValue("granted");
  const downloadDictationLanguage = vi.fn().mockResolvedValue(initialState.dictation);
  const bridge: TranquilityBridge = {
    getSettings: vi.fn().mockResolvedValue(structuredClone(DEFAULT_APP_SETTINGS)),
    updateSettings: vi.fn().mockResolvedValue(structuredClone(DEFAULT_APP_SETTINGS)),
    getState: vi.fn().mockResolvedValue(structuredClone(initialState)),
    refreshWorker: vi.fn().mockResolvedValue(structuredClone(initialState)),
    listProviders: vi.fn().mockResolvedValue(initialState.providers),
    loadModel: vi.fn(),
    unloadModel: vi.fn(),
    speak: vi.fn(),
    controlSpeech: vi.fn(),
    toggleOverlay: vi.fn().mockResolvedValue(true),
    onSettingsChanged: vi.fn().mockReturnValue(() => {}),
    onStateChanged: vi.fn().mockImplementation((listener) => {
      stateListener = listener;
      return () => {
        stateListener = null;
      };
    }),
    onNavigate: vi.fn().mockReturnValue(() => {}),
    refreshPermissions,
    requestMicrophonePermission,
    requestSpeechRecognitionPermission,
    requestAccessibilityPermission,
    requestInputMonitoringPermission,
    downloadDictationLanguage,
    ...overrides,
  };
  return {
    bridge,
    refreshPermissions: bridge.refreshPermissions as unknown as ReturnType<typeof vi.fn>,
    requestMicrophonePermission: bridge.requestMicrophonePermission as unknown as ReturnType<
      typeof vi.fn
    >,
    requestSpeechRecognitionPermission:
      bridge.requestSpeechRecognitionPermission as unknown as ReturnType<typeof vi.fn>,
    requestAccessibilityPermission: bridge.requestAccessibilityPermission as unknown as ReturnType<
      typeof vi.fn
    >,
    requestInputMonitoringPermission:
      bridge.requestInputMonitoringPermission as unknown as ReturnType<typeof vi.fn>,
    downloadDictationLanguage: bridge.downloadDictationLanguage as unknown as ReturnType<
      typeof vi.fn
    >,
    emitState: (next: DesktopAppState) => stateListener?.(next),
  };
}

function renderSettings(bridge: TranquilityBridge, settings: AppSettings = createSettings()) {
  return render(<SettingsView bridge={bridge} settings={settings} onUpdateSettings={vi.fn()} />);
}

function selectDictationSettings() {
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", {
      name: "Dictation (STT)",
    }),
  );
}

function createSettings(overrides?: (settings: AppSettings) => void): AppSettings {
  const settings = structuredClone(DEFAULT_APP_SETTINGS);
  overrides?.(settings);
  return settings;
}

describe("General System Permissions compact onboarding", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders compact Microphone and Speech Recognition statuses, conditional Accessibility, and the TCC info tooltip without auto prompts", async () => {
    const state = createState({
      permissions: {
        microphone: "prompt",
        accessibility: "denied",
        speechRecognition: "denied",
        inputMonitoring: "granted",
        postEvent: "granted",
      },
    });
    const bridgeMock = createBridge(state);
    renderSettings(bridgeMock.bridge);

    const row = await screen.findByTestId("system-permissions-row");
    expect(within(row).getByText("System Permissions")).toBeInTheDocument();
    expect(within(row).getByLabelText("Microphone: prompt")).toHaveAttribute(
      "data-permission-status",
      "prompt",
    );
    expect(within(row).getByLabelText("Speech Recognition: denied")).toHaveAttribute(
      "data-permission-status",
      "denied",
    );
    expect(within(row).getByLabelText("Accessibility: denied")).toHaveAttribute(
      "data-permission-status",
      "denied",
    );

    expect(within(row).getByRole("button", { name: "Allow Microphone" })).toBeEnabled();
    expect(
      within(row).getByRole("button", { name: "Open Speech Recognition Settings" }),
    ).toBeEnabled();
    expect(within(row).getByRole("button", { name: "Open Accessibility Settings" })).toBeEnabled();

    const accessibilityHelperCopy =
      "Accessibility lets Tranquility paste dictated text into other apps.";
    expect(within(row).queryByText(accessibilityHelperCopy)).not.toBeInTheDocument();
    expect(within(row).queryByText(DICTATION_PERMISSIONS_CAVEAT)).not.toBeInTheDocument();
    const infoButton = within(row).getByRole("button", { name: "About Dictation permissions" });
    fireEvent.click(infoButton);
    expect(screen.getByRole("tooltip")).toHaveTextContent(DICTATION_PERMISSIONS_CAVEAT);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.click(within(row).getByRole("button", { name: "About Accessibility permission" }));
    expect(screen.getByRole("tooltip")).toHaveTextContent(accessibilityHelperCopy);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    expect(bridgeMock.requestMicrophonePermission).not.toHaveBeenCalled();
    expect(bridgeMock.requestSpeechRecognitionPermission).not.toHaveBeenCalled();
    expect(bridgeMock.requestAccessibilityPermission).not.toHaveBeenCalled();
    expect(bridgeMock.refreshPermissions).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(bridgeMock.refreshPermissions).toHaveBeenCalledTimes(1));
    expect(bridgeMock.requestMicrophonePermission).not.toHaveBeenCalled();
    expect(bridgeMock.requestSpeechRecognitionPermission).not.toHaveBeenCalled();
    expect(bridgeMock.requestAccessibilityPermission).not.toHaveBeenCalled();
  });

  it("hides the conditional Accessibility permission once Accessibility and PostEvent are granted", async () => {
    const bridgeMock = createBridge(
      createState({
        permissions: {
          microphone: "granted",
          accessibility: "granted",
          speechRecognition: "granted",
          inputMonitoring: "granted",
          postEvent: "granted",
        },
      }),
    );
    renderSettings(bridgeMock.bridge);

    const row = await screen.findByTestId("system-permissions-row");
    expect(within(row).getByLabelText("Microphone: granted")).toBeInTheDocument();
    expect(within(row).getByLabelText("Speech Recognition: granted")).toBeInTheDocument();
    expect(within(row).queryByLabelText(/^Accessibility:/)).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /Accessibility/ })).not.toBeInTheDocument();
  });

  it("keeps the conditional Accessibility action when Accessibility is granted but PostEvent is missing", async () => {
    const bridgeMock = createBridge(
      createState({
        permissions: {
          microphone: "granted",
          accessibility: "granted",
          speechRecognition: "granted",
          inputMonitoring: "granted",
          postEvent: "prompt",
        },
      }),
    );
    renderSettings(bridgeMock.bridge);

    const row = await screen.findByTestId("system-permissions-row");
    expect(within(row).getByLabelText("Accessibility: granted")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Open Accessibility Settings" })).toBeEnabled();
  });

  it("shows busy Requesting…, updates state on completion, and reports failed and denied requests inline quietly", async () => {
    let resolveMicrophone!: (status: "granted" | "denied" | "prompt") => void;
    const pendingMicrophone = new Promise<"granted" | "denied" | "prompt">((resolve) => {
      resolveMicrophone = resolve;
    });
    const bridgeMock = createBridge(
      createState({
        permissions: {
          microphone: "prompt",
          accessibility: "granted",
          speechRecognition: "prompt",
          inputMonitoring: "granted",
          postEvent: "granted",
        },
      }),
      {
        requestMicrophonePermission: vi.fn(() => pendingMicrophone),
        requestSpeechRecognitionPermission: vi
          .fn()
          .mockRejectedValueOnce(new Error("helper unavailable"))
          .mockResolvedValueOnce("denied"),
      },
    );
    renderSettings(bridgeMock.bridge);
    const row = await screen.findByTestId("system-permissions-row");

    const micButton = within(row).getByRole("button", { name: "Allow Microphone" });
    fireEvent.click(micButton);
    const busyButton = within(row).getByRole("button", { name: /Requesting…/ });
    expect(busyButton).toBeDisabled();
    expect(busyButton).toHaveAttribute("aria-busy", "true");
    await act(async () => {
      resolveMicrophone("granted");
    });
    await waitFor(() =>
      expect(within(row).getByLabelText("Microphone: granted")).toBeInTheDocument(),
    );
    expect(bridgeMock.requestMicrophonePermission).toHaveBeenCalledTimes(1);
    expect(
      within(row).queryByRole("button", { name: /^Allow Microphone$|^Open Microphone Settings$/ }),
    ).not.toBeInTheDocument();

    const speechButton = within(row).getByRole("button", { name: "Allow Speech Recognition" });
    await act(async () => {
      fireEvent.click(speechButton);
    });
    expect(within(row).getByRole("alert")).toHaveTextContent(
      "Couldn’t request Speech Recognition access.",
    );
    expect(within(row).getByRole("button", { name: "Allow Speech Recognition" })).toBeEnabled();

    await act(async () => {
      fireEvent.click(within(row).getByRole("button", { name: "Allow Speech Recognition" }));
    });
    expect(await within(row).findByLabelText("Speech Recognition: denied")).toBeInTheDocument();
    expect(within(row).getByRole("alert")).toHaveTextContent(
      "Speech Recognition access wasn’t granted. Open System Settings to allow it.",
    );
    const openSettings = within(row).getByRole("button", {
      name: "Open Speech Recognition Settings",
    });
    await act(async () => {
      fireEvent.click(openSettings);
    });
    expect(bridgeMock.requestSpeechRecognitionPermission).toHaveBeenCalledTimes(3);
  });

  it("routes Microphone, Speech Recognition, Permission, and Accessibility searches to the System Permissions row", async () => {
    const bridgeMock = createBridge(
      createState({
        permissions: {
          microphone: "prompt",
          accessibility: "prompt",
          speechRecognition: "prompt",
          inputMonitoring: "granted",
          postEvent: "granted",
        },
      }),
    );
    renderSettings(bridgeMock.bridge);
    await screen.findByTestId("system-permissions-row");

    const searchInput = screen.getByLabelText("Search settings");
    for (const term of [
      "Microphone",
      "Speech Recognition",
      "Permission",
      "Accessibility",
      "Allow Microphone",
      "Open Speech Recognition Settings",
    ]) {
      fireEvent.change(searchInput, { target: { value: term } });
      expect(screen.getByTestId("system-permissions-row")).toBeVisible();
      expect(screen.queryByTestId("read-aloud-section")).not.toBeInTheDocument();
    }
  });
});

describe("Settings Dictation language download wiring", () => {
  afterEach(() => {
    cleanup();
  });

  const missingAssetsState = (overrides?: Partial<DesktopAppState>) =>
    createState({
      dictation: {
        engine: "apple-speech",
        api: "speech-analyzer",
        state: "unavailable",
        reason: "assets-missing",
        requestedLanguage: "auto",
        resolvedLocale: "en-US",
        supportedLanguages: [
          {
            id: "en-US",
            label: "English (United States)",
            onDevice: true,
            assetStatus: "downloadable",
          },
          {
            id: "de-DE",
            label: "German (Germany)",
            onDevice: true,
            assetStatus: "downloadable",
          },
        ],
        shortcut: {
          status: "registered",
          accelerator: "Alt+Space",
          unavailableReason: null,
        },
        downloadProgress: null,
        downloadError: false,
      },
      ...overrides,
    });

  it("wires the compact Download Language action to main, shows downloading progress with disabled controls, and transitions to ready without automatic downloads", async () => {
    const initialState = missingAssetsState();
    let resolveDownload!: (status: DesktopAppState["dictation"]) => void;
    const pendingDownload = new Promise<DesktopAppState["dictation"]>((resolve) => {
      resolveDownload = resolve;
    });
    const bridgeMock = createBridge(initialState, {
      downloadDictationLanguage: vi.fn(() => pendingDownload),
    });
    renderSettings(bridgeMock.bridge);
    selectDictationSettings();

    const section = await screen.findByTestId("dictation-section");
    await waitFor(() =>
      expect(within(section).getByRole("button", { name: "Download Language" })).toBeEnabled(),
    );
    expect(bridgeMock.downloadDictationLanguage).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(bridgeMock.refreshPermissions).toHaveBeenCalledTimes(1));
    expect(bridgeMock.downloadDictationLanguage).not.toHaveBeenCalled();

    fireEvent.click(within(section).getByRole("button", { name: "Download Language" }));
    expect(bridgeMock.downloadDictationLanguage).toHaveBeenCalledTimes(1);
    expect(bridgeMock.downloadDictationLanguage).toHaveBeenCalledWith();

    await act(async () => {
      bridgeMock.emitState(
        missingAssetsState({
          dictation: {
            ...initialState.dictation,
            reason: "assets-downloading",
            downloadProgress: 48,
          },
        }),
      );
    });
    expect(
      within(section).getByText("Downloading on-device speech for English (United States)…"),
    ).toBeInTheDocument();
    expect(
      within(section).getByRole("progressbar", {
        name: "Downloading on-device speech for English (United States)",
      }),
    ).toHaveAttribute("aria-valuenow", "48");
    expect(within(section).getByRole("button", { name: /Downloading…/ })).toBeDisabled();

    fireEvent.click(within(section).getByRole("button", { name: "On-Device Speech Engine" }));
    expect(within(section).getByLabelText("Language")).toBeDisabled();
    expect(within(section).getByRole("radio", { name: "Hold" })).toBeDisabled();
    expect(within(section).getByRole("radio", { name: "Toggle" })).toBeDisabled();

    await act(async () => {
      bridgeMock.emitState(
        createState({
          dictation: {
            ...initialState.dictation,
            state: "ready",
            reason: null,
            downloadProgress: null,
            downloadError: false,
          },
        }),
      );
      resolveDownload({ ...initialState.dictation, state: "ready", reason: null });
    });
    expect(within(section).getByText("Apple Speech · On-device · Ready")).toBeInTheDocument();
    expect(
      within(section).queryByRole("button", { name: /Download Language|Downloading…/ }),
    ).not.toBeInTheDocument();
    expect(within(section).queryByRole("progressbar")).not.toBeInTheDocument();
    expect(within(section).getByLabelText("Language")).toBeEnabled();
    expect(within(section).getByRole("radio", { name: "Hold" })).toBeEnabled();
    expect(within(section).getByRole("radio", { name: "Toggle" })).toBeEnabled();
  });

  it("shows inline failure alert with retry, and re-evaluates download availability after language changes", async () => {
    const initialState = missingAssetsState();
    const bridgeMock = createBridge(initialState);
    const settings = createSettings();
    const onUpdateSettings = vi.fn();
    const view = render(
      <SettingsView
        bridge={bridgeMock.bridge}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
      />,
    );
    selectDictationSettings();
    const section = await screen.findByTestId("dictation-section");
    await waitFor(() =>
      expect(within(section).getByRole("button", { name: "Download Language" })).toBeEnabled(),
    );

    await act(async () => {
      bridgeMock.emitState(
        missingAssetsState({
          dictation: {
            ...initialState.dictation,
            downloadError: true,
            downloadProgress: null,
          },
        }),
      );
    });
    const alert = within(section).getByRole("alert");
    expect(alert).toHaveTextContent("Couldn’t download on-device speech. Try again.");
    expect(
      within(section).queryByRole("button", { name: "Download Language" }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(section).getByRole("button", { name: "Retry" }));
    expect(bridgeMock.downloadDictationLanguage).toHaveBeenCalledTimes(1);

    const updatedSettings = createSettings((draft) => {
      draft.stt.language = "de-DE";
    });
    view.rerender(
      <SettingsView
        bridge={bridgeMock.bridge}
        settings={updatedSettings}
        onUpdateSettings={onUpdateSettings}
      />,
    );
    await act(async () => {
      bridgeMock.emitState(
        missingAssetsState({
          dictation: {
            ...initialState.dictation,
            requestedLanguage: "de-DE",
            resolvedLocale: "de-DE",
            downloadError: false,
            downloadProgress: null,
          },
        }),
      );
    });
    expect(within(section).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Download Language" })).toBeEnabled();
    expect(bridgeMock.downloadDictationLanguage).toHaveBeenCalledTimes(1);

    await act(async () => {
      bridgeMock.emitState(
        missingAssetsState({
          dictation: {
            ...initialState.dictation,
            state: "unavailable",
            reason: "locale-unsupported",
            requestedLanguage: "de-DE",
            resolvedLocale: null,
            supportedLanguages: [],
            downloadError: false,
            downloadProgress: null,
          },
        }),
      );
    });
    expect(
      within(section).queryByRole("button", { name: "Download Language" }),
    ).not.toBeInTheDocument();
    expect(within(section).queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(
      within(section).getByText(
        "On-device Dictation isn’t available for this language on this Mac.",
      ),
    ).toBeInTheDocument();
  });
});
