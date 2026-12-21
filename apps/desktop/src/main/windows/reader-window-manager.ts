import {
  IPC_CHANNELS,
  type LibraryRepository,
  type ReadAloudCommandMessage,
} from "@tranquility/shared";
import { BrowserWindow } from "electron";

export interface ReaderWindowManagerOptions {
  preloadPath: string;
  rendererHtmlPath: string;
  rendererDevUrl?: string;
  libraryRepository: LibraryRepository;
  appIconPath?: string;
  headlessE2e?: boolean;
  onWindowCountChange?: (count: number) => void;
  onBookWindowClosed?: (bookId: string) => void;
  onFocusedBookChange?: (bookId: string | null) => void;
}

/**
 * Manages dedicated per-book Electron BrowserWindows keyed by bookId.
 */
export class ReaderWindowManager {
  private readonly windows = new Map<string, BrowserWindow>();
  private readonly pendingOpens = new Map<string, Promise<BrowserWindow>>();
  private readonly options: ReaderWindowManagerOptions;
  private focusedBookId: string | null = null;
  private destroyed = false;
  private openGeneration = 0;

  constructor(options: ReaderWindowManagerOptions) {
    this.options = options;
  }

  getFocusedBookId(): string | null {
    return this.focusedBookId;
  }

  getOpenBookIds(): string[] {
    const ids: string[] = [];
    for (const [bookId, win] of this.windows.entries()) {
      if (!win.isDestroyed()) {
        ids.push(bookId);
      }
    }
    return ids;
  }

  getBookIdForWebContents(webContentsId: number): string | null {
    for (const [bookId, win] of this.windows.entries()) {
      if (!win.isDestroyed() && win.webContents?.id === webContentsId) {
        return bookId;
      }
    }
    return null;
  }

  sendReadAloudCommand(bookId: string, message: ReadAloudCommandMessage): boolean {
    const win = this.windows.get(bookId);
    if (!win || win.isDestroyed()) {
      return false;
    }
    const contents = win.webContents;
    if (!contents || contents.isDestroyed?.()) {
      return false;
    }
    contents.send(IPC_CHANNELS.READ_ALOUD_COMMAND, message);
    return true;
  }

  async openBook(bookId: string): Promise<BrowserWindow> {
    const pending = this.pendingOpens.get(bookId);
    if (pending) {
      return pending;
    }

    const task = this.openBookInternal(bookId).finally(() => {
      if (this.pendingOpens.get(bookId) === task) {
        this.pendingOpens.delete(bookId);
      }
    });
    this.pendingOpens.set(bookId, task);
    return task;
  }

  private async openBookInternal(bookId: string): Promise<BrowserWindow> {
    if (this.destroyed) {
      throw new Error("ReaderWindowManager has been destroyed");
    }
    const openGeneration = this.openGeneration;

    const book = await this.options.libraryRepository.getBook(bookId);
    if (this.destroyed) {
      throw new Error("ReaderWindowManager has been destroyed");
    }
    if (openGeneration !== this.openGeneration) {
      throw new Error("Reading Room window open was cancelled.");
    }
    if (!book) {
      throw new Error(`Book not found: ${bookId}`);
    }

    const existing = this.windows.get(bookId);
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) {
        existing.restore();
      }
      if (this.options.headlessE2e) {
        existing.showInactive();
        this.setFocusedBookId(bookId);
      } else {
        existing.show();
        existing.focus();
      }
      return existing;
    }

    const win = new BrowserWindow({
      width: 1120,
      height: 820,
      minWidth: 760,
      minHeight: 560,
      show: false,
      ...(this.options.headlessE2e ? { opacity: 0, skipTaskbar: true } : {}),
      title: book.title,
      ...(this.options.appIconPath ? { icon: this.options.appIconPath } : {}),
      titleBarStyle: "hiddenInset",
      webPreferences: {
        preload: this.options.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    this.windows.set(bookId, win);
    if (this.options.headlessE2e) {
      win.setIgnoreMouseEvents(true);
    }

    win.on("page-title-updated", (event) => {
      event.preventDefault();
      if (!win.isDestroyed()) {
        win.setTitle(book.title);
      }
    });

    win.on("focus", () => {
      if (this.windows.get(bookId) === win) {
        this.setFocusedBookId(bookId);
      }
    });

    win.on("blur", () => {
      if (this.focusedBookId === bookId) {
        this.setFocusedBookId(null);
      }
    });

    win.on("closed", () => {
      if (this.windows.get(bookId) !== win) {
        return;
      }
      this.windows.delete(bookId);
      if (this.focusedBookId === bookId) {
        this.setFocusedBookId(null);
      }
      this.notifyWindowCountChange();
      this.options.onBookWindowClosed?.(bookId);
    });

    const loadTask = this.options.rendererDevUrl
      ? win.loadURL(
          `${this.options.rendererDevUrl.replace(/\/+$/, "")}/index.html?view=reader&bookId=${encodeURIComponent(bookId)}`,
        )
      : win.loadFile(this.options.rendererHtmlPath, {
          query: { view: "reader", bookId },
        });

    try {
      await loadTask;
    } catch (error) {
      if (this.windows.get(bookId) === win) {
        this.windows.delete(bookId);
        this.notifyWindowCountChange();
      }
      if (!win.isDestroyed()) {
        win.destroy();
      }
      throw error;
    }

    if (win.isDestroyed()) {
      if (this.windows.get(bookId) === win) {
        this.windows.delete(bookId);
        this.notifyWindowCountChange();
      }
      return win;
    }

    win.setTitle(book.title);
    if (this.options.headlessE2e) {
      win.showInactive();
      this.setFocusedBookId(bookId);
    } else {
      win.show();
      win.focus();
    }
    this.notifyWindowCountChange();
    return win;
  }

  closeAllReaderWindows(): void {
    this.openGeneration += 1;
    this.pendingOpens.clear();
    this.setFocusedBookId(null);
    const activeWindows = [...this.windows.entries()];
    this.windows.clear();
    for (const [bookId, win] of activeWindows) {
      if (!win.isDestroyed()) {
        win.destroy();
      }
      this.options.onBookWindowClosed?.(bookId);
    }
    this.notifyWindowCountChange();
  }

  destroyAll(): void {
    this.destroyed = true;
    this.closeAllReaderWindows();
  }

  private setFocusedBookId(bookId: string | null): void {
    if (this.focusedBookId === bookId) {
      return;
    }
    this.focusedBookId = bookId;
    this.options.onFocusedBookChange?.(bookId);
  }

  private notifyWindowCountChange(): void {
    this.options.onWindowCountChange?.(this.getOpenBookIds().length);
  }
}
