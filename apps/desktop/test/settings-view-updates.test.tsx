// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { UpdateStateSnapshot } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/renderer/src/views/SettingsView.js";
import { createMockProviderSettings } from "./helpers/mock-provider-settings.js";
import { createBridgeMock, selectSettingsSection } from "./helpers/settings-view-fixtures.js";

describe("SettingsView — updates", () => {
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
        settings={createMockProviderSettings()}
        onUpdateSettings={vi.fn()}
        updateState={updateState}
        onCheckForUpdates={onCheckForUpdates}
        onOpenUpdateRelease={onOpenUpdateRelease}
      />,
    );

    const row = screen.getByTestId("updates-row");
    expect(within(row).getByText("Updates")).toBeVisible();
    expect(within(row).getByText("v0.1.0")).toBeVisible();
    expect(within(row).getByText("· v0.2.0 available")).toBeVisible();

    // Essential inline row only: no legacy switch, last-checked caption, notes preview, modal, or banner.
    expect(within(row).queryByRole("switch")).not.toBeInTheDocument();
    expect(within(row).queryByText(/Last checked/i)).not.toBeInTheDocument();
    expect(within(row).queryByText("Release notes body")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Edit Theme" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    const download = within(row).getByRole("button", { name: "Download update v0.2.0" });
    expect(download).toHaveAttribute("title", "Download update v0.2.0");
    const releaseNotes = within(row).getByRole("button", { name: "View release notes" });
    expect(releaseNotes).toHaveAttribute("title", "View v0.2.0 release notes on GitHub");
    const check = within(row).getByRole("button", { name: "Check for updates" });
    expect(check).toHaveAttribute("title", "Check for updates");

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
          settings={createMockProviderSettings()}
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
          settings={createMockProviderSettings()}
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

  it("keeps Sleep timer out of Read-Aloud Settings and does not match Sleep timer search terms", async () => {
    const { bridge } = createBridgeMock();
    render(
      <SettingsView
        bridge={bridge}
        settings={createMockProviderSettings()}
        onUpdateSettings={vi.fn()}
      />,
    );
    selectSettingsSection("Read-Aloud (TTS)");
    const ttsSection = await screen.findByTestId("read-aloud-section");
    expect(within(ttsSection).getByRole("button", { name: "Provider & Voice" })).toBeVisible();
    expect(within(ttsSection).getByRole("button", { name: "Tune your model" })).toBeVisible();
    expect(
      within(ttsSection).queryByRole("button", { name: "Sleep timer" }),
    ).not.toBeInTheDocument();
    expect(within(ttsSection).queryByTestId("sleep-timer-subsection")).not.toBeInTheDocument();
    expect(within(ttsSection).queryByTestId("sleep-timer-panel")).not.toBeInTheDocument();
    expect(screen.queryByTestId("settings-sleep-timer-announcement")).not.toBeInTheDocument();

    for (const query of ["sleep timer", "15 minutes", "End of chapter"]) {
      fireEvent.change(screen.getByLabelText("Search settings"), {
        target: { value: query },
      });
      expect(screen.getByText(`No settings match “${query}”.`)).toBeVisible();
      expect(screen.queryByTestId("read-aloud-section")).not.toBeInTheDocument();
    }
  });

  it("omits the Updates row when update state is missing instead of fabricating a version", () => {
    const { bridge } = createBridgeMock();

    render(
      <SettingsView
        bridge={bridge}
        settings={createMockProviderSettings()}
        onUpdateSettings={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("updates-row")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check for updates" })).not.toBeInTheDocument();
    expect(screen.queryByText("Updates")).not.toBeInTheDocument();
    expect(screen.queryByText(/^v0\.1\.0$/)).not.toBeInTheDocument();
  });
});
