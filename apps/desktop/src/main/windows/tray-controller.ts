import {
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type OverlayViewState,
  type ReadAloudCommand,
  type ReadAloudSleepTimerSnapshot,
  formatReadAloudSleepTimerRemaining,
} from "@tranquility/shared";
import { Menu, type MenuItemConstructorOptions, Tray } from "electron";
import {
  type TrayIconFactory,
  type TrayTemplateIconName,
  createTrayIconFactory,
} from "./tray-icons.js";

const PREPARING_OVERLAY_SUBTITLE = "Preparing speech…";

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

export function formatTraySleepTimerStatus(
  snapshot: ReadAloudSleepTimerSnapshot | null | undefined,
): string | null {
  if (!snapshot || snapshot.mode === "off") {
    return null;
  }
  if (snapshot.mode === "end-of-chapter") {
    return "Sleep timer: ends with this chapter";
  }
  return `Sleep timer: ${formatReadAloudSleepTimerRemaining(snapshot.remainingMs)} remaining`;
}

export interface TrayStateStream {
  getOverlay(): OverlayViewState;
  subscribe(listener: (overlay: OverlayViewState) => void): () => void;
  getReadAloudTimer?(): ReadAloudSleepTimerSnapshot;
  subscribeReadAloudTimer?(listener: (snapshot: ReadAloudSleepTimerSnapshot) => void): () => void;
}

export interface TrayControllerActions {
  onOpenLibrary: () => void | Promise<void>;
  onOpenSettings: () => void | Promise<void>;
  onReloadApp: () => void | Promise<void>;
  onQuit: () => void | Promise<void>;
  onReadAloudCommand: (command: ReadAloudCommand) => void | Promise<void>;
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
  private unsubscribeTimer: (() => void) | null = null;
  private clickHandler: (() => void) | null = null;
  private currentOverlay: OverlayViewState | null = null;
  private currentTimer: ReadAloudSleepTimerSnapshot = DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT;
  private appliedMenuKey: string | null = null;

  constructor(actions: TrayControllerActions, options: TrayControllerOptions = {}) {
    this.actions = actions;
    this.platform = options.platform ?? process.platform;
    this.iconFactory =
      options.iconFactory ?? createTrayIconFactory(options.assetDir ?? "", this.platform);
    this.stateStream = options.stateStream;
  }

  create(): void {
    if (this.tray) {
      return;
    }

    this.tray = new Tray(this.iconFactory.createAppIcon());
    this.tray.setToolTip("Tranquility");
    this.clickHandler = () => {
      this.dispatchAsync("Open Settings", () => this.actions.onOpenSettings());
    };
    this.tray.on("click", this.clickHandler);

    if (this.stateStream) {
      this.currentOverlay = this.stateStream.getOverlay();
      this.unsubscribeState = this.stateStream.subscribe((overlay) => {
        this.setOverlayState(overlay);
      });
      this.currentTimer =
        this.stateStream.getReadAloudTimer?.() ?? DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT;
      this.unsubscribeTimer =
        this.stateStream.subscribeReadAloudTimer?.((snapshot) => {
          this.setReadAloudTimerState(snapshot);
        }) ?? null;
    }

    this.syncContextMenu();
  }

  setOverlayState(overlay: OverlayViewState): void {
    this.currentOverlay = overlay;
    this.syncContextMenu();
  }

  setReadAloudTimerState(snapshot: ReadAloudSleepTimerSnapshot): void {
    this.currentTimer = snapshot;
    this.syncContextMenu();
  }

  destroy(): void {
    this.unsubscribeState?.();
    this.unsubscribeState = null;
    this.unsubscribeTimer?.();
    this.unsubscribeTimer = null;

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
    const timerStatus = formatTraySleepTimerStatus(this.currentTimer);
    const menuKey =
      playbackState === "hidden"
        ? `hidden:${timerStatus ?? "off"}`
        : `${playbackState}:${includeParagraphs ? "paragraphs" : "sentences"}:${timerStatus ?? "off"}`;
    if (menuKey === this.appliedMenuKey) {
      return;
    }
    this.appliedMenuKey = menuKey;

    const template = this.buildMenuTemplate(playbackState, includeParagraphs, timerStatus);
    this.tray.setContextMenu(Menu.buildFromTemplate(template));
  }

  private buildMenuTemplate(
    playbackState: TrayPlaybackDisplayState,
    includeParagraphs: boolean,
    timerStatus: string | null,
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
      );
      if (timerStatus) {
        template.push({ label: timerStatus, enabled: false });
      }
      template.push({ type: "separator" });
    } else if (timerStatus) {
      template.push({ label: timerStatus, enabled: false }, { type: "separator" });
    }

    template.push(
      {
        label: "Open Library",
        click: () => this.dispatchAsync("Open Library", () => this.actions.onOpenLibrary()),
      },
      {
        label: "Open Settings",
        click: () => this.dispatchAsync("Open Settings", () => this.actions.onOpenSettings()),
      },
      { type: "separator" },
      {
        label: "Reload Tranquility",
        click: () => this.dispatchAsync("Reload Tranquility", () => this.actions.onReloadApp()),
      },
      {
        label: "Quit Tranquility",
        click: () => this.dispatchAsync("Quit Tranquility", () => this.actions.onQuit()),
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
      click: () => this.dispatchAsync(label, () => this.actions.onReadAloudCommand(command)),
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

  private dispatchAsync(label: string, callback: () => void | Promise<void>): void {
    setTimeout(() => {
      void Promise.resolve()
        .then(callback)
        .catch((err) => {
          process.stderr.write(`Tranquility tray ${label} action failed: ${String(err)}\n`);
        });
    }, 0);
  }
}
