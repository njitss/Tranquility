import { join, resolve } from "node:path";
import type { CloudSummaryResult } from "@tranquility/shared";
import { summarizeRemoteRecords } from "./cloud-summary.js";
import {
  DEVICES_DIRECTORY_NAME,
  TRANQUILITY_DIRECTORY_NAME,
  classifyProviderReadError,
  parseSnapshotFilename,
  withTimeout,
} from "./connected-folder-transport.js";
import {
  type ProviderFileStats,
  type ProviderFileSystem,
  getProviderErrorCode,
} from "./provider-file-system.js";
import type { SyncMergeRecordSet } from "./sync-merge.js";
import { parseSyncSnapshotText } from "./sync-snapshot.js";

export interface FolderCloudSummaryReaderOptions {
  folderPath: string;
  fs: ProviderFileSystem;
  isConnected?: () => boolean;
  signal?: AbortSignal;
  operationTimeoutMs?: number;
}

const DEFAULT_OPERATION_TIMEOUT_MS = 5000;

function isMissingError(error: unknown): boolean {
  return getProviderErrorCode(error).toUpperCase() === "ENOENT";
}

function mapError(error: unknown): CloudSummaryResult {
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
 * Strictly read-only reader for the Cloud Summary in connected-folder Sync
 * Providers (iCloud Drive and Another Folder). It only resolves the folder,
 * lists snapshot filenames, and reads snapshot files; it never validates,
 * creates directories, writes probes, renames, deletes, or uploads, and it
 * never exposes paths, filenames, device IDs, blob details, or credentials.
 */
export class FolderCloudSummaryReader {
  private readonly folderPath: string;
  private readonly fs: ProviderFileSystem;
  private readonly isConnected?: () => boolean;
  private readonly signal?: AbortSignal;
  private readonly operationTimeoutMs: number;

  constructor(options: FolderCloudSummaryReaderOptions) {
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

  private connectionClosed(signal: AbortSignal | undefined): CloudSummaryResult | null {
    if (signal?.aborted) {
      return { status: "error", reason: "cancelled" };
    }
    if (this.isConnected && !this.isConnected()) {
      return { status: "error", reason: "disconnected" };
    }
    return null;
  }

  async getSummary(options: { signal?: AbortSignal } = {}): Promise<CloudSummaryResult> {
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
          return { status: "error", reason: "offline" };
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
          return { status: "ready", summary: { books: 0, voices: 0 } };
        }
        throw error;
      }

      const recordSets: SyncMergeRecordSet[] = [];
      let readableSnapshots = 0;
      let corruptSnapshots = 0;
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
          corruptSnapshots += 1;
          continue;
        }
        readableSnapshots += 1;
        recordSets.push(parsed.snapshot.records);
      }
      const beforeResult = this.connectionClosed(signal);
      if (beforeResult) {
        return beforeResult;
      }
      if (readableSnapshots === 0 && corruptSnapshots > 0) {
        return { status: "error", reason: "corrupt" };
      }
      return { status: "ready", summary: summarizeRemoteRecords(recordSets) };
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
