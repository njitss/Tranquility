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
    expect(screen.queryByTestId("general-section")).not.toBeInTheDocument();
  });

  it("expands the Sleep timer subsection and keeps Provider & Voice collapsed when deep-linked to the Sleep timer focus", () => {
    render(
      <SettingsView
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
        focusRequest={{ section: "read-aloud", focus: "sleep-timer", token: 1 }}
      />,
    );

    const readAloudSection = screen.getByTestId("read-aloud-section");
    expect(within(readAloudSection).getByRole("button", { name: "Sleep timer" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(readAloudSection).getByTestId("sleep-timer-panel")).toBeVisible();
    expect(
      within(readAloudSection).getByRole("button", { name: "Provider & Voice" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(within(readAloudSection).getByTestId("provider-voice-panel")).not.toBeVisible();
  });

  it("collapses expanded Provider & Voice and Tune when a reused Settings window deep-links to Sleep timer", () => {
    const { rerender } = render(
      <SettingsView
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
        focusRequest={{ section: "read-aloud", token: 1 }}
      />,
    );
    const readAloudSection = screen.getByTestId("read-aloud-section");
    expect(
      within(readAloudSection).getByRole("button", { name: "Provider & Voice" }),
    ).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(within(readAloudSection).getByRole("button", { name: "Tune your model" }));
    expect(
      within(readAloudSection).getByRole("button", { name: "Tune your model" }),
    ).toHaveAttribute("aria-expanded", "true");

    rerender(
      <SettingsView
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
        focusRequest={{ section: "read-aloud", focus: "sleep-timer", token: 2 }}
      />,
    );

    expect(
      within(readAloudSection).getByRole("button", { name: "Provider & Voice" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(within(readAloudSection).getByTestId("provider-voice-panel")).not.toBeVisible();
    expect(
      within(readAloudSection).getByRole("button", { name: "Tune your model" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(within(readAloudSection).getByTestId("tune-model-panel")).not.toBeVisible();
    expect(within(readAloudSection).getByRole("button", { name: "Sleep timer" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(readAloudSection).getByTestId("sleep-timer-panel")).toBeVisible();

    rerender(
      <SettingsView
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
        focusRequest={{ section: "read-aloud", token: 3 }}
      />,
    );
    expect(within(readAloudSection).getByRole("button", { name: "Sleep timer" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(within(readAloudSection).getByTestId("sleep-timer-panel")).not.toBeVisible();
    expect(
      within(readAloudSection).getByRole("button", { name: "Provider & Voice" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(within(readAloudSection).getByTestId("provider-voice-panel")).toBeVisible();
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
