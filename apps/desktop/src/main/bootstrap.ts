import { resolve } from "node:path";
import type { PlatformAdapterSet } from "./adapters/interfaces.js";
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
  _mockMode: boolean,
  _platform = process.platform,
): PlatformAdapterSet {
  return createMockAdapters();
}
