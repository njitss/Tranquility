import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type OverlayViewState,
  type ReadAloudCommand,
  type ReadAloudSleepTimerSnapshot,
} from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type TemplateItem = {
  label?: string;
  type?: string;
  icon?: unknown;
  disabled?: boolean;
  accelerator?: string;
  click?: (...args: unknown[]) => void;
  [key: string]: unknown;
};

type TemplateImageMock = {
  id: string;
  path: string;
  setTemplateImage: ReturnType<typeof vi.fn>;
};

const electronMocks = vi.hoisted(() => {
  const buildFromTemplate = vi.fn((template: TemplateItem[]) => ({ template }));
  const pathImages: TemplateImageMock[] = [];
  const createFromPath = vi.fn((path: string) => {
    const image: TemplateImageMock = {
      id: `template:${path}`,
      path,
      setTemplateImage: vi.fn(),
    };
    pathImages.push(image);
    return image;
  });
  const instances: MockTray[] = [];

  class MockTray {
    icon: unknown;
    setToolTip = vi.fn();
    setContextMenu = vi.fn();
    destroy = vi.fn();
    handlers: Record<string, () => void> = {};
    on = vi.fn((event: string, handler: () => void) => {
      this.handlers[event] = handler;
    });
    removeListener = vi.fn((event: string, handler: () => void) => {
      if (this.handlers[event] === handler) {
        delete this.handlers[event];
      }
    });

    constructor(icon: unknown) {
      this.icon = icon;
      instances.push(this);
    }
  }

  return {
    buildFromTemplate,
    createFromPath,
    pathImages,
    instances,
    MockTray,
  };
});

vi.mock("electron", () => ({
  Menu: {
    buildFromTemplate: electronMocks.buildFromTemplate,
  },
  Tray: electronMocks.MockTray,
  nativeImage: {
    createFromPath: electronMocks.createFromPath,
  },
}));

import {
  TrayController,
  type TrayControllerActions,
  type TrayStateStream,
} from "../src/main/windows/tray-controller.js";
import {
  type TrayTemplateIconName,
  createTrayIconFactory,
} from "../src/main/windows/tray-icons.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

function makeOverlay(overrides: Partial<OverlayViewState> = {}): OverlayViewState {
  return {
    phase: "idle",
    subtitle: null,
    sessionId: null,
    ownerBookId: null,
    sentenceIndex: null,
    totalSentences: null,
    activeWord: null,
    errorMessage: null,
    ...overrides,
  };
}

function playingOwnerOverlay(overrides: Partial<OverlayViewState> = {}): OverlayViewState {
  return makeOverlay({
    phase: "speaking",
    subtitle: "Sentence one.",
    sessionId: "sess-1",
    ownerBookId: "book-1",
    sentenceIndex: 0,
    totalSentences: 2,
    ...overrides,
  });
}

function createActions() {
  return {
    onOpenLibrary: vi.fn(),
    onOpenSettings: vi.fn(),
    onReloadApp: vi.fn(),
    onQuit: vi.fn(),
    onReadAloudCommand: vi.fn(),
  } satisfies TrayControllerActions;
}

function createStateStream(initial: OverlayViewState = makeOverlay()) {
  let current = initial;
  let listener: ((overlay: OverlayViewState) => void) | null = null;
  const unsubscribe = vi.fn();
  const subscribe = vi.fn((next: (overlay: OverlayViewState) => void) => {
    listener = next;
    return () => {
      unsubscribe();
      if (listener === next) {
        listener = null;
      }
    };
  });
  const stream: TrayStateStream = {
    getOverlay: () => current,
    subscribe,
  };
  return {
    stream,
    subscribe,
    unsubscribe,
    emit: (overlay: OverlayViewState) => {
      current = overlay;
      listener?.(overlay);
    },
  };
}

function lastTemplate(): TemplateItem[] {
  const template = electronMocks.buildFromTemplate.mock.calls.at(-1)?.[0];
  if (!template) {
    throw new Error("Expected a menu template to be built");
  }
  return template;
}

function labelsAndSeparators(template: TemplateItem[]): string[] {
  return template.map((item) => (item.type === "separator" ? "---" : (item.label ?? "")));
}

async function flushMacrotask() {
  await vi.advanceTimersByTimeAsync(0);
}

