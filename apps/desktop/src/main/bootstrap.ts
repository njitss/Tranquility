import { resolve } from "node:path";
import type { DictationEngine, PermissionStatus } from "@tranquility/shared";
import * as electron from "electron";
import type {
  HotkeyAdapter,
  PermissionAdapter,
  PlatformAdapterSet,
  ReadAloudNowPlayingAdapter,
  SelectionCaptureAdapter,
  TextInjectorAdapter,
} from "./adapters/interfaces.js";
import { createMockAdapters } from "./adapters/mocks.js";
import {
  AppleDictationEngine,
  DarwinHotkeyAdapter,
  DarwinNowPlayingAdapter,
  DarwinPermissionAdapter,
  DarwinSelectionCaptureAdapter,
  DarwinTextInjectorAdapter,
} from "./adapters/platform/darwin.js";
import { MockDictationEngine } from "./core/dictation-engine.js";

export interface RuntimeConfig {
  mockMode: boolean;
  headlessE2e: boolean;
  userDataDir: string;
  inferenceDir: string;
  attachWorkerUrl?: string;
  attachWorkerToken?: string;
  pythonBin?: string;
}

export interface CreateAdaptersOptions {
  headlessE2e?: boolean;
  helperPath?: string;
}

export interface MacHelperPathOptions {
  appRootDir: string;
  isPackaged?: boolean;
  resourcesPath?: string;
}

export function resolveMacHelperPath({
  appRootDir,
  isPackaged = false,
  resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath,
}: MacHelperPathOptions): string {
  if (isPackaged) {
    if (!resourcesPath) {
      throw new Error("resourcesPath is required to resolve the packaged macOS helper.");
    }
    return resolve(resourcesPath, "native/macos/tranquility-macos-helper");
  }
  return resolve(appRootDir, "native/macos/build/tranquility-macos-helper");
}

function parsePermissionOverride(raw: string | undefined): PermissionStatus | undefined {
  if (raw === "granted" || raw === "denied" || raw === "prompt") {
    return raw;
  }
  return undefined;
}

function isTrustedMicrophoneOrigin(requestingUrl: string): boolean {
  if (!requestingUrl || requestingUrl.startsWith("blob:")) {
    return false;
  }
  if (requestingUrl.startsWith("file://")) {
    return true;
  }
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (!devUrl) {
    return false;
  }
  try {
    return new URL(requestingUrl).origin === new URL(devUrl).origin;
  } catch {
    return false;
  }
}

function registerMicrophonePermissionHandler(permissions: PermissionAdapter): void {
  const defaultSession = electron.session?.defaultSession;
  if (typeof defaultSession?.setPermissionRequestHandler !== "function") {
    return;
  }
  defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const reqDetails = details as
      | { mediaTypes?: unknown; isMainFrame?: boolean; requestingUrl?: string }
      | undefined;
    const mediaTypes = reqDetails?.mediaTypes;
    const requestingUrl =
      reqDetails?.requestingUrl ??
      (webContents as { getURL?: () => string } | null | undefined)?.getURL?.() ??
      "";
    const isMicRequest =
      permission === "media" &&
      reqDetails?.isMainFrame !== false &&
      isTrustedMicrophoneOrigin(requestingUrl) &&
      Array.isArray(mediaTypes) &&
      mediaTypes.includes("audio") &&
      !mediaTypes.includes("video");

    if (!isMicRequest) {
      callback(false);
      return;
    }

    void permissions
      .requestMicrophonePermission()
      .then((status) => callback(status === "granted"))
      .catch(() => callback(false));
  });
}

export interface RuntimePathOptions {
  platform?: NodeJS.Platform;
  resourcesPath?: string;
}

export function resolveRuntimeConfig(
  defaultUserDataDir: string,
  appRootDir: string,
  isPackaged = false,
  {
    platform = process.platform,
    resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath,
  }: RuntimePathOptions = {},
): RuntimeConfig {
  const mockMode = process.env.TRANQUILITY_MOCK_MODE === "1";
  const headlessE2e = !isPackaged && process.env.TRANQUILITY_E2E_HEADLESS === "1";
  const userDataDir = process.env.TRANQUILITY_USER_DATA_DIR || defaultUserDataDir;
  const bundledInferenceDir =
    isPackaged && platform === "darwin"
      ? (() => {
          if (!resourcesPath) {
            throw new Error("resourcesPath is required to resolve the packaged inference runtime.");
          }
          return resolve(resourcesPath, "inference");
        })()
      : undefined;
  const inferenceDirOverride = process.env.TRANQUILITY_INFERENCE_DIR;
  const inferenceDir =
    inferenceDirOverride || bundledInferenceDir || resolve(appRootDir, "../../services/inference");
  const bundledPythonBin =
    !inferenceDirOverride && bundledInferenceDir
      ? resolve(bundledInferenceDir, "python/bin/python3")
      : undefined;

  return {
    mockMode,
    headlessE2e,
    userDataDir,
    inferenceDir,
    attachWorkerUrl: process.env.TRANQUILITY_WORKER_URL || undefined,
    attachWorkerToken: process.env.TRANQUILITY_WORKER_TOKEN || undefined,
    pythonBin: process.env.TRANQUILITY_PYTHON_BIN || bundledPythonBin,
  };
}

