// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DEFAULT_APP_SETTINGS } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/renderer/src/views/SettingsView.js";

describe("SettingsView Read-Aloud focus request", () => {
  afterEach(() => {
    cleanup();
  });

  it("opens the modal on Read-Aloud, clears search, expands Provider & Voice, and focuses the Read-Aloud nav item", () => {
    const { rerender } = render(
      <SettingsView
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
        focusRequest={null}
      />,
    );

    expect(screen.getByRole("dialog", { name: "Settings" })).toBeVisible();
    expect(screen.getByTestId("general-section")).toBeVisible();

    const searchInput = screen.getByLabelText("Search settings");
    fireEvent.change(searchInput, { target: { value: "Dock" } });
    expect(screen.getByTestId("general-section")).toBeVisible();

    rerender(
      <SettingsView
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
        focusRequest={{ section: "read-aloud", token: 1 }}
      />,
    );

    expect(searchInput).toHaveValue("");
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    const readAloudNav = within(dialog).getByRole("button", { name: "Read-Aloud (TTS)" });
    expect(readAloudNav).toHaveAttribute("aria-current", "page");
    expect(readAloudNav).toHaveFocus();
    const readAloudSection = screen.getByTestId("read-aloud-section");
    expect(readAloudSection).toBeVisible();
    expect(
      within(readAloudSection).getByRole("button", { name: "Provider & Voice" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(within(readAloudSection).getByLabelText("Speech Engine")).toBeVisible();
    expect(
      within(readAloudSection).queryByRole("button", { name: "Sleep timer" }),
    ).not.toBeInTheDocument();
    expect(within(readAloudSection).queryByTestId("sleep-timer-panel")).not.toBeInTheDocument();
    expect(screen.queryByTestId("general-section")).not.toBeInTheDocument();
  });

  it("clears a search that hides the deep-linked section and switches back to Read-Aloud", () => {
    const { rerender } = render(
      <SettingsView
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
        focusRequest={null}
      />,
    );

    const searchInput = screen.getByLabelText("Search settings");
    fireEvent.change(searchInput, { target: { value: "Dictation" } });
    expect(screen.getByTestId("dictation-section")).toBeVisible();
    expect(screen.queryByTestId("read-aloud-section")).not.toBeInTheDocument();

    rerender(
      <SettingsView
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
        focusRequest={{ section: "read-aloud", token: 1 }}
      />,
    );

    expect(searchInput).toHaveValue("");
    expect(screen.getByTestId("read-aloud-section")).toBeVisible();
    expect(
      within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", {
        name: "Read-Aloud (TTS)",
      }),
    ).toHaveFocus();
  });
});
