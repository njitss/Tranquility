import type { CloudSummaryResult } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { CloudSummaryService } from "../src/main/core/cloud-summary-service.js";
import { ProviderFsError } from "../src/main/core/provider-file-system.js";
import type { DisposableProviderFileSystem } from "../src/main/core/provider-sync-transport.js";

class ControlledCloudSummaryReader {
  readonly signals: Array<AbortSignal | undefined> = [];
  readonly resolvers: Array<(result: CloudSummaryResult) => void> = [];

  getSummary(options: { signal?: AbortSignal } = {}): Promise<CloudSummaryResult> {
    this.signals.push(options.signal);
    return new Promise<CloudSummaryResult>((resolve) => {
      this.resolvers.push(resolve);
    });
  }
}

class PendingFolderFs implements DisposableProviderFileSystem {
  public disposed = false;
  private pendingReject: ((error: Error) => void) | null = null;
  readonly lstat = vi.fn(() => {
    return new Promise<never>((_resolve, reject) => {
      this.pendingReject = reject;
    });
  });
  readonly readdir = vi.fn(async () => {
    throw new ProviderFsError("ENOENT", "missing");
  });
  readonly realpath = vi.fn(async (path: string) => path);
  readonly stat = vi.fn(async () => {
    throw new ProviderFsError("ENOENT", "missing");
  });
  readonly mkdir = vi.fn(async () => {});
  readonly readFile = vi.fn(async () => new Uint8Array());
  readonly writeFile = vi.fn(async () => {});
  readonly rename = vi.fn(async () => {});
  readonly unlink = vi.fn(async () => {});
  readonly dispose = vi.fn(async () => {
    this.disposed = true;
    this.pendingReject?.(new ProviderFsError("EIO", "Provider worker was disposed."));
  });
}

function createRootFolderFs(): DisposableProviderFileSystem {
  return {
    realpath: async (path) => path,
    lstat: async () => ({
      isDirectory: true,
      isFile: false,
      isSymbolicLink: false,
      size: 0,
    }),
    stat: async () => ({
      isDirectory: true,
      isFile: false,
      isSymbolicLink: false,
      size: 0,
    }),
    readdir: async () => {
      throw new ProviderFsError("ENOENT", "missing devices folder");
    },
    mkdir: async () => {},
    readFile: async () => new Uint8Array(),
    writeFile: async () => {},
    rename: async () => {},
    unlink: async () => {},
    dispose: vi.fn(async () => {}),
  };
}

async function flushAsyncWork(): Promise<void> {
  await Promise.resolve();
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

describe("CloudSummaryService", () => {
  it("aborts the previous Google Drive summary and drops its stale result when a new summary starts", async () => {
    const lister = new ControlledCloudSummaryReader();
    const service = new CloudSummaryService({
      isGoogleDriveConnected: () => true,
      googleDriveReader: lister,
      getConnectedFolderPath: () => null,
      isFolderConnected: () => false,
      createFolderFileSystem: () => createRootFolderFs(),
    });
    try {
      const first = service.getSummary();
      expect(lister.signals).toHaveLength(1);
      expect(lister.signals[0]?.aborted).toBe(false);

      const second = service.getSummary();
      expect(lister.signals).toHaveLength(2);
      expect(lister.signals[0]?.aborted).toBe(true);
      expect(lister.signals[1]?.aborted).toBe(false);

      lister.resolvers[1]?.({
        status: "ready",
        summary: { books: 2, voices: 1 },
      });
      await expect(second).resolves.toEqual({
        status: "ready",
        summary: { books: 2, voices: 1 },
      });

      lister.resolvers[0]?.({
        status: "ready",
        summary: { books: 9, voices: 9 },
      });
      await expect(first).resolves.toEqual({ status: "error", reason: "cancelled" });
    } finally {
      service.dispose();
    }
  });

  it("aborts the active folder listing and disposes its worker promptly when superseded", async () => {
    const firstFs = new PendingFolderFs();
    const secondFs = createRootFolderFs();
    const filesystems = [firstFs, secondFs];
    const lister = new ControlledCloudSummaryReader();
    const service = new CloudSummaryService({
      isGoogleDriveConnected: () => false,
      googleDriveReader: lister,
      getConnectedFolderPath: () => "/Volumes/Sync/Tranquility",
      isFolderConnected: () => true,
      createFolderFileSystem: () => {
        const next = filesystems.shift();
        if (!next) {
          throw new Error("Expected a folder filesystem.");
        }
        return next;
      },
    });
    try {
      const first = service.getSummary();
      await flushAsyncWork();
      expect(firstFs.lstat).toHaveBeenCalledTimes(1);
      expect(firstFs.disposed).toBe(false);

      const second = service.getSummary();
      expect(firstFs.disposed).toBe(true);
      expect(firstFs.dispose).toHaveBeenCalledTimes(1);

      await expect(second).resolves.toEqual({
        status: "ready",
        summary: { books: 0, voices: 0 },
      });
      await expect(first).resolves.toEqual({ status: "error", reason: "cancelled" });
      expect(firstFs.dispose).toHaveBeenCalledTimes(1);
    } finally {
      service.dispose();
    }
  });

  it("returns a disconnected result without creating a worker when no folder is connected", async () => {
    const createFolderFileSystem = vi.fn(() => createRootFolderFs());
    const service = new CloudSummaryService({
      isGoogleDriveConnected: () => false,
      googleDriveReader: new ControlledCloudSummaryReader(),
      getConnectedFolderPath: () => null,
      isFolderConnected: () => false,
      createFolderFileSystem,
    });
    await expect(service.getSummary()).resolves.toEqual({
      status: "error",
      reason: "disconnected",
    });
    expect(createFolderFileSystem).not.toHaveBeenCalled();
    service.dispose();
  });

  it("maps reader failures to a calm error result and keeps the active one superseding", async () => {
    const service = new CloudSummaryService({
      isGoogleDriveConnected: () => true,
      googleDriveReader: {
        getSummary: async () => {
          throw new Error("provider failed");
        },
      },
      getConnectedFolderPath: () => null,
      isFolderConnected: () => false,
    });
    await expect(service.getSummary()).resolves.toEqual({
      status: "error",
      reason: "error",
    });
    service.dispose();
  });
});
