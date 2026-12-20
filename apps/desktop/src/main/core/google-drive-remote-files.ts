import type { GoogleDriveRemoteFilesResult } from "@tranquility/shared";
import {
  GOOGLE_DRIVE_FOLDER_MIME_TYPE,
  GoogleDriveApiError,
  type GoogleDriveClient,
  type GoogleDriveFile,
} from "./google-drive-api.js";
import { GoogleDriveAccessTokenError } from "./google-drive-oauth.js";
import { GOOGLE_DRIVE_APP_DATA_FOLDER_ID } from "./google-drive-transport.js";

export interface GoogleDriveRemoteFilesListerOptions {
  client: GoogleDriveClient;
  isConnected?: () => boolean;
  signal?: AbortSignal;
}

interface CollectState {
  files: string[];
  visitedFolders: Set<string>;
  seenPaths: Set<string>;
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

function mapListError(error: unknown): GoogleDriveRemoteFilesResult {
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

/**
 * Read-only lister for the Tranquility appDataFolder layout. Uses only
 * listChildren; it never creates folders, probes, uploads, updates, or deletes
 * remote files and never exposes OAuth tokens.
 */
export class GoogleDriveRemoteFilesLister {
  private readonly client: GoogleDriveClient;
  private readonly isConnected?: () => boolean;
  private readonly signal?: AbortSignal;

  constructor(options: GoogleDriveRemoteFilesListerOptions) {
    this.client = options.client;
    this.isConnected = options.isConnected;
    this.signal = options.signal;
  }

  async listFiles(options: { signal?: AbortSignal } = {}): Promise<GoogleDriveRemoteFilesResult> {
    const signal = options.signal ?? this.signal;
    if (this.isConnected && !this.isConnected()) {
      return { status: "error", reason: "disconnected" };
    }
    if (signal?.aborted) {
      return { status: "error", reason: "cancelled" };
    }
    try {
      const state: CollectState = {
        files: [],
        visitedFolders: new Set(),
        seenPaths: new Set(),
      };
      await this.collectFiles(GOOGLE_DRIVE_APP_DATA_FOLDER_ID, [], state, signal);
      if (signal?.aborted) {
        return { status: "error", reason: "cancelled" };
      }
      if (this.isConnected && !this.isConnected()) {
        return { status: "error", reason: "disconnected" };
      }
      const paths = [...state.files].sort(compareStrings);
      return { status: "listed", files: paths.map((path) => ({ path })) };
    } catch (error) {
      if (signal?.aborted) {
        return { status: "error", reason: "cancelled" };
      }
      if (this.isConnected && !this.isConnected()) {
        return { status: "error", reason: "disconnected" };
      }
      return mapListError(error);
    }
  }

  private async collectFiles(
    folderId: string,
    segments: readonly string[],
    state: CollectState,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    if (state.visitedFolders.has(folderId)) {
      return;
    }
    state.visitedFolders.add(folderId);
    const children = await this.client.listChildren(folderId, signal ? { signal } : {});
    const sorted = children.filter((file) => !file.trashed).sort(compareDriveFiles);
    const seenFolderNames = new Set<string>();
    for (const child of sorted) {
      if (child.name.length === 0) {
        continue;
      }
      if (isFolder(child)) {
        if (seenFolderNames.has(child.name)) {
          continue;
        }
        seenFolderNames.add(child.name);
        await this.collectFiles(child.id, [...segments, child.name], state, signal);
        continue;
      }
      const path = [...segments, child.name].join("/");
      if (state.seenPaths.has(path)) {
        continue;
      }
      state.seenPaths.add(path);
      state.files.push(path);
    }
  }
}
