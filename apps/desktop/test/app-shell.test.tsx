// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  type AppRoute,
  type AppSettings,
  type Collection,
  DEFAULT_APP_SETTINGS,
  type DesktopAppState,
  InMemoryLibraryRepository,
  type LibraryChangeEvent,
  type LibraryRepository,
  type LibraryRpcRequest,
  type TTSAudioStreamFrame,
  type TTSStreamAck,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/renderer/src/AppShell.js";

function installBridgeMock(overrides?: {
  getSettings?: () => Promise<AppSettings>;
  updateSettings?: (patch: unknown) => Promise<AppSettings>;
  getState?: () => Promise<DesktopAppState>;
  onStateChanged?: (listener: (state: DesktopAppState) => void) => () => void;
  speak?: (request: unknown) => Promise<unknown>;
  controlSpeech?: (request: unknown) => Promise<unknown>;
  onSettingsChanged?: (listener: (next: AppSettings) => void) => () => void;
  onNavigate?: (listener: (route: AppRoute) => void) => () => void;
  openBookWindow?: (bookId: string) => Promise<void>;
  libraryCall?: (request: LibraryRpcRequest) => Promise<unknown>;
  onLibraryChanged?: (listener: (event: LibraryChangeEvent) => void) => () => void;
  onTtsAudioFrame?: (listener: (frame: TTSAudioStreamFrame) => void) => () => void;
  ackTtsSentence?: (ack: TTSStreamAck) => Promise<void>;
}) {
  const original = window.tranquility;
  const mockBridge = {
    getSettings: overrides?.getSettings ?? vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
    updateSettings: overrides?.updateSettings ?? vi.fn().mockResolvedValue(DEFAULT_APP_SETTINGS),
    ...(overrides?.getState ? { getState: overrides.getState } : {}),
    ...(overrides?.onStateChanged ? { onStateChanged: overrides.onStateChanged } : {}),
    ...(overrides?.speak ? { speak: overrides.speak } : {}),
    ...(overrides?.controlSpeech ? { controlSpeech: overrides.controlSpeech } : {}),
    onSettingsChanged: overrides?.onSettingsChanged ?? vi.fn().mockReturnValue(() => {}),
    onNavigate: overrides?.onNavigate ?? vi.fn().mockReturnValue(() => {}),
    openBookWindow: overrides?.openBookWindow ?? vi.fn().mockResolvedValue(undefined),
    ...(overrides?.libraryCall ? { libraryCall: overrides.libraryCall } : {}),
    onLibraryChanged: overrides?.onLibraryChanged ?? vi.fn().mockReturnValue(() => {}),
    ...(overrides?.onTtsAudioFrame ? { onTtsAudioFrame: overrides.onTtsAudioFrame } : {}),
    ...(overrides?.ackTtsSentence ? { ackTtsSentence: overrides.ackTtsSentence } : {}),
  };

  Object.defineProperty(window, "tranquility", {
    configurable: true,
    value: mockBridge,
  });

  return {
    mockBridge,
    restore: () => {
      Object.defineProperty(window, "tranquility", {
        configurable: true,
        value: original,
      });
    },
  };
}

