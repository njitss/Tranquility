import type { OverlayPhase, OverlayViewState } from "@tranquility/shared";
import { BrowserWindow, screen } from "electron";

export interface OverlayControllerOptions {
  preloadPath: string;
  overlayHtmlPath: string;
  overlayDevUrl?: string;
  headlessE2e?: boolean;
}

export class OverlayController {
  private window: BrowserWindow | null = null;
  private enabled = true;
  private visible = false;
  private loaded = false;
  private windowShown = false;
  private ignoreMouseEvents = true;
  private overlayPhase: OverlayPhase = "idle";
  private overlaySessionId: string | null = null;
  private ownerBookId: string | null = null;
  private focusedReaderBookId: string | null = null;
  private readonly options: OverlayControllerOptions;

  constructor(options: OverlayControllerOptions) {
    this.options = options;
  }

  isVisible(): boolean {
    return this.visible;
  }

  async create(showOverlay: boolean): Promise<BrowserWindow> {
    if (this.window && !this.window.isDestroyed()) {
      this.setEnabled(showOverlay);
      return this.window;
    }
    this.enabled = showOverlay;
    this.loaded = false;
    this.windowShown = false;
    this.ignoreMouseEvents = true;

    const display = screen.getPrimaryDisplay();
    const width = Math.min(600, Math.max(1, display.workArea.width - 24));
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
      ...(this.options.headlessE2e ? { opacity: 0 } : {}),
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
        this.loaded = false;
        this.windowShown = false;
        this.ignoreMouseEvents = true;
      }
    });

    this.window = win;
    this.syncWindow();

    if (this.options.overlayDevUrl) {
      const base = this.options.overlayDevUrl.replace(/\/+$/, "");
      await win.loadURL(`${base}/overlay.html`);
    } else {
      await win.loadFile(this.options.overlayHtmlPath);
    }

    if (this.window === win && !win.isDestroyed()) {
      this.loaded = true;
      this.syncWindow();
    }

    return win;
  }

  setEnabled(enabled: boolean): boolean {
    this.enabled = enabled;
    this.syncWindow();
    return this.enabled;
  }

  setOverlayState(overlay: OverlayViewState): void {
    this.overlayPhase = overlay.phase;
    this.overlaySessionId = overlay.sessionId ?? null;
    this.ownerBookId = overlay.ownerBookId ?? null;
    this.syncWindow();
  }

  setFocusedReaderBookId(bookId: string | null): void {
    this.focusedReaderBookId = bookId;
    this.syncWindow();
  }

  private shouldShowWindow(): boolean {
    if (!this.enabled) {
      return false;
    }
    if (this.overlayPhase === "idle") {
      return false;
    }
    if (this.ownerBookId !== null && this.focusedReaderBookId === this.ownerBookId) {
      return false;
    }
    return true;
  }

  private shouldAcceptMouseEvents(): boolean {
    if (this.options.headlessE2e || !this.shouldShowWindow() || this.overlaySessionId === null) {
      return false;
    }
    return (
      this.overlayPhase === "speaking" ||
      this.overlayPhase === "paused" ||
      this.overlayPhase === "error"
    );
  }

  private syncWindow(): void {
    const nextVisible = this.shouldShowWindow();
    const nextIgnoreMouse = !this.shouldAcceptMouseEvents();
    this.visible = nextVisible;

    if (!this.window || this.window.isDestroyed() || !this.loaded) {
      return;
    }

    if (nextIgnoreMouse !== this.ignoreMouseEvents) {
      this.ignoreMouseEvents = nextIgnoreMouse;
      if (nextIgnoreMouse) {
        this.window.setIgnoreMouseEvents(true, { forward: true });
      } else {
        this.window.setIgnoreMouseEvents(false);
      }
    }

    if (nextVisible !== this.windowShown) {
      this.windowShown = nextVisible;
      if (nextVisible) {
        this.window.showInactive();
      } else {
        this.window.hide();
      }
    }
  }

  destroy(): void {
    if (this.window && !this.window.isDestroyed()) {
      this.window.destroy();
    }
    this.window = null;
    this.loaded = false;
    this.windowShown = false;
    this.ignoreMouseEvents = true;
  }
}
