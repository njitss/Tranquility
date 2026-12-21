// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type {
  AppSettings,
  DesktopAppState,
  OverlayViewState,
  TranquilityBridge,
} from "@tranquility/shared";
import {
  DEFAULT_APP_SETTINGS,
  DICTATION_ERROR_CODES,
  dictationErrorCopy,
} from "@tranquility/shared";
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
  const stopReadAloud = vi.fn(async () => {});

  const bridge = {
    getState,
    getSettings,
    controlSpeech,
    stopReadAloud,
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
    stopReadAloud,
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

  it("renders Stitch Dictation overlay states as quiet single-line status pills without controls or partial preview", () => {
    const { rerender } = render(
      <OverlayPill
        overlay={makeOverlay({
          phase: "recording",
          subtitle: "Partial transcript must not show",
        })}
      />,
    );
    const recordingPill = screen.getByTestId("overlay-pill");
    expect(recordingPill).toHaveAttribute("role", "status");
    expect(recordingPill).toHaveAttribute("aria-live", "polite");
    expect(recordingPill).toHaveClass("pointer-events-none", "select-none", "tq-glass");
    expect(screen.getByTestId("overlay-subtitle")).toHaveTextContent(/^Listening\.\.\.$/);
    expect(screen.queryByText(/Partial transcript/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId("overlay-phase")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();

    rerender(
      <OverlayPill
        overlay={makeOverlay({
          phase: "transcribing",
          subtitle: "partial transcribing text",
        })}
      />,
    );
    expect(screen.getByTestId("overlay-subtitle")).toHaveTextContent(/^Transcribing\.\.\.$/);
    expect(screen.queryByText(/partial transcribing/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId("overlay-phase")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(
      screen.getByTestId("overlay-pill").querySelector("svg.animate-spin"),
    ).toBeInTheDocument();

    const copy = "Microphone access is off. Check Dictation permissions.";
    rerender(
      <OverlayPill
        overlay={makeOverlay({
          phase: "error",
          sessionId: null,
          source: "dictation",
          subtitle: "stale subtitle",
          errorMessage: copy,
        })}
      />,
    );
    expect(screen.getByTestId("overlay-subtitle")).toHaveTextContent(copy);
    expect(screen.getByTestId("overlay-subtitle")).not.toHaveTextContent(/stale subtitle/i);
    expect(screen.getByTestId("overlay-pill")).toHaveAttribute("role", "status");
    expect(screen.getByTestId("overlay-pill")).toHaveClass("border-error/35");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByTestId("overlay-phase")).not.toBeInTheDocument();
  });

  it("renders the longest mapped Dictation error copy in full without truncation", () => {
    const longestErrorCopy = DICTATION_ERROR_CODES.map(dictationErrorCopy).reduce(
      (longest, copy) => (copy.length > longest.length ? copy : longest),
    );
    expect(longestErrorCopy).toBe(
      "On-device Dictation isn’t available for this language on this Mac.",
    );

    render(
      <OverlayPill
        overlay={makeOverlay({
          phase: "error",
          sessionId: null,
          source: "dictation",
          errorMessage: longestErrorCopy,
        })}
      />,
    );

    const pill = screen.getByTestId("overlay-pill");
    const subtitle = screen.getByTestId("overlay-subtitle");
    expect(subtitle).toHaveTextContent(longestErrorCopy);
    expect(subtitle).not.toHaveClass("truncate");
    expect(subtitle).toHaveClass("whitespace-nowrap");
    expect(pill).toHaveClass("inline-flex", "max-w-full", "rounded-full", "tq-glass");
    expect(pill).not.toHaveClass("overflow-hidden");
  });

  it("preserves prior Read-Aloud transient error rendering when sessionId is null", () => {
    render(
      <OverlayPill
        overlay={makeOverlay({
          phase: "error",
          sessionId: null,
          subtitle: "ignored",
          errorMessage: "No text selected.",
        })}
      />,
    );

    const pill = screen.getByTestId("overlay-pill");
    expect(pill).toHaveClass("tq-pill-glass");
    expect(pill).not.toHaveClass("tq-glass");
    expect(screen.getByTestId("overlay-phase")).toHaveTextContent("error");
    expect(screen.getByTestId("overlay-subtitle")).toHaveTextContent("No text selected.");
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
    expect(screen.getByTestId("overlay-pill")).toHaveClass(
      "max-w-(--tq-layout-overlay-pill-max-width)",
    );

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

  it("routes Stop through owner-aware stopReadAloud while Pause/Resume dispatch controlSpeech", async () => {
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
    expect(mock.stopReadAloud).toHaveBeenLastCalledWith({ expectedSessionId: "sess-mcp" });
    expect(mock.controlSpeech).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: "cancel" }),
    );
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

  it("switches default App Theme light/dark pair slots live on the overlay without falling back to custom themes", async () => {
    const originalMatchMedia = window.matchMedia;
    let prefersDark = false;
    const changeListeners = new Set<(event: MediaQueryListEvent) => void>();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: prefersDark,
        media: query,
        onchange: null,
        addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        addListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        dispatchEvent: () => true,
      })),
    });

    const mock = createBridgeMock();
    const pairSettings = structuredClone(DEFAULT_APP_SETTINGS);
    pairSettings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: "overlay-night",
      customThemes: [
        {
          id: "overlay-day",
          name: "Overlay Day",
          baseMode: "light",
          colors: { accent: "#123456", background: "#f0f0f0" },
        },
        {
          id: "overlay-night",
          name: "Overlay Night",
          baseMode: "dark",
          colors: { accent: "#abcdef", background: "#101010" },
        },
      ],
    };
    mock.getState.mockResolvedValue(makeAppState(makeOverlay({ phase: "idle" })));
    mock.getSettings.mockResolvedValue(pairSettings);
    window.tranquility = mock.bridge;

    try {
      const { unmount } = render(<OverlayApp />);
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("light");
      });
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("");

      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#abcdef");
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("#101010");

      act(() => {
        prefersDark = false;
        for (const listener of changeListeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("");

      unmount();
      expect(changeListeners.size).toBe(0);
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });

  it("switches custom App Theme light/dark pair overrides live on the overlay when OS appearance changes", async () => {
    const originalMatchMedia = window.matchMedia;
    let prefersDark = false;
    const changeListeners = new Set<(event: MediaQueryListEvent) => void>();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: prefersDark,
        media: query,
        onchange: null,
        addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        addListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        dispatchEvent: () => true,
      })),
    });

    const mock = createBridgeMock();
    const pairSettings = structuredClone(DEFAULT_APP_SETTINGS);
    pairSettings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "overlay-day",
      darkCustomThemeId: "overlay-night",
      customThemes: [
        {
          id: "overlay-day",
          name: "Overlay Day",
          baseMode: "light",
          colors: { accent: "#123456", background: "#f0f0f0" },
        },
        {
          id: "overlay-night",
          name: "Overlay Night",
          baseMode: "dark",
          colors: { accent: "#abcdef", background: "#101010" },
        },
      ],
    };
    mock.getState.mockResolvedValue(makeAppState(makeOverlay({ phase: "idle" })));
    mock.getSettings.mockResolvedValue(pairSettings);
    window.tranquility = mock.bridge;

    try {
      const { unmount } = render(<OverlayApp />);
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
      });

      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#abcdef");
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("#101010");

      act(() => {
        prefersDark = false;
        for (const listener of changeListeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("#f0f0f0");

      unmount();
      expect(changeListeners.size).toBe(0);
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });
});
