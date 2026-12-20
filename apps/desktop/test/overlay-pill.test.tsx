// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type {
  AppSettings,
  DesktopAppState,
  OverlayViewState,
  TranquilityBridge,
} from "@tranquility/shared";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OverlayPill } from "../src/renderer/src/components/OverlayPill.js";
import { OverlayApp } from "../src/renderer/src/overlay-main.js";

function makeOverlay(overrides: Partial<OverlayViewState> = {}): OverlayViewState {
  return {
    phase: "idle",
    subtitle: null,
    sessionId: null,
    ownerBookId: null,
    sentenceIndex: null,
    totalSentences: null,
    activeWord: null,
    errorMessage: null,
    ...overrides,
  };
}

function makeAppState(overlay: OverlayViewState): DesktopAppState {
  return {
    workerConnected: true,
    workerHealth: null,
    providers: { stt: [], tts: [] },
    overlay,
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
  };
}

function createBridgeMock() {
  let stateListener: ((state: DesktopAppState) => void) | null = null;
  let settingsListener: ((settings: AppSettings) => void) | null = null;

  const getState = vi.fn<() => Promise<DesktopAppState>>();
  const getSettings = vi.fn<() => Promise<AppSettings>>();
  const controlSpeech = vi.fn(async () => ({
    session_id: "sess-1",
    status: "paused" as const,
    sentence_index: 0,
  }));

  const bridge = {
    getState,
    getSettings,
    controlSpeech,
    onStateChanged: vi.fn((listener: (state: DesktopAppState) => void) => {
      stateListener = listener;
      return () => {
        stateListener = null;
      };
    }),
    onSettingsChanged: vi.fn((listener: (settings: AppSettings) => void) => {
      settingsListener = listener;
      return () => {
        settingsListener = null;
      };
    }),
  } as unknown as TranquilityBridge;

  return {
    bridge,
    getState,
    getSettings,
    controlSpeech,
    emitState: (state: DesktopAppState) => stateListener?.(state),
    emitSettings: (settings: AppSettings) => settingsListener?.(settings),
  };
}

