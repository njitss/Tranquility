// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type AppSettings } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/renderer/src/views/SettingsView.js";
import { createMockProviderSettings } from "./helpers/mock-provider-settings.js";
import {
  createBridgeMock,
  createTestState,
  selectSettingsSection,
} from "./helpers/settings-view-fixtures.js";

describe("SettingsView — general", () => {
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
    const settings: AppSettings = createMockProviderSettings();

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
    const settings: AppSettings = createMockProviderSettings();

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
        settings={createMockProviderSettings()}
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
        settings={createMockProviderSettings()}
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
        settings={createMockProviderSettings()}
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
        settings={createMockProviderSettings()}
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
    const mcpInfoButton = within(card).getByRole("button", {
      name: "About Built-in MCP server",
    });
    fireEvent.click(mcpInfoButton);
    const mcpHeaderActions = mcpInfoButton.parentElement?.parentElement;
    expect(mcpHeaderActions).toHaveClass("flex", "items-center");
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
    expect(mcpSwitch.parentElement?.parentElement).toBe(mcpHeaderActions);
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

    const enabledSettings: AppSettings = createMockProviderSettings();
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
    const settings: AppSettings = createMockProviderSettings();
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
    const settings: AppSettings = createMockProviderSettings();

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

    const enabledSettings: AppSettings = createMockProviderSettings();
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
});
