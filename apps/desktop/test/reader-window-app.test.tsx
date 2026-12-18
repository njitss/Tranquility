// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  type AppSettings,
  DEFAULT_APP_SETTINGS,
  type LibraryChangeEvent,
  type LibraryRpcRequest,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReaderWindowApp } from "../src/renderer/src/ReaderWindowApp.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("ReaderWindowApp and ReadingRoomView cross-window sync", () => {
  afterEach(() => {
    cleanup();
    delete document.documentElement.dataset.theme;
  });

  it("hydrates theme from bridge, uses IPC libraryCall adapter, and syncs formatting and annotations live", async () => {
    const backendRepo = createTestLibraryRepository();
    const original = window.tranquility;
    let settingsListener: ((next: AppSettings) => void) | null = null;
    let libraryListener: ((event: LibraryChangeEvent) => void) | null = null;

    const libraryCall = vi.fn(async (req: LibraryRpcRequest) => {
      switch (req.method) {
        case "getBook":
          return backendRepo.getBook(req.bookId);
        case "listAnnotations":
          return backendRepo.listAnnotations(req.bookId);
        case "getReaderFormatting":
          return backendRepo.getReaderFormatting();
        default:
          return null;
      }
    });

    const darkSettings = structuredClone(DEFAULT_APP_SETTINGS);
    darkSettings.general.theme = "dark";

    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: {
        getSettings: vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
        onSettingsChanged: vi.fn((listener: (next: AppSettings) => void) => {
          settingsListener = listener;
          return () => {};
        }),
        libraryCall,
        onLibraryChanged: vi.fn((listener: (event: LibraryChangeEvent) => void) => {
          libraryListener = listener;
          return () => {};
        }),
      },
    });

    try {
      render(<ReaderWindowApp bookId="book-sample-1" />);

      const region = await screen.findByRole("region", { name: /Reading Room/i });
      expect(
        await within(region).findByText(/A quiet desk by a north window/i),
      ).toBeInTheDocument();
      const mainEl = region.closest("main");
      expect(mainEl).toHaveClass("h-screen", "w-screen", "overflow-hidden");
      expect(mainEl).not.toHaveClass("px-gutter-lg", "py-gutter-lg");
      expect(document.documentElement.dataset.theme).toBe("system");
      expect(region).toHaveAttribute("data-reader-surface", "paper");

      // Theme sync via onSettingsChanged
      act(() => {
        settingsListener?.(darkSettings);
      });
      expect(document.documentElement.dataset.theme).toBe("dark");

      // Formatting sync from another Reading Room window
      await backendRepo.updateReaderFormatting({ surfaceTheme: "obsidian" });
      await act(async () => {
        libraryListener?.({ kind: "formatting" });
      });
      await vi.waitFor(() => {
        expect(region).toHaveAttribute("data-reader-surface", "obsidian");
        expect(region).toHaveAttribute("data-theme", "dark");
      });

      // Cross-window Zen Mode broadcasts clear hover/popover chrome and restore hidden header
      const headerZone = screen.getByTestId("reader-header-zone");
      fireEvent.mouseEnter(headerZone);
      expect(region.querySelector("#reader-header")).toHaveAttribute("data-visible", "true");
      await backendRepo.updateReaderFormatting({ zenMode: true });
      await act(async () => {
        libraryListener?.({ kind: "formatting" });
      });
      await vi.waitFor(() => {
        expect(region).toHaveAttribute("data-zen-mode", "true");
        expect(region.querySelector("#reader-header")).not.toBeInTheDocument();
      });
      await backendRepo.updateReaderFormatting({ zenMode: false });
      await act(async () => {
        libraryListener?.({ kind: "formatting" });
      });
      await vi.waitFor(() => {
        expect(region).not.toHaveAttribute("data-zen-mode");
        expect(region.querySelector("#reader-header")).toHaveAttribute("data-visible", "false");
      });

      // Annotations sync for matching bookId, ignoring other books
      const callsBeforeOther = libraryCall.mock.calls.length;
      await act(async () => {
        libraryListener?.({ kind: "annotations", bookId: "book-sample-2" });
      });
      expect(libraryCall.mock.calls.length).toBe(callsBeforeOther);

      // Add a highlight on page 12 and broadcast annotations change
      await backendRepo.createHighlight({
        bookId: "book-sample-1",
        color: "cerulean",
        anchor: {
          cfi: "epubcfi(/6/4!/4/2,/1:0,/1:12)",
          chapterId: "sample-1-ch-02",
          pageNumber: 12,
          textOffset: 0,
          quote: "A quiet desk",
        },
      });
      await act(async () => {
        libraryListener?.({ kind: "annotations", bookId: "book-sample-1" });
      });

      await vi.waitFor(() => {
        expect(region.querySelector('[data-highlight-color="cerulean"]')).toBeInTheDocument();
      });
    } finally {
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: original,
      });
    }
  });

  it("syncs document root theme to live OS preference when Match macOS is enabled", async () => {
    const backendRepo = createTestLibraryRepository();
    await backendRepo.updateReaderFormatting({ matchSystemTheme: true });
    const originalTranquility = window.tranquility;
    const originalMatchMedia = window.matchMedia;
    let prefersDark = true;
    const changeListeners = new Set<(event: MediaQueryListEvent) => void>();

    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: prefersDark,
        media: query,
        onchange: null,
        addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        addListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.add(listener);
        },
        removeListener: (listener: (event: MediaQueryListEvent) => void) => {
          changeListeners.delete(listener);
        },
        dispatchEvent: () => true,
      })),
    });

    const lightSettings = structuredClone(DEFAULT_APP_SETTINGS);
    lightSettings.general.theme = "light";
    const libraryCall = vi.fn(async (req: LibraryRpcRequest) => {
      switch (req.method) {
        case "getBook":
          return backendRepo.getBook(req.bookId);
        case "listAnnotations":
          return backendRepo.listAnnotations(req.bookId);
        case "getReaderFormatting":
          return backendRepo.getReaderFormatting();
        default:
          return null;
      }
    });

    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: {
        getSettings: vi.fn().mockResolvedValue(lightSettings),
        onSettingsChanged: vi.fn(() => () => {}),
        libraryCall,
        onLibraryChanged: vi.fn(() => () => {}),
      },
    });

    try {
      const { unmount } = render(<ReaderWindowApp bookId="book-sample-1" />);
      const region = await screen.findByRole("region", { name: /Reading Room/i });
      await within(region).findByText(/A quiet desk by a north window/i);

      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(region).toHaveAttribute("data-theme", "dark");

      act(() => {
        prefersDark = false;
        for (const listener of changeListeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(region).toHaveAttribute("data-theme", "light");

      unmount();
      expect(changeListeners.size).toBe(0);
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: originalTranquility,
      });
    }
  });
});
