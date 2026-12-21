// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/renderer/src/views/SettingsView.js";

function renderModal(onClose = vi.fn()) {
  const result = render(
    <SettingsView
      settings={structuredClone(DEFAULT_APP_SETTINGS)}
      onUpdateSettings={vi.fn()}
      onClose={onClose}
    />,
  );
  return { ...result, onClose };
}

function visibleFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter(
    (el) => !el.hasAttribute("disabled") && el.closest('[hidden], [aria-hidden="true"]') === null,
  );
}

describe("Settings modal shell", () => {
  afterEach(() => {
    cleanup();
  });

  it("closes from the close button, Escape, and backdrop clicks when no nested modal blocks it", () => {
    const { onClose, unmount } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Close Settings" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();

    const second = renderModal();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(second.onClose).toHaveBeenCalledTimes(1);
    second.unmount();

    const third = renderModal();
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    const backdrop = dialog.parentElement as HTMLElement;
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(third.onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps Settings open while a nested theme modal handles Escape, then closes on the next Escape", () => {
    const { onClose } = renderModal();
    const settingsDialog = screen.getByRole("dialog", { name: "Settings" });
    fireEvent.click(within(settingsDialog).getByRole("button", { name: "Appearance" }));
    const appDisclosure = screen.getByRole("button", { name: "App Appearance" });
    if (appDisclosure.getAttribute("aria-expanded") !== "true") {
      fireEvent.click(appDisclosure);
    }
    fireEvent.click(screen.getByRole("button", { name: "Edit App Theme" }));
    expect(screen.getByRole("dialog", { name: "Edit Theme" })).toBeVisible();
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeVisible();

    // Outer backdrop clicks are blocked while a nested modal is open.
    const outerBackdrop = settingsDialog.parentElement as HTMLElement;
    expect(settingsDialog.contains(screen.getByRole("dialog", { name: "Edit Theme" }))).toBe(true);
    fireEvent.mouseDown(outerBackdrop);
    fireEvent.click(outerBackdrop);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Edit Theme" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("filters left navigation across all sections including MCP Server and selects the matching section", () => {
    renderModal();
    const search = screen.getByLabelText("Search settings");
    const nav = screen.getByRole("navigation", { name: "Settings sections" });
    for (const button of within(nav).getAllByRole("button")) {
      expect(button).toHaveClass("justify-start");
    }

    fireEvent.change(search, { target: { value: "Claude Code" } });
    expect(
      within(nav)
        .getAllByRole("button")
        .map((button) => button.textContent?.trim()),
    ).toEqual(["MCP Server"]);
    expect(within(nav).getByRole("button", { name: "MCP Server" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByTestId("mcp-server-section")).toBeVisible();
    expect(screen.queryByTestId("general-section")).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "Highlight Colors" } });
    expect(within(nav).getByRole("button", { name: "Appearance" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByTestId("appearance-section")).toBeVisible();
    expect(
      within(screen.getByTestId("appearance-section")).getByRole("button", {
        name: /^Highlight Colors/i,
      }),
    ).toHaveAttribute("aria-expanded", "true");

    fireEvent.change(search, { target: { value: "background playback" } });
    expect(within(nav).getByRole("button", { name: "Read-Aloud (TTS)" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const readAloudSection = screen.getByTestId("read-aloud-section");
    expect(readAloudSection).toBeVisible();
    expect(
      within(readAloudSection).getByRole("button", { name: "Tune your model" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(within(readAloudSection).getByRole("slider", { name: "Speed" })).toBeVisible();

    fireEvent.change(search, { target: { value: "nonexistent-setting-xyz" } });
    expect(within(nav).queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText(/No settings match/i)).toBeVisible();

    fireEvent.change(search, { target: { value: "" } });
    expect(within(nav).getAllByRole("button")).toHaveLength(6);
    expect(screen.getByTestId("read-aloud-section")).toBeVisible();
  });

  it("routes Pronunciation Lexicon search terms to Read-Aloud settings and expands the Pronunciation Lexicon card", () => {
    renderModal();
    const search = screen.getByLabelText("Search settings");
    const nav = screen.getByRole("navigation", { name: "Settings sections" });
    for (const term of [
      "Pronunciation Lexicon",
      "Change how the TTS reader pronounces words",
      "Add pronunciation",
    ]) {
      fireEvent.change(search, { target: { value: term } });
      expect(within(nav).getByRole("button", { name: "Read-Aloud (TTS)" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      const card = screen.getByTestId("pronunciation-lexicon-card");
      expect(card).toHaveClass("rounded-shell");
      expect(within(card).getByRole("button", { name: /Pronunciation Lexicon/ })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
    }
  });

  it("traps Tab focus inside the Settings dialog", () => {
    renderModal();
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    const focusable = visibleFocusableElements(dialog);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    expect(first).toBeDefined();
    expect(last).toBeDefined();
    last?.focus();
    act(() => {
      fireEvent.keyDown(document, { key: "Tab" });
    });
    expect(first).toHaveFocus();
    act(() => {
      fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    });
    expect(last).toHaveFocus();
  });

  it("keeps Tab focus trapped when collapsed subsections contain hidden controls", () => {
    for (const sectionName of ["Storage", "Read-Aloud (TTS)"]) {
      const { unmount } = renderModal();
      const settingsDialog = screen.getByRole("dialog", { name: "Settings" });
      fireEvent.click(within(settingsDialog).getByRole("button", { name: sectionName }));
      const dialog = screen.getByRole("dialog", { name: "Settings" });
      const focusable = visibleFocusableElements(dialog);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      expect(first).toBeDefined();
      expect(last).toBeDefined();
      expect(last?.closest("[hidden]")).toBeNull();
      expect(first?.closest("[hidden]")).toBeNull();

      last?.focus();
      act(() => {
        fireEvent.keyDown(document, { key: "Tab" });
      });
      expect(first).toHaveFocus();
      act(() => {
        fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
      });
      expect(last).toHaveFocus();
      unmount();
    }
  });
});