describe("OverlayPill & OverlayApp", () => {
  afterEach(() => {
    cleanup();
    (window as unknown as { tranquility?: TranquilityBridge }).tranquility = undefined;
    delete document.documentElement.dataset.theme;
    document.documentElement.removeAttribute("style");
  });

  it("omits 'Tranquility ready' on idle and renders no control buttons during idle or Dictation", () => {
    const { rerender } = render(<OverlayPill overlay={makeOverlay({ phase: "idle" })} />);
    expect(screen.getByTestId("overlay-pill")).toBeInTheDocument();
    expect(screen.queryByText(/Tranquility ready/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();

    rerender(
      <OverlayPill overlay={makeOverlay({ phase: "recording", subtitle: "Listening..." })} />,
    );
    expect(screen.getByTestId("overlay-subtitle")).toHaveTextContent("Listening...");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();

    rerender(
      <OverlayPill overlay={makeOverlay({ phase: "transcribing", subtitle: "Transcribing..." })} />,
    );
    expect(screen.getByTestId("overlay-subtitle")).toHaveTextContent("Transcribing...");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders truncated sentence preview and clickable Pause/Play/Stop controls for active Read-Aloud states", () => {
    const onPause = vi.fn();
    const onResume = vi.fn();
    const onStop = vi.fn();

    const { rerender } = render(
      <OverlayPill
        overlay={makeOverlay({
          phase: "speaking",
          subtitle: "It was the best of times, it was the worst of times.",
          sessionId: "sess-1",
        })}
        onPause={onPause}
        onResume={onResume}
        onStop={onStop}
      />,
    );

    const subtitle = screen.getByTestId("overlay-subtitle");
    expect(subtitle).toHaveTextContent("It was the best of times, it was the worst of times.");
    expect(subtitle).toHaveClass("truncate");

    fireEvent.click(screen.getByRole("button", { name: /Pause Read-Aloud/i }));
    expect(onPause).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Stop Read-Aloud/i }));
    expect(onStop).toHaveBeenCalledTimes(1);

    rerender(
      <OverlayPill
        overlay={makeOverlay({
          phase: "paused",
          subtitle: "It was the best of times, it was the worst of times.",
          sessionId: "sess-1",
        })}
        onPause={onPause}
        onResume={onResume}
        onStop={onStop}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Play Read-Aloud/i }));
    expect(onResume).toHaveBeenCalledTimes(1);

    rerender(
      <OverlayPill
        overlay={makeOverlay({
          phase: "error",
          errorMessage: "Read-Aloud failed",
          sessionId: "sess-1",
        })}
        onPause={onPause}
        onResume={onResume}
        onStop={onStop}
      />,
    );

    expect(screen.getByTestId("overlay-subtitle")).toHaveTextContent("Read-Aloud failed");
    expect(screen.queryByRole("button", { name: /Pause Read-Aloud/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Play Read-Aloud/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Stop Read-Aloud/i }));
    expect(onStop).toHaveBeenCalledTimes(2);

    // Dictation error (sessionId: null) renders no Read-Aloud Stop button
    rerender(
      <OverlayPill
        overlay={makeOverlay({
          phase: "error",
          errorMessage: "Dictation failed",
          sessionId: null,
        })}
        onPause={onPause}
        onResume={onResume}
        onStop={onStop}
      />,
    );

    expect(screen.getByTestId("overlay-subtitle")).toHaveTextContent("Dictation failed");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("hides Read-Aloud controls while Preparing speech before a session exists", () => {
    const onPause = vi.fn();
    const onStop = vi.fn();
    const { rerender } = render(
      <OverlayPill
        overlay={makeOverlay({
          phase: "speaking",
          subtitle: "Preparing speech…",
          sessionId: null,
        })}
        onPause={onPause}
        onStop={onStop}
      />,
    );

    expect(screen.getByTestId("overlay-subtitle")).toHaveTextContent("Preparing speech…");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();

    rerender(
      <OverlayPill
        overlay={makeOverlay({
          phase: "speaking",
          subtitle: "Sentence one.",
          sessionId: "sess-1",
        })}
        onPause={onPause}
        onStop={onStop}
      />,
    );
    expect(screen.getByRole("button", { name: /Pause Read-Aloud/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Stop Read-Aloud/i })).toBeInTheDocument();
  });

  it("dispatches controlSpeech pause, resume, and cancel from OverlayApp buttons", async () => {
    const mock = createBridgeMock();
    const speakingState = makeAppState(
      makeOverlay({
        phase: "speaking",
        subtitle: "Sentence one.",
        sessionId: "sess-mcp",
      }),
    );
    mock.getState.mockResolvedValue(speakingState);
    mock.getSettings.mockResolvedValue(DEFAULT_APP_SETTINGS);
    window.tranquility = mock.bridge;

    render(<OverlayApp />);
    await screen.findByRole("button", { name: /Pause Read-Aloud/i });

    fireEvent.click(screen.getByRole("button", { name: /Pause Read-Aloud/i }));
    expect(mock.controlSpeech).toHaveBeenLastCalledWith({
      action: "pause",
      session_id: "sess-mcp",
    });

    act(() => {
      mock.emitState(
        makeAppState(
          makeOverlay({
            phase: "paused",
            subtitle: "Sentence one.",
            sessionId: "sess-mcp",
          }),
        ),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /Play Read-Aloud/i }));
    expect(mock.controlSpeech).toHaveBeenLastCalledWith({
      action: "resume",
      session_id: "sess-mcp",
    });

    fireEvent.click(screen.getByRole("button", { name: /Stop Read-Aloud/i }));
    expect(mock.controlSpeech).toHaveBeenLastCalledWith({
      action: "cancel",
      session_id: "sess-mcp",
    });
  });

  it("does not overwrite live push updates arriving during initial OverlayApp mount fetch", async () => {
    const mock = createBridgeMock();
    let resolveInitialState: ((state: DesktopAppState) => void) | undefined;
    mock.getState.mockImplementation(
      () =>
        new Promise<DesktopAppState>((resolve) => {
          resolveInitialState = resolve;
        }),
    );
    mock.getSettings.mockResolvedValue(DEFAULT_APP_SETTINGS);
    window.tranquility = mock.bridge;

    render(<OverlayApp />);

    // Live push arrives before initial getState() resolves
    act(() => {
      mock.emitState(
        makeAppState(
          makeOverlay({
            phase: "speaking",
            subtitle: "Live sentence arrived first.",
            sessionId: "sess-live",
          }),
        ),
      );
    });
    expect(screen.getByTestId("overlay-subtitle")).toHaveTextContent(
      "Live sentence arrived first.",
    );

    // Stale initial getState() resolves as idle
    await act(async () => {
      resolveInitialState?.(makeAppState(makeOverlay({ phase: "idle" })));
    });

    expect(screen.getByTestId("overlay-phase")).toHaveTextContent("speaking");
    expect(screen.getByTestId("overlay-subtitle")).toHaveTextContent(
      "Live sentence arrived first.",
    );
  });

  it("applies and clears custom App Theme overrides on the overlay document root live", async () => {
    const mock = createBridgeMock();
    const customSettings = structuredClone(DEFAULT_APP_SETTINGS);
    customSettings.general.theme = "dark";
    customSettings.appearance.appTheme = {
      activeCustomThemeId: "overlay-theme",
      customThemes: [
        {
          id: "overlay-theme",
          name: "Overlay Theme",
          baseMode: "standard",
          colors: { accent: "#123456", background: "#f0f0f0", selection: "#eeeeee" },
        },
      ],
    };
    const presetSettings = structuredClone(DEFAULT_APP_SETTINGS);
    presetSettings.general.theme = "dark";
    mock.getState.mockResolvedValue(makeAppState(makeOverlay({ phase: "idle" })));
    mock.getSettings.mockResolvedValue(customSettings);
    window.tranquility = mock.bridge;

    const { unmount } = render(<OverlayApp />);
    await vi.waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
    });
    expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("#f0f0f0");
    expect(document.documentElement.style.getPropertyValue("--tq-selection")).toBe("#eeeeee");

    act(() => {
      mock.emitSettings(presetSettings);
    });
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--tq-selection")).toBe("");

    act(() => {
      mock.emitSettings(customSettings);
    });
    expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
    unmount();
    expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--tq-selection")).toBe("");
  });
});
