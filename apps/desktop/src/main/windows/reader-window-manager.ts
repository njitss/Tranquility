import type { LibraryRepository } from "@tranquility/shared";
import { BrowserWindow } from "electron";

export interface ReaderWindowManagerOptions {
  preloadPath: string;
  rendererHtmlPath: string;
  rendererDevUrl?: string;
  libraryRepository: LibraryRepository;
  onWindowCountChange?: (count: number) => void;
}

/**
 * Manages dedicated per-book Electron BrowserWindows keyed by bookId.
 */
export class ReaderWindowManager {
  private readonly windows = new Map<string, BrowserWindow>();
  private readonly pendingOpens = new Map<string, Promise<BrowserWindow>>();
  private readonly webContentsIds = new Set<number>();
  private cspHooked = false;
  private readonly options: ReaderWindowManagerOptions;
  private destroyed = false;

  constructor(options: ReaderWindowManagerOptions) {
    this.options = options;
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

    const book = await this.options.libraryRepository.getBook(bookId);
    if (this.destroyed) {
      throw new Error("ReaderWindowManager has been destroyed");
    }
    if (!book) {
      throw new Error(`Book not found: ${bookId}`);
    }

    const existing = this.windows.get(bookId);
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) {
        existing.restore();
      }
      existing.show();
      existing.focus();
      return existing;
    }

    const win = new BrowserWindow({
      width: 1120,
      height: 820,
      minWidth: 760,
      minHeight: 560,
      show: false,
      title: book.title,
      titleBarStyle: "hiddenInset",
      webPreferences: {
        preload: this.options.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    this.windows.set(bookId, win);
    const webContentsId = win.webContents?.id;
    if (webContentsId !== undefined) {
      this.webContentsIds.add(webContentsId);
    }
    this.ensureCspHeaderHook(win);

    win.on("page-title-updated", (event) => {
      event.preventDefault();
      if (!win.isDestroyed()) {
        win.setTitle(book.title);
      }
    });

    win.on("closed", () => {
      if (webContentsId !== undefined) {
        this.webContentsIds.delete(webContentsId);
      }
      if (this.windows.get(bookId) === win) {
        this.windows.delete(bookId);
        this.notifyWindowCountChange();
      }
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
    win.show();
    win.focus();
    this.notifyWindowCountChange();
    return win;
  }

  destroyAll(): void {
    this.destroyed = true;
    const activeWindows = [...this.windows.values()];
    this.windows.clear();
    for (const win of activeWindows) {
      if (!win.isDestroyed()) {
        win.destroy();
      }
    }
    this.notifyWindowCountChange();
  }

  private ensureCspHeaderHook(win: BrowserWindow): void {
    const webRequest = win.webContents?.session?.webRequest;
    if (this.cspHooked || this.options.rendererDevUrl || !webRequest) {
      return;
    }
    this.cspHooked = true;
    webRequest.onHeadersReceived((details, callback) => {
      if (details.webContentsId === undefined || !this.webContentsIds.has(details.webContentsId)) {
        callback({ responseHeaders: details.responseHeaders });
        return;
      }
      const responseHeaders: Record<string, string[]> = {};
      for (const [key, value] of Object.entries(details.responseHeaders ?? {})) {
        if (key.toLowerCase() !== "content-security-policy") {
          responseHeaders[key] = value;
        }
      }
      responseHeaders["Content-Security-Policy"] = ["script-src 'self'; object-src 'none';"];
      callback({ responseHeaders });
    });
  }

  private notifyWindowCountChange(): void {
    this.options.onWindowCountChange?.(this.getOpenBookIds().length);
  }
}
