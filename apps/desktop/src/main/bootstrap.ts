import { resolve } from "node:path";
import type { PermissionStatus } from "@tranquility/shared";
import { session, systemPreferences } from "electron";
import type { PermissionAdapter, PlatformAdapterSet } from "./adapters/interfaces.js";
import { createMockAdapters } from "./adapters/mocks.js";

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
    mapMediaAccessStatus(systemPreferences.getMediaAccessStatus("microphone"));

  const readAccessibility = (): PermissionStatus =>
    typeof systemPreferences.isTrustedAccessibilityClient === "function" &&
    systemPreferences.isTrustedAccessibilityClient(false)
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
      const allowed = await systemPreferences.askForMediaAccess("microphone");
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
  const defaultSession = session?.defaultSession;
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
  const isTestMode = mockMode || headlessE2e || override !== undefined;

  let permissions: PermissionAdapter = mockAdapters.permissions;
  if (isTestMode) {
    if (override !== undefined) {
      mockAdapters.permissions.microphone = override;
    }
  } else if (
    platform === "darwin" &&
    typeof systemPreferences?.getMediaAccessStatus === "function" &&
    typeof systemPreferences?.askForMediaAccess === "function"
  ) {
    permissions = createMacPermissionAdapter();
  }

  const adapters: PlatformAdapterSet = {
    ...mockAdapters,
    permissions,
  };
  registerMicrophonePermissionHandler(adapters.permissions);
  return adapters;
}
