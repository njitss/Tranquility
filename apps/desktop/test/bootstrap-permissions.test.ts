import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type PermissionRequestHandler = (
  webContents: { getURL?: () => string } | null,
  permission: string,
  callback: (granted: boolean) => void,
  details?: { mediaTypes?: string[]; isMainFrame?: boolean; requestingUrl?: string },
) => void;

const electronMocks = vi.hoisted(() => {
  let permissionHandler: PermissionRequestHandler | null = null;
  const getMediaAccessStatus = vi.fn((_mediaType: string) => "not-determined");
  const askForMediaAccess = vi.fn(async (_mediaType: string) => true);
  const isTrustedAccessibilityClient = vi.fn((_prompt: boolean) => true);
  const setPermissionRequestHandler = vi.fn((handler: PermissionRequestHandler | null) => {
    permissionHandler = handler;
  });
  const registerGlobalShortcut = vi.fn((_accelerator: string, _callback: () => void) => true);
  const unregisterGlobalShortcut = vi.fn((_accelerator: string) => undefined);
  const openExternal = vi.fn(async (_url: string) => undefined);
  const spawnMock = vi.fn();

  return {
    getMediaAccessStatus,
    askForMediaAccess,
    isTrustedAccessibilityClient,
    setPermissionRequestHandler,
    registerGlobalShortcut,
    unregisterGlobalShortcut,
    openExternal,
    spawnMock,
    getPermissionHandler: () => permissionHandler,
    resetHandler: () => {
      permissionHandler = null;
    },
  };
});

vi.mock("electron", () => ({
  systemPreferences: {
    getMediaAccessStatus: electronMocks.getMediaAccessStatus,
    askForMediaAccess: electronMocks.askForMediaAccess,
    isTrustedAccessibilityClient: electronMocks.isTrustedAccessibilityClient,
  },
  session: {
    defaultSession: {
      setPermissionRequestHandler: electronMocks.setPermissionRequestHandler,
    },
  },
  globalShortcut: {
    register: electronMocks.registerGlobalShortcut,
    unregister: electronMocks.unregisterGlobalShortcut,
  },
  shell: {
    openExternal: electronMocks.openExternal,
  },
}));

vi.mock("node:child_process", () => ({
  spawn: (...args: unknown[]) => electronMocks.spawnMock(...args),
}));

import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  FakeHotkeyAdapter,
  FakeSelectionCaptureAdapter,
  RecordingTextInjectorAdapter,
} from "../src/main/adapters/mocks.js";
import {
  ACCESSIBILITY_SETTINGS_URL,
  AppleDictationEngine,
  DarwinHotkeyAdapter,
  DarwinNowPlayingAdapter,
  DarwinSelectionCaptureAdapter,
  DarwinTextInjectorAdapter,
  INPUT_MONITORING_SETTINGS_URL,
  SPEECH_RECOGNITION_SETTINGS_URL,
} from "../src/main/adapters/platform/darwin.js";
import {
  createAdaptersForRuntime,
  createDictationEngineForRuntime,
  createNowPlayingAdapterForRuntime,
  resolveMacHelperPath,
} from "../src/main/bootstrap.js";
import { MockDictationEngine } from "../src/main/core/dictation-engine.js";

class FakeHelperCheckChild extends EventEmitter {
  public stdout = new EventEmitter();
  public stderr = new EventEmitter();
  public stdin = { end: vi.fn(), write: vi.fn() };
  public kill = vi.fn((signal?: NodeJS.Signals | number): boolean => {
    this.emit("exit", null, typeof signal === "string" ? signal : "SIGTERM");
    return true;
  });
}

