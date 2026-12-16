import { type BrowserWindow, app } from "electron";
import type { DockPlatformPort } from "../core/dock-policy.js";

/**
 * Electron runtime adapter implementing DockPlatformPort for macOS Dock
 * and cross-platform BrowserWindow taskbar visibility.
 */
export function createElectronDockPlatformPort(
  getMainWindow: () => BrowserWindow | null,
  headlessE2e = false,
): DockPlatformPort {
  return {
    hideDock() {
      if (process.platform === "darwin") {
        app.dock?.hide();
      }
    },
    showDock() {
      if (process.platform === "darwin" && !headlessE2e) {
        void app.dock?.show();
      }
    },
    setMainWindowSkipTaskbar(skip: boolean) {
      const win = getMainWindow();
      if (win && !win.isDestroyed()) {
        win.setSkipTaskbar(skip);
      }
    },
  };
}
