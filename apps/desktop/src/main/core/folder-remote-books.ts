import { join, resolve } from "node:path";
import type { RemoteBooksResult } from "@tranquility/shared";
import {
  DEVICES_DIRECTORY_NAME,
  TRANQUILITY_DIRECTORY_NAME,
  classifyProviderReadError,
  parseSnapshotFilename,
} from "./connected-folder-transport.js";
import {
  type ProviderFileStats,
  type ProviderFileSystem,
  ProviderFsError,
  getProviderErrorCode,
} from "./provider-file-system.js";
import { activeRemoteBooks } from "./remote-books.js";
import type { SyncMergeRecordSet } from "./sync-merge.js";
import { parseSyncSnapshotText } from "./sync-snapshot.js";

export interface FolderRemoteBooksListerOptions {
  folderPath: string;
  fs: ProviderFileSystem;
  isConnected?: () => boolean;
  signal?: AbortSignal;
  operationTimeoutMs?: number;
}

const DEFAULT_OPERATION_TIMEOUT_MS = 5000;

function withTimeout<T>(operation: () => Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolvePromise, rejectPromise) => {
    let settled = false;
    const timer = setTimeout(
      () => {
        if (settled) {
          return;
        }
        settled = true;
        rejectPromise(
          new ProviderFsError("ETIMEDOUT", `Provider operation timed out after ${timeoutMs}ms.`),
        );
      },
      Math.max(1, timeoutMs),
    );
    Promise.resolve()
      .then(operation)
      .then(
        (value) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          resolvePromise(value);
        },
        (error) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          rejectPromise(error);
        },
      );
  });
}

function isMissingError(error: unknown): boolean {
  return getProviderErrorCode(error).toUpperCase() === "ENOENT";
}

function mapError(error: unknown): RemoteBooksResult {
  const info = classifyProviderReadError(error);
  switch (info.kind) {
    case "permission":
      return { status: "error", reason: "permission" };
    case "timeout":
      return { status: "error", reason: "timeout" };
    case "unavailable":
      return {
        status: "error",
        reason: getProviderErrorCode(error).toUpperCase() === "EUNKNOWN" ? "error" : "offline",
      };
    case "pending":
    default:
      return { status: "error", reason: "error" };
  }
}

/**
 * Strictly read-only lister for Remote Books in connected-folder Sync
 * Providers (iCloud Drive and Another Folder). It only resolves the folder,
 * lists snapshot filenames, and reads snapshot files; it never validates,
 * creates directories, writes probes, renames, deletes, or uploads, and it
 * never exposes paths, filenames, device IDs, blob details, or credentials.
 */
export class FolderRemoteBooksLister {
  private readonly folderPath: string;
  private readonly fs: ProviderFileSystem;
  private readonly isConnected?: () => boolean;
  private readonly signal?: AbortSignal;
  private readonly operationTimeoutMs: number;

  constructor(options: FolderRemoteBooksListerOptions) {
    this.folderPath = options.folderPath;
    this.fs = options.fs;
    this.isConnected = options.isConnected;
    this.signal = options.signal;
    this.operationTimeoutMs = Math.max(
      1,
      options.operationTimeoutMs ?? DEFAULT_OPERATION_TIMEOUT_MS,
    );
  }

  private call<T>(operation: () => Promise<T>): Promise<T> {
    return withTimeout(operation, this.operationTimeoutMs);
  }

  private connectionClosed(signal: AbortSignal | undefined): RemoteBooksResult | null {
    if (signal?.aborted) {
      return { status: "error", reason: "cancelled" };
    }
    if (this.isConnected && !this.isConnected()) {
      return { status: "error", reason: "disconnected" };
    }
    return null;
  }

  async listBooks(options: { signal?: AbortSignal } = {}): Promise<RemoteBooksResult> {
    const signal = options.signal ?? this.signal;
    const closed = this.connectionClosed(signal);
    if (closed) {
      return closed;
    }
    try {
      const root = resolve(this.folderPath);
      let rootStats: ProviderFileStats;
      try {
        rootStats = await this.call(() => this.fs.lstat(root));
      } catch (error) {
        if (isMissingError(error)) {
          return { status: "listed", books: [] };
        }
        throw error;
      }
      if (rootStats.isSymbolicLink || !rootStats.isDirectory) {
        return { status: "error", reason: "error" };
      }
      const afterRoot = this.connectionClosed(signal);
      if (afterRoot) {
        return afterRoot;
      }

      const devicesPath = join(root, TRANQUILITY_DIRECTORY_NAME, DEVICES_DIRECTORY_NAME);
      let entries: string[];
      try {
        entries = await this.call(() => this.fs.readdir(devicesPath));
      } catch (error) {
        if (isMissingError(error)) {
          return { status: "listed", books: [] };
        }
        throw error;
      }

      const recordSets: SyncMergeRecordSet[] = [];
      for (const filename of [...entries].sort()) {
        const deviceId = parseSnapshotFilename(filename);
        if (!deviceId) {
          continue;
        }
        const beforeSnapshot = this.connectionClosed(signal);
        if (beforeSnapshot) {
          return beforeSnapshot;
        }
        const snapshotPath = join(devicesPath, filename);
        let stats: ProviderFileStats;
        try {
          stats = await this.call(() => this.fs.lstat(snapshotPath));
        } catch (error) {
          if (isMissingError(error)) {
            continue;
          }
          throw error;
        }
        if (stats.isSymbolicLink || !stats.isFile) {
          continue;
        }
        let bytes: Uint8Array;
        try {
          bytes = await this.call(() => this.fs.readFile(snapshotPath));
        } catch (error) {
          if (isMissingError(error)) {
            continue;
          }
          throw error;
        }
        const afterRead = this.connectionClosed(signal);
        if (afterRead) {
          return afterRead;
        }
        const parsed = parseSyncSnapshotText(new TextDecoder().decode(bytes), {
          expectedWriterDeviceId: deviceId,
        });
        if (parsed.status !== "valid") {
          continue;
        }
        recordSets.push(parsed.snapshot.records);
      }
      const beforeResult = this.connectionClosed(signal);
      if (beforeResult) {
        return beforeResult;
      }
      return { status: "listed", books: activeRemoteBooks(recordSets) };
    } catch (error) {
      if (signal?.aborted) {
        return { status: "error", reason: "cancelled" };
      }
      if (this.isConnected && !this.isConnected()) {
        return { status: "error", reason: "disconnected" };
      }
      return mapError(error);
    }
  }
}