describe("AppShell", () => {
  afterEach(() => {
    cleanup();
    delete document.documentElement.dataset.theme;
  });

  it("renders Library route by default and filters books by Collection and All Books", async () => {
    const repository = new InMemoryLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      const { container } = render(<AppShell repository={repository} />);

      const shellRoot = container.firstElementChild as HTMLElement;
      expect(shellRoot).toHaveClass("h-screen", "overflow-hidden");
      const titlebar = screen.getByTestId("window-titlebar");
      expect(titlebar).toHaveClass("bg-transparent");
      expect(within(titlebar).queryByText("Tranquility")).not.toBeInTheDocument();

      const sidebar = await screen.findByRole("complementary", { name: /library sidebar/i });
      expect(sidebar).toHaveClass("h-full");
      expect(within(sidebar).getByText("Tranquility")).toBeInTheDocument();
      expect(within(sidebar).getByText("Reading Room")).toBeInTheDocument();

      const nav = within(sidebar).getByRole("navigation", { name: /library/i });
      expect(nav).toHaveClass("flex-1", "min-h-0", "overflow-y-auto");
      expect(within(nav).queryByText("Tranquility")).not.toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: /E-Books/i })).toHaveAttribute(
        "aria-expanded",
        "true",
      );

      const main = screen.getByRole("main");
      expect(main).toHaveClass("h-full", "overflow-y-auto");

      const allBooksButton = await within(nav).findByRole("button", { name: /All Books.*7/i });
      expect(allBooksButton).toHaveTextContent("7");

      const fictionButton = await within(nav).findByRole("button", {
        name: /Fiction & Classics/i,
      });
      expect(fictionButton).toHaveTextContent("2");

      expect(await screen.findByText("The Poetics of Space")).toBeInTheDocument();
      expect(screen.getByText("Invisible Cities")).toBeInTheDocument();

      fireEvent.click(fictionButton);

      expect(await screen.findByText("Invisible Cities")).toBeInTheDocument();
      expect(screen.queryByText("The Poetics of Space")).not.toBeInTheDocument();

      fireEvent.click(allBooksButton);

      expect(await screen.findByText("The Poetics of Space")).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("collapses and expands LibrarySidebar while preserving navigation toggle", async () => {
    const repository = new InMemoryLibraryRepository();
    const { restore } = installBridgeMock();

    try {
      render(<AppShell repository={repository} />);
      await screen.findByText("The Poetics of Space");

      const collapseBtn = screen.getByRole("button", { name: /Collapse sidebar/i });
      expect(collapseBtn).toHaveAttribute("aria-expanded", "true");

      fireEvent.click(collapseBtn);

      const expandBtn = screen.getByRole("button", { name: /Expand sidebar/i });
      expect(expandBtn).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("button", { name: /E-Books/i })).not.toBeInTheDocument();

      fireEvent.click(expandBtn);

      expect(screen.getByRole("button", { name: /Collapse sidebar/i })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(screen.getByRole("button", { name: /All Books/i })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("shows empty Collection state and creates a Collection from Add and inline + form", async () => {
    const baseRepo = new InMemoryLibraryRepository();
    const emptyCollections: Collection[] = [];
    const emptyRepo: LibraryRepository = {
      ...baseRepo,
      listBooks: (query) => baseRepo.listBooks(query),
      getBook: (bookId) => baseRepo.getBook(bookId),
      listCollections: vi.fn(async () => [...emptyCollections]),
      createCollection: vi.fn(async ({ name }) => {
        const created: Collection = {
          id: `col-${emptyCollections.length + 1}`,
          name: name.trim(),
          createdAt: "2026-12-10T10:00:00.000Z",
        };
        emptyCollections.push(created);
        return created;
      }),
    };
    const { restore } = installBridgeMock();

    try {
      render(<AppShell repository={emptyRepo} />);
      const nav = await screen.findByRole("navigation", { name: /library/i });

      expect(await within(nav).findByText("No collections yet")).toBeInTheDocument();
      fireEvent.click(within(nav).getByRole("button", { name: /^Add$/i }));

      const input = within(nav).getByLabelText("Collection name");
      fireEvent.change(input, { target: { value: "   " } });
      fireEvent.submit(input.closest("form") as HTMLFormElement);
      expect(emptyRepo.createCollection).not.toHaveBeenCalled();

      fireEvent.change(input, { target: { value: "Architecture" } });
      fireEvent.submit(input.closest("form") as HTMLFormElement);

      const createdBtn = await within(nav).findByRole("button", { name: /Architecture/i });
      expect(createdBtn).toHaveTextContent("0");
      expect(within(nav).queryByText("No collections yet")).not.toBeInTheDocument();
      expect(emptyRepo.createCollection).toHaveBeenCalledWith({ name: "Architecture" });

      fireEvent.click(within(nav).getByRole("button", { name: /New collection/i }));
      const nextInput = within(nav).getByLabelText("Collection name");
      fireEvent.change(nextInput, { target: { value: "Poetry" } });
      fireEvent.submit(nextInput.closest("form") as HTMLFormElement);

      expect(await within(nav).findByRole("button", { name: /Poetry/i })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("cycles Appearance theme via bridge and respects onSettingsChanged ordering", async () => {
    const repository = new InMemoryLibraryRepository();
    const initial = structuredClone(DEFAULT_APP_SETTINGS);
    const light = structuredClone(initial);
    light.general.theme = "light";
    const dark = structuredClone(initial);
    dark.general.theme = "dark";

    let settingsListener: ((next: AppSettings) => void) | null = null;
    const updateSettingsMock = vi.fn().mockResolvedValueOnce(light).mockResolvedValueOnce(dark);

    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(initial),
      updateSettings: updateSettingsMock,
      onSettingsChanged: vi.fn().mockImplementation((listener) => {
        settingsListener = listener;
        return () => {};
      }),
    });

    try {
      render(<AppShell repository={repository} />);
      await screen.findByText("The Poetics of Space");
      expect(document.documentElement.dataset.theme).toBe("system");

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Appearance/i }));
      });
      expect(updateSettingsMock).toHaveBeenNthCalledWith(1, { general: { theme: "light" } });
      expect(document.documentElement.dataset.theme).toBe("light");

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Appearance/i }));
      });
      expect(updateSettingsMock).toHaveBeenNthCalledWith(2, { general: { theme: "dark" } });
      expect(document.documentElement.dataset.theme).toBe("dark");

      act(() => {
        settingsListener?.(initial);
      });
      expect(document.documentElement.dataset.theme).toBe("system");
    } finally {
      restore();
    }
  });

  it("switches to Settings via sidebar and bridge.onNavigate while keeping sidebar navigation", async () => {
    const repository = new InMemoryLibraryRepository();
    let navigateListener: ((route: AppRoute) => void) | null = null;
    const updated = structuredClone(DEFAULT_APP_SETTINGS);
    updated.general.dockMode = "always";
    const updateSettingsMock = vi.fn().mockResolvedValue(updated);

    const { restore } = installBridgeMock({
      updateSettings: updateSettingsMock,
      onNavigate: vi.fn().mockImplementation((listener) => {
        navigateListener = listener;
        return () => {};
      }),
    });

    try {
      render(<AppShell repository={repository} />);
      await screen.findByText("The Poetics of Space");

      fireEvent.click(screen.getByRole("button", { name: /Settings/i }));

      expect(await screen.findByTestId("general-section")).toBeInTheDocument();
      expect(screen.queryByText("The Poetics of Space")).not.toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: /library/i })).toBeInTheDocument();

      await act(async () => {
        fireEvent.change(screen.getByTestId("general-dock-mode"), {
          target: { value: "always" },
        });
      });
      expect(updateSettingsMock).toHaveBeenCalledWith({ general: { dockMode: "always" } });

      fireEvent.click(screen.getByRole("button", { name: /All Books/i }));
      expect(await screen.findByText("The Poetics of Space")).toBeInTheDocument();

      act(() => {
        navigateListener?.("settings");
      });
      expect(await screen.findByTestId("general-section")).toBeInTheDocument();

      act(() => {
        navigateListener?.("library");
      });
      expect(await screen.findByText("The Poetics of Space")).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("opens books in dedicated windows via bridge.openBookWindow without mounting Reading Room inline, and refreshes on onLibraryChanged", async () => {
    const repository = new InMemoryLibraryRepository();
    const libraryListeners = new Set<(event: LibraryChangeEvent) => void>();
    const openBookWindow = vi.fn().mockResolvedValue(undefined);
    const { restore } = installBridgeMock({
      openBookWindow,
      onLibraryChanged: vi.fn().mockImplementation((listener) => {
        libraryListeners.add(listener);
        return () => {
          libraryListeners.delete(listener);
        };
      }),
    });

    try {
      render(<AppShell repository={repository} />);

      const bookButton = await screen.findByRole("button", { name: /^The Poetics of Space/i });
      fireEvent.click(bookButton);

      expect(openBookWindow).toHaveBeenCalledWith("book-poetics-of-space");
      expect(screen.queryByRole("region", { name: /Reading Room/i })).not.toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: /library/i })).toBeInTheDocument();

      await repository.assignBookToCollection("book-poetics-of-space", "col-fiction");
      await repository.updateReadingProgress("book-letters-to-a-young-poet", {
        currentPage: 50,
      });

      await act(async () => {
        for (const listener of libraryListeners) {
          listener({ kind: "library", bookId: "book-letters-to-a-young-poet" });
        }
      });

      const nav = screen.getByRole("navigation", { name: /library/i });
      const fictionButton = within(nav).getByRole("button", { name: /Fiction & Classics/i });
      await vi.waitFor(() => {
        expect(fictionButton).toHaveTextContent("3");
      });
      const rilkeCard = screen.getByRole("article", { name: "Letters to a Young Poet" });
      expect(within(rilkeCard).getByText("52%")).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("uses IPC libraryCall adapter when repository prop is omitted and invokes optional onOpenBook callback", async () => {
    const repository = new InMemoryLibraryRepository();
    const libraryCall = vi.fn(async (req: LibraryRpcRequest) => {
      if (req.method === "listBooks") {
        return repository.listBooks(req.query);
      }
      if (req.method === "listCollections") {
        return repository.listCollections();
      }
      return [];
    });
    const onOpenBook = vi.fn();
    const { mockBridge, restore } = installBridgeMock({ libraryCall });

    try {
      render(<AppShell onOpenBook={onOpenBook} />);

      const bookButton = await screen.findByRole("button", { name: /^The Poetics of Space/i });
      expect(libraryCall).toHaveBeenCalledWith({ method: "listBooks" });
      expect(libraryCall).toHaveBeenCalledWith({ method: "listCollections" });

      fireEvent.click(bookButton);
      expect(onOpenBook).toHaveBeenCalledWith("book-poetics-of-space");
      expect(mockBridge.openBookWindow).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });

  it("ignores stale updateSettings responses and keeps footer controls working when collapsed", async () => {
    const repository = new InMemoryLibraryRepository();
    const initial = structuredClone(DEFAULT_APP_SETTINGS);
    const staleResponse = structuredClone(initial);
    staleResponse.general.theme = "light";
    const pushedUpdate = structuredClone(initial);
    pushedUpdate.general.theme = "dark";

    let resolveFirst: ((value: AppSettings) => void) | undefined;
    let settingsListener: ((next: AppSettings) => void) | null = null;
    const updateSettingsMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<AppSettings>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockRejectedValueOnce(new Error("IPC failed"));

    const { restore } = installBridgeMock({
      getSettings: vi.fn().mockResolvedValue(initial),
      updateSettings: updateSettingsMock,
      onSettingsChanged: vi.fn().mockImplementation((listener) => {
        settingsListener = listener;
        return () => {};
      }),
    });

    try {
      render(<AppShell repository={repository} />);
      await screen.findByText("The Poetics of Space");

      fireEvent.click(screen.getByRole("button", { name: /Collapse sidebar/i }));

      fireEvent.click(screen.getByRole("button", { name: /Appearance/i }));
      act(() => {
        settingsListener?.(pushedUpdate);
      });
      await act(async () => {
        resolveFirst?.(staleResponse);
      });
      expect(document.documentElement.dataset.theme).toBe("dark");

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Appearance/i }));
      });
      expect(document.documentElement.dataset.theme).toBe("dark");

      fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
      expect(await screen.findByTestId("general-section")).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("plays Read-Aloud test panel speech through the main-window Web Audio host and sends acks", async () => {
    const repository = new InMemoryLibraryRepository();
    let audioListener: ((frame: TTSAudioStreamFrame) => void) | null = null;
    let lastSource: { onended: (() => void) | null } | null = null;

    const originalAudioContext = window.AudioContext;
    class MockAudioContext {
      currentTime = 0;
      state = "running";
      destination = {};
      onstatechange: (() => void) | null = null;
      createGain() {
        return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
      }
      createBuffer(_ch: number, len: number, sr: number) {
        return { length: len, sampleRate: sr, duration: len / sr, copyToChannel: vi.fn() };
      }
      createBufferSource() {
        const src = {
          buffer: null,
          playbackRate: { value: 1 },
          onended: null as (() => void) | null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
        lastSource = src;
        return src;
      }
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    }

    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: MockAudioContext,
    });

    const ackTtsSentence = vi.fn().mockResolvedValue(undefined);
    const speak = vi.fn().mockImplementation(async () => {
      const pcm = new Uint8Array(new Float32Array([0.1, 0.2, 0.3, 0.4]).buffer);
      audioListener?.({
        event: {
          type: "sentence",
          session_id: "sess-panel",
          sentence_index: 0,
          total_sentences: 1,
          text: "Tranquility reads aloud with calm local precision.",
          sample_rate: 24000,
          channels: 1,
          sample_format: "f32le",
          byte_length: pcm.byteLength,
          timestamp_ms: 100,
        },
        pcmBytes: pcm,
      });
      return { session_id: "sess-panel", sentence_count: 1, status: "started" };
    });

    const { restore } = installBridgeMock({
      speak,
      controlSpeech: vi.fn().mockResolvedValue({
        session_id: "sess-panel",
        status: "paused",
        sentence_index: 0,
      }),
      onTtsAudioFrame: vi.fn().mockImplementation((listener) => {
        audioListener = listener;
        return () => {
          audioListener = null;
        };
      }),
      ackTtsSentence,
    });

    try {
      render(<AppShell repository={repository} />);
      await screen.findByText("The Poetics of Space");

      fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
      const speakButton = await screen.findByRole("button", { name: /^Speak$/i });
      await act(async () => {
        fireEvent.click(speakButton);
      });

      expect(speak).toHaveBeenCalledTimes(1);
      expect(lastSource).not.toBeNull();
      act(() => {
        lastSource?.onended?.();
      });
      expect(ackTtsSentence).toHaveBeenCalledWith({
        type: "ack",
        session_id: "sess-panel",
        sentence_index: 0,
      });
    } finally {
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        value: originalAudioContext,
      });
      restore();
    }
  });
});
