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
    document.documentElement.removeAttribute("style");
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

  it("wires pending Reading Room Try Again to bridge syncNow and opens the reader when the EPUB arrives", async () => {
    const backendRepo = createTestLibraryRepository();
    const seedBooks = await backendRepo.listBooks();
    const seedBook = seedBooks[0];
    if (!seedBook) {
      throw new Error("Expected seed book");
    }
    const pendingBook = {
      ...seedBook,
      id: "book-pending-window",
      title: "The Rings of Saturn",
      epubSha256: "f".repeat(64),
      pendingBlobs: ["epub" as const],
    };
    const origGetBook = backendRepo.getBook.bind(backendRepo);
    let currentBook = pendingBook;
    backendRepo.getBook = async (id: string) =>
      id === pendingBook.id ? currentBook : origGetBook(id);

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
    const syncNow = vi.fn(async () => {
      currentBook = { ...pendingBook, pendingBlobs: [] };
    });
    const original = window.tranquility;

    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: {
        getSettings: vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
        onSettingsChanged: vi.fn(() => () => {}),
        libraryCall,
        onLibraryChanged: vi.fn(() => () => {}),
        syncNow,
      },
    });

    try {
      render(<ReaderWindowApp bookId={pendingBook.id} />);
      expect(await screen.findByRole("status", { name: "Book downloading" })).toBeInTheDocument();
      expect(screen.queryByTestId("foliate-host")).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Try Again" }));

      await expect(screen.findByTestId("foliate-host")).resolves.toBeInTheDocument();
      expect(syncNow).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("status", { name: "Book downloading" })).not.toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: original,
      });
    }
  });

  it("applies custom App Theme root overrides and Reader Theme section precedence live", async () => {
    const backendRepo = createTestLibraryRepository();
    const originalTranquility = window.tranquility;
    let settingsListener: ((next: AppSettings) => void) | null = null;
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

    const customSettings = structuredClone(DEFAULT_APP_SETTINGS);
    customSettings.appearance.appTheme = {
      activeCustomThemeId: "app-theme",
      customThemes: [
        {
          id: "app-theme",
          name: "Cozy Evening",
          baseMode: "standard",
          colors: {
            accent: "#123456",
            background: "#f0f0f0",
            cardSurface: "#fafafa",
            primaryText: "#111111",
            mutedText: "#555555",
            selection: "#dddddd",
          },
        },
      ],
    };
    customSettings.appearance.readerTheme = {
      activeCustomThemeId: "reader-theme",
      customThemes: [
        {
          id: "reader-theme",
          name: "Fog",
          baseMode: "standard",
          colors: {
            pageBackground: "#f6efe0",
            pageText: "#2a2620",
            mutedText: "#827a6e",
            selection: "#e2d9c5",
          },
        },
      ],
    };
    const updatedReaderSettings = structuredClone(customSettings);
    const updatedReaderTheme = updatedReaderSettings.appearance.readerTheme.customThemes[0];
    if (!updatedReaderTheme) {
      throw new Error("Expected custom reader theme");
    }
    updatedReaderTheme.colors.pageBackground = "#e8dfcf";
    updatedReaderTheme.colors.selection = "#d0c5ad";

    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: {
        getSettings: vi.fn().mockResolvedValue(customSettings),
        onSettingsChanged: vi.fn((listener: (next: AppSettings) => void) => {
          settingsListener = listener;
          return () => {};
        }),
        libraryCall,
        onLibraryChanged: vi.fn(() => () => {}),
      },
    });

    try {
      const { unmount } = render(<ReaderWindowApp bookId="book-sample-1" />);
      const region = await screen.findByRole("region", { name: /Reading Room/i });
      await within(region).findByText(/A quiet desk by a north window/i);

      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
      });
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("#f0f0f0");
      expect(document.documentElement.style.getPropertyValue("--tq-surface-card")).toBe("#fafafa");
      expect(region).toHaveAttribute("data-reader-surface", "custom");
      expect(region).toHaveAttribute("data-theme", "light");
      expect(region.style.getPropertyValue("--tq-primary")).toBe("#123456");
      // Reader page roles win over App background/text roles inside the Reading Room.
      expect(region.style.getPropertyValue("--tq-background")).toBe("#f6efe0");
      expect(region.style.getPropertyValue("--tq-surface")).toBe("#f6efe0");
      expect(region.style.getPropertyValue("--tq-on-surface")).toBe("#2a2620");
      expect(region.style.getPropertyValue("--tq-on-surface-variant")).toBe("#827a6e");
      expect(region.style.getPropertyValue("--tq-selection")).toBe("#e2d9c5");
      // App Theme's other role (Card surface family) still applies on the section.
      expect(region.style.getPropertyValue("--tq-surface-card")).toBe("#fafafa");

      await act(async () => {
        settingsListener?.(updatedReaderSettings);
      });
      expect(region.style.getPropertyValue("--tq-background")).toBe("#e8dfcf");
      expect(region.style.getPropertyValue("--tq-selection")).toBe("#d0c5ad");

      unmount();
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("");
      expect(region.style.getPropertyValue("--tq-background")).toBe("");
      expect(region.style.getPropertyValue("--tq-selection")).toBe("");
    } finally {
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: originalTranquility,
      });
    }
  });

  it("switches custom App and Reader Theme light/dark pairs live across document root and Reading Room when OS appearance changes", async () => {
    const backendRepo = createTestLibraryRepository();
    const originalTranquility = window.tranquility;
    const originalMatchMedia = window.matchMedia;
    let prefersDark = false;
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

    const pairSettings = structuredClone(DEFAULT_APP_SETTINGS);
    pairSettings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "app-day",
      darkCustomThemeId: "app-night",
      customThemes: [
        {
          id: "app-day",
          name: "Day",
          baseMode: "light",
          colors: { accent: "#123456", background: "#f0f0f0" },
        },
        {
          id: "app-night",
          name: "Night",
          baseMode: "dark",
          colors: { accent: "#abcdef", background: "#181918" },
        },
      ],
    };
    pairSettings.appearance.readerTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "reader-day",
      darkCustomThemeId: "reader-night",
      customThemes: [
        {
          id: "reader-day",
          name: "Paper Day",
          baseMode: "light",
          colors: { pageBackground: "#fefefc", pageText: "#1d1d1f" },
        },
        {
          id: "reader-night",
          name: "Ink Night",
          baseMode: "dark",
          colors: { pageBackground: "#101112", pageText: "#eeeeee" },
        },
      ],
    };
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
        getSettings: vi.fn().mockResolvedValue(pairSettings),
        onSettingsChanged: vi.fn(() => () => {}),
        libraryCall,
        onLibraryChanged: vi.fn(() => () => {}),
      },
    });

    try {
      const { unmount } = render(<ReaderWindowApp bookId="book-sample-1" />);
      const region = await screen.findByRole("region", { name: /Reading Room/i });
      await within(region).findByText(/A quiet desk by a north window/i);

      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#123456");
        expect(region).toHaveAttribute("data-reader-surface", "custom");
        expect(region).toHaveAttribute("data-theme", "light");
      });
      expect(region.style.getPropertyValue("--tq-background")).toBe("#fefefc");
      expect(region.style.getPropertyValue("--tq-on-surface")).toBe("#1d1d1f");

      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("#abcdef");
      expect(region).toHaveAttribute("data-theme", "dark");
      expect(region.style.getPropertyValue("--tq-background")).toBe("#101112");
      expect(region.style.getPropertyValue("--tq-on-surface")).toBe("#eeeeee");

      act(() => {
        prefersDark = false;
        for (const listener of changeListeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(region).toHaveAttribute("data-theme", "light");
      expect(region.style.getPropertyValue("--tq-background")).toBe("#fefefc");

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

  it("switches default App and Reader Theme pair slots live when OS appearance changes", async () => {
    const backendRepo = createTestLibraryRepository();
    const originalTranquility = window.tranquility;
    const originalMatchMedia = window.matchMedia;
    let prefersDark = false;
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

    const pairSettings = structuredClone(DEFAULT_APP_SETTINGS);
    pairSettings.appearance.appTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: "default",
      customThemes: [
        {
          id: "app-day",
          name: "Day",
          baseMode: "light",
          colors: { accent: "#123456", background: "#f0f0f0" },
        },
        {
          id: "app-night",
          name: "Night",
          baseMode: "dark",
          colors: { accent: "#abcdef", background: "#181918" },
        },
      ],
    };
    pairSettings.appearance.readerTheme = {
      activeCustomThemeId: null,
      selectionMode: "pair",
      lightCustomThemeId: "default",
      darkCustomThemeId: "default",
      customThemes: [
        {
          id: "reader-day",
          name: "Paper Day",
          baseMode: "light",
          colors: { pageBackground: "#123456", pageText: "#654321" },
        },
        {
          id: "reader-night",
          name: "Ink Night",
          baseMode: "dark",
          colors: { pageBackground: "#101112", pageText: "#eeeeee" },
        },
      ],
    };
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
        getSettings: vi.fn().mockResolvedValue(pairSettings),
        onSettingsChanged: vi.fn(() => () => {}),
        libraryCall,
        onLibraryChanged: vi.fn(() => () => {}),
      },
    });

    try {
      const { unmount } = render(<ReaderWindowApp bookId="book-sample-1" />);
      const region = await screen.findByRole("region", { name: /Reading Room/i });
      await within(region).findByText(/A quiet desk by a north window/i);

      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(region).toHaveAttribute("data-reader-surface", "paper");
        expect(region).toHaveAttribute("data-theme", "light");
      });
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
      expect(document.documentElement.style.getPropertyValue("--tq-background")).toBe("");
      expect(region.style.getPropertyValue("--tq-background")).toBe("#FEFEFC");

      act(() => {
        prefersDark = true;
        for (const listener of changeListeners) {
          listener({ matches: true } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.style.getPropertyValue("--tq-primary")).toBe("");
      expect(region).toHaveAttribute("data-reader-surface", "obsidian");
      expect(region).toHaveAttribute("data-theme", "dark");
      expect(region.style.getPropertyValue("--tq-background")).toBe("#181918");

      act(() => {
        prefersDark = false;
        for (const listener of changeListeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
      });
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(region).toHaveAttribute("data-reader-surface", "paper");
      expect(region).toHaveAttribute("data-theme", "light");
      expect(region.style.getPropertyValue("--tq-background")).toBe("#FEFEFC");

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

  it("keeps document root owned by App Theme while Match macOS resolves only the Reading Room section", async () => {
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

      expect(document.documentElement.dataset.theme).toBe("light");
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