function mockHelperCheck(
  payload: { accessibility: boolean; inputMonitoring: boolean; postEvent: boolean } | null,
  options: {
    speechRecognitionStatus?: "granted" | "denied" | "prompt" | "restricted";
    requestResult?: "granted" | "denied";
  } = {},
) {
  const speechRecognitionStatus = options.speechRecognitionStatus ?? "prompt";
  const requestResult =
    options.requestResult ?? (speechRecognitionStatus === "granted" ? "granted" : "denied");
  electronMocks.spawnMock.mockImplementation((_command: unknown, args?: unknown) => {
    const child = new FakeHelperCheckChild();
    if (payload && Array.isArray(args) && args[0] === "check") {
      queueMicrotask(() => {
        child.stdout.emit("data", Buffer.from(`${JSON.stringify(payload)}\n`));
      });
    } else if (Array.isArray(args) && args[0] === "check") {
      queueMicrotask(() => {
        child.emit("error", Object.assign(new Error("helper unavailable"), { code: "ENOENT" }));
      });
    } else if (Array.isArray(args) && args[0] === "dictation-check") {
      queueMicrotask(() => {
        if (payload === null) {
          child.emit("error", Object.assign(new Error("helper unavailable"), { code: "ENOENT" }));
          return;
        }
        child.stdout.emit(
          "data",
          Buffer.from(
            `${JSON.stringify({
              type: "capabilities",
              protocolVersion: 1,
              requestedLocale: "auto",
              locale: "en-US",
              engine: "apple-speech",
              api: "speech-analyzer",
              engineAvailable: true,
              localeSupported: true,
              localeInstalled: true,
              assetStatus: "installed",
              microphoneStatus: "granted",
              speechRecognitionStatus,
              maxReservedLocales: 5,
              reason: null,
              supportedLanguages: [],
            })}\n`,
          ),
        );
      });
    } else if (Array.isArray(args) && args[0] === "dictation-request-speech") {
      queueMicrotask(() => {
        child.stdout.emit(
          "data",
          Buffer.from(
            `${JSON.stringify({
              type: "result",
              protocolVersion: 1,
              status: requestResult,
            })}\n`,
          ),
        );
      });
    }
    return child as unknown as ChildProcess;
  });
}

