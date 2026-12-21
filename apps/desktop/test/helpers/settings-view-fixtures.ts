import { fireEvent, screen, within } from "@testing-library/react";
import type { DesktopAppState, TranquilityBridge } from "@tranquility/shared";
import { vi } from "vitest";
import { createTestBridge } from "./bridge-factory.js";
import { createMockProviderSettings } from "./mock-provider-settings.js";
import { createTestProviders } from "./provider-fixtures.js";

export function createTestState(overrides?: Partial<DesktopAppState>): DesktopAppState {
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
      inputMonitoring: "granted",
      postEvent: "granted",
    },
    readAloudShortcut: {
      active: "Option+Fn",
      optionFnAvailable: true,
      fallbackAvailable: true,
      optionFnReason: null,
    },
    ...overrides,
  };
}

export function createBridgeMock(
  initialState: DesktopAppState = createTestState(),
  overrides: Partial<TranquilityBridge> = {},
) {
  let stateListener: ((next: DesktopAppState) => void) | null = null;
  const unsubState = vi.fn(() => {
    stateListener = null;
  });

  const bridge = createTestBridge(
    {
      getSettings: vi.fn().mockResolvedValue(createMockProviderSettings()),
      updateSettings: vi.fn().mockResolvedValue(createMockProviderSettings()),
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
      stopReadAloud: vi.fn().mockResolvedValue(undefined),
      toggleOverlay: vi.fn().mockResolvedValue(true),
      requestAccessibilityPermission: vi.fn().mockResolvedValue("granted"),
      requestInputMonitoringPermission: vi.fn().mockResolvedValue("granted"),
      refreshPermissions: vi.fn().mockResolvedValue(structuredClone(initialState)),
      onSettingsChanged: vi.fn().mockReturnValue(() => {}),
      onStateChanged: vi.fn().mockImplementation((listener) => {
        stateListener = listener;
        return unsubState;
      }),
      onNavigate: vi.fn().mockReturnValue(() => {}),
      ...overrides,
    },
    initialState,
  );

  return {
    bridge,
    emitState: (next: DesktopAppState) => {
      stateListener?.(next);
    },
    unsubState,
  };
}

export function selectSettingsSection(name: string) {
  const dialog = screen.getByRole("dialog", { name: "Settings" });
  fireEvent.click(within(dialog).getByRole("button", { name }));
}

export function expandSettingsDisclosure(name: string | RegExp) {
  const section = screen.getByTestId("settings-content");
  const disclosure = within(section).getByRole("button", { name });
  if (disclosure.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(disclosure);
  }
}
