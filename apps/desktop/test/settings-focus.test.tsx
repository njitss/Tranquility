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
    expect(anchor).toHaveFocus();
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
    expect(anchor).toHaveFocus();
  });
});
