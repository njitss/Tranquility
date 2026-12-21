import type { RemoteBooksResult } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { ProviderFsError } from "../src/main/core/provider-file-system.js";
import type { DisposableProviderFileSystem } from "../src/main/core/provider-sync-transport.js";
import { RemoteBooksListingService } from "../src/main/core/remote-books-listing.js";

class ControlledRemoteBooksLister {
  readonly signals: AbortSignal[] = [];
  readonly resolvers: Array<(result: RemoteBooksResult) => void> = [];

  listBooks(options: { signal?: AbortSignal } = {}): Promise<RemoteBooksResult> {
    this.signals.push(options.signal as AbortSignal);
    return new Promise<RemoteBooksResult>((resolve) => {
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

describe("RemoteBooksListingService", () => {
  it("aborts the previous Google Drive listing and drops its stale result when a new listing starts", async () => {
    const lister = new ControlledRemoteBooksLister();
    const service = new RemoteBooksListingService({
      isGoogleDriveConnected: () => true,
      googleDriveLister: lister,
      getConnectedFolderPath: () => null,
      isFolderConnected: () => false,
      createFolderFileSystem: () => createRootFolderFs(),
    });
    try {
      const first = service.listBooks();
      expect(lister.signals).toHaveLength(1);
      expect(lister.signals[0]?.aborted).toBe(false);

      const second = service.listBooks();
      expect(lister.signals).toHaveLength(2);
      expect(lister.signals[0]?.aborted).toBe(true);
      expect(lister.signals[1]?.aborted).toBe(false);

      lister.resolvers[1]?.({
        status: "listed",
        books: [{ title: "Middlemarch", author: "George Eliot" }],
      });
      await expect(second).resolves.toEqual({
        status: "listed",
        books: [{ title: "Middlemarch", author: "George Eliot" }],
      });

      lister.resolvers[0]?.({
        status: "listed",
        books: [{ title: "Stale Book", author: "Old Owner" }],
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
    const lister = new ControlledRemoteBooksLister();
    const service = new RemoteBooksListingService({
      isGoogleDriveConnected: () => false,
      googleDriveLister: lister,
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
      const first = service.listBooks();
      await flushAsyncWork();
      expect(firstFs.lstat).toHaveBeenCalledTimes(1);
      expect(firstFs.disposed).toBe(false);

      const second = service.listBooks();
      expect(firstFs.disposed).toBe(true);
      expect(firstFs.dispose).toHaveBeenCalledTimes(1);

      await expect(second).resolves.toEqual({ status: "listed", books: [] });
      await expect(first).resolves.toEqual({ status: "error", reason: "cancelled" });
      expect(firstFs.dispose).toHaveBeenCalledTimes(1);
    } finally {
      service.dispose();
    }
  });

  it("returns a disconnected result without creating a worker when no folder is connected", async () => {
    const createFolderFileSystem = vi.fn(() => createRootFolderFs());
    const service = new RemoteBooksListingService({
      isGoogleDriveConnected: () => false,
      googleDriveLister: new ControlledRemoteBooksLister(),
      getConnectedFolderPath: () => null,
      isFolderConnected: () => false,
      createFolderFileSystem,
    });
    await expect(service.listBooks()).resolves.toEqual({
      status: "error",
      reason: "disconnected",
    });
    expect(createFolderFileSystem).not.toHaveBeenCalled();
    service.dispose();
  });
});
