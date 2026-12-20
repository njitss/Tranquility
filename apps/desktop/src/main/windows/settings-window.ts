import type {
  AppRoute,
  SettingsFocus,
  SettingsFocusEvent,
  SettingsSection,
} from "@tranquility/shared";
import { IPC_CHANNELS } from "@tranquility/shared/ipc-channels";
import { BrowserWindow } from "electron";

export interface SettingsWindowOptions {
  preloadPath: string;
  rendererHtmlPath: string;
  rendererDevUrl?: string;
  isQuitting: () => boolean;
  skipTaskbar?: boolean;
  headlessE2e?: boolean;
  onShow?: () => void;
  onHide?: () => void;
}

export class SettingsWindowController {
  private window: BrowserWindow | null = null;
  private loadPromise: Promise<void> | null = null;
  private isLoaded = false;
  private pendingRoute: AppRoute | null = null;
  private pendingSettingsFocus: SettingsSection | null = null;
  private pendingSettingsFocusIntent: SettingsFocus | null = null;
  private readonly options: SettingsWindowOptions;

  constructor(options: SettingsWindowOptions) {
    this.options = options;
  }

  getWindow(): BrowserWindow | null {
    return this.window;
  }

  async createOrShow(showImmediately = true): Promise<BrowserWindow> {
    if (this.window && !this.window.isDestroyed()) {
      const existing = this.window;
      if (this.loadPromise && !this.isLoaded) {
        await this.loadPromise;
      }
      if (showImmediately && !existing.isDestroyed()) {
        if (this.options.headlessE2e) {
          existing.showInactive();
        } else {
          existing.show();
          existing.focus();
        }
      }
      return existing;
    }

    const win = new BrowserWindow({
      width: 960,
      height: 740,
      minWidth: 760,
      minHeight: 560,
      show: false,
      skipTaskbar: Boolean(this.options.skipTaskbar || this.options.headlessE2e),
      ...(this.options.headlessE2e ? { opacity: 0 } : {}),
      title: "Tranquility",
      titleBarStyle: "hiddenInset",
      webPreferences: {
        preload: this.options.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    if (this.options.headlessE2e) {
      win.setIgnoreMouseEvents(true);
    }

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
        this.loadPromise = null;
        this.isLoaded = false;
        this.pendingRoute = null;
        this.pendingSettingsFocus = null;
        this.pendingSettingsFocusIntent = null;
      }
    });

    this.window = win;
    this.isLoaded = false;

    const loadTask = this.options.rendererDevUrl
      ? win.loadURL(`${this.options.rendererDevUrl.replace(/\/+$/, "")}/index.html`)
      : win.loadFile(this.options.rendererHtmlPath);

    this.loadPromise = loadTask.then(() => {
      if (!win.isDestroyed()) {
        this.isLoaded = true;
      }
    });
    await this.loadPromise;

    if (!win.isDestroyed() && showImmediately) {
      if (this.options.headlessE2e) {
        win.showInactive();
      } else {
        win.show();
        win.focus();
      }
    }
    return win;
  }

  async openRoute(route: AppRoute): Promise<void> {
    this.pendingRoute = route;
    const win = await this.createOrShow(true);
    if (!win.isDestroyed() && this.isLoaded && this.pendingRoute !== null) {
      const target = this.pendingRoute;
      this.pendingRoute = null;
      win.webContents.send(IPC_CHANNELS.NAVIGATE, target);
    }
  }

  async openSettings(
    focusSection: SettingsSection = "general",
    focus?: SettingsFocus,
  ): Promise<void> {
    this.pendingSettingsFocus = focusSection;
    this.pendingSettingsFocusIntent = focus ?? null;
    const win = await this.createOrShow(true);
    if (!win.isDestroyed() && this.isLoaded && this.pendingSettingsFocus !== null) {
      const target = this.pendingSettingsFocus;
      const intent = this.pendingSettingsFocusIntent;
      this.pendingSettingsFocus = null;
      this.pendingSettingsFocusIntent = null;
      const payload: SettingsSection | SettingsFocusEvent = intent
        ? { section: target, focus: intent }
        : target;
      win.webContents.send(IPC_CHANNELS.SETTINGS_FOCUS, payload);
    }
  }

  destroy(): void {
    this.loadPromise = null;
    this.isLoaded = false;
    this.pendingRoute = null;
    this.pendingSettingsFocus = null;
    this.pendingSettingsFocusIntent = null;
    if (this.window && !this.window.isDestroyed()) {
      this.window.destroy();
    }
    this.window = null;
  }
}
