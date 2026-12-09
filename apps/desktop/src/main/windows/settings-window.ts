import { BrowserWindow } from "electron";

export interface SettingsWindowOptions {
  preloadPath: string;
  rendererHtmlPath: string;
  rendererDevUrl?: string;
  isQuitting: () => boolean;
  skipTaskbar?: boolean;
  onShow?: () => void;
  onHide?: () => void;
}

export class SettingsWindowController {
  private window: BrowserWindow | null = null;
  private readonly options: SettingsWindowOptions;

  constructor(options: SettingsWindowOptions) {
    this.options = options;
  }

  getWindow(): BrowserWindow | null {
    return this.window;
  }

  async createOrShow(showImmediately = true): Promise<BrowserWindow> {
    if (this.window && !this.window.isDestroyed()) {
      if (showImmediately) {
        this.window.show();
        this.window.focus();
      }
      return this.window;
    }

    const win = new BrowserWindow({
      width: 960,
      height: 740,
      minWidth: 760,
      minHeight: 560,
      show: false,
      skipTaskbar: Boolean(this.options.skipTaskbar),
      title: "Tranquility",
      webPreferences: {
        preload: this.options.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    let lastVisibilityState: "shown" | "hidden" | null = null;
    const notifyHiddenOnce = () => {
      if (lastVisibilityState !== "hidden") {
        lastVisibilityState = "hidden";
        this.options.onHide?.();
      }
    };

    win.on("show", () => {
      lastVisibilityState = "shown";
      this.options.onShow?.();
    });

    win.on("hide", () => {
      notifyHiddenOnce();
    });

    win.on("close", (event) => {
      if (!this.options.isQuitting()) {
        event.preventDefault();
        win.hide();
        notifyHiddenOnce();
      }
    });

    win.on("closed", () => {
      if (this.window === win) {
        this.window = null;
      }
    });

    this.window = win;

    if (this.options.rendererDevUrl) {
      const base = this.options.rendererDevUrl.replace(/\/+$/, "");
      await win.loadURL(`${base}/index.html`);
    } else {
      await win.loadFile(this.options.rendererHtmlPath);
    }

    if (!win.isDestroyed() && showImmediately) {
      win.show();
    }
    return win;
  }

  destroy(): void {
    if (this.window && !this.window.isDestroyed()) {
      this.window.destroy();
    }
    this.window = null;
  }
}
