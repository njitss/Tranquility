import type { RemoteBook, RemoteBooksResult } from "@tranquility/shared";
import { parseSnapshotFilename } from "./connected-folder-transport.js";
import {
  GOOGLE_DRIVE_FOLDER_MIME_TYPE,
  GoogleDriveApiError,
  type GoogleDriveClient,
  type GoogleDriveFile,
} from "./google-drive-api.js";
import { GoogleDriveAccessTokenError } from "./google-drive-oauth.js";
import {
  GOOGLE_DRIVE_APP_DATA_FOLDER_ID,
  GOOGLE_DRIVE_DEVICES_FOLDER_NAME,
  GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
} from "./google-drive-transport.js";
import { type SyncMergeRecordSet, mergeSyncRecords } from "./sync-merge.js";
import { parseSyncSnapshotText } from "./sync-snapshot.js";

export interface GoogleDriveRemoteBooksListerOptions {
  client: GoogleDriveClient;
  isConnected?: () => boolean;
  signal?: AbortSignal;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareDriveFiles(a: GoogleDriveFile, b: GoogleDriveFile): number {
  const byName = compareStrings(a.name, b.name);
  return byName !== 0 ? byName : compareStrings(a.id, b.id);
}

function isFolder(file: GoogleDriveFile): boolean {
  return file.mimeType === GOOGLE_DRIVE_FOLDER_MIME_TYPE;
}

function mapError(error: unknown): RemoteBooksResult {
  if (error instanceof GoogleDriveAccessTokenError) {
    switch (error.code) {
      case "not-connected":
        return { status: "error", reason: "disconnected" };
      case "offline":
        return { status: "error", reason: "offline" };
      case "refresh-failed":
      case "token-storage":
      case "invalid-response":
        return { status: "error", reason: "auth" };
    }
  }
  if (error instanceof GoogleDriveApiError) {
    if (error.code === "ABORTED") {
      return { status: "error", reason: "cancelled" };
    }
    switch (error.kind) {
      case "auth":
        return {
          status: "error",
          reason: error.code === "NOT_CONNECTED" ? "disconnected" : "auth",
        };
      case "permission":
        return { status: "error", reason: "permission" };
      case "timeout":
        return { status: "error", reason: "timeout" };
      case "unavailable":
        return {
          status: "error",
          reason: error.code === "OFFLINE" || error.code === "NETWORK" ? "offline" : "error",
        };
      case "rate-limit":
      case "not-found":
      case "invalid":
      case "write-failed":
        return { status: "error", reason: "error" };
    }
  }
  return { status: "error", reason: "error" };
}

function compareRemoteBooks(a: RemoteBook, b: RemoteBook): number {
  const byTitle = compareStrings(a.title.toLowerCase(), b.title.toLowerCase());
  if (byTitle !== 0) {
    return byTitle;
  }
  const byAuthor = compareStrings(a.author.toLowerCase(), b.author.toLowerCase());
  if (byAuthor !== 0) {
    return byAuthor;
  }
  const byExactTitle = compareStrings(a.title, b.title);
  return byExactTitle !== 0 ? byExactTitle : compareStrings(a.author, b.author);
}

function activeRemoteBooks(recordSets: readonly SyncMergeRecordSet[]): RemoteBook[] {
  const merged = mergeSyncRecords(recordSets);
  const books: RemoteBook[] = [];
  const seen = new Set<string>();
  for (const book of merged.books) {
    if (book.deletedAt !== null) {
      continue;
    }
    const key = JSON.stringify([book.title, book.author]);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    books.push({ title: book.title, author: book.author });
  }
  return books.sort(compareRemoteBooks);
}

/**
 * Read-only lister for Remote Books stored in the Tranquility appDataFolder
 * layout. It only lists folders/snapshots and downloads snapshots; it never
 * creates folders, uploads, updates, or deletes remote data, and it never
 * exposes filenames, device IDs, paths, blobs, or OAuth tokens.
 */
export class GoogleDriveRemoteBooksLister {
  private readonly client: GoogleDriveClient;
  private readonly isConnected?: () => boolean;
  private readonly signal?: AbortSignal;

  constructor(options: GoogleDriveRemoteBooksListerOptions) {
    this.client = options.client;
    this.isConnected = options.isConnected;
    this.signal = options.signal;
  }

  async listBooks(options: { signal?: AbortSignal } = {}): Promise<RemoteBooksResult> {
    const signal = options.signal ?? this.signal;
    if (this.isConnected && !this.isConnected()) {
      return { status: "error", reason: "disconnected" };
    }
    if (signal?.aborted) {
      return { status: "error", reason: "cancelled" };
    }
    try {
      const tranquilityId = await this.findFolder(
        GOOGLE_DRIVE_APP_DATA_FOLDER_ID,
        GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
        signal,
      );
      if (tranquilityId === null) {
        return { status: "listed", books: [] };
      }
      const devicesId = await this.findFolder(
        tranquilityId,
        GOOGLE_DRIVE_DEVICES_FOLDER_NAME,
        signal,
      );
      if (devicesId === null) {
        return { status: "listed", books: [] };
      }
      const children = await this.client.listChildren(devicesId, signal ? { signal } : {});
      const snapshots = children
        .filter((file) => !file.trashed && !isFolder(file))
        .sort(compareDriveFiles)
        .filter((file) => parseSnapshotFilename(file.name) !== null);
      const seenSnapshots = new Set<string>();
      const recordSets: SyncMergeRecordSet[] = [];
      for (const snapshot of snapshots) {
        if (seenSnapshots.has(snapshot.name)) {
          continue;
        }
        seenSnapshots.add(snapshot.name);
        const deviceId = parseSnapshotFilename(snapshot.name);
        if (!deviceId) {
          continue;
        }
        if (signal?.aborted) {
          return { status: "error", reason: "cancelled" };
        }
        if (this.isConnected && !this.isConnected()) {
          return { status: "error", reason: "disconnected" };
        }
        const bytes = await this.client.downloadFile(snapshot.id, signal ? { signal } : {});
        const parsed = parseSyncSnapshotText(new TextDecoder().decode(bytes), {
          expectedWriterDeviceId: deviceId,
        });
        if (parsed.status !== "valid") {
          continue;
        }
        recordSets.push(parsed.snapshot.records);
      }
      if (signal?.aborted) {
        return { status: "error", reason: "cancelled" };
      }
      if (this.isConnected && !this.isConnected()) {
        return { status: "error", reason: "disconnected" };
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

  private async findFolder(
    parentId: string,
    name: string,
    signal: AbortSignal | undefined,
  ): Promise<string | null> {
    const children = await this.client.listChildren(parentId, {
      name,
      mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
      ...(signal ? { signal } : {}),
    });
    const canonical = children
      .filter((file) => !file.trashed && isFolder(file))
      .sort((a, b) => compareStrings(a.id, b.id))[0];
    return canonical?.id ?? null;
  }
}
