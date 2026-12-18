import { resolve } from "node:path";
import type { PermissionStatus } from "@tranquility/shared";
import * as electron from "electron";
import type {
  HotkeyAdapter,
  PermissionAdapter,
  PlatformAdapterSet,
  SelectionCaptureAdapter,
} from "./adapters/interfaces.js";
import { createMockAdapters } from "./adapters/mocks.js";
import { DarwinHotkeyAdapter, DarwinSelectionCaptureAdapter } from "./adapters/platform/darwin.js";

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

function mapMediaAccessStatus(status: string): PermissionStatus {
  if (status === "granted") {
    return "granted";
  }
  if (status === "denied" || status === "restricted") {
    return "denied";
  }
  return "prompt";
}

function createMacPermissionAdapter(): PermissionAdapter {
  const readMicrophone = (): PermissionStatus =>
    mapMediaAccessStatus(electron.systemPreferences.getMediaAccessStatus("microphone"));

  const readAccessibility = (): PermissionStatus =>
    typeof electron.systemPreferences.isTrustedAccessibilityClient === "function" &&
    electron.systemPreferences.isTrustedAccessibilityClient(false)
      ? "granted"
      : "prompt";

  return {
    async checkPermissions() {
      return {
        microphone: readMicrophone(),
        accessibility: readAccessibility(),
      };
    },
    async requestMicrophonePermission() {
      const current = readMicrophone();
      if (current === "granted" || current === "denied") {
        return current;
      }
      const allowed = await electron.systemPreferences.askForMediaAccess("microphone");
      return allowed ? "granted" : "denied";
    },
  };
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

export function resolveRuntimeConfig(
  defaultUserDataDir: string,
  appRootDir: string,
  isPackaged = false,
): RuntimeConfig {
  const mockMode = process.env.TRANQUILITY_MOCK_MODE === "1";
  const headlessE2e = !isPackaged && process.env.TRANQUILITY_E2E_HEADLESS === "1";
  const userDataDir = process.env.TRANQUILITY_USER_DATA_DIR || defaultUserDataDir;
  const inferenceDir =
    process.env.TRANQUILITY_INFERENCE_DIR || resolve(appRootDir, "../../services/inference");

  return {
    mockMode,
    headlessE2e,
    userDataDir,
    inferenceDir,
    attachWorkerUrl: process.env.TRANQUILITY_WORKER_URL || undefined,
    attachWorkerToken: process.env.TRANQUILITY_WORKER_TOKEN || undefined,
    pythonBin: process.env.TRANQUILITY_PYTHON_BIN || undefined,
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

  let permissions: PermissionAdapter = mockAdapters.permissions;
  if (mockOrHeadless || override !== undefined) {
    if (override !== undefined) {
      mockAdapters.permissions.microphone = override;
    }
  } else if (
    platform === "darwin" &&
    typeof electron.systemPreferences?.getMediaAccessStatus === "function" &&
    typeof electron.systemPreferences?.askForMediaAccess === "function"
  ) {
    permissions = createMacPermissionAdapter();
  }

  let hotkeys: HotkeyAdapter = mockAdapters.hotkeys;
  let selectionCapture: SelectionCaptureAdapter = mockAdapters.selectionCapture;
  if (!mockOrHeadless && platform === "darwin") {
    if (!options.helperPath) {
      throw new Error("helperPath is required for live macOS adapters.");
    }
    hotkeys = new DarwinHotkeyAdapter({
      helperPath: options.helperPath,
      globalShortcut: electron.globalShortcut,
    });
    selectionCapture = new DarwinSelectionCaptureAdapter({ helperPath: options.helperPath });
  }

  const adapters: PlatformAdapterSet = {
    ...mockAdapters,
    hotkeys,
    selectionCapture,
    permissions,
  };
  registerMicrophonePermissionHandler(adapters.permissions);
  return adapters;
}
