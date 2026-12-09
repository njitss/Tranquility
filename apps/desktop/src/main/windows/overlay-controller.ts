import { BrowserWindow, screen } from "electron";

export interface OverlayControllerOptions {
  preloadPath: string;
  overlayHtmlPath: string;
  overlayDevUrl?: string;
}

export class OverlayController {
  private window: BrowserWindow | null = null;
  private visible = true;
  private readonly options: OverlayControllerOptions;

  constructor(options: OverlayControllerOptions) {
    this.options = options;
  }

  isVisible(): boolean {
    return this.visible;
  }

  async create(showOverlay: boolean): Promise<BrowserWindow> {
    if (this.window && !this.window.isDestroyed()) {
      this.setVisible(showOverlay);
      return this.window;
    }
    this.visible = showOverlay;

    const display = screen.getPrimaryDisplay();
    const width = 360;
    const height = 84;
    const x = Math.round(display.workArea.x + (display.workArea.width - width) / 2);
    const y = Math.round(display.workArea.y + display.workArea.height - height - 24);

    const win = new BrowserWindow({
      width,
      height,
      x,
      y,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      hasShadow: false,
      show: false,
      webPreferences: {
        preload: this.options.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    win.setAlwaysOnTop(true, "floating");
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setIgnoreMouseEvents(true, { forward: true });

    win.on("closed", () => {
      if (this.window === win) {
        this.window = null;
      }
    });

    this.window = win;

    if (this.options.overlayDevUrl) {
      const base = this.options.overlayDevUrl.replace(/\/+$/, "");
      await win.loadURL(`${base}/overlay.html`);
    } else {
      await win.loadFile(this.options.overlayHtmlPath);
    }

    if (!win.isDestroyed() && this.visible) {
      win.showInactive();
    }

    return win;
  }

  setVisible(visible: boolean): boolean {
    this.visible = visible;
    if (this.window && !this.window.isDestroyed()) {
      if (visible) {
        this.window.showInactive();
      } else {
        this.window.hide();
      }
    }
    return this.visible;
  }

  destroy(): void {
    if (this.window && !this.window.isDestroyed()) {
      this.window.destroy();
    }
    this.window = null;
  }
}
