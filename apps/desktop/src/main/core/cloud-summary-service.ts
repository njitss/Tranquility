import type { CloudSummaryResult } from "@tranquility/shared";
import { FolderCloudSummaryReader } from "./folder-cloud-summary.js";
import { WorkerProviderFileSystem } from "./provider-fs-worker-client.js";
import type { DisposableProviderFileSystem } from "./provider-sync-transport.js";

export interface CloudSummaryReader {
  getSummary(options?: { signal?: AbortSignal }): Promise<CloudSummaryResult>;
}

export interface CloudSummaryServiceOptions {
  isGoogleDriveConnected: () => boolean;
  googleDriveReader: CloudSummaryReader;
  getConnectedFolderPath: () => string | null;
  isFolderConnected: (folderPath: string) => boolean;
  createFolderFileSystem?: () => DisposableProviderFileSystem;
}

function disposeFileSystem(fs: DisposableProviderFileSystem): Promise<void> {
  try {
    return Promise.resolve(fs.dispose()).catch(() => {});
  } catch {
    return Promise.resolve();
  }
}

/**
 * Owns the single active Cloud Summary read in the main process. Starting a
 * new summary aborts and cancels the previous one so folder workers are
 * disposed promptly and superseded results never reach the renderer.
 */
export class CloudSummaryService {
  private readonly options: CloudSummaryServiceOptions;
  private active: { controller: AbortController; requestId: number } | null = null;
  private nextRequestId = 0;

  constructor(options: CloudSummaryServiceOptions) {
    this.options = options;
  }

  getSummary(): Promise<CloudSummaryResult> {
    this.active?.controller.abort();
    const requestId = this.nextRequestId + 1;
    this.nextRequestId = requestId;
    const controller = new AbortController();
    this.active = { controller, requestId };
    return this.runSummary(controller, requestId).finally(() => {
      if (this.active?.requestId === requestId) {
        this.active = null;
      }
    });
  }

  dispose(): void {
    this.active?.controller.abort();
    this.active = null;
  }

  private async runSummary(
    controller: AbortController,
    requestId: number,
  ): Promise<CloudSummaryResult> {
    const isCurrent = (): boolean =>
      this.active?.requestId === requestId && !controller.signal.aborted;
    try {
      let result: CloudSummaryResult;
      if (this.options.isGoogleDriveConnected()) {
        result = await this.options.googleDriveReader.getSummary({ signal: controller.signal });
      } else {
        const folderPath = this.options.getConnectedFolderPath();
        if (!folderPath) {
          return { status: "error", reason: "disconnected" };
        }
        result = await this.readFolder(folderPath, controller.signal);
      }
      return isCurrent() ? result : { status: "error", reason: "cancelled" };
    } catch {
      return isCurrent()
        ? { status: "error", reason: "error" }
        : { status: "error", reason: "cancelled" };
    }
  }

  private async readFolder(folderPath: string, signal: AbortSignal): Promise<CloudSummaryResult> {
    const createFileSystem =
      this.options.createFolderFileSystem ?? (() => new WorkerProviderFileSystem());
    const fs = createFileSystem();
    let disposal: Promise<void> | null = null;
    const disposeOnce = (): Promise<void> => {
      disposal ??= disposeFileSystem(fs);
      return disposal;
    };
    const disposeOnAbort = (): void => {
      void disposeOnce();
    };
    if (signal.aborted) {
      disposeOnAbort();
    } else {
      signal.addEventListener("abort", disposeOnAbort, { once: true });
    }
    try {
      const reader = new FolderCloudSummaryReader({
        folderPath,
        fs,
        signal,
        isConnected: () => this.options.isFolderConnected(folderPath),
      });
      return await reader.getSummary({ signal });
    } finally {
      signal.removeEventListener("abort", disposeOnAbort);
      await disposeOnce();
    }
  }
}
