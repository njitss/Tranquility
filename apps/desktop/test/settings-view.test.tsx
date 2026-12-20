// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  type AppSettings,
  DEFAULT_APP_SETTINGS,
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type DesktopAppState,
  type ProvidersResponse,
  type ReadAloudSleepTimerSnapshot,
  type TranquilityBridge,
  type UpdateStateSnapshot,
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
  function selectSettingsSection(name: string) {
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    fireEvent.click(within(dialog).getByRole("button", { name }));
  }

  function expandSettingsDisclosure(name: string | RegExp) {
    const section = screen.getByTestId("settings-content");
    const disclosure = within(section).getByRole("button", { name });
    if (disclosure.getAttribute("aria-expanded") !== "true") {
      fireEvent.click(disclosure);
    }
  }

  it("renders the Settings modal with left navigation, only the selected General card, and an inline offline banner when unreachable", async () => {
    const { bridge, emitState } = createBridgeMock(
      createTestState({
        permissions: {
          microphone: "granted",
          accessibility: "granted",
          inputMonitoring: "granted",
          postEvent: "granted",
        },
      }),
    );
    const settings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);

    const { unmount } = render(
      <SettingsView bridge={bridge} settings={settings} onUpdateSettings={vi.fn()} />,
    );

    const dialog = screen.getByRole("dialog", { name: "Settings" });
    expect(dialog).toBeVisible();
    expect(within(dialog).getByRole("heading", { name: "Settings" })).toBeVisible();
    expect(within(dialog).getByLabelText("Search settings")).toBeVisible();
    const nav = within(dialog).getByRole("navigation", { name: "Settings sections" });
    const navButtons = within(nav).getAllByRole("button");
    expect(navButtons.map((button) => button.textContent?.trim())).toEqual([
      "General",
      "Appearance",
      "Storage",
      "Read-Aloud (TTS)",
      "Dictation (STT)",
      "MCP Server",
    ]);
    expect(within(dialog).getByRole("button", { name: "General" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(dialog).getByRole("button", { name: "Close Settings" })).toBeVisible();
    expect(await screen.findByTestId("general-section")).toBeVisible();
    expect(screen.queryByTestId("appearance-section")).not.toBeInTheDocument();
    expect(screen.queryByTestId("read-aloud-section")).not.toBeInTheDocument();
    expect(screen.queryByTestId("dictation-section")).not.toBeInTheDocument();
    expect(screen.queryByTestId("worker-offline-banner")).not.toBeInTheDocument();

    act(() => {
      emitState(
        createTestState({
          workerConnected: false,
          workerHealth: null,
        }),
      );
    });
    expect(screen.getByTestId("worker-offline-banner")).toHaveTextContent(
      /Inference worker is unreachable/i,
    );
    await act(async () => {
      fireEvent.click(within(screen.getByTestId("worker-offline-banner")).getByRole("button"));
    });
    expect(bridge.refreshWorker).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("renders General Window & Startup switches, icon-based System Permissions without Granted badges, and search filtering", async () => {
    const { bridge } = createBridgeMock(
      createTestState({
        permissions: {
          microphone: "granted",
          accessibility: "denied",
          inputMonitoring: "prompt",
          postEvent: "granted",
        },
      }),
    );
    const onUpdateSettings = vi.fn();
    const settings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);

    render(
      <SettingsView bridge={bridge} settings={settings} onUpdateSettings={onUpdateSettings} />,
    );

    const generalSection = screen.getByTestId("general-section");
    expect(within(generalSection).getByText("Window & Startup")).toBeInTheDocument();
    expect(within(generalSection).getByText("System Permissions")).toBeInTheDocument();

    // No "Granted" / "granted" / "denied" badge text in System Permissions; uses accessible status icons
    expect(within(generalSection).queryByText(/^granted$/i)).not.toBeInTheDocument();
    expect(within(generalSection).queryByText(/^denied$/i)).not.toBeInTheDocument();
    const permissionsRow = await screen.findByTestId("system-permissions-row");
    const micStatus = within(permissionsRow).getByLabelText("Microphone: granted");
    const accStatus = within(permissionsRow).getByLabelText("Accessibility: denied");
    expect(micStatus).toHaveAttribute("data-permission-status", "granted");
    expect(accStatus).toHaveAttribute("data-permission-status", "denied");

    fireEvent.change(screen.getByTestId("general-dock-mode"), { target: { value: "always" } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ general: { dockMode: "always" } });

    const launchSwitch = screen.getByRole("switch", { name: /Launch at login/i });
    expect(launchSwitch).toHaveAttribute("aria-checked", "false");
    fireEvent.click(launchSwitch);
    expect(onUpdateSettings).toHaveBeenCalledWith({ general: { launchAtLogin: true } });

    const startMinSwitch = screen.getByRole("switch", { name: /Start minimized to menu bar/i });
    expect(startMinSwitch).toHaveAttribute("aria-checked", "false");
    fireEvent.click(startMinSwitch);
    expect(onUpdateSettings).toHaveBeenCalledWith({ general: { startMinimizedToTray: true } });

    const overlaySwitch = screen.getByRole("switch", { name: /Floating status overlay/i });
    expect(overlaySwitch).toHaveAttribute("aria-checked", "true");
    fireEvent.click(overlaySwitch);
    expect(onUpdateSettings).toHaveBeenCalledWith({ general: { showOverlay: false } });

    // Search filters rows & shows empty state on no match
    const searchInput = screen.getByLabelText("Search settings");
    fireEvent.change(searchInput, { target: { value: "Dock" } });
    expect(screen.getByTestId("general-dock-mode")).toBeVisible();
    expect(screen.queryByRole("switch", { name: /Launch at login/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId("dictation-section")).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: "nonexistent-setting-xyz" } });
    expect(screen.getByText(/No settings match/i)).toBeInTheDocument();
    expect(screen.queryByTestId("general-section")).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: "" } });
    expect(screen.getByTestId("general-section")).toBeVisible();
  });

  it("renders the searchable Read-Aloud Shortcut card with active Option+Fn status and guidance folded into a tooltip", async () => {
    const { bridge } = createBridgeMock(
      createTestState({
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
      }),
    );

    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );

    const card = await screen.findByTestId("read-aloud-shortcut-card");
    expect(within(card).getByText("Read-Aloud Shortcut")).toBeInTheDocument();
    expect(within(card).getByLabelText("Active Read-Aloud shortcut: Option+Fn")).toHaveTextContent(
      "Option+Fn is active.",
    );
    expect(
      within(card).queryByTestId("read-aloud-shortcut-fallback-warning"),
    ).not.toBeInTheDocument();
    expect(within(card).getByLabelText("Accessibility: granted")).toHaveAttribute(
      "data-permission-status",
      "granted",
    );
    expect(within(card).getByLabelText("Input Monitoring: granted")).toHaveAttribute(
      "data-permission-status",
      "granted",
    );
    expect(
      within(card).queryByRole("button", { name: "Allow Accessibility" }),
    ).not.toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: "Allow Input Monitoring" }),
    ).not.toBeInTheDocument();

    // Explanatory copy stays hidden until the tooltip is opened
    expect(within(card).queryByTestId("read-aloud-shortcut-guidance")).not.toBeInTheDocument();
    expect(within(card).queryByTestId("post-event-capture-guidance")).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "About Read-Aloud Shortcut" }));
    const tooltip = screen.getByRole("tooltip");
    expect(within(tooltip).getByTestId("read-aloud-shortcut-guidance")).toHaveTextContent(
      "Set System Settings → Keyboard → Press 🌐/fn key to → Do Nothing.",
    );
    expect(within(tooltip).getByTestId("post-event-capture-guidance")).toHaveTextContent(
      /PostEvent.*Accessibility/,
    );
    expect(within(tooltip).queryByTestId("post-event-missing-guidance")).not.toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    const shortcutInfoButton = within(card).getByRole("button", {
      name: "About Read-Aloud Shortcut",
    });
    fireEvent.click(shortcutInfoButton);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.click(shortcutInfoButton);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    act(() => {
      shortcutInfoButton.focus();
    });
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.click(shortcutInfoButton);
    fireEvent.click(shortcutInfoButton);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(shortcutInfoButton);
    const shortcutInfo = within(card).getByTestId("info-tooltip");
    fireEvent.mouseEnter(shortcutInfo);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.mouseLeave(shortcutInfo);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    const searchInput = screen.getByLabelText("Search settings");
    for (const query of ["shortcut", "Option+Fn", "Globe", "Input Monitoring", "PostEvent"]) {
      fireEvent.change(searchInput, { target: { value: query } });
      expect(screen.getByTestId("read-aloud-shortcut-card")).toBeVisible();
    }
    fireEvent.change(searchInput, { target: { value: "Dock" } });
    expect(screen.queryByTestId("read-aloud-shortcut-card")).not.toBeInTheDocument();
  });

  it("shows the exact Option+S fallback warning and invokes permission actions only when clicked", async () => {
    const requestAccessibilityPermission = vi.fn().mockResolvedValue("granted");
    const requestInputMonitoringPermission = vi.fn().mockResolvedValue("granted");
    const { bridge } = createBridgeMock(
      createTestState({
        permissions: {
          microphone: "granted",
          accessibility: "prompt",
          inputMonitoring: "prompt",
          postEvent: "prompt",
        },
        readAloudShortcut: {
          active: "Option+S",
          optionFnAvailable: false,
          fallbackAvailable: true,
          optionFnReason: "input-monitoring",
        },
      }),
      { requestAccessibilityPermission, requestInputMonitoringPermission },
    );

    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );

    const card = await screen.findByTestId("read-aloud-shortcut-card");
    expect(within(card).getByTestId("read-aloud-shortcut-fallback-warning")).toHaveTextContent(
      "Option+Fn is unavailable. Using Option+S. Allow Input Monitoring and set Press 🌐/fn key to Do Nothing to use Option+Fn.",
    );
    fireEvent.click(within(card).getByRole("button", { name: "About Read-Aloud Shortcut" }));
    const tooltip = screen.getByRole("tooltip");
    expect(within(tooltip).getByTestId("read-aloud-shortcut-guidance")).toHaveTextContent(
      "Set System Settings → Keyboard → Press 🌐/fn key to → Do Nothing.",
    );
    expect(within(card).getByLabelText("Accessibility: prompt")).toBeInTheDocument();
    expect(within(card).getByLabelText("Input Monitoring: prompt")).toBeInTheDocument();
    expect(within(tooltip).getByTestId("post-event-missing-guidance")).toHaveTextContent(
      /PostEvent/i,
    );

    expect(requestAccessibilityPermission).not.toHaveBeenCalled();
    expect(requestInputMonitoringPermission).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: "Allow Accessibility" }));
    });
    expect(requestAccessibilityPermission).toHaveBeenCalledTimes(1);
    expect(within(card).getByLabelText("Accessibility: granted")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: "Allow Input Monitoring" }));
    });
    expect(requestInputMonitoringPermission).toHaveBeenCalledTimes(1);
    expect(within(card).getByLabelText("Input Monitoring: granted")).toBeInTheDocument();
  });

  it("refreshes permission and shortcut outcomes silently when the Settings window regains focus", async () => {
    const refreshedState = createTestState({
      permissions: {
        microphone: "granted",
        accessibility: "prompt",
        inputMonitoring: "prompt",
        postEvent: "granted",
      },
      readAloudShortcut: {
        active: "Option+S",
        optionFnAvailable: false,
        fallbackAvailable: true,
        optionFnReason: "helper-unavailable",
      },
    });
    const refreshPermissions = vi.fn().mockResolvedValue(structuredClone(refreshedState));
    const requestAccessibilityPermission = vi.fn().mockResolvedValue("prompt");
    const requestInputMonitoringPermission = vi.fn().mockResolvedValue("prompt");
    const { bridge } = createBridgeMock(createTestState(), {
      refreshPermissions,
      requestAccessibilityPermission,
      requestInputMonitoringPermission,
    });

    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );
    await screen.findByTestId("read-aloud-shortcut-card");
    expect(refreshPermissions).not.toHaveBeenCalled();
    expect(requestAccessibilityPermission).not.toHaveBeenCalled();
    expect(requestInputMonitoringPermission).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });

    await vi.waitFor(() => expect(refreshPermissions).toHaveBeenCalledTimes(1));
    expect(requestAccessibilityPermission).not.toHaveBeenCalled();
    expect(requestInputMonitoringPermission).not.toHaveBeenCalled();
    expect(await screen.findByTestId("read-aloud-shortcut-fallback-warning")).toHaveTextContent(
      "Option+Fn is unavailable. Using Option+S.",
    );
    expect(screen.getByLabelText("Input Monitoring: prompt")).toBeInTheDocument();
  });

  it("renders the nested Built-in MCP server card with switch, help copy, search terms, status states, and Retry", async () => {
    let statusListener:
      | ((status: {
          status: "stopped" | "starting" | "running" | "error";
          url: string | null;
          token: string | null;
          error: string | null;
        }) => void)
      | null = null;
    const getMcpServerStatus = vi.fn().mockResolvedValue({
      status: "stopped",
      url: null,
      token: null,
      error: null,
    });
    const retryMcpServer = vi.fn().mockResolvedValue({
      status: "running",
      url: "http://127.0.0.1:38471/mcp",
      token: null,
      error: null,
    });
    const onMcpServerStatusChanged = vi.fn().mockImplementation((listener) => {
      statusListener = listener;
      return () => {
        statusListener = null;
      };
    });
    const { bridge } = createBridgeMock(createTestState(), {
      getMcpServerStatus,
      retryMcpServer,
      onMcpServerStatusChanged,
    });
    const onUpdateSettings = vi.fn();

    const { rerender } = render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={onUpdateSettings}
      />,
    );
    selectSettingsSection("MCP Server");

    const card = await screen.findByTestId("mcp-server-card");
    expect(within(card).getAllByText("Built-in MCP server").length).toBeGreaterThan(0);
    expect(
      within(card).queryByText(
        /local AI apps like Claude Code, Cursor, VS Code, Codex, and Gemini CLI/i,
      ),
    ).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "About Built-in MCP server" }));
    const tooltip = screen.getByRole("tooltip");
    expect(
      within(tooltip).getByText(
        /local AI apps like Claude Code, Cursor, VS Code, Codex, and Gemini CLI/i,
      ),
    ).toBeInTheDocument();
    expect(
      within(tooltip).getByText(/Listens only on 127\.0\.0\.1 and requires a bearer token/i),
    ).toBeInTheDocument();
    expect(within(tooltip).getByText(/Tranquility must stay running/i)).toBeInTheDocument();

    const mcpSwitch = within(card).getByRole("switch", { name: /Built-in MCP server/i });
    expect(mcpSwitch).toHaveAttribute("aria-checked", "false");
    expect(within(card).getByTestId("mcp-server-status")).toHaveTextContent("Stopped");
    expect(within(card).queryByRole("button", { name: /^Retry$/i })).not.toBeInTheDocument();

    fireEvent.click(within(card).getByRole("button", { name: /^Connect an AI client$/i }));
    expect(within(card).getByText(/Turn on Built-in MCP server/i)).toBeInTheDocument();

    fireEvent.click(mcpSwitch);
    expect(onUpdateSettings).toHaveBeenCalledWith({ general: { mcpServerEnabled: true } });

    // Status transitions via settings status broadcast
    act(() => {
      statusListener?.({ status: "starting", url: null, token: null, error: null });
    });
    expect(within(card).getByTestId("mcp-server-status")).toHaveTextContent("Starting…");
    expect(within(card).getByText(/Starting Built-in MCP server/i)).toBeInTheDocument();
    expect(within(card).queryByText(/Turn on Built-in MCP server/i)).not.toBeInTheDocument();

    act(() => {
      statusListener?.({
        status: "running",
        url: "http://127.0.0.1:38471/mcp",
        token: null,
        error: null,
      });
    });
    expect(within(card).getByTestId("mcp-server-status")).toHaveTextContent(
      "Running at http://127.0.0.1:38471/mcp",
    );

    act(() => {
      statusListener?.({ status: "error", url: null, token: null, error: "Port unavailable" });
    });
    expect(within(card).getByTestId("mcp-server-status")).toHaveTextContent(
      "Error: Port unavailable",
    );
    expect(within(card).getByText(/failed to start/i)).toBeInTheDocument();
    expect(within(card).getByText(/Retry it above/i)).toBeInTheDocument();
    expect(within(card).queryByText(/Turn on Built-in MCP server/i)).not.toBeInTheDocument();
    const searchInput = screen.getByLabelText("Search settings");
    fireEvent.change(searchInput, { target: { value: "Retry" } });
    expect(screen.getByTestId("mcp-server-section")).toBeVisible();
    expect(within(card).getByTestId("mcp-server-status")).toBeVisible();
    expect(within(card).getByTestId("mcp-server-status")).toHaveTextContent(
      "Error: Port unavailable",
    );
    const retryButton = within(card).getByRole("button", { name: /^Retry$/i });
    expect(retryButton).toBeVisible();
    await act(async () => {
      fireEvent.click(retryButton);
    });
    expect(retryMcpServer).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(within(card).getByTestId("mcp-server-status")).toHaveTextContent(
        "Running at http://127.0.0.1:38471/mcp",
      );
    });

    // Search terms reveal the card from General search
    for (const term of [
      "MCP",
      "server",
      "Claude Code",
      "Claude Desktop",
      "Cursor",
      "Codex",
      "Gemini",
    ]) {
      fireEvent.change(searchInput, { target: { value: term } });
      expect(screen.getByTestId("mcp-server-card")).toBeVisible();
      expect(screen.queryByTestId("read-aloud-section")).not.toBeInTheDocument();
    }
    fireEvent.change(searchInput, { target: { value: "" } });

    const enabledSettings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);
    enabledSettings.general.mcpServerEnabled = true;
    rerender(
      <SettingsView
        bridge={bridge}
        settings={enabledSettings}
        onUpdateSettings={onUpdateSettings}
      />,
    );
    expect(
      within(screen.getByTestId("mcp-server-card")).getByRole("switch", {
        name: /Built-in MCP server/i,
      }),
    ).toHaveAttribute("aria-checked", "true");
  });

  it("masks the MCP token by default, supports Reveal/Copy and confirmed Regenerate, and shows copyable client snippets with setup guidance", async () => {
    const token = "a".repeat(64);
    const rotatedToken = "b".repeat(64);
    const url = "http://127.0.0.1:38471/mcp";
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const getMcpServerStatus = vi.fn().mockResolvedValue({
      status: "running",
      url,
      token,
      error: null,
    });
    const regenerateMcpServerToken = vi.fn().mockResolvedValue({
      status: "running",
      url,
      token: rotatedToken,
      error: null,
    });
    const { bridge } = createBridgeMock(createTestState(), {
      getMcpServerStatus,
      regenerateMcpServerToken,
    });
    const settings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);
    settings.general.mcpServerEnabled = true;

    render(<SettingsView bridge={bridge} settings={settings} onUpdateSettings={vi.fn()} />);
    selectSettingsSection("MCP Server");

    const card = await screen.findByTestId("mcp-server-card");
    const tokenField = await within(card).findByTestId("mcp-server-token");
    expect(within(card).getByTestId("mcp-server-security-warning")).toHaveTextContent(
      "Anyone with this URL and token can trigger Read-Aloud on this device; keep it private.",
    );
    expect(tokenField).not.toHaveTextContent(token);
    expect(tokenField.textContent).toMatch(/^•+$/);
    expect(card.textContent).not.toContain(token);

    // Reveal toggles the token visibility and Hide restores masking
    const revealButton = within(card).getByRole("button", { name: /^Reveal$/i });
    fireEvent.click(revealButton);
    expect(tokenField).toHaveTextContent(token);
    expect(within(card).getByRole("button", { name: /^Hide$/i })).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: /^Hide$/i }));
    expect(tokenField).not.toHaveTextContent(token);

    // Copy copies the real token, not the mask
    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: /^Copy$/i }));
    });
    expect(writeText).toHaveBeenCalledWith(token);
    expect(within(card).getByText("Token copied.")).toBeInTheDocument();

    // Regenerate requires explicit confirmation and can be cancelled
    fireEvent.click(within(card).getByRole("button", { name: /^Regenerate token$/i }));
    expect(regenerateMcpServerToken).not.toHaveBeenCalled();
    let dialog = screen.getByRole("alertdialog", { name: /Regenerate token/i });
    expect(dialog).toHaveTextContent(/immediately invalidates existing client tokens/i);
    fireEvent.click(within(dialog).getByRole("button", { name: /^Cancel$/i }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    fireEvent.click(within(card).getByRole("button", { name: /^Regenerate token$/i }));
    dialog = screen.getByRole("alertdialog", { name: /Regenerate token/i });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /^Confirm regenerate$/i }));
    });
    expect(regenerateMcpServerToken).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(tokenField).not.toHaveTextContent(rotatedToken);
    expect(tokenField.textContent).toMatch(/^•+$/);
    expect(card.textContent).not.toContain(rotatedToken);

    // Guidance positions built-in HTTP primary, stdio alternative, cloud loopback limit, and OS caveats
    expect(within(card).queryByTestId("mcp-server-guidance")).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "About Built-in MCP server" }));
    const guidance = within(screen.getByRole("tooltip")).getByTestId("mcp-server-guidance");
    expect(guidance).toHaveTextContent(/Built-in Streamable HTTP is the primary option/i);
    expect(guidance).toHaveTextContent(/stdio-only clients/i);
    expect(guidance).toHaveTextContent(/tranquility-mcp bridge/i);
    expect(guidance).toHaveTextContent(/one or the other/i);
    expect(guidance).toHaveTextContent(/Claude Desktop/i);
    expect(guidance).toHaveTextContent(
      /claude\.ai cloud custom connectors cannot reach 127\.0\.0\.1/i,
    );
    expect(guidance).toHaveTextContent(/0600/i);
    expect(guidance).toHaveTextContent(/Windows/i);
    expect(guidance).toHaveTextContent(/ACLs/i);

    // Collapsible Connect an AI client section shows a client dropdown with one snippet at a time
    expect(within(card).queryByTestId("mcp-snippet-claude-code-cli")).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: /^Connect an AI client$/i }));

    const securityNote = within(card).getByTestId("mcp-connect-security-note");
    expect(securityNote).toHaveAttribute("role", "note");
    expect(securityNote).toHaveTextContent(
      "These snippets include your current URL and token for local setup. Do not paste the token into shared or committed configuration files; prefer environment variables or your client's secret prompt, and regenerate the token if it is exposed.",
    );

    const clientSelect = within(card).getByLabelText("AI client");
    expect(clientSelect).toHaveValue("claude-code-cli");
    expect(
      within(clientSelect)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([
      "Claude Code CLI",
      "Claude Code .mcp.json",
      "Cursor / VS Code / Copilot JSON",
      "Codex TOML",
      "Gemini CLI",
      "Generic Streamable HTTP",
      "Claude Desktop (stdio bridge)",
    ]);

    const snippetIds = [
      "claude-code-cli",
      "claude-code-json",
      "cursor-vscode-copilot-json",
      "codex-toml",
      "gemini-cli",
      "generic-http",
    ];
    for (const id of snippetIds) {
      fireEvent.change(clientSelect, { target: { value: id } });
      const snippet = within(card).getByTestId(`mcp-snippet-${id}`);
      expect(snippet.textContent).toContain(url);
      expect(snippet.textContent).toContain(rotatedToken);
      expect(snippet.textContent).not.toContain(token);
      for (const otherId of [...snippetIds, "claude-desktop-stdio"]) {
        if (otherId !== id) {
          expect(within(card).queryByTestId(`mcp-snippet-${otherId}`)).not.toBeInTheDocument();
        }
      }
      expect(securityNote).toBeVisible();
    }
    expect(within(card).queryByTestId("mcp-snippet-claude-code-cli")).not.toBeInTheDocument();
    fireEvent.change(clientSelect, { target: { value: "claude-code-cli" } });
    expect(within(card).getByTestId("mcp-snippet-claude-code-cli")).toHaveTextContent(
      "claude mcp add --transport http tranquility",
    );
    fireEvent.change(clientSelect, { target: { value: "claude-code-json" } });
    expect(within(card).getByTestId("mcp-snippet-claude-code-json")).toHaveTextContent(
      '"mcpServers"',
    );
    fireEvent.change(clientSelect, { target: { value: "cursor-vscode-copilot-json" } });
    expect(within(card).getByTestId("mcp-snippet-cursor-vscode-copilot-json")).toHaveTextContent(
      '"servers"',
    );
    fireEvent.change(clientSelect, { target: { value: "codex-toml" } });
    expect(within(card).getByTestId("mcp-snippet-codex-toml")).toHaveTextContent(
      "bearer_token_env_var",
    );
    expect(within(card).getByTestId("mcp-snippet-codex-toml")).toHaveTextContent("http_headers");
    fireEvent.change(clientSelect, { target: { value: "gemini-cli" } });
    expect(within(card).getByTestId("mcp-snippet-gemini-cli")).toHaveTextContent(
      "gemini mcp add --transport http",
    );
    fireEvent.change(clientSelect, { target: { value: "generic-http" } });
    expect(within(card).getByTestId("mcp-snippet-generic-http")).toHaveTextContent(
      "Authorization: Bearer <token>",
    );
    fireEvent.change(clientSelect, { target: { value: "claude-desktop-stdio" } });
    expect(within(card).getByTestId("mcp-snippet-claude-desktop-stdio")).toHaveTextContent(
      '"command": "tranquility-mcp"',
    );

    // Snippet Copy action copies the selected snippet including the current URL/token
    fireEvent.change(clientSelect, { target: { value: "claude-code-cli" } });
    const claudeCode = within(card).getByTestId("mcp-snippet-code-claude-code-cli-0").textContent;
    await act(async () => {
      fireEvent.click(within(card).getByTestId("mcp-snippet-copy-claude-code-cli-0"));
    });
    expect(writeText).toHaveBeenLastCalledWith(claudeCode);
    expect(within(card).getByTestId("mcp-snippet-copy-claude-code-cli-0")).toHaveTextContent(
      "Copied",
    );
  });

  it("renders the Preload Read-Aloud Model General switch with tooltip copy, toggle states, and search terms", () => {
    const { bridge } = createBridgeMock();
    const onUpdateSettings = vi.fn();
    const settings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);

    const { rerender } = render(
      <SettingsView bridge={bridge} settings={settings} onUpdateSettings={onUpdateSettings} />,
    );

    const preloadSwitch = screen.getByRole("switch", { name: /^Preload Read-Aloud Model$/i });
    expect(preloadSwitch).toHaveAttribute("aria-checked", "false");
    const preloadCopy =
      "Start loading the selected Speech Engine and Model when Tranquility opens so Read-Aloud starts faster. Uses extra memory; Models not yet downloaded begin downloading.";
    expect(screen.queryByText(preloadCopy)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "About Preload Read-Aloud Model" }));
    expect(within(screen.getByRole("tooltip")).getByText(preloadCopy)).toBeInTheDocument();
    fireEvent.click(preloadSwitch);
    expect(onUpdateSettings).toHaveBeenCalledWith({
      general: { preloadReadAloudModel: true },
    });

    const enabledSettings: AppSettings = structuredClone(DEFAULT_APP_SETTINGS);
    enabledSettings.general.preloadReadAloudModel = true;
    rerender(
      <SettingsView
        bridge={bridge}
        settings={enabledSettings}
        onUpdateSettings={onUpdateSettings}
      />,
    );
    expect(screen.getByRole("switch", { name: /^Preload Read-Aloud Model$/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    const searchInput = screen.getByLabelText("Search settings");
    for (const term of ["preload", "Model", "memory", "Read-Aloud", "Speech Engine"]) {
      fireEvent.change(searchInput, { target: { value: term } });
      if (term === "Read-Aloud" || term === "Speech Engine") {
        // The title match selects Read-Aloud, while General remains in filtered navigation.
        const dialog = screen.getByRole("dialog", { name: "Settings" });
        fireEvent.click(within(dialog).getByRole("button", { name: "General" }));
      }
      expect(
        screen.getByRole("switch", { name: /^Preload Read-Aloud Model$/i }),
      ).toBeInTheDocument();
    }
  });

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

  it("renders the compact Updates row with icon-only actions and calls openUpdateRelease with no URL argument", () => {
    const { bridge } = createBridgeMock();
    const onCheckForUpdates = vi.fn();
    const onOpenUpdateRelease = vi.fn();
    const updateState: UpdateStateSnapshot = {
      phase: "update-available",
      currentVersion: "0.1.0",
      checkingTrigger: null,
      release: {
        version: "0.2.0",
        tag: "v0.2.0",
        title: "Tranquility v0.2.0",
        notes: "Release notes body",
        releaseUrl: "https://github.com/njitss/Tranquility/releases/tag/v0.2.0",
        publishedAt: null,
      },
      failure: null,
      disabledReason: null,
    };

    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
        updateState={updateState}
        onCheckForUpdates={onCheckForUpdates}
        onOpenUpdateRelease={onOpenUpdateRelease}
      />,
    );

    const row = screen.getByTestId("updates-row");
    expect(within(row).getByText("Updates")).toBeVisible();
    expect(within(row).getByText("v0.1.0")).toHaveClass("font-mono");
    expect(within(row).getByText("· v0.2.0 available")).toBeVisible();

    // Essential inline row only: no legacy switch, last-checked caption, notes preview, modal, or banner.
    expect(within(row).queryByRole("switch")).not.toBeInTheDocument();
    expect(within(row).queryByText(/Last checked/i)).not.toBeInTheDocument();
    expect(within(row).queryByText("Release notes body")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Edit Theme" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    const download = within(row).getByRole("button", { name: "Download update v0.2.0" });
    expect(download).toHaveAttribute("title", "Download update v0.2.0");
    expect(download).toHaveClass("w-7", "h-7");
    const releaseNotes = within(row).getByRole("button", { name: "View release notes" });
    expect(releaseNotes).toHaveAttribute("title", "View v0.2.0 release notes on GitHub");
    expect(releaseNotes).toHaveClass("w-7", "h-7");
    const check = within(row).getByRole("button", { name: "Check for updates" });
    expect(check).toHaveAttribute("title", "Check for updates");
    expect(check).toHaveClass("w-7", "h-7");

    fireEvent.click(download);
    fireEvent.click(releaseNotes);
    expect(onOpenUpdateRelease).toHaveBeenCalledTimes(2);
    expect(onOpenUpdateRelease.mock.calls.every((call) => call.length === 0)).toBe(true);
    fireEvent.click(check);
    expect(onCheckForUpdates).toHaveBeenCalledTimes(1);
  });

  it("renders idle, checking, up-to-date, and disabled Updates states with busy and disabled action states", () => {
    const { bridge } = createBridgeMock();
    const onCheckForUpdates = vi.fn();
    const onOpenUpdateRelease = vi.fn();
    const baseState: UpdateStateSnapshot = {
      phase: "idle",
      currentVersion: "1.4.2",
      checkingTrigger: null,
      release: null,
      failure: null,
      disabledReason: null,
    };
    const renderState = (updateState: UpdateStateSnapshot) =>
      render(
        <SettingsView
          bridge={bridge}
          settings={structuredClone(DEFAULT_APP_SETTINGS)}
          onUpdateSettings={vi.fn()}
          updateState={updateState}
          onCheckForUpdates={onCheckForUpdates}
          onOpenUpdateRelease={onOpenUpdateRelease}
        />,
      );

    renderState(baseState);
    let row = screen.getByTestId("updates-row");
    expect(within(row).getByText("Updates")).toBeVisible();
    expect(within(row).getByText("v1.4.2")).toBeVisible();
    expect(within(row).queryByTestId("updates-status")).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /Download update/i })).not.toBeInTheDocument();
    expect(
      within(row).queryByRole("button", { name: "View release notes" }),
    ).not.toBeInTheDocument();
    let check = within(row).getByRole("button", { name: "Check for updates" });
    expect(check).toBeEnabled();
    expect(check).toHaveAttribute("title", "Check for updates");

    cleanup();
    renderState({
      ...baseState,
      phase: "checking",
      checkingTrigger: "manual",
    });
    row = screen.getByTestId("updates-row");
    const checkingStatus = within(row).getByTestId("updates-status");
    expect(checkingStatus).toHaveTextContent("Checking…");
    expect(checkingStatus).toHaveAttribute("aria-busy", "true");
    check = within(row).getByRole("button", { name: "Check for updates" });
    expect(check).toBeDisabled();
    expect(check).toHaveAttribute("title", "Checking…");
    expect(check).toHaveAttribute("aria-busy", "true");

    cleanup();
    renderState({ ...baseState, phase: "up-to-date" });
    row = screen.getByTestId("updates-row");
    expect(within(row).getByText("Up to date")).toBeVisible();
    expect(within(row).getByRole("button", { name: "Check for updates" })).toBeEnabled();
    expect(within(row).queryByRole("button", { name: /Download update/i })).not.toBeInTheDocument();

    cleanup();
    renderState({ ...baseState, phase: "disabled", disabledReason: "mock" });
    row = screen.getByTestId("updates-row");
    expect(within(row).getByText("v1.4.2")).toBeVisible();
    expect(within(row).getByText("· Disabled")).toBeVisible();
    const disabledCheck = within(row).getByRole("button", { name: "Check for updates" });
    expect(disabledCheck).toBeDisabled();
    expect(disabledCheck).toHaveAttribute("title", "Unavailable");
    expect(within(row).queryByRole("button", { name: /Download update/i })).not.toBeInTheDocument();
    expect(
      within(row).queryByRole("button", { name: "View release notes" }),
    ).not.toBeInTheDocument();
  });

  it("announces manual update failures calmly, keeps automatic failures quiet, and matches essential Updates search terms", () => {
    const { bridge } = createBridgeMock();
    const baseState: UpdateStateSnapshot = {
      phase: "unavailable",
      currentVersion: "0.1.0",
      checkingTrigger: null,
      release: null,
      failure: { reason: "rate-limited", trigger: "manual" },
      disabledReason: null,
    };
    const renderState = (updateState: UpdateStateSnapshot) =>
      render(
        <SettingsView
          bridge={bridge}
          settings={structuredClone(DEFAULT_APP_SETTINGS)}
          onUpdateSettings={vi.fn()}
          updateState={updateState}
          onCheckForUpdates={vi.fn()}
          onOpenUpdateRelease={vi.fn()}
        />,
      );

    renderState(baseState);
    let row = screen.getByTestId("updates-row");
    let status = within(row).getByTestId("updates-status");
    expect(status).toHaveTextContent("· Rate limited");
    expect(within(row).getByRole("status")).toBe(status);
    expect(within(row).getByRole("button", { name: "Check for updates" })).toHaveAttribute(
      "title",
      "Try again",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Edit Theme" })).not.toBeInTheDocument();

    for (const [query, expected] of [
      ["Updates", "Up to date"],
      ["Update", "Up to date"],
      ["Version", "Up to date"],
      ["Release notes", "Up to date"],
      ["GitHub", "Up to date"],
      ["Check for updates", "Up to date"],
    ] as const) {
      cleanup();
      renderState({ ...baseState, phase: "up-to-date", failure: null });
      const searchInput = screen.getByLabelText("Search settings");
      fireEvent.change(searchInput, { target: { value: query } });
      expect(screen.getByTestId("updates-row")).toBeVisible();
      expect(screen.getByText(expected)).toBeVisible();
    }

    cleanup();
    renderState({
      ...baseState,
      failure: { reason: "network", trigger: "automatic" },
    });
    row = screen.getByTestId("updates-row");
    status = within(row).getByTestId("updates-status");
    expect(status).toHaveTextContent("· Offline");
    expect(status).not.toHaveAttribute("role");
    expect(status).not.toHaveAttribute("aria-live");
    expect(within(row).queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Check for updates" })).toHaveAttribute(
      "title",
      "Retry",
    );

    cleanup();
    renderState({
      ...baseState,
      failure: { reason: "http-error", trigger: "manual" },
    });
    row = screen.getByTestId("updates-row");
    status = within(row).getByTestId("updates-status");
    expect(status).toHaveTextContent("· Check failed");
    expect(within(row).getByRole("status")).toBe(status);

    // No launch-check toggle or last-checked chrome anywhere in General.
    const general = screen.getByTestId("general-section");
    expect(
      within(general).queryByRole("switch", { name: /check for updates/i }),
    ).not.toBeInTheDocument();
    expect(within(general).queryByText(/Last checked/i)).not.toBeInTheDocument();
  });

  it("exposes a collapsed Sleep timer subsection in Read-Aloud Settings with disabled controls when unavailable and search support", async () => {
    const setReadAloudSleepTimer = vi.fn();
    const { bridge } = createBridgeMock(
      createTestState({
        readAloudTimer: {
          ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
          mode: "off",
          available: false,
        },
      }),
      { setReadAloudSleepTimer },
    );
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );
    selectSettingsSection("Read-Aloud (TTS)");
    const ttsSection = await screen.findByTestId("read-aloud-section");
    const disclosure = within(ttsSection).getByRole("button", { name: "Sleep timer" });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(disclosure).toHaveAttribute("aria-controls", "sleep-timer-panel");
    const panel = within(ttsSection).getByTestId("sleep-timer-panel");
    expect(panel).not.toBeVisible();

    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(panel).toBeVisible();
    const off = within(panel).getByRole("button", { name: "Off" });
    expect(off).toBeDisabled();
    expect(off).toHaveAttribute("aria-pressed", "true");
    for (const name of [
      "End of chapter",
      "15m — 15 minutes",
      "30m — 30 minutes",
      "45m — 45 minutes",
      "60m — 60 minutes",
    ]) {
      const button = within(panel).getByRole("button", { name });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute("aria-pressed", "false");
    }
    expect(within(panel).queryByRole("timer")).not.toBeInTheDocument();
    fireEvent.click(off);
    expect(setReadAloudSleepTimer).not.toHaveBeenCalled();

    for (const query of ["sleep timer", "15 minutes", "End of chapter"]) {
      fireEvent.change(screen.getByLabelText("Search settings"), {
        target: { value: query },
      });
      expect(
        within(screen.getByRole("navigation", { name: "Settings sections" })).getByRole("button", {
          name: "Read-Aloud (TTS)",
        }),
      ).toHaveAttribute("aria-current", "page");
      expect(
        within(screen.getByTestId("read-aloud-section")).getByTestId("sleep-timer-panel"),
      ).toBeVisible();
    }
  });

  it("renders active Sleep timer status in Settings and dispatches mode changes through the bridge", async () => {
    const armed: ReadAloudSleepTimerSnapshot = {
      ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
      mode: "15m",
      remainingMs: 14 * 60 * 1000 + 52 * 1000,
      ownerBookId: "book-1",
      ownerSessionId: "sess-1",
      playback: "speaking",
      available: true,
      lastChange: "armed",
    };
    const setReadAloudSleepTimer = vi.fn(async (request: { mode: string }) => ({
      ...armed,
      mode: request.mode,
      remainingMs: request.mode === "30m" ? 30 * 60 * 1000 : armed.remainingMs,
      endOfChapter:
        request.mode === "end-of-chapter" ? { chapterKey: "ch-1", isFinalChapter: false } : null,
      lastChange: "changed",
    }));
    const { bridge } = createBridgeMock(createTestState({ readAloudTimer: armed }), {
      setReadAloudSleepTimer,
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );
    selectSettingsSection("Read-Aloud (TTS)");
    const ttsSection = await screen.findByTestId("read-aloud-section");
    fireEvent.click(within(ttsSection).getByRole("button", { name: "Sleep timer" }));
    const panel = within(ttsSection).getByTestId("sleep-timer-panel");
    const timer = within(panel).getByRole("timer");
    expect(timer).toHaveAttribute("aria-live", "off");
    expect(timer).toHaveTextContent("Stops in 14:52.");
    expect(within(panel).getByRole("button", { name: "15m — 15 minutes" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(within(panel).getByRole("button", { name: "30m — 30 minutes" }));
    expect(setReadAloudSleepTimer).toHaveBeenCalledWith({ mode: "30m" });
    await waitFor(() =>
      expect(within(panel).getByRole("timer")).toHaveTextContent("Stops in 30:00."),
    );
    expect(within(panel).getByRole("button", { name: "30m — 30 minutes" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(within(panel).getByRole("button", { name: "End of chapter" }));
    expect(setReadAloudSleepTimer).toHaveBeenLastCalledWith({ mode: "end-of-chapter" });
    await waitFor(() =>
      expect(within(panel).getByRole("timer")).toHaveTextContent(
        "Stops at the end of this chapter.",
      ),
    );

    fireEvent.click(within(panel).getByRole("button", { name: "Off" }));
    expect(setReadAloudSleepTimer).toHaveBeenLastCalledWith({ mode: "off" });
    await waitFor(() => expect(within(panel).queryByRole("timer")).not.toBeInTheDocument());
  });

  it("does not announce a timer change when initial Settings hydration loads an already-armed timer", async () => {
    const armed: ReadAloudSleepTimerSnapshot = {
      ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
      mode: "15m",
      remainingMs: 14 * 60 * 1000 + 52 * 1000,
      ownerBookId: "book-1",
      ownerSessionId: "sess-1",
      playback: "speaking",
      available: true,
      lastChange: "armed",
    };
    const { bridge } = createBridgeMock(createTestState({ readAloudTimer: armed }));
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );
    const announcer = screen.getByTestId("settings-sleep-timer-announcement");
    selectSettingsSection("Read-Aloud (TTS)");
    const ttsSection = await screen.findByTestId("read-aloud-section");
    fireEvent.click(within(ttsSection).getByRole("button", { name: "Sleep timer" }));
    const panel = within(ttsSection).getByTestId("sleep-timer-panel");
    await waitFor(() =>
      expect(within(panel).getByRole("timer")).toHaveTextContent("Stops in 14:52."),
    );
    expect(announcer).toHaveTextContent("");
  });

  it("announces arm, change, off, and expiry sleep timer transitions from Settings", async () => {
    const offAvailable: ReadAloudSleepTimerSnapshot = {
      ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
      mode: "off",
      available: true,
      playback: "speaking",
    };
    const makeSnapshot = (
      mode: ReadAloudSleepTimerSnapshot["mode"],
      lastChange: ReadAloudSleepTimerSnapshot["lastChange"],
    ): ReadAloudSleepTimerSnapshot => ({
      ...offAvailable,
      mode,
      remainingMs:
        mode === "15m"
          ? 15 * 60 * 1000
          : mode === "30m"
            ? 30 * 60 * 1000
            : mode === "45m"
              ? 45 * 60 * 1000
              : mode === "60m"
                ? 60 * 60 * 1000
                : null,
      endOfChapter:
        mode === "end-of-chapter" ? { chapterKey: "ch-1", isFinalChapter: false } : null,
      lastChange,
    });
    const setReadAloudSleepTimer = vi.fn(async (request: { mode: string }) =>
      makeSnapshot(request.mode as ReadAloudSleepTimerSnapshot["mode"], "changed"),
    );
    const { bridge, emitState } = createBridgeMock(
      createTestState({ readAloudTimer: offAvailable }),
      {
        setReadAloudSleepTimer,
      },
    );
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );
    const announcer = screen.getByTestId("settings-sleep-timer-announcement");
    expect(announcer).toHaveAttribute("aria-live", "polite");
    expect(announcer).toHaveTextContent("");

    selectSettingsSection("Read-Aloud (TTS)");
    const ttsSection = await screen.findByTestId("read-aloud-section");
    fireEvent.click(within(ttsSection).getByRole("button", { name: "Sleep timer" }));
    const panel = within(ttsSection).getByTestId("sleep-timer-panel");

    fireEvent.click(within(panel).getByRole("button", { name: "15m — 15 minutes" }));
    await waitFor(() => expect(announcer).toHaveTextContent("Sleep timer set to 15 minutes."));
    fireEvent.click(within(panel).getByRole("button", { name: "30m — 30 minutes" }));
    await waitFor(() => expect(announcer).toHaveTextContent("Sleep timer set to 30 minutes."));
    fireEvent.click(within(panel).getByRole("button", { name: "End of chapter" }));
    await waitFor(() => expect(announcer).toHaveTextContent("Sleep timer set to end of chapter."));
    fireEvent.click(within(panel).getByRole("button", { name: "Off" }));
    await waitFor(() => expect(announcer).toHaveTextContent("Sleep timer off."));
    fireEvent.click(within(panel).getByRole("button", { name: "15m — 15 minutes" }));
    await waitFor(() => expect(announcer).toHaveTextContent("Sleep timer set to 15 minutes."));

    act(() => {
      emitState(createTestState({ readAloudTimer: makeSnapshot("off", "expired") }));
    });
    expect(announcer).toHaveTextContent("Sleep timer ended.");
  });

  it("omits the Updates row when update state is missing instead of fabricating a version", () => {
    const { bridge } = createBridgeMock();

    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("updates-row")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check for updates" })).not.toBeInTheDocument();
    expect(screen.queryByText("Updates")).not.toBeInTheDocument();
    expect(screen.queryByText(/^v0\.1\.0$/)).not.toBeInTheDocument();
  });
});