export function createAdaptersForRuntime(
  mockMode: boolean,
  platform = process.platform,
  options: CreateAdaptersOptions = {},
): PlatformAdapterSet {
  const mockAdapters = createMockAdapters();
  const headlessE2e = options.headlessE2e ?? process.env.TRANQUILITY_E2E_HEADLESS === "1";
  const override = parsePermissionOverride(process.env.TRANQUILITY_MIC_PERMISSION);
  const mockOrHeadless = mockMode || headlessE2e;
  const helperPath = options.helperPath;

  let permissions: PermissionAdapter = mockAdapters.permissions;
  if (mockOrHeadless || override !== undefined) {
    if (override !== undefined) {
      mockAdapters.permissions.microphone = override;
    }
  } else if (
    platform === "darwin" &&
    typeof electron.systemPreferences?.getMediaAccessStatus === "function" &&
    typeof electron.systemPreferences?.askForMediaAccess === "function" &&
    typeof electron.systemPreferences?.isTrustedAccessibilityClient === "function"
  ) {
    if (!helperPath) {
      throw new Error("helperPath is required for live macOS adapters.");
    }
    permissions = new DarwinPermissionAdapter({
      helperPath,
      systemPreferences: electron.systemPreferences,
      shell: electron.shell,
    });
  }

  let hotkeys: HotkeyAdapter = mockAdapters.hotkeys;
  let selectionCapture: SelectionCaptureAdapter = mockAdapters.selectionCapture;
  let textInjector: TextInjectorAdapter = mockAdapters.textInjector;
  if (!mockOrHeadless && platform === "darwin") {
    if (!helperPath) {
      throw new Error("helperPath is required for live macOS adapters.");
    }
    hotkeys = new DarwinHotkeyAdapter({
      helperPath,
      globalShortcut: electron.globalShortcut,
    });
    selectionCapture = new DarwinSelectionCaptureAdapter({ helperPath });
    textInjector = new DarwinTextInjectorAdapter({ helperPath });
  }

  const adapters: PlatformAdapterSet = {
    ...mockAdapters,
    hotkeys,
    selectionCapture,
    textInjector,
    permissions,
  };
  registerMicrophonePermissionHandler(adapters.permissions);
  return adapters;
}

export interface CreateNowPlayingAdapterOptions {
  headlessE2e?: boolean;
  helperPath?: string;
}

export function createNowPlayingAdapterForRuntime(
  mockMode: boolean,
  platform = process.platform,
  options: CreateNowPlayingAdapterOptions = {},
): ReadAloudNowPlayingAdapter | null {
  const headlessE2e = options.headlessE2e ?? process.env.TRANQUILITY_E2E_HEADLESS === "1";
  if (!mockMode && !headlessE2e && platform === "darwin") {
    if (!options.helperPath) {
      throw new Error("helperPath is required for live macOS Now Playing.");
    }
    return new DarwinNowPlayingAdapter({ helperPath: options.helperPath });
  }
  return null;
}

export interface CreateDictationEngineOptions {
  headlessE2e?: boolean;
  helperPath?: string;
  getLanguage?: () => string;
}

export function createDictationEngineForRuntime(
  mockMode: boolean,
  platform = process.platform,
  options: CreateDictationEngineOptions = {},
): DictationEngine {
  const headlessE2e = options.headlessE2e ?? process.env.TRANQUILITY_E2E_HEADLESS === "1";
  if (!mockMode && !headlessE2e && platform === "darwin") {
    if (!options.helperPath) {
      throw new Error("helperPath is required for live macOS adapters.");
    }
    return new AppleDictationEngine({
      helperPath: options.helperPath,
      getLanguage: options.getLanguage,
    });
  }
  return new MockDictationEngine({
    getLanguage: options.getLanguage,
  });
}
