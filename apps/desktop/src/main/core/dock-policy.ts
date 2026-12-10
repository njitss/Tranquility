import type { DockMode } from "@tranquility/shared";

export interface DockPlatformPort {
  hideDock(): void;
  showDock(): void;
  setMainWindowSkipTaskbar(skip: boolean): void;
}

export interface DockPolicyOptions {
  platform: NodeJS.Platform;
  port: DockPlatformPort;
  initialMode: DockMode;
  startMinimizedToTray: boolean;
}

/**
 * Pure platform-agnostic policy controller governing macOS Dock presence
 * and Windows/Linux taskbar visibility for the main settings window.
 */
export class DockPolicyController {
  private readonly platform: NodeJS.Platform;
  private readonly port: DockPlatformPort;
  private readonly startMinimizedToTray: boolean;
  private mode: DockMode;
  private windowVisible: boolean;
  private openReaderWindowCount = 0;

  constructor(options: DockPolicyOptions) {
    this.platform = options.platform;
    this.port = options.port;
    this.startMinimizedToTray = options.startMinimizedToTray;
    this.mode = options.initialMode;
    this.windowVisible = !options.startMinimizedToTray;
  }

  getMode(): DockMode {
    return this.mode;
  }

  shouldShowWindowInitially(): boolean {
    return !this.startMinimizedToTray;
  }

  shouldSkipTaskbarOnCreate(): boolean {
    return this.mode !== "always" && (this.mode === "menu-bar-only" || this.startMinimizedToTray);
  }

  applyStartup(): void {
    this.syncPlatform();
  }

  onWindowShown(): void {
    this.windowVisible = true;
    this.syncPlatform();
  }

  onWindowHidden(): void {
    this.windowVisible = false;
    this.syncPlatform();
  }

  setOpenReaderWindowCount(count: number): void {
    this.openReaderWindowCount = Math.max(0, count);
    this.syncPlatform();
  }

  setMode(nextMode: DockMode): void {
    this.mode = nextMode;
    this.syncPlatform();
  }

  private syncPlatform(): void {
    const anyWindowVisible = this.windowVisible || this.openReaderWindowCount > 0;
    const showInDockOrTaskbar =
      this.mode === "always" || (this.mode === "show-when-open" && anyWindowVisible);

    if (this.platform === "darwin") {
      if (showInDockOrTaskbar) {
        this.port.showDock();
      } else {
        this.port.hideDock();
      }
    }

    this.port.setMainWindowSkipTaskbar(!showInDockOrTaskbar);
  }
}