async function clickAndFlush(
  item: TemplateItem | undefined,
  event?: { preventDefault: () => void },
) {
  expect(item).toBeDefined();
  item?.click?.(undefined, undefined, event);
  await Promise.resolve();
  await Promise.resolve();
  await flushMacrotask();
}

describe("TrayController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    electronMocks.buildFromTemplate.mockClear();
    electronMocks.createFromPath.mockClear();
    electronMocks.pathImages.length = 0;
    electronMocks.instances.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the app icon and builds the hidden menu with Open Library, Open Settings, separator, and Quit", async () => {
    const actions = createActions();
    const controller = new TrayController(actions, { platform: "darwin" });
    controller.setOverlayState(makeOverlay({ phase: "idle" }));
    controller.create();

    expect(electronMocks.instances).toHaveLength(1);
    const trayInstance = electronMocks.instances[0];
    const appIcon = electronMocks.pathImages.find((image) =>
      image.path.endsWith("appTemplate.png"),
    );
    expect(trayInstance?.icon).toBe(appIcon);
    expect(appIcon?.setTemplateImage).toHaveBeenCalledWith(true);
    expect(trayInstance?.setToolTip).toHaveBeenCalledWith("Tranquility");

    expect(electronMocks.buildFromTemplate).toHaveBeenCalledTimes(1);
    const template = lastTemplate();
    expect(labelsAndSeparators(template)).toEqual([
      "Open Library",
      "Open Settings",
      "---",
      "Reload Tranquility",
      "Quit Tranquility",
    ]);
    expect(template.every((item) => item.icon === undefined)).toBe(true);
    expect(template.every((item) => item.disabled === undefined)).toBe(true);
    expect(template.every((item) => item.accelerator === undefined)).toBe(true);
    expect(trayInstance?.setContextMenu).toHaveBeenCalledWith({ template });

    const preventDefault = vi.fn();
    await clickAndFlush(template[0], { preventDefault });
    expect(actions.onOpenLibrary).toHaveBeenCalledTimes(1);
    expect(preventDefault).not.toHaveBeenCalled();

    await clickAndFlush(template[1]);
    expect(actions.onOpenSettings).toHaveBeenCalledTimes(1);

    await clickAndFlush(template[3]);
    expect(actions.onReloadApp).toHaveBeenCalledTimes(1);

    await clickAndFlush(template[4]);
    expect(actions.onQuit).toHaveBeenCalledTimes(1);

    trayInstance?.handlers.click?.();
    await Promise.resolve();
    await flushMacrotask();
    expect(actions.onOpenSettings).toHaveBeenCalledTimes(2);
  });

  it("uses the contrast-safe tile icon without template marking on Windows/Linux", () => {
    const controller = new TrayController(createActions(), {
      platform: "win32",
      assetDir: "/app/resources/tray",
    });
    controller.create();

    const trayInstance = electronMocks.instances[0];
    const tileIcon = electronMocks.pathImages.find((image) => image.path.endsWith("appTile.png"));
    expect(trayInstance?.icon).toBe(tileIcon);
    expect(tileIcon?.setTemplateImage).not.toHaveBeenCalled();
  });

  it("dispatching async menu actions logs failures without throwing", async () => {
    const actions = createActions();
    vi.mocked(actions.onReloadApp).mockRejectedValueOnce(new Error("reload failed"));
    vi.mocked(actions.onOpenLibrary).mockImplementationOnce(() => {
      throw new Error("library failed");
    });
    const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const controller = new TrayController(actions, { platform: "darwin" });
      controller.create();
      const template = lastTemplate();

      await clickAndFlush(template[0]);
      await clickAndFlush(template[3]);
      vi.mocked(actions.onOpenSettings).mockRejectedValueOnce(new Error("click failed"));
      electronMocks.instances[0]?.handlers.click?.();
      await Promise.resolve();
      await flushMacrotask();

      expect(stderrWrite).toHaveBeenCalledWith(
        expect.stringContaining("Tranquility tray Open Library action failed"),
      );
      expect(stderrWrite).toHaveBeenCalledWith(
        expect.stringContaining(
          "Tranquility tray Reload Tranquility action failed: Error: reload failed",
        ),
      );
      expect(stderrWrite).toHaveBeenCalledWith(
        expect.stringContaining(
          "Tranquility tray Open Settings action failed: Error: click failed",
        ),
      );
    } finally {
      stderrWrite.mockRestore();
    }
  });

  it("prepends the exact playing Reading Room playback block with template icons and async command callbacks", async () => {
    const actions = createActions();
    const controller = new TrayController(actions, { platform: "darwin" });
    controller.setOverlayState(playingOwnerOverlay());
    controller.create();

    const template = lastTemplate();
    expect(labelsAndSeparators(template)).toEqual([
      "Pause Read-Aloud",
      "Previous Paragraph",
      "Next Paragraph",
      "Previous Sentence",
      "Next Sentence",
      "Stop Read-Aloud",
      "---",
      "Open Library",
      "Open Settings",
      "---",
      "Reload Tranquility",
      "Quit Tranquility",
    ]);

    const iconExpectations: Array<[number, TrayTemplateIconName]> = [
      [0, "pause"],
      [1, "pilcrowLeft"],
      [2, "pilcrowRight"],
      [3, "sentencePrevious"],
      [4, "sentenceNext"],
      [5, "stop"],
    ];
    for (const [index, iconName] of iconExpectations) {
      const item = template[index];
      expect(item?.disabled).toBeUndefined();
      expect(item?.accelerator).toBeUndefined();
      expect(item?.icon).toBeDefined();
      const loaded = electronMocks.pathImages.find((image) =>
        image.path.endsWith(`${iconName}Template.png`),
      );
      expect(loaded).toBeDefined();
      expect(loaded?.setTemplateImage).toHaveBeenCalledWith(true);
      expect(item?.icon).toBe(loaded);
    }
    expect(
      template
        .slice(7)
        .filter((item) => item.type !== "separator")
        .every((item) => item.icon === undefined),
    ).toBe(true);

    const expectedCommands: ReadAloudCommand[] = [
      "toggle_play_pause",
      "previous_paragraph",
      "next_paragraph",
      "previous_sentence",
      "next_sentence",
      "stop",
    ];
    for (let i = 0; i < expectedCommands.length; i += 1) {
      const preventDefault = vi.fn();
      template[i]?.click?.(undefined, undefined, { preventDefault });
      expect(actions.onReadAloudCommand).toHaveBeenCalledTimes(i);
      await Promise.resolve();
      await Promise.resolve();
      expect(actions.onReadAloudCommand).toHaveBeenCalledTimes(i);
      await flushMacrotask();
      expect(actions.onReadAloudCommand).toHaveBeenLastCalledWith(expectedCommands[i]);
      expect(preventDefault).not.toHaveBeenCalled();
    }
  });

  it("uses Resume Read-Aloud and Play icon when paused, and hides Paragraph items for non-Reading Room sessions", () => {
    const actions = createActions();
    const stateStream = createStateStream();
    const controller = new TrayController(actions, {
      platform: "darwin",
      stateStream: stateStream.stream,
    });
    controller.create();

    stateStream.emit(
      makeOverlay({
        phase: "paused",
        subtitle: "Sentence one.",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 0,
        totalSentences: 2,
      }),
    );
    expect(labelsAndSeparators(lastTemplate())).toEqual([
      "Resume Read-Aloud",
      "Previous Paragraph",
      "Next Paragraph",
      "Previous Sentence",
      "Next Sentence",
      "Stop Read-Aloud",
      "---",
      "Open Library",
      "Open Settings",
      "---",
      "Reload Tranquility",
      "Quit Tranquility",
    ]);
    expect(electronMocks.pathImages.some((image) => image.path.endsWith("playTemplate.png"))).toBe(
      true,
    );

    stateStream.emit(
      makeOverlay({
        phase: "speaking",
        subtitle: "MCP text.",
        sessionId: "sess-generic",
        ownerBookId: null,
        sentenceIndex: 0,
        totalSentences: 1,
      }),
    );
    expect(labelsAndSeparators(lastTemplate())).toEqual([
      "Pause Read-Aloud",
      "Previous Sentence",
      "Next Sentence",
      "Stop Read-Aloud",
      "---",
      "Open Library",
      "Open Settings",
      "---",
      "Reload Tranquility",
      "Quit Tranquility",
    ]);

    stateStream.emit(
      makeOverlay({
        phase: "paused",
        subtitle: "MCP text.",
        sessionId: "sess-generic",
        ownerBookId: null,
        sentenceIndex: 0,
        totalSentences: 1,
      }),
    );
    expect(labelsAndSeparators(lastTemplate())).toEqual([
      "Resume Read-Aloud",
      "Previous Sentence",
      "Next Sentence",
      "Stop Read-Aloud",
      "---",
      "Open Library",
      "Open Settings",
      "---",
      "Reload Tranquility",
      "Quit Tranquility",
    ]);
  });

  it("rebuilds only when derived hidden/playing/paused state or Reading Room ownership changes", () => {
    const actions = createActions();
    const stateStream = createStateStream();
    const controller = new TrayController(actions, {
      platform: "darwin",
      stateStream: stateStream.stream,
    });
    controller.create();
    expect(electronMocks.buildFromTemplate).toHaveBeenCalledTimes(1);

    stateStream.emit(playingOwnerOverlay({ subtitle: "Sentence one.", sentenceIndex: 0 }));
    expect(electronMocks.buildFromTemplate).toHaveBeenCalledTimes(2);

    // Sentence/subtitle/progress updates do not rebuild the menu.
    stateStream.emit(playingOwnerOverlay({ subtitle: "Sentence two.", sentenceIndex: 1 }));
    stateStream.emit(playingOwnerOverlay({ subtitle: "Sentence three.", sentenceIndex: 2 }));
    expect(electronMocks.buildFromTemplate).toHaveBeenCalledTimes(2);

    stateStream.emit(
      playingOwnerOverlay({ phase: "paused", subtitle: "Sentence three.", sentenceIndex: 2 }),
    );
    expect(electronMocks.buildFromTemplate).toHaveBeenCalledTimes(3);
    stateStream.emit(
      playingOwnerOverlay({ phase: "paused", subtitle: "Sentence four.", sentenceIndex: 3 }),
    );
    expect(electronMocks.buildFromTemplate).toHaveBeenCalledTimes(3);

    // Owner scope change while remaining playing rebuilds to hide/show Paragraph items.
    stateStream.emit(
      makeOverlay({
        phase: "speaking",
        subtitle: "Generic.",
        sessionId: "sess-other",
        ownerBookId: null,
        sentenceIndex: 0,
        totalSentences: 1,
      }),
    );
    expect(electronMocks.buildFromTemplate).toHaveBeenCalledTimes(4);

    stateStream.emit(makeOverlay({ phase: "idle" }));
    expect(electronMocks.buildFromTemplate).toHaveBeenCalledTimes(5);
    // Hidden-to-hidden updates keep the same context menu.
    stateStream.emit(makeOverlay({ phase: "recording", subtitle: "Listening..." }));
    stateStream.emit(makeOverlay({ phase: "transcribing", subtitle: "Transcribing..." }));
    stateStream.emit(
      makeOverlay({ phase: "speaking", sessionId: null, subtitle: "Preparing speech…" }),
    );
    stateStream.emit(makeOverlay({ phase: "error", sessionId: "sess-1", errorMessage: "Failed" }));
    expect(electronMocks.buildFromTemplate).toHaveBeenCalledTimes(5);

    const trayInstance = electronMocks.instances[0];
    expect(trayInstance?.setContextMenu).toHaveBeenCalledTimes(5);
  });

  it("shows a disabled non-interactive sleep timer status line while armed and updates ticking copy", () => {
    const actions = createActions();
    let timer: ReadAloudSleepTimerSnapshot = {
      ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
      mode: "15m",
      remainingMs: 14 * 60 * 1000 + 52 * 1000,
      ownerBookId: "book-1",
      ownerSessionId: "sess-1",
      playback: "speaking",
      available: true,
      lastChange: "armed",
    };
    let timerListener: ((snapshot: ReadAloudSleepTimerSnapshot) => void) | null = null;
    const unsubscribeTimer = vi.fn();
    const controller = new TrayController(actions, {
      platform: "darwin",
      stateStream: {
        getOverlay: () => playingOwnerOverlay(),
        subscribe: () => () => {},
        getReadAloudTimer: () => timer,
        subscribeReadAloudTimer: (listener) => {
          timerListener = listener;
          return () => unsubscribeTimer();
        },
      },
    });
    controller.create();

    let template = lastTemplate();
    expect(labelsAndSeparators(template)).toEqual([
      "Pause Read-Aloud",
      "Previous Paragraph",
      "Next Paragraph",
      "Previous Sentence",
      "Next Sentence",
      "Stop Read-Aloud",
      "Sleep timer: 14:52 remaining",
      "---",
      "Open Library",
      "Open Settings",
      "---",
      "Reload Tranquility",
      "Quit Tranquility",
    ]);
    const statusItem = template.find((item) => item.label === "Sleep timer: 14:52 remaining");
    expect(statusItem?.enabled).toBe(false);
    expect(statusItem?.click).toBeUndefined();

    const buildsBeforeTick = electronMocks.buildFromTemplate.mock.calls.length;
    timer = { ...timer, remainingMs: 14 * 60 * 1000 + 51 * 1000 };
    timerListener?.(timer);
    expect(electronMocks.buildFromTemplate.mock.calls.length).toBe(buildsBeforeTick + 1);
    expect(labelsAndSeparators(lastTemplate())).toContain("Sleep timer: 14:51 remaining");

    timer = {
      ...timer,
      mode: "end-of-chapter",
      remainingMs: null,
      endOfChapter: { chapterKey: "ch-2", isFinalChapter: false },
    };
    timerListener?.(timer);
    expect(labelsAndSeparators(lastTemplate())).toContain("Sleep timer: ends with this chapter");

    timer = { ...DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT };
    timerListener?.(timer);
    template = lastTemplate();
    expect(labelsAndSeparators(template)).toEqual([
      "Pause Read-Aloud",
      "Previous Paragraph",
      "Next Paragraph",
      "Previous Sentence",
      "Next Sentence",
      "Stop Read-Aloud",
      "---",
      "Open Library",
      "Open Settings",
      "---",
      "Reload Tranquility",
      "Quit Tranquility",
    ]);
    controller.destroy();
    expect(unsubscribeTimer).toHaveBeenCalledTimes(1);
  });

  it("hides the whole playback block and its separator for loading, preparing, error, and Dictation states", () => {
    const hiddenStates: OverlayViewState[] = [
      makeOverlay({ phase: "idle" }),
      makeOverlay({ phase: "recording", subtitle: "Listening..." }),
      makeOverlay({ phase: "transcribing", subtitle: "Transcribing..." }),
      makeOverlay({
        phase: "speaking",
        subtitle: "Preparing speech…",
        sessionId: "sess-1",
        ownerBookId: "book-1",
      }),
      makeOverlay({
        phase: "speaking",
        subtitle: "Loading...",
        sessionId: null,
        ownerBookId: "book-1",
      }),
      makeOverlay({
        phase: "error",
        sessionId: "sess-1",
        errorMessage: "Synthesis failed",
      }),
    ];

    for (const hidden of hiddenStates) {
      electronMocks.buildFromTemplate.mockClear();
      electronMocks.instances.length = 0;
      const controller = new TrayController(createActions(), { platform: "darwin" });
      controller.setOverlayState(hidden);
      controller.create();
      const template = lastTemplate();
      expect(labelsAndSeparators(template)).toEqual([
        "Open Library",
        "Open Settings",
        "---",
        "Reload Tranquility",
        "Quit Tranquility",
      ]);
      expect(template.some((item) => item.disabled === true)).toBe(false);
      expect(
        template.some((item) =>
          ["Pause Read-Aloud", "Resume Read-Aloud", "Stop Read-Aloud"].includes(item.label ?? ""),
        ),
      ).toBe(false);
      controller.destroy();
    }
  });

  it("renders identical labels text-only on Windows and Linux using the tile tray icon", () => {
    const darwin = new TrayController(createActions(), { platform: "darwin" });
    darwin.setOverlayState(playingOwnerOverlay());
    darwin.create();
    const darwinLabels = labelsAndSeparators(lastTemplate());
    darwin.destroy();

    for (const platform of ["win32", "linux"] as const) {
      electronMocks.buildFromTemplate.mockClear();
      electronMocks.createFromPath.mockClear();
      electronMocks.instances.length = 0;
      const controller = new TrayController(createActions(), { platform });
      controller.setOverlayState(playingOwnerOverlay());
      controller.create();

      const template = lastTemplate();
      expect(labelsAndSeparators(template)).toEqual(darwinLabels);
      expect(template.every((item) => item.icon === undefined)).toBe(true);
      expect(electronMocks.createFromPath).toHaveBeenCalledTimes(1);
      expect(electronMocks.createFromPath).toHaveBeenCalledWith("appTile.png");
      controller.destroy();
    }
  });

  it("ignores duplicate create calls and cleans up subscriptions, listeners, and tray on destroy", () => {
    const actions = createActions();
    const stateStream = createStateStream();
    const controller = new TrayController(actions, {
      platform: "darwin",
      stateStream: stateStream.stream,
    });

    controller.create();
    controller.create();

    expect(electronMocks.instances).toHaveLength(1);
    expect(stateStream.subscribe).toHaveBeenCalledTimes(1);
    expect(electronMocks.buildFromTemplate).toHaveBeenCalledTimes(1);

    const trayInstance = electronMocks.instances[0];
    const clickHandler = trayInstance?.handlers.click;
    expect(clickHandler).toBeTypeOf("function");

    controller.destroy();
    expect(stateStream.unsubscribe).toHaveBeenCalledTimes(1);
    expect(trayInstance?.removeListener).toHaveBeenCalledWith("click", clickHandler);
    expect(trayInstance?.handlers.click).toBeUndefined();
    expect(trayInstance?.destroy).toHaveBeenCalledTimes(1);

    controller.destroy();
    expect(stateStream.unsubscribe).toHaveBeenCalledTimes(1);
    expect(trayInstance?.destroy).toHaveBeenCalledTimes(1);
  });

  it("loads 16x16/32x32 (@2x) Lucide-derived template PNG assets through the nativeImage factory and packages them", () => {
    const resourcesDir = join(__dirname, "../resources/tray");
    const iconNames: TrayTemplateIconName[] = [
      "play",
      "pause",
      "pilcrowLeft",
      "pilcrowRight",
      "sentencePrevious",
      "sentenceNext",
      "stop",
    ];
    for (const name of iconNames) {
      for (const [suffix, size] of [
        ["Template", 16],
        ["Template@2x", 32],
      ] as const) {
        const png = readFileSync(join(resourcesDir, `${name}${suffix}.png`));
        expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
        expect(png.readUInt32BE(16)).toBe(size);
        expect(png.readUInt32BE(20)).toBe(size);
      }
    }

    for (const [name, size] of [
      ["appTemplate", 16],
      ["appTemplate@2x", 32],
      ["appTile", 16],
      ["appTile@2x", 32],
    ] as const) {
      const png = readFileSync(join(resourcesDir, `${name}.png`));
      expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(png.readUInt32BE(16)).toBe(size);
      expect(png.readUInt32BE(20)).toBe(size);
    }

    const factory = createTrayIconFactory("/app/resources/tray", "darwin");
    const image = factory.createTemplateIcon("play");
    expect(electronMocks.createFromPath).toHaveBeenCalledWith(
      "/app/resources/tray/playTemplate.png",
    );
    expect(image.setTemplateImage).toHaveBeenCalledWith(true);

    electronMocks.createFromPath.mockClear();
    const appIcon = factory.createAppIcon();
    expect(electronMocks.createFromPath).toHaveBeenCalledWith(
      "/app/resources/tray/appTemplate.png",
    );
    expect(appIcon).toBe(electronMocks.pathImages.at(-1));
    expect(electronMocks.pathImages.at(-1)?.setTemplateImage).toHaveBeenCalledWith(true);

    electronMocks.createFromPath.mockClear();
    const winFactory = createTrayIconFactory("/app/resources/tray", "win32");
    const tileIcon = winFactory.createAppIcon();
    expect(electronMocks.createFromPath).toHaveBeenCalledWith("/app/resources/tray/appTile.png");
    expect(tileIcon).toBe(electronMocks.pathImages.at(-1));
    expect(electronMocks.pathImages.at(-1)?.setTemplateImage).not.toHaveBeenCalled();

    const builderConfig = readFileSync(join(__dirname, "../electron-builder.yml"), "utf-8");
    expect(builderConfig).toContain("extraResources:");
    expect(builderConfig).toContain("from: resources/tray");
    expect(builderConfig).toContain("to: tray");
  });
});
