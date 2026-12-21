import type { RemoteBooksResult } from "@tranquility/shared";
import { FolderRemoteBooksLister } from "./folder-remote-books.js";
import { WorkerProviderFileSystem } from "./provider-fs-worker-client.js";
import type { DisposableProviderFileSystem } from "./provider-sync-transport.js";

export interface RemoteBooksLister {
  listBooks(options?: { signal?: AbortSignal }): Promise<RemoteBooksResult>;
}

export interface RemoteBooksListingServiceOptions {
  isGoogleDriveConnected: () => boolean;
  googleDriveLister: RemoteBooksLister;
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
 * Owns the single active Remote Books listing in the main process. Starting a
 * new listing aborts and cancels the previous one so folder workers are
 * disposed promptly and superseded results never reach the renderer.
 */
export class RemoteBooksListingService {
  private readonly options: RemoteBooksListingServiceOptions;
  private active: { controller: AbortController; requestId: number } | null = null;
  private nextRequestId = 0;

  constructor(options: RemoteBooksListingServiceOptions) {
    this.options = options;
  }

  listBooks(): Promise<RemoteBooksResult> {
    this.active?.controller.abort();
    const requestId = this.nextRequestId + 1;
    this.nextRequestId = requestId;
    const controller = new AbortController();
    this.active = { controller, requestId };
    return this.runListing(controller, requestId).finally(() => {
      if (this.active?.requestId === requestId) {
        this.active = null;
      }
    });
  }

  dispose(): void {
    this.active?.controller.abort();
    this.active = null;
  }

  private async runListing(
    controller: AbortController,
    requestId: number,
  ): Promise<RemoteBooksResult> {
    const isCurrent = (): boolean =>
      this.active?.requestId === requestId && !controller.signal.aborted;
    try {
      let result: RemoteBooksResult;
      if (this.options.isGoogleDriveConnected()) {
        result = await this.options.googleDriveLister.listBooks({ signal: controller.signal });
      } else {
        const folderPath = this.options.getConnectedFolderPath();
        if (!folderPath) {
          return { status: "error", reason: "disconnected" };
        }
        result = await this.listFolder(folderPath, controller.signal);
      }
      return isCurrent() ? result : { status: "error", reason: "cancelled" };
    } catch {
      return isCurrent()
        ? { status: "error", reason: "error" }
        : { status: "error", reason: "cancelled" };
    }
  }

  private async listFolder(folderPath: string, signal: AbortSignal): Promise<RemoteBooksResult> {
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
      const lister = new FolderRemoteBooksLister({
        folderPath,
        fs,
        signal,
        isConnected: () => this.options.isFolderConnected(folderPath),
      });
      return await lister.listBooks({ signal });
    } finally {
      signal.removeEventListener("abort", disposeOnAbort);
      await disposeOnce();
    }
  }
}
