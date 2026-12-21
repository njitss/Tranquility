// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  DEFAULT_APP_SETTINGS,
  createDefaultHighlightPaletteEntries,
  resolveHighlightPaletteEntry,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("ReadingRoom Highlight palette recolor refresh", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    delete document.documentElement.dataset.theme;
    document.documentElement.removeAttribute("style");
  });

  it("refreshes open synthetic highlight surfaces on palette events and resolves unavailable colors to fallback", async () => {
    const repository = createTestLibraryRepository();
    const original = window.tranquility;
    let libraryListener: ((event: { kind: string; bookId?: string }) => void) | null = null;
    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: {
        getSettings: vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
        onSettingsChanged: vi.fn().mockReturnValue(() => {}),
        onLibraryChanged: vi.fn((listener: (event: { kind: string; bookId?: string }) => void) => {
          libraryListener = listener;
          return () => {};
        }),
      },
    });

    try {
      render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);
      const region = await screen.findByRole("region", { name: /Reading Room/i });
      const mark = await waitFor(() => {
        const node = region.querySelector('[data-highlight-id="hl-sample-2"]');
        if (!node) {
          throw new Error("highlight not rendered");
        }
        return node as HTMLElement;
      });
      const defaults = createDefaultHighlightPaletteEntries();
      expect(mark).toHaveStyle({
        backgroundColor: resolveHighlightPaletteEntry(defaults, "cerulean").highlightBg,
        borderColor: resolveHighlightPaletteEntry(defaults, "cerulean").highlightBorder,
      });
      expect(mark).toHaveClass("border-b-2", "border-solid");

      await repository.updateHighlightPaletteEntry("cerulean", { color: "#3a7d44" });
      await act(async () => {
        libraryListener?.({ kind: "palette" });
      });

      await waitFor(() => {
        expect(mark).toHaveStyle({
          backgroundColor: "rgba(58, 125, 68, 0.25)",
          borderColor: "rgba(58, 125, 68, 0.65)",
        });
      });

      // An unavailable color reference resolves to the neutral shared fallback.
      const fallback = resolveHighlightPaletteEntry(defaults, "missing-id");
      expect(fallback.isFallback).toBe(true);
      expect(fallback.label).toBe("Unavailable color");
    } finally {
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: original,
      });
    }
  });
});