describe("bootstrap macOS microphone permissions", () => {
  beforeEach(() => {
    electronMocks.getMediaAccessStatus.mockReset();
    electronMocks.getMediaAccessStatus.mockReturnValue("not-determined");
    electronMocks.askForMediaAccess.mockReset();
    electronMocks.askForMediaAccess.mockResolvedValue(true);
    electronMocks.isTrustedAccessibilityClient.mockReset();
    electronMocks.isTrustedAccessibilityClient.mockReturnValue(true);
    electronMocks.setPermissionRequestHandler.mockClear();
    electronMocks.registerGlobalShortcut.mockClear();
    electronMocks.unregisterGlobalShortcut.mockClear();
    electronMocks.openExternal.mockReset();
    electronMocks.openExternal.mockResolvedValue(undefined);
    electronMocks.spawnMock.mockReset();
    mockHelperCheck({ accessibility: true, inputMonitoring: true, postEvent: true });
    electronMocks.resetHandler();
    Reflect.deleteProperty(process.env, "TRANQUILITY_E2E_HEADLESS");
    Reflect.deleteProperty(process.env, "TRANQUILITY_MIC_PERMISSION");
  });

  afterEach(() => {
    Reflect.deleteProperty(process.env, "TRANQUILITY_E2E_HEADLESS");
    Reflect.deleteProperty(process.env, "TRANQUILITY_MIC_PERMISSION");
  });

  it("wires real macOS systemPreferences and session.defaultSession.setPermissionRequestHandler in live darwin mode", async () => {
    const adapters = createAdaptersForRuntime(false, "darwin", { helperPath: "/fake/helper" });

    expect(electronMocks.setPermissionRequestHandler).toHaveBeenCalledTimes(1);
    const handler = electronMocks.getPermissionHandler();
    expect(handler).toBeTypeOf("function");

    // Status mapping: not-determined -> prompt, granted -> granted, denied/restricted -> denied
    mockHelperCheck({ accessibility: true, inputMonitoring: false, postEvent: true });
    electronMocks.getMediaAccessStatus.mockReturnValueOnce("not-determined");
    await expect(adapters.permissions.checkPermissions()).resolves.toEqual({
      microphone: "prompt",
      accessibility: "granted",
      speechRecognition: "prompt",
      inputMonitoring: "prompt",
      postEvent: "granted",
    });
    expect(electronMocks.isTrustedAccessibilityClient).toHaveBeenCalledWith(false);
    expect(electronMocks.isTrustedAccessibilityClient).not.toHaveBeenCalledWith(true);
    expect(electronMocks.spawnMock).toHaveBeenCalledWith(
      expect.any(String),
      ["check"],
      expect.objectContaining({ shell: false }),
    );

    electronMocks.getMediaAccessStatus.mockReturnValueOnce("restricted");
    electronMocks.isTrustedAccessibilityClient.mockReturnValueOnce(false);
    mockHelperCheck({ accessibility: false, inputMonitoring: false, postEvent: false });
    await expect(adapters.permissions.checkPermissions()).resolves.toEqual({
      microphone: "denied",
      accessibility: "prompt",
      speechRecognition: "prompt",
      inputMonitoring: "prompt",
      postEvent: "prompt",
    });
    expect(electronMocks.askForMediaAccess).not.toHaveBeenCalled();
    expect(electronMocks.openExternal).not.toHaveBeenCalled();

    // requestMicrophonePermission calls askForMediaAccess only when not-determined
    electronMocks.getMediaAccessStatus.mockReturnValueOnce("not-determined");
    electronMocks.askForMediaAccess.mockResolvedValueOnce(true);
    await expect(adapters.permissions.requestMicrophonePermission()).resolves.toBe("granted");
    expect(electronMocks.askForMediaAccess).toHaveBeenCalledWith("microphone");

    electronMocks.askForMediaAccess.mockClear();
    electronMocks.getMediaAccessStatus.mockReturnValueOnce("denied");
    await expect(adapters.permissions.requestMicrophonePermission()).resolves.toBe("denied");
    expect(electronMocks.askForMediaAccess).not.toHaveBeenCalled();

    // Session permission handler: allows main-frame trusted file:// or dev-server audio media only
    electronMocks.getMediaAccessStatus.mockReturnValueOnce("not-determined");
    electronMocks.askForMediaAccess.mockResolvedValueOnce(true);
    const appWebContents = { getURL: () => "file:///app/index.html" };
    const audioResult = await new Promise<boolean>((resolve) => {
      handler?.(appWebContents, "media", resolve, {
        mediaTypes: ["audio"],
        isMainFrame: true,
      });
    });
    expect(audioResult).toBe(true);

    // Denies when OS user rejects askForMediaAccess
    electronMocks.getMediaAccessStatus.mockReturnValueOnce("not-determined");
    electronMocks.askForMediaAccess.mockResolvedValueOnce(false);
    const userDeniedResult = await new Promise<boolean>((resolve) => {
      handler?.(appWebContents, "media", resolve, {
        mediaTypes: ["audio"],
        isMainFrame: true,
      });
    });
    expect(userDeniedResult).toBe(false);

    // Rejects subframes (e.g. untrusted EPUB iframes), blob:, https:, mixed audio+video, and empty/missing mediaTypes
    for (const [wc, details] of [
      [appWebContents, { mediaTypes: ["audio"], isMainFrame: false }],
      [
        appWebContents,
        { mediaTypes: ["audio"], isMainFrame: true, requestingUrl: "blob:file:///1" },
      ],
      [
        appWebContents,
        { mediaTypes: ["audio"], isMainFrame: true, requestingUrl: "https://evil.example" },
      ],
      [appWebContents, { mediaTypes: ["audio", "video"], isMainFrame: true }],
      [appWebContents, { mediaTypes: [], isMainFrame: true }],
      [appWebContents, { isMainFrame: true }],
    ] as const) {
      const denied = await new Promise<boolean>((resolve) => {
        handler?.(wc, "media", resolve, details);
      });
      expect(denied).toBe(false);
    }

    const videoResult = await new Promise<boolean>((resolve) => {
      handler?.(appWebContents, "media", resolve, { mediaTypes: ["video"] });
    });
    expect(videoResult).toBe(false);

    const geoResult = await new Promise<boolean>((resolve) => {
      handler?.(appWebContents, "geolocation", resolve);
    });
    expect(geoResult).toBe(false);
  });

  it("invokes Accessibility prompts and System Settings deep links only on explicit permission actions", async () => {
    const adapters = createAdaptersForRuntime(false, "darwin", { helperPath: "/fake/helper" });

    // Creating adapters is silent: no prompts, spawning, or deep links at startup.
    expect(electronMocks.isTrustedAccessibilityClient).not.toHaveBeenCalled();
    expect(electronMocks.askForMediaAccess).not.toHaveBeenCalled();
    expect(electronMocks.openExternal).not.toHaveBeenCalled();
    expect(electronMocks.spawnMock).not.toHaveBeenCalled();

    // Input Monitoring action opens the Input Monitoring deep link without prompting at check time.
    mockHelperCheck({ accessibility: true, inputMonitoring: false, postEvent: true });
    electronMocks.isTrustedAccessibilityClient.mockReturnValueOnce(false);
    await expect(adapters.permissions.requestInputMonitoringPermission()).resolves.toBe("prompt");
    expect(electronMocks.openExternal).toHaveBeenCalledWith(INPUT_MONITORING_SETTINGS_URL);

    // Accessibility action shows the native consent prompt when not yet trusted.
    electronMocks.openExternal.mockClear();
    electronMocks.isTrustedAccessibilityClient.mockReset();
    electronMocks.isTrustedAccessibilityClient.mockReturnValue(false);
    electronMocks.isTrustedAccessibilityClient.mockReturnValueOnce(false);
    electronMocks.isTrustedAccessibilityClient.mockReturnValueOnce(false);
    electronMocks.isTrustedAccessibilityClient.mockReturnValueOnce(false);
    await expect(adapters.permissions.requestAccessibilityPermission()).resolves.toBe("prompt");
    expect(electronMocks.isTrustedAccessibilityClient).toHaveBeenNthCalledWith(1, false);
    expect(electronMocks.isTrustedAccessibilityClient).toHaveBeenNthCalledWith(2, true);
    expect(electronMocks.openExternal).not.toHaveBeenCalled();

    // When Accessibility is granted but PostEvent capture is missing, the folded action opens Accessibility settings.
    electronMocks.isTrustedAccessibilityClient.mockReset();
    electronMocks.isTrustedAccessibilityClient.mockReturnValue(true);
    await expect(adapters.permissions.requestAccessibilityPermission()).resolves.toBe("granted");
    expect(electronMocks.isTrustedAccessibilityClient).toHaveBeenCalledWith(false);
    expect(electronMocks.isTrustedAccessibilityClient).not.toHaveBeenCalledWith(true);
    expect(electronMocks.openExternal).toHaveBeenCalledWith(ACCESSIBILITY_SETTINGS_URL);
  });

  it("checks Speech Recognition silently via dictation-check and requests it explicitly through dictation-request-speech", async () => {
    mockHelperCheck(
      { accessibility: true, inputMonitoring: true, postEvent: true },
      { speechRecognitionStatus: "denied", requestResult: "denied" },
    );
    const adapters = createAdaptersForRuntime(false, "darwin", { helperPath: "/fake/helper" });
    await expect(adapters.permissions.checkPermissions()).resolves.toMatchObject({
      speechRecognition: "denied",
    });
    expect(electronMocks.openExternal).not.toHaveBeenCalled();
    expect(electronMocks.askForMediaAccess).not.toHaveBeenCalled();

    electronMocks.openExternal.mockRejectedValueOnce(new Error("deep link failed"));
    await expect(adapters.permissions.requestSpeechRecognitionPermission()).resolves.toBe("denied");
    expect(electronMocks.openExternal).toHaveBeenCalledWith(SPEECH_RECOGNITION_SETTINGS_URL);
    expect(electronMocks.spawnMock).toHaveBeenCalledWith(
      "/fake/helper",
      ["dictation-request-speech"],
      expect.objectContaining({ shell: false }),
    );
  });

  it("keeps silent permission checks non-prompting when the helper check is unavailable", async () => {
    mockHelperCheck(null);
    const adapters = createAdaptersForRuntime(false, "darwin", { helperPath: "/missing/helper" });
    await expect(adapters.permissions.checkPermissions()).resolves.toEqual({
      microphone: "prompt",
      accessibility: "granted",
      speechRecognition: "prompt",
      inputMonitoring: "prompt",
      postEvent: "prompt",
    });
    expect(electronMocks.isTrustedAccessibilityClient).toHaveBeenCalledWith(false);
    expect(electronMocks.isTrustedAccessibilityClient).not.toHaveBeenCalledWith(true);
    expect(electronMocks.askForMediaAccess).not.toHaveBeenCalled();
    expect(electronMocks.openExternal).not.toHaveBeenCalled();
  });

  it("wires real Darwin hotkey and selection adapters only in live non-mock macOS mode", async () => {
    const live = createAdaptersForRuntime(false, "darwin", { helperPath: "/fake/helper" });
    expect(live.hotkeys).toBeInstanceOf(DarwinHotkeyAdapter);
    expect(live.selectionCapture).toBeInstanceOf(DarwinSelectionCaptureAdapter);
    expect(live.textInjector).toBeInstanceOf(DarwinTextInjectorAdapter);
    expect(electronMocks.registerGlobalShortcut).not.toHaveBeenCalled();

    await live.hotkeys.register([{ id: "dictate", accelerator: "Alt+Space", action: "dictate" }]);
    expect(electronMocks.registerGlobalShortcut).toHaveBeenCalledWith(
      "Alt+Space",
      expect.any(Function),
    );
    await live.hotkeys.dispose();
    expect(electronMocks.unregisterGlobalShortcut).toHaveBeenCalledWith("Alt+Space");

    // Mic permission override only affects permissions; real Darwin adapters still wire up.
    process.env.TRANQUILITY_MIC_PERMISSION = "denied";
    const overrideLive = createAdaptersForRuntime(false, "darwin", { helperPath: "/fake/helper" });
    expect(overrideLive.hotkeys).toBeInstanceOf(DarwinHotkeyAdapter);
    expect(overrideLive.selectionCapture).toBeInstanceOf(DarwinSelectionCaptureAdapter);
    await expect(overrideLive.permissions.checkPermissions()).resolves.toEqual({
      microphone: "denied",
      accessibility: "granted",
      speechRecognition: "granted",
      inputMonitoring: "granted",
      postEvent: "granted",
    });
    await expect(overrideLive.permissions.requestMicrophonePermission()).resolves.toBe("denied");
    await overrideLive.hotkeys.dispose();
    Reflect.deleteProperty(process.env, "TRANQUILITY_MIC_PERMISSION");

    for (const adapters of [
      createAdaptersForRuntime(true, "darwin"),
      (() => {
        process.env.TRANQUILITY_E2E_HEADLESS = "1";
        return createAdaptersForRuntime(false, "darwin");
      })(),
      (() => {
        Reflect.deleteProperty(process.env, "TRANQUILITY_E2E_HEADLESS");
        return createAdaptersForRuntime(false, "linux");
      })(),
    ]) {
      expect(adapters.hotkeys).toBeInstanceOf(FakeHotkeyAdapter);
      expect(adapters.selectionCapture).toBeInstanceOf(FakeSelectionCaptureAdapter);
      expect(adapters.textInjector).toBeInstanceOf(RecordingTextInjectorAdapter);
      await adapters.hotkeys.register([
        { id: "dictate", accelerator: "Alt+Space", action: "dictate" },
      ]);
    }
    expect(electronMocks.registerGlobalShortcut).toHaveBeenCalledTimes(1);
  });

  it("wires AppleDictationEngine only in live non-mock macOS with no eager spawn or TCC", async () => {
    electronMocks.spawnMock.mockClear();
    const liveEngine = createDictationEngineForRuntime(false, "darwin", {
      helperPath: "/fake/helper",
      headlessE2e: false,
      getLanguage: () => "auto",
    });
    expect(liveEngine).toBeInstanceOf(AppleDictationEngine);
    expect(electronMocks.spawnMock).not.toHaveBeenCalled();

    process.env.TRANQUILITY_E2E_HEADLESS = "1";
    const headlessEngine = createDictationEngineForRuntime(false, "darwin", {
      helperPath: "/fake/helper",
    });
    Reflect.deleteProperty(process.env, "TRANQUILITY_E2E_HEADLESS");
    expect(headlessEngine).toBeInstanceOf(MockDictationEngine);
    expect(createDictationEngineForRuntime(true, "darwin")).toBeInstanceOf(MockDictationEngine);
    expect(createDictationEngineForRuntime(false, "linux")).toBeInstanceOf(MockDictationEngine);
    expect(electronMocks.spawnMock).not.toHaveBeenCalled();
    expect(electronMocks.getMediaAccessStatus).not.toHaveBeenCalled();
    expect(electronMocks.askForMediaAccess).not.toHaveBeenCalled();
    expect(electronMocks.isTrustedAccessibilityClient).not.toHaveBeenCalled();

    expect(() => createDictationEngineForRuntime(false, "darwin", { headlessE2e: false })).toThrow(
      /helperPath is required/,
    );
  });

  it("wires the Darwin Now Playing adapter only in live non-mock macOS mode without eager spawn", () => {
    electronMocks.spawnMock.mockClear();
    const live = createNowPlayingAdapterForRuntime(false, "darwin", {
      helperPath: "/fake/helper",
      headlessE2e: false,
    });
    expect(live).toBeInstanceOf(DarwinNowPlayingAdapter);
    expect(electronMocks.spawnMock).not.toHaveBeenCalled();

    expect(createNowPlayingAdapterForRuntime(true, "darwin")).toBeNull();
    expect(
      createNowPlayingAdapterForRuntime(false, "darwin", {
        helperPath: "/fake/helper",
        headlessE2e: true,
      }),
    ).toBeNull();
    expect(
      createNowPlayingAdapterForRuntime(false, "linux", { helperPath: "/fake/helper" }),
    ).toBeNull();
    expect(() =>
      createNowPlayingAdapterForRuntime(false, "darwin", { headlessE2e: false }),
    ).toThrow(/helperPath is required/);
  });

  it("resolves development and packaged macOS helper paths from explicit inputs", () => {
    expect(resolveMacHelperPath({ appRootDir: "/repo/apps/desktop" })).toBe(
      "/repo/apps/desktop/native/macos/build/tranquility-macos-helper",
    );
    expect(
      resolveMacHelperPath({
        appRootDir: "/repo/apps/desktop",
        isPackaged: true,
        resourcesPath: "/Applications/Tranquility.app/Contents/Resources",
      }),
    ).toBe(
      "/Applications/Tranquility.app/Contents/Resources/native/macos/tranquility-macos-helper",
    );
  });

  it("retains deterministic mock overrides under mockMode or TRANQUILITY_E2E_HEADLESS without touching macOS prompts", async () => {
    process.env.TRANQUILITY_E2E_HEADLESS = "1";
    process.env.TRANQUILITY_MIC_PERMISSION = "denied";

    const adapters = createAdaptersForRuntime(false, "darwin");
    await expect(adapters.permissions.checkPermissions()).resolves.toEqual({
      microphone: "denied",
      accessibility: "granted",
      speechRecognition: "granted",
      inputMonitoring: "granted",
      postEvent: "granted",
    });
    await expect(adapters.permissions.requestMicrophonePermission()).resolves.toBe("denied");
    expect(electronMocks.getMediaAccessStatus).not.toHaveBeenCalled();
    expect(electronMocks.askForMediaAccess).not.toHaveBeenCalled();

    const handler = electronMocks.getPermissionHandler();
    const deniedMedia = await new Promise<boolean>((resolve) => {
      handler?.({}, "media", resolve, { mediaTypes: ["audio"] });
    });
    expect(deniedMedia).toBe(false);

    Reflect.deleteProperty(process.env, "TRANQUILITY_E2E_HEADLESS");
    Reflect.deleteProperty(process.env, "TRANQUILITY_MIC_PERMISSION");

    const mockAdapters = createAdaptersForRuntime(true, "darwin");
    await expect(mockAdapters.permissions.requestMicrophonePermission()).resolves.toBe("granted");
    expect(electronMocks.getMediaAccessStatus).not.toHaveBeenCalled();
  });
});
