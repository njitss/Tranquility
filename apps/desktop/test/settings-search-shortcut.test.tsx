// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/renderer/src/views/SettingsView.js";

function renderModal() {
  return render(
    <SettingsView
      settings={structuredClone(DEFAULT_APP_SETTINGS)}
      onUpdateSettings={vi.fn()}
      onClose={vi.fn()}
    />,
  );
}

function dispatchSlash(target: EventTarget = document, init: KeyboardEventInit = {}) {
  const event = createEvent.keyDown(target, {
    key: "/",
    bubbles: true,
    cancelable: true,
    ...init,
  });
  fireEvent(target, event);
  return event;
}

describe("Settings search slash shortcut", () => {
  afterEach(() => {
    cleanup();
  });

  it("focuses the search input and prevents slash insertion when focus is on navigation or content", () => {
    renderModal();
    const searchInput = screen.getByLabelText("Search settings");
    const navButton = within(
      screen.getByRole("navigation", { name: "Settings sections" }),
    ).getByRole("button", { name: "Appearance" });

    fireEvent.click(navButton);
    const contentButton = within(screen.getByTestId("appearance-section")).getByRole("button", {
      name: "App Appearance",
    });

    navButton.focus();
    expect(navButton).toHaveFocus();
    const fromNavEvent = dispatchSlash(document);
    expect(fromNavEvent.defaultPrevented).toBe(true);
    expect(searchInput).toHaveFocus();

    contentButton.focus();
    expect(contentButton).toHaveFocus();
    const fromContentEvent = dispatchSlash(document);
    expect(fromContentEvent.defaultPrevented).toBe(true);
    expect(searchInput).toHaveFocus();
  });

  it("does not hijack slash while another editable control is focused", () => {
    renderModal();
    const searchInput = screen.getByLabelText("Search settings");

    const editableControls: HTMLElement[] = [
      document.createElement("input"),
      document.createElement("textarea"),
      document.createElement("select"),
      document.createElement("div"),
    ];
    const contentEditable = editableControls[3] as HTMLElement;
    contentEditable.setAttribute("contenteditable", "true");
    contentEditable.setAttribute("tabindex", "0");

    for (const control of editableControls) {
      document.body.append(control);
      try {
        control.focus();
        expect(control).toHaveFocus();
        const event = dispatchSlash(control);
        expect(event.defaultPrevented).toBe(false);
        expect(control).toHaveFocus();
        expect(searchInput).not.toHaveFocus();
      } finally {
        control.remove();
      }
    }
  });

  it("does not hijack slash with modifiers held or during IME composition", () => {
    renderModal();
    const searchInput = screen.getByLabelText("Search settings");
    const navButton = within(
      screen.getByRole("navigation", { name: "Settings sections" }),
    ).getByRole("button", { name: "Appearance" });

    const blockedEvents: KeyboardEventInit[] = [
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
      { isComposing: true },
      { keyCode: 229 },
    ];

    for (const init of blockedEvents) {
      navButton.focus();
      const event = dispatchSlash(document, init);
      expect(event.defaultPrevented).toBe(false);
      expect(navButton).toHaveFocus();
      expect(searchInput).not.toHaveFocus();
    }
  });

  it("does not hijack slash while a nested dialog is open", () => {
    renderModal();
    const searchInput = screen.getByLabelText("Search settings");
    const settingsDialog = screen.getByRole("dialog", { name: "Settings" });
    fireEvent.click(within(settingsDialog).getByRole("button", { name: "Appearance" }));
    const appDisclosure = screen.getByRole("button", { name: "App Appearance" });
    if (appDisclosure.getAttribute("aria-expanded") !== "true") {
      fireEvent.click(appDisclosure);
    }
    fireEvent.click(screen.getByRole("button", { name: "Edit App Theme" }));
    const editDialog = screen.getByRole("dialog", { name: "Edit Theme" });
    const closeButton = within(editDialog).getByRole("button", { name: "Close Edit Theme" });
    closeButton.focus();
    expect(closeButton).toHaveFocus();

    const event = dispatchSlash(closeButton);
    expect(event.defaultPrevented).toBe(false);
    expect(closeButton).toHaveFocus();
    expect(searchInput).not.toHaveFocus();
  });

  it("lets slash be typed normally inside the search input", () => {
    renderModal();
    const searchInput = screen.getByLabelText("Search settings");
    searchInput.focus();
    expect(searchInput).toHaveFocus();

    const event = dispatchSlash(searchInput);
    expect(event.defaultPrevented).toBe(false);
    fireEvent.change(searchInput, { target: { value: "/" } });
    expect(searchInput).toHaveValue("/");
    expect(searchInput).toHaveFocus();
  });

  it("renders a decorative slash keycap hint that hides while focused or searching", () => {
    renderModal();
    const searchInput = screen.getByLabelText("Search settings");
    expect(searchInput).toHaveAttribute("aria-keyshortcuts", "/");

    const navButton = within(
      screen.getByRole("navigation", { name: "Settings sections" }),
    ).getByRole("button", { name: "Appearance" });
    act(() => {
      navButton.focus();
    });

    const keycap = screen.getByTestId("settings-search-keycap");
    expect(keycap).toHaveTextContent("/");
    expect(keycap).toHaveAttribute("aria-hidden", "true");

    act(() => {
      searchInput.focus();
    });
    expect(screen.queryByTestId("settings-search-keycap")).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: "theme" } });
    act(() => {
      navButton.focus();
    });
    expect(screen.queryByTestId("settings-search-keycap")).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: "" } });
    expect(screen.getByTestId("settings-search-keycap")).toBeInTheDocument();
  });
});
