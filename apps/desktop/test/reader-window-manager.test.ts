import { IPC_CHANNELS } from "@tranquility/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

const electronMocks = vi.hoisted(() => {
  const browserWindowCalls: Array<Record<string, unknown>> = [];
  const instances: MockBrowserWindow[] = [];
  let nextLoadFileImpl: (() => Promise<void>) | null = null;

  class MockBrowserWindow {
    destroyed = false;
    minimized = false;
    handlers: Record<string, (...args: unknown[]) => void> = {};
    webContents = {
      send: vi.fn(),
    };
    show = vi.fn();
    focus = vi.fn();
    restore = vi.fn(() => {
      this.minimized = false;
    });
    isMinimized = vi.fn(() => this.minimized);
    setTitle = vi.fn();
    loadURL = vi.fn().mockResolvedValue(undefined);
    loadFile = vi.fn(() => (nextLoadFileImpl ? nextLoadFileImpl() : Promise.resolve()));
    isDestroyed = vi.fn(() => this.destroyed);
    destroy = vi.fn(() => {
      this.destroyed = true;
    });
    on = vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      this.handlers[event] = handler;
    });

    constructor(options: Record<string, unknown>) {
      browserWindowCalls.push(options);
      instances.push(this);
    }
  }

  return {
    browserWindowCalls,
    instances,
    MockBrowserWindow,
    setNextLoadFileImpl: (fn: (() => Promise<void>) | null) => {
      nextLoadFileImpl = fn;
    },
  };
});

vi.mock("electron", () => ({
  BrowserWindow: electronMocks.MockBrowserWindow,
}));

import { ReaderWindowManager } from "../src/main/windows/reader-window-manager.js";

