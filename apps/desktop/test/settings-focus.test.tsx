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

  it("opens a collapsed Read-Aloud section, clears search, and focuses the Read-Aloud anchor", () => {
    const { rerender } = render(
      <SettingsView
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
        focusRequest={null}
      />,
    );

    const anchor = screen.getByTestId("read-aloud-settings-anchor");
    expect(anchor.tagName).toBe("DIV");
    expect(anchor).not.toHaveAttribute("aria-label");
    expect(screen.getAllByRole("region", { name: "Read-Aloud" })).toHaveLength(1);
    const readAloudTrigger = within(anchor).getByRole("button", { name: /^Read-Aloud$/i });
    expect(readAloudTrigger).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(readAloudTrigger);
    expect(readAloudTrigger).toHaveAttribute("aria-expanded", "false");

    rerender(
      <SettingsView
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
        focusRequest={{ section: "read-aloud", token: 1 }}
      />,
    );

    expect(readAloudTrigger).toHaveAttribute("aria-expanded", "true");
    expect(readAloudTrigger).toHaveFocus();
    expect(within(anchor).getByTestId("read-aloud-section")).toBeVisible();

    const searchInput = screen.getByPlaceholderText("Search settings…");
    fireEvent.change(searchInput, { target: { value: "Read-Aloud" } });
    rerender(
      <SettingsView
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
        focusRequest={{ section: "read-aloud", token: 2 }}
      />,
    );
    expect(searchInput).toHaveValue("");
    expect(readAloudTrigger).toHaveFocus();
  });

  it("focuses Read-Aloud after clearing a search that currently hides the section", () => {
    const { rerender } = render(
      <SettingsView
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
        focusRequest={null}
      />,
    );

    const searchInput = screen.getByPlaceholderText("Search settings…");
    fireEvent.change(searchInput, { target: { value: "General" } });
    expect(screen.queryByTestId("read-aloud-settings-anchor")).not.toBeInTheDocument();

    rerender(
      <SettingsView
        settings={structuredClone(DEFAULT_APP_SETTINGS)}
        onUpdateSettings={vi.fn()}
        focusRequest={{ section: "read-aloud", token: 1 }}
      />,
    );

    expect(searchInput).toHaveValue("");
    const anchor = screen.getByTestId("read-aloud-settings-anchor");
    expect(screen.getAllByRole("region", { name: "Read-Aloud" })).toHaveLength(1);
    expect(within(anchor).getByRole("button", { name: /^Read-Aloud$/i })).toHaveFocus();
    expect(within(anchor).getByTestId("read-aloud-section")).toBeVisible();
  });
});
