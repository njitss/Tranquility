import { Menu, type MenuItemConstructorOptions, Tray, nativeImage } from "electron";

// shortcut: hardcoded 16x16 bitmap placeholder, replace with app asset bundle before release
function createProgrammaticTrayIcon(): Electron.NativeImage {
  const size = 16;
  const raw = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - 7.5;
      const dy = y - 7.5;
      if (Math.sqrt(dx * dx + dy * dy) <= 6.2) {
        const px = (y * size + x) * 4;
        // BGRA byte order for nativeImage.createFromBitmap
        raw[px] = 248;
        raw[px + 1] = 189;
        raw[px + 2] = 56;
        raw[px + 3] = 255;
      }
    }
  }

  return nativeImage.createFromBitmap(raw, { width: size, height: size });
}

export interface TrayControllerActions {
  onOpenLibrary: () => void;
  onOpenSettings: () => void;
  onQuit: () => void;
}

export class TrayController {
  private tray: Tray | null = null;
  private readonly actions: TrayControllerActions;

  constructor(actions: TrayControllerActions) {
    this.actions = actions;
  }

  create(): void {
    if (this.tray) {
      return;
    }

    const icon = createProgrammaticTrayIcon();
    this.tray = new Tray(icon);
    this.tray.setToolTip("Tranquility");
    this.tray.on("click", () => {
      this.actions.onOpenSettings();
    });

    const template: MenuItemConstructorOptions[] = [
      { label: "Open Library", click: () => this.actions.onOpenLibrary() },
      { label: "Open Settings", click: () => this.actions.onOpenSettings() },
      { label: "Quit Tranquility", click: () => this.actions.onQuit() },
    ];
    const menu = Menu.buildFromTemplate(template);
    this.tray.setContextMenu(menu);
  }

  destroy(): void {
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }
}