describe("ReaderWindowManager", () => {
  beforeEach(() => {
    electronMocks.browserWindowCalls.length = 0;
    electronMocks.instances.length = 0;
    electronMocks.setNextLoadFileImpl(null);
  });

  it("opens a sandboxed per-book BrowserWindow with native title, query params, and count tracking", async () => {
    const libraryRepository = createTestLibraryRepository();
    const onWindowCountChange = vi.fn();
    const manager = new ReaderWindowManager({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      appIconPath: "/tmp/icon.png",
      libraryRepository,
      onWindowCountChange,
    });

    await manager.openBook("book-sample-1");

    expect(electronMocks.browserWindowCalls).toHaveLength(1);
    const options = electronMocks.browserWindowCalls[0];
    expect(options?.title).toBe("Lanterns at Dusk");
    expect(options?.titleBarStyle).toBe("hiddenInset");
    expect(options?.icon).toBe("/tmp/icon.png");
    expect(options?.show).toBe(false);
    expect(options?.webPreferences).toEqual({
      preload: "/tmp/preload.cjs",
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    });

    const win = electronMocks.instances[0];
    expect(win?.loadFile).toHaveBeenCalledWith("/tmp/index.html", {
      query: { view: "reader", bookId: "book-sample-1" },
    });
    expect(win?.setTitle).toHaveBeenCalledWith("Lanterns at Dusk");
    expect(win?.show).toHaveBeenCalledTimes(1);
    expect(win?.focus).toHaveBeenCalledTimes(1);
    expect(onWindowCountChange).toHaveBeenCalledWith(1);
    expect(manager.getOpenBookIds()).toEqual(["book-sample-1"]);
  });

  it("loads dev URL query parameters when rendererDevUrl is configured", async () => {
    const libraryRepository = createTestLibraryRepository();
    const manager = new ReaderWindowManager({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      rendererDevUrl: "http://127.0.0.1:5173/",
      libraryRepository,
    });

    await manager.openBook("book-sample-2");

    const win = electronMocks.instances[0];
    expect(win?.loadURL).toHaveBeenCalledWith(
      "http://127.0.0.1:5173/index.html?view=reader&bookId=book-sample-2",
    );
    expect(win?.loadFile).not.toHaveBeenCalled();
  });

  it("throws an explicit error when opening a missing bookId", async () => {
    const libraryRepository = createTestLibraryRepository();
    const manager = new ReaderWindowManager({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      libraryRepository,
    });

    await expect(manager.openBook("missing-book")).rejects.toThrow("Book not found: missing-book");
    expect(electronMocks.instances).toHaveLength(0);
    expect(manager.getOpenBookIds()).toEqual([]);
  });

  it("focuses and restores an existing window on duplicate openBook without creating another", async () => {
    const libraryRepository = createTestLibraryRepository();
    const manager = new ReaderWindowManager({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      libraryRepository,
    });

    const first = await manager.openBook("book-sample-1");
    const win = electronMocks.instances[0];
    if (!win) {
      throw new Error("Expected window instance");
    }
    win.minimized = true;
    win.show.mockClear();
    win.focus.mockClear();

    const second = await manager.openBook("book-sample-1");

    expect(second).toBe(first);
    expect(electronMocks.instances).toHaveLength(1);
    expect(win.restore).toHaveBeenCalledTimes(1);
    expect(win.show).toHaveBeenCalledTimes(1);
    expect(win.focus).toHaveBeenCalledTimes(1);
  });

  it("prevents renderer page-title-updated from overwriting the book title", async () => {
    const libraryRepository = createTestLibraryRepository();
    const manager = new ReaderWindowManager({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      libraryRepository,
    });

    await manager.openBook("book-sample-1");
    const win = electronMocks.instances[0];
    win?.setTitle.mockClear();

    const preventDefault = vi.fn();
    win?.handlers["page-title-updated"]?.({ preventDefault }, "Tranquility");

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(win?.setTitle).toHaveBeenCalledWith("Lanterns at Dusk");
  });

  it("supports multiple simultaneous book windows, unregisters on close, and cleans up on destroyAll", async () => {
    const libraryRepository = createTestLibraryRepository();
    const onWindowCountChange = vi.fn();
    const manager = new ReaderWindowManager({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      libraryRepository,
      onWindowCountChange,
    });

    await manager.openBook("book-sample-1");
    await manager.openBook("book-sample-2");

    expect(electronMocks.instances).toHaveLength(2);
    expect(manager.getOpenBookIds()).toEqual(["book-sample-1", "book-sample-2"]);
    expect(onWindowCountChange).toHaveBeenLastCalledWith(2);

    electronMocks.instances[0]?.handlers.closed?.();
    expect(manager.getOpenBookIds()).toEqual(["book-sample-2"]);
    expect(onWindowCountChange).toHaveBeenLastCalledWith(1);

    manager.destroyAll();
    expect(electronMocks.instances[1]?.destroy).toHaveBeenCalledTimes(1);
    expect(manager.getOpenBookIds()).toEqual([]);
    expect(onWindowCountChange).toHaveBeenLastCalledWith(0);
  });

  it("sends commands only to the targeted Reading Room window without focusing or broadcasting", async () => {
    const libraryRepository = createTestLibraryRepository();
    const manager = new ReaderWindowManager({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      libraryRepository,
    });

    await manager.openBook("book-sample-1");
    await manager.openBook("book-sample-2");
    const winA = electronMocks.instances[0];
    const winB = electronMocks.instances[1];
    winA?.show.mockClear();
    winA?.focus.mockClear();
    winA?.restore.mockClear();
    winB?.show.mockClear();
    winB?.focus.mockClear();
    winB?.restore.mockClear();

    const delivered = manager.sendReadAloudCommand("book-sample-1", {
      command: "next_paragraph",
      expectedSessionId: "sess-a",
    });

    expect(delivered).toBe(true);
    expect(winA?.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.READ_ALOUD_COMMAND, {
      command: "next_paragraph",
      expectedSessionId: "sess-a",
    });
    expect(winB?.webContents.send).not.toHaveBeenCalled();
    expect(winA?.show).not.toHaveBeenCalled();
    expect(winA?.focus).not.toHaveBeenCalled();
    expect(winA?.restore).not.toHaveBeenCalled();
    expect(winB?.show).not.toHaveBeenCalled();
    expect(winB?.focus).not.toHaveBeenCalled();
    expect(winB?.restore).not.toHaveBeenCalled();

    // Minimized/unfocused windows still receive commands; closed/missing owners return false.
    if (winA) {
      winA.minimized = true;
    }
    expect(
      manager.sendReadAloudCommand("book-sample-1", {
        command: "stop",
        expectedSessionId: "sess-a",
      }),
    ).toBe(true);
    expect(winA?.restore).not.toHaveBeenCalled();
    expect(winA?.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.READ_ALOUD_COMMAND, {
      command: "stop",
      expectedSessionId: "sess-a",
    });

    expect(
      manager.sendReadAloudCommand("missing-book", {
        command: "stop",
        expectedSessionId: "sess-a",
      }),
    ).toBe(false);
    winA?.handlers.closed?.();
    expect(
      manager.sendReadAloudCommand("book-sample-1", {
        command: "stop",
        expectedSessionId: "sess-a",
      }),
    ).toBe(false);
  });

  it("skips showing window if destroyed while loadFile is awaiting", async () => {
    let resolveLoadFile: (() => void) | undefined;
    electronMocks.setNextLoadFileImpl(
      () =>
        new Promise<void>((resolve) => {
          resolveLoadFile = resolve;
        }),
    );

    const libraryRepository = createTestLibraryRepository();
    const onWindowCountChange = vi.fn();
    const manager = new ReaderWindowManager({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      libraryRepository,
      onWindowCountChange,
    });

    const openPromise = manager.openBook("book-sample-1");
    await vi.waitFor(() => {
      expect(electronMocks.instances).toHaveLength(1);
    });
    const win = electronMocks.instances[0];

    manager.destroyAll();
    resolveLoadFile?.();
    await openPromise;

    expect(win?.show).not.toHaveBeenCalled();
    expect(manager.getOpenBookIds()).toEqual([]);
    expect(onWindowCountChange).toHaveBeenLastCalledWith(0);
  });

  it("destroys and removes the window if loadFile rejects, allowing a fresh openBook afterwards", async () => {
    electronMocks.setNextLoadFileImpl(() => Promise.reject(new Error("load failed")));

    const libraryRepository = createTestLibraryRepository();
    const onWindowCountChange = vi.fn();
    const manager = new ReaderWindowManager({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      libraryRepository,
      onWindowCountChange,
    });

    await expect(manager.openBook("book-sample-1")).rejects.toThrow("load failed");

    const failedWin = electronMocks.instances[0];
    expect(failedWin?.destroy).toHaveBeenCalledTimes(1);
    expect(manager.getOpenBookIds()).toEqual([]);

    electronMocks.setNextLoadFileImpl(null);
    const freshWin = await manager.openBook("book-sample-1");

    expect(electronMocks.instances).toHaveLength(2);
    expect(freshWin).not.toBe(failedWin);
    expect(manager.getOpenBookIds()).toEqual(["book-sample-1"]);
    expect(onWindowCountChange).toHaveBeenLastCalledWith(1);
  });

  it("does not create a BrowserWindow if destroyAll is called while getBook is in flight", async () => {
    const libraryRepository = createTestLibraryRepository();
    const realBook = await libraryRepository.getBook("book-sample-1");
    let resolveGetBook: ((book: typeof realBook) => void) | undefined;
    vi.spyOn(libraryRepository, "getBook").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveGetBook = resolve;
        }),
    );

    const manager = new ReaderWindowManager({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      libraryRepository,
    });

    const openPromise = manager.openBook("book-sample-1");
    await vi.waitFor(() => {
      expect(resolveGetBook).toBeDefined();
    });

    manager.destroyAll();
    resolveGetBook?.(realBook);

    await expect(openPromise).rejects.toThrow(/destroyed/i);
    expect(electronMocks.instances).toHaveLength(0);
    expect(manager.getOpenBookIds()).toEqual([]);
  });

  it("invokes onBookWindowClosed when a Reading Room window closes", async () => {
    const libraryRepository = createTestLibraryRepository();
    const onBookWindowClosed = vi.fn();
    const manager = new ReaderWindowManager({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      libraryRepository,
      onBookWindowClosed,
    });

    await manager.openBook("book-sample-1");
    electronMocks.instances[0]?.handlers.closed?.();

    expect(onBookWindowClosed).toHaveBeenCalledWith("book-sample-1");
  });

  it("tracks Reading Room window focus, blur, cross-window focus, and close/destroy transitions", async () => {
    const libraryRepository = createTestLibraryRepository();
    const onFocusedBookChange = vi.fn();
    const manager = new ReaderWindowManager({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      libraryRepository,
      onFocusedBookChange,
    });

    await manager.openBook("book-sample-1");
    await manager.openBook("book-sample-2");
    const winA = electronMocks.instances[0];
    const winB = electronMocks.instances[1];

    winA?.handlers.focus?.();
    expect(manager.getFocusedBookId()).toBe("book-sample-1");
    expect(onFocusedBookChange).toHaveBeenLastCalledWith("book-sample-1");

    // Switching to another Reading Room where winB focuses before winA blurs
    winB?.handlers.focus?.();
    expect(manager.getFocusedBookId()).toBe("book-sample-2");
    expect(onFocusedBookChange).toHaveBeenLastCalledWith("book-sample-2");

    // Late blur from winA must not clobber winB's focus
    winA?.handlers.blur?.();
    expect(manager.getFocusedBookId()).toBe("book-sample-2");

    // Blurring winB clears focused bookId
    winB?.handlers.blur?.();
    expect(manager.getFocusedBookId()).toBeNull();
    expect(onFocusedBookChange).toHaveBeenLastCalledWith(null);

    // Focusing winB then closing it clears focused bookId
    winB?.handlers.focus?.();
    expect(manager.getFocusedBookId()).toBe("book-sample-2");
    winB?.handlers.closed?.();
    expect(manager.getFocusedBookId()).toBeNull();
    expect(onFocusedBookChange).toHaveBeenLastCalledWith(null);

    // Focusing winA then destroyAll clears focused bookId
    winA?.handlers.focus?.();
    expect(manager.getFocusedBookId()).toBe("book-sample-1");
    manager.destroyAll();
    expect(manager.getFocusedBookId()).toBeNull();
    expect(onFocusedBookChange).toHaveBeenLastCalledWith(null);
  });

  it("closes all open Reading Room windows for restore while allowing later books to open", async () => {
    const libraryRepository = createTestLibraryRepository();
    const onWindowCountChange = vi.fn();
    const onBookWindowClosed = vi.fn();
    const manager = new ReaderWindowManager({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      libraryRepository,
      onWindowCountChange,
      onBookWindowClosed,
    });

    await manager.openBook("book-sample-1");
    await manager.openBook("book-sample-2");
    expect(manager.getOpenBookIds()).toEqual(["book-sample-1", "book-sample-2"]);

    manager.closeAllReaderWindows();

    expect(electronMocks.instances[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(electronMocks.instances[1]?.destroy).toHaveBeenCalledTimes(1);
    expect(manager.getOpenBookIds()).toEqual([]);
    expect(onWindowCountChange).toHaveBeenLastCalledWith(0);
    expect(onBookWindowClosed).toHaveBeenCalledTimes(2);
    expect(onBookWindowClosed).toHaveBeenNthCalledWith(1, "book-sample-1");
    expect(onBookWindowClosed).toHaveBeenNthCalledWith(2, "book-sample-2");

    await manager.openBook("book-sample-2");
    expect(electronMocks.instances).toHaveLength(3);
    expect(manager.getOpenBookIds()).toEqual(["book-sample-2"]);
  });

  it("invalidates an in-flight openBook awaiting getBook when closeAllReaderWindows is called", async () => {
    const libraryRepository = createTestLibraryRepository();
    const realBook = await libraryRepository.getBook("book-sample-1");
    let resolveGetBook: ((book: typeof realBook) => void) | undefined;
    const getBookSpy = vi.spyOn(libraryRepository, "getBook");
    getBookSpy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveGetBook = resolve;
        }),
    );

    const manager = new ReaderWindowManager({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      libraryRepository,
    });

    const openPromise = manager.openBook("book-sample-1");
    await vi.waitFor(() => {
      expect(resolveGetBook).toBeDefined();
    });

    manager.closeAllReaderWindows();
    resolveGetBook?.(realBook);

    await expect(openPromise).rejects.toThrow(/cancelled/i);
    expect(electronMocks.instances).toHaveLength(0);
    expect(manager.getOpenBookIds()).toEqual([]);

    const freshWindow = await manager.openBook("book-sample-1");
    expect(electronMocks.instances).toHaveLength(1);
    expect(freshWindow).toBe(electronMocks.instances[0]);
    expect(manager.getOpenBookIds()).toEqual(["book-sample-1"]);
  });

  it("closes an in-flight loadFile window during closeAllReaderWindows, invokes close cleanup, and never shows it", async () => {
    let resolveLoadFile: (() => void) | undefined;
    electronMocks.setNextLoadFileImpl(
      () =>
        new Promise<void>((resolve) => {
          resolveLoadFile = resolve;
        }),
    );

    const libraryRepository = createTestLibraryRepository();
    const onBookWindowClosed = vi.fn();
    const manager = new ReaderWindowManager({
      preloadPath: "/tmp/preload.cjs",
      rendererHtmlPath: "/tmp/index.html",
      libraryRepository,
      onBookWindowClosed,
    });

    const openPromise = manager.openBook("book-sample-1");
    await vi.waitFor(() => {
      expect(electronMocks.instances).toHaveLength(1);
    });
    const win = electronMocks.instances[0];

    manager.closeAllReaderWindows();

    expect(win?.destroy).toHaveBeenCalledTimes(1);
    expect(manager.getOpenBookIds()).toEqual([]);
    expect(onBookWindowClosed).toHaveBeenCalledTimes(1);
    expect(onBookWindowClosed).toHaveBeenCalledWith("book-sample-1");

    resolveLoadFile?.();
    await openPromise;

    expect(win?.show).not.toHaveBeenCalled();
    expect(onBookWindowClosed).toHaveBeenCalledTimes(1);
    expect(manager.getOpenBookIds()).toEqual([]);
  });
});
