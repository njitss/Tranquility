import type { OverlayViewState, ReadAloudCommand } from "@tranquility/shared";
import { Menu, type MenuItemConstructorOptions, Tray } from "electron";
import {
  type TrayIconFactory,
  type TrayTemplateIconName,
  createTrayIconFactory,
} from "./tray-icons.js";

const PREPARING_OVERLAY_SUBTITLE = "Preparing speech...";

export type TrayPlaybackDisplayState = "hidden" | "playing" | "paused";

export function deriveTrayPlaybackDisplayState(
  overlay: OverlayViewState | null | undefined,
): TrayPlaybackDisplayState {
  if (!overlay) {
    return "hidden";
  }
  if (overlay.phase === "paused") {
    return "paused";
  }
  if (overlay.phase !== "speaking") {
    return "hidden";
  }
  if (overlay.sessionId === null || overlay.subtitle === PREPARING_OVERLAY_SUBTITLE) {
    return "hidden";
  }
  return "playing";
}

function hasReadingRoomOwner(overlay: OverlayViewState | null | undefined): boolean {
  return typeof overlay?.ownerBookId === "string" && overlay.ownerBookId.trim().length > 0;
}

export interface TrayStateStream {
  getOverlay(): OverlayViewState;
  subscribe(listener: (overlay: OverlayViewState) => void): () => void;
}

export interface TrayControllerActions {
  onOpenLibrary: () => void;
  onOpenSettings: () => void;
  onQuit: () => void;
  onReadAloudCommand: (command: ReadAloudCommand) => void;
}

export interface TrayControllerOptions {
  platform?: NodeJS.Platform;
  assetDir?: string;
  iconFactory?: TrayIconFactory;
  stateStream?: TrayStateStream;
}

export class TrayController {
  private tray: Tray | null = null;
  private readonly actions: TrayControllerActions;
  private readonly platform: NodeJS.Platform;
  private readonly iconFactory: TrayIconFactory;
  private readonly stateStream?: TrayStateStream;
  private readonly templateIcons = new Map<TrayTemplateIconName, Electron.NativeImage>();
  private unsubscribeState: (() => void) | null = null;
  private clickHandler: (() => void) | null = null;
  private currentOverlay: OverlayViewState | null = null;
  private appliedMenuKey: string | null = null;

  constructor(actions: TrayControllerActions, options: TrayControllerOptions = {}) {
    this.actions = actions;
    this.platform = options.platform ?? process.platform;
    this.iconFactory = options.iconFactory ?? createTrayIconFactory(options.assetDir ?? "");
    this.stateStream = options.stateStream;
  }

  create(): void {
    if (this.tray) {
      return;
    }

    this.tray = new Tray(this.iconFactory.createAppIcon());
    this.tray.setToolTip("Tranquility");
    this.clickHandler = () => {
      this.actions.onOpenSettings();
    };
    this.tray.on("click", this.clickHandler);

    if (this.stateStream) {
      this.currentOverlay = this.stateStream.getOverlay();
      this.unsubscribeState = this.stateStream.subscribe((overlay) => {
        this.setOverlayState(overlay);
      });
    }

    this.syncContextMenu();
  }

  setOverlayState(overlay: OverlayViewState): void {
    this.currentOverlay = overlay;
    this.syncContextMenu();
  }

  destroy(): void {
    this.unsubscribeState?.();
    this.unsubscribeState = null;

    const tray = this.tray;
    this.tray = null;
    if (tray) {
      if (this.clickHandler) {
        tray.removeListener("click", this.clickHandler);
      }
      tray.destroy();
    }

    this.clickHandler = null;
    this.appliedMenuKey = null;
    this.templateIcons.clear();
  }

  private syncContextMenu(): void {
    if (!this.tray) {
      return;
    }

    const playbackState = deriveTrayPlaybackDisplayState(this.currentOverlay);
    const includeParagraphs = hasReadingRoomOwner(this.currentOverlay);
    const menuKey =
      playbackState === "hidden"
        ? "hidden"
        : `${playbackState}:${includeParagraphs ? "paragraphs" : "sentences"}`;
    if (menuKey === this.appliedMenuKey) {
      return;
    }
    this.appliedMenuKey = menuKey;

    const template = this.buildMenuTemplate(playbackState, includeParagraphs);
    this.tray.setContextMenu(Menu.buildFromTemplate(template));
  }

  private buildMenuTemplate(
    playbackState: TrayPlaybackDisplayState,
    includeParagraphs: boolean,
  ): MenuItemConstructorOptions[] {
    const template: MenuItemConstructorOptions[] = [];

    if (playbackState !== "hidden") {
      const isPlaying = playbackState === "playing";
      template.push(
        this.playbackItem(
          isPlaying ? "Pause Read-Aloud" : "Resume Read-Aloud",
          "toggle_play_pause",
          isPlaying ? "pause" : "play",
        ),
      );
      if (includeParagraphs) {
        template.push(
          this.playbackItem("Previous Paragraph", "previous_paragraph", "pilcrowLeft"),
          this.playbackItem("Next Paragraph", "next_paragraph", "pilcrowRight"),
        );
      }
      template.push(
        this.playbackItem("Previous Sentence", "previous_sentence", "sentencePrevious"),
        this.playbackItem("Next Sentence", "next_sentence", "sentenceNext"),
        this.playbackItem("Stop Read-Aloud", "stop", "stop"),
        { type: "separator" },
      );
    }

    template.push(
      {
        label: "Open Library",
        click: () => this.dispatchAsync(() => this.actions.onOpenLibrary()),
      },
      {
        label: "Open Settings",
        click: () => this.dispatchAsync(() => this.actions.onOpenSettings()),
      },
      { type: "separator" },
      {
        label: "Quit Tranquility",
        click: () => this.dispatchAsync(() => this.actions.onQuit()),
      },
    );

    return template;
  }

  private playbackItem(
    label: string,
    command: ReadAloudCommand,
    iconName: TrayTemplateIconName,
  ): MenuItemConstructorOptions {
    const item: MenuItemConstructorOptions = {
      label,
      click: () => this.dispatchAsync(() => this.actions.onReadAloudCommand(command)),
    };
    if (this.platform === "darwin") {
      item.icon = this.getTemplateIcon(iconName);
    }
    // Native context menus on Windows/Linux paint bitmap icons verbatim, so monochrome
    // template art cannot guarantee contrast across light/dark menu themes; labels carry controls there.
    return item;
  }

  private getTemplateIcon(name: TrayTemplateIconName): Electron.NativeImage {
    let icon = this.templateIcons.get(name);
    if (!icon) {
      icon = this.iconFactory.createTemplateIcon(name);
      this.templateIcons.set(name, icon);
    }
    return icon;
  }

  private dispatchAsync(callback: () => void): void {
    queueMicrotask(callback);
  }
}
