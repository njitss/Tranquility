import { resolve } from "node:path";
import type { PlatformAdapterSet } from "./adapters/interfaces.js";
import { createMockAdapters } from "./adapters/mocks.js";
import { createDarwinPlatformAdapters } from "./adapters/platform/darwin.js";
import { createLinuxPlatformAdapters } from "./adapters/platform/linux.js";
import { createWin32PlatformAdapters } from "./adapters/platform/win32.js";

export interface RuntimeConfig {
  mockMode: boolean;
  userDataDir: string;
  inferenceDir: string;
  attachWorkerUrl?: string;
  attachWorkerToken?: string;
  pythonBin?: string;
}

export function resolveRuntimeConfig(
  defaultUserDataDir: string,
  appRootDir: string,
): RuntimeConfig {
  const mockMode = process.env.TRANQUILITY_MOCK_MODE === "1";
  const userDataDir = process.env.TRANQUILITY_USER_DATA_DIR || defaultUserDataDir;
  const inferenceDir =
    process.env.TRANQUILITY_INFERENCE_DIR || resolve(appRootDir, "../../services/inference");

  return {
    mockMode,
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
): PlatformAdapterSet {
  if (mockMode) {
    return createMockAdapters();
  }
  if (platform === "darwin") {
    return createDarwinPlatformAdapters();
  }
  if (platform === "win32") {
    return createWin32PlatformAdapters();
  }
  return createLinuxPlatformAdapters();
}
