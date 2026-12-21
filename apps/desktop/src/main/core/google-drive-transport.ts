import { createHash } from "node:crypto";
import { join } from "node:path";
import {
  BLOBS_DIRECTORY_NAME,
  type BlobDescriptor,
  type BlobKind,
  type BlobReadResult,
  type BlobScanResult,
  type BlobWriteResult,
  COVER_BLOBS_DIRECTORY_NAME,
  type ConnectedFolderValidationResult,
  DEVICES_DIRECTORY_NAME,
  EPUB_BLOBS_DIRECTORY_NAME,
  type ProviderErrorInfo,
  type PutBlobRequest,
  type ReadBlobRequest,
  type RemoteBlobFile,
  type RemoteSnapshotFile,
  type SnapshotReadResult,
  type SnapshotScanResult,
  type SnapshotWriteResult,
  TRANQUILITY_DIRECTORY_NAME,
  VOICE_BLOBS_DIRECTORY_NAME,
  descriptorForBlob,
  parseBlobFilename,
  parseSnapshotFilename,
  snapshotFilename,
} from "./connected-folder-transport.js";
import {
  GOOGLE_DRIVE_FOLDER_MIME_TYPE,
  GoogleDriveApiError,
  type GoogleDriveClient,
  type GoogleDriveFile,
} from "./google-drive-api.js";
import type { SyncTransport } from "./sync-engine.js";

export const GOOGLE_DRIVE_APP_DATA_FOLDER_ID = "appDataFolder";

/**
 * Logical root used for validation/blob-pass path matching. Google Drive paths
 * are virtual; no local filesystem writes or SQLite databases use this root.
 */
export const GOOGLE_DRIVE_CANONICAL_ROOT = "/google-drive/appDataFolder";

export const GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME = TRANQUILITY_DIRECTORY_NAME;
export const GOOGLE_DRIVE_DEVICES_FOLDER_NAME = DEVICES_DIRECTORY_NAME;
export const GOOGLE_DRIVE_BLOBS_FOLDER_NAME = BLOBS_DIRECTORY_NAME;
export const GOOGLE_DRIVE_EPUBS_FOLDER_NAME = EPUB_BLOBS_DIRECTORY_NAME;
export const GOOGLE_DRIVE_COVERS_FOLDER_NAME = COVER_BLOBS_DIRECTORY_NAME;
export const GOOGLE_DRIVE_VOICES_FOLDER_NAME = VOICE_BLOBS_DIRECTORY_NAME;

const SNAPSHOT_MIME_TYPE = "application/json";
const EPUB_MIME_TYPE = "application/epub+zip";
const COVER_MIME_TYPE = "application/octet-stream";
const VOICE_MIME_TYPE = "audio/wav";

interface GoogleDriveLayout {
  tranquilityId: string | null;
  devicesId: string | null;
  blobsId: string | null;
  epubsId: string | null;
  coversId: string | null;
  voicesId: string | null;
}

export interface GoogleDriveTransportOptions {
  client: GoogleDriveClient;
  signal?: AbortSignal;
}

function devicePath(...segments: string[]): string {
  return join(GOOGLE_DRIVE_CANONICAL_ROOT, ...segments);
}

function isFolder(file: GoogleDriveFile): boolean {
  return file.mimeType === GOOGLE_DRIVE_FOLDER_MIME_TYPE;
}

function sortFilesDeterministically(files: readonly GoogleDriveFile[]): GoogleDriveFile[] {
  return [...files].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function sortFilesByName(files: readonly GoogleDriveFile[]): GoogleDriveFile[] {
  return [...files].sort((a, b) => {
    if (a.name !== b.name) {
      return a.name < b.name ? -1 : 1;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

function mapDriveError(error: unknown, operation: "read" | "write"): ProviderErrorInfo {
  if (error instanceof GoogleDriveApiError) {
    const code = error.code || "EIO";
    if (operation === "write") {
      switch (error.kind) {
        case "permission":
        case "auth":
          return { kind: "permission", code };
        case "timeout":
          return { kind: "timeout", code };
        case "unavailable":
        case "rate-limit":
        case "not-found":
          return { kind: "unavailable", code };
        case "invalid":
        case "write-failed":
          return { kind: "write-failed", code };
      }
    }
    switch (error.kind) {
      case "permission":
      case "auth":
        return { kind: "permission", code };
      case "timeout":
        return { kind: "timeout", code };
      case "not-found":
        return { kind: "pending", code };
      case "invalid":
        return { kind: "invalid", code };
      case "write-failed":
        return { kind: "write-failed", code };
      case "unavailable":
      case "rate-limit":
        return { kind: "unavailable", code };
    }
  }
  return { kind: operation === "write" ? "write-failed" : "unavailable", code: "EUNKNOWN" };
}

function validationFailureForError(error: unknown) {
  if (error instanceof GoogleDriveApiError) {
    switch (error.kind) {
      case "permission":
      case "auth":
        return {
          ok: false as const,
          reason: "permission-denied" as const,
          detail: "google-drive-permission",
          code: error.code,
        };
      case "timeout":
        return {
          ok: false as const,
          reason: "timeout" as const,
          detail: "google-drive-timeout",
          code: error.code,
        };
      case "invalid":
        return {
          ok: false as const,
          reason: "invalid-layout" as const,
          detail: "google-drive-invalid-layout",
          code: error.code,
        };
      case "write-failed":
        return {
          ok: false as const,
          reason: "write-failed" as const,
          detail: "google-drive-write-failed",
          code: error.code,
        };
      default:
        return {
          ok: false as const,
          reason: "unavailable" as const,
          detail: "google-drive-unavailable",
          code: error.code,
        };
    }
  }
  return {
    ok: false as const,
    reason: "unavailable" as const,
    detail: "google-drive-unavailable",
    code: "EUNKNOWN",
  };
}

function descriptorForRequest(request: PutBlobRequest | ReadBlobRequest): BlobDescriptor {
  if (request.kind === "epub") {
    return descriptorForBlob("epub", request.sha256);
  }
  if (request.kind === "voice") {
    return descriptorForBlob("voice", request.sha256);
  }
  return descriptorForBlob("cover", request.sha256, request.ext);
}

function mimeTypeForBlob(kind: BlobKind): string {
  if (kind === "epub") {
    return EPUB_MIME_TYPE;
  }
  return kind === "voice" ? VOICE_MIME_TYPE : COVER_MIME_TYPE;
}

function folderNameForBlob(kind: BlobKind): string {
  if (kind === "epub") {
    return GOOGLE_DRIVE_EPUBS_FOLDER_NAME;
  }
  return kind === "voice" ? GOOGLE_DRIVE_VOICES_FOLDER_NAME : GOOGLE_DRIVE_COVERS_FOLDER_NAME;
}

function folderIdForBlob(layout: GoogleDriveLayout, kind: BlobKind): string | null {
  if (kind === "epub") {
    return layout.epubsId;
  }
  return kind === "voice" ? layout.voicesId : layout.coversId;
}

/**
 * Google Drive appDataFolder SyncTransport adapter. It reuses the connected
 * folder snapshot/blob contract and remote layout while mapping folders to
 * Drive API IDs and immutable content-addressed blobs by filename.
 */
export class GoogleDriveTransport implements SyncTransport {
  private readonly client: GoogleDriveClient;
  private readonly signal?: AbortSignal;
  private layout: GoogleDriveLayout | null = null;
  private disposed = false;

  constructor(options: GoogleDriveTransportOptions) {
    this.client = options.client;
    this.signal = options.signal;
  }

  async validateFolder(): Promise<ConnectedFolderValidationResult> {
    this.layout = null;
    if (this.disposed || this.signal?.aborted) {
      return {
        ok: false,
        reason: "unavailable",
        detail: "google-drive-cancelled",
        code: "ABORTED",
      };
    }
    try {
      this.layout = await this.resolveLayout(false);
      return {
        ok: true,
        canonicalPath: GOOGLE_DRIVE_CANONICAL_ROOT,
        tranquilityPath: devicePath(GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME),
        devicesPath: devicePath(
          GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
          GOOGLE_DRIVE_DEVICES_FOLDER_NAME,
        ),
        blobsPath: devicePath(GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME, GOOGLE_DRIVE_BLOBS_FOLDER_NAME),
        epubsPath: devicePath(
          GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
          GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
          GOOGLE_DRIVE_EPUBS_FOLDER_NAME,
        ),
        coversPath: devicePath(
          GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
          GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
          GOOGLE_DRIVE_COVERS_FOLDER_NAME,
        ),
        voicesPath: devicePath(
          GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
          GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
          GOOGLE_DRIVE_VOICES_FOLDER_NAME,
        ),
      };
    } catch (error) {
      return validationFailureForError(error);
    }
  }

  private async resolveLayout(createMissing: boolean): Promise<GoogleDriveLayout> {
    const tranquilityId = await this.ensureFolder(
      GOOGLE_DRIVE_APP_DATA_FOLDER_ID,
      GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
      createMissing,
    );
    const devicesId = await this.ensureFolder(
      tranquilityId,
      GOOGLE_DRIVE_DEVICES_FOLDER_NAME,
      createMissing,
    );
    const blobsId = await this.ensureFolder(
      tranquilityId,
      GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
      createMissing,
    );
    const epubsId = await this.ensureFolder(blobsId, GOOGLE_DRIVE_EPUBS_FOLDER_NAME, createMissing);
    const coversId = await this.ensureFolder(
      blobsId,
      GOOGLE_DRIVE_COVERS_FOLDER_NAME,
      createMissing,
    );
    const voicesId = await this.ensureFolder(
      blobsId,
      GOOGLE_DRIVE_VOICES_FOLDER_NAME,
      createMissing,
    );
    return { tranquilityId, devicesId, blobsId, epubsId, coversId, voicesId };
  }

  private async ensureLayoutForWrite(): Promise<GoogleDriveLayout> {
    const current = this.layout;
    if (
      current &&
      current.tranquilityId !== null &&
      current.devicesId !== null &&
      current.blobsId !== null &&
      current.epubsId !== null &&
      current.coversId !== null &&
      current.voicesId !== null
    ) {
      return current;
    }
    const layout = await this.resolveLayout(true);
    this.layout = layout;
    return layout;
  }

  private async ensureFolder(
    parentId: string | null,
    name: string,
    createMissing: boolean,
  ): Promise<string | null> {
    if (parentId === null) {
      return null;
    }
    const existing = await this.client.listChildren(parentId, {
      name,
      mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
      ...(this.signal ? { signal: this.signal } : {}),
    });
    const canonical = sortFilesDeterministically(existing.filter((file) => !file.trashed))[0];
    if (canonical) {
      return canonical.id;
    }
    if (!createMissing) {
      return null;
    }
    const created = await this.client.createFolder(
      parentId,
      name,
      this.signal ? { signal: this.signal } : {},
    );
    return created.id;
  }

  private async findChildByName(parentId: string, name: string): Promise<GoogleDriveFile | null> {
    const children = await this.client.listChildren(parentId, {
      name,
      ...(this.signal ? { signal: this.signal } : {}),
    });
    const canonical = sortFilesDeterministically(
      children.filter((file) => !file.trashed && !isFolder(file)),
    )[0];
    return canonical ?? null;
  }

  async scanSnapshots(): Promise<SnapshotScanResult> {
    const layout = this.layout;
    if (!layout) {
      return { ok: false, error: { kind: "unavailable", code: "EINVAL" } };
    }
    if (layout.devicesId === null) {
      return { ok: true, snapshots: [], ignored: [] };
    }
    try {
      const files = await this.client.listChildren(
        layout.devicesId,
        this.signal ? { signal: this.signal } : {},
      );
      const snapshots: RemoteSnapshotFile[] = [];
      const ignored: string[] = [];
      const seen = new Set<string>();
      for (const file of sortFilesByName(files)) {
        if (file.trashed) {
          continue;
        }
        const deviceId = parseSnapshotFilename(file.name);
        if (!deviceId || isFolder(file)) {
          ignored.push(file.name);
          continue;
        }
        if (seen.has(file.name)) {
          ignored.push(file.name);
          continue;
        }
        seen.add(file.name);
        snapshots.push({
          deviceId,
          filename: file.name,
          path: devicePath(
            GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
            GOOGLE_DRIVE_DEVICES_FOLDER_NAME,
            file.name,
          ),
        });
      }
      return { ok: true, snapshots, ignored };
    } catch (error) {
      return { ok: false, error: mapDriveError(error, "read") };
    }
  }

  async scanBlobs(kind: BlobKind): Promise<BlobScanResult> {
    const layout = this.layout;
    if (!layout) {
      return { ok: false, error: { kind: "unavailable", code: "EINVAL" } };
    }
    const folderId = folderIdForBlob(layout, kind);
    const folderName = folderNameForBlob(kind);
    if (folderId === null) {
      return { ok: true, kind, blobs: [], ignored: [] };
    }
    try {
      const files = await this.client.listChildren(
        folderId,
        this.signal ? { signal: this.signal } : {},
      );
      const blobs: RemoteBlobFile[] = [];
      const ignored: string[] = [];
      const seen = new Set<string>();
      for (const file of sortFilesByName(files)) {
        if (file.trashed) {
          continue;
        }
        const parsed = parseBlobFilename(file.name, kind);
        if (!parsed || isFolder(file)) {
          ignored.push(file.name);
          continue;
        }
        if (seen.has(file.name)) {
          ignored.push(file.name);
          continue;
        }
        seen.add(file.name);
        blobs.push({
          ...parsed,
          filename: file.name,
          path: devicePath(
            GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
            GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
            folderName,
            file.name,
          ),
        });
      }
      return { ok: true, kind, blobs, ignored };
    } catch (error) {
      return { ok: false, error: mapDriveError(error, "read") };
    }
  }

  async writeSnapshot(
    deviceId: string,
    snapshot: string | Uint8Array,
  ): Promise<SnapshotWriteResult> {
    const filename = snapshotFilename(deviceId);
    const layout = this.layout;
    if (!layout) {
      return { ok: false, error: { kind: "unavailable", code: "EINVAL" } };
    }
    const bytes = typeof snapshot === "string" ? new TextEncoder().encode(snapshot) : snapshot;
    const path = devicePath(
      GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
      GOOGLE_DRIVE_DEVICES_FOLDER_NAME,
      filename,
    );
    try {
      const writeLayout = await this.ensureLayoutForWrite();
      const devicesId = writeLayout.devicesId;
      if (devicesId === null) {
        throw new GoogleDriveApiError(
          "invalid",
          "INVALID_LAYOUT",
          "Google Drive sync layout is unavailable.",
        );
      }
      const existing = await this.findChildByName(devicesId, filename);
      if (existing) {
        try {
          await this.client.updateFile({
            fileId: existing.id,
            name: filename,
            mimeType: SNAPSHOT_MIME_TYPE,
            bytes,
            ...(this.signal ? { signal: this.signal } : {}),
          });
        } catch (error) {
          if (!(error instanceof GoogleDriveApiError) || error.kind !== "not-found") {
            throw error;
          }
          await this.client.uploadFile({
            parentId: devicesId,
            name: filename,
            mimeType: SNAPSHOT_MIME_TYPE,
            bytes,
            ...(this.signal ? { signal: this.signal } : {}),
          });
        }
      } else {
        await this.client.uploadFile({
          parentId: devicesId,
          name: filename,
          mimeType: SNAPSHOT_MIME_TYPE,
          bytes,
          ...(this.signal ? { signal: this.signal } : {}),
        });
      }
    } catch (error) {
      return { ok: false, error: mapDriveError(error, "write") };
    }
    return {
      ok: true,
      status: "written",
      durableLocally: true,
      cloudUploadConfirmed: false,
      path,
      filename,
    };
  }

  async readSnapshot(deviceId: string): Promise<SnapshotReadResult> {
    const filename = snapshotFilename(deviceId);
    const layout = this.layout;
    if (!layout) {
      return { ok: false, error: { kind: "unavailable", code: "EINVAL" } };
    }
    const path = devicePath(
      GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
      GOOGLE_DRIVE_DEVICES_FOLDER_NAME,
      filename,
    );
    if (layout.devicesId === null) {
      return { ok: false, error: { kind: "pending", code: "ENOENT" } };
    }
    try {
      const file = await this.findChildByName(layout.devicesId, filename);
      if (!file) {
        return { ok: false, error: { kind: "pending", code: "ENOENT" } };
      }
      const bytes = await this.client.downloadFile(
        file.id,
        this.signal ? { signal: this.signal } : {},
      );
      return { ok: true, path, filename, bytes };
    } catch (error) {
      return { ok: false, error: mapDriveError(error, "read") };
    }
  }

  async putBlob(request: PutBlobRequest): Promise<BlobWriteResult> {
    let descriptor: BlobDescriptor;
    try {
      descriptor = descriptorForRequest(request);
    } catch {
      return { ok: false, error: { kind: "invalid", code: "EINVAL" } };
    }
    const actualHash = createHash("sha256").update(request.bytes).digest("hex");
    if (actualHash !== descriptor.sha256) {
      return { ok: false, error: { kind: "corrupt", code: "EHASHMISMATCH" } };
    }
    if (!this.layout) {
      return { ok: false, error: { kind: "unavailable", code: "EINVAL" } };
    }
    const folderName = folderNameForBlob(descriptor.kind);
    const path = devicePath(
      GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
      GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
      folderName,
      descriptor.filename,
    );
    try {
      const writeLayout = await this.ensureLayoutForWrite();
      const folderId = folderIdForBlob(writeLayout, descriptor.kind);
      if (folderId === null) {
        throw new GoogleDriveApiError(
          "invalid",
          "INVALID_LAYOUT",
          "Google Drive sync layout is unavailable.",
        );
      }
      const existing = await this.findChildByName(folderId, descriptor.filename);
      if (existing) {
        return {
          ok: true,
          status: "skipped",
          reason: "already-exists",
          durableLocally: true,
          cloudUploadConfirmed: false,
          kind: descriptor.kind,
          sha256: descriptor.sha256,
          ext: descriptor.ext,
          filename: descriptor.filename,
          path,
        };
      }
      await this.client.uploadFile({
        parentId: folderId,
        name: descriptor.filename,
        mimeType: mimeTypeForBlob(descriptor.kind),
        bytes: request.bytes,
        ...(this.signal ? { signal: this.signal } : {}),
      });
    } catch (error) {
      return { ok: false, error: mapDriveError(error, "write") };
    }
    return {
      ok: true,
      status: "written",
      durableLocally: true,
      cloudUploadConfirmed: false,
      kind: descriptor.kind,
      sha256: descriptor.sha256,
      ext: descriptor.ext,
      filename: descriptor.filename,
      path,
    };
  }

  async readBlob(request: ReadBlobRequest): Promise<BlobReadResult> {
    let descriptor: BlobDescriptor;
    try {
      descriptor = descriptorForRequest(request);
    } catch {
      return { ok: false, error: { kind: "invalid", code: "EINVAL" } };
    }
    const layout = this.layout;
    if (!layout) {
      return { ok: false, error: { kind: "unavailable", code: "EINVAL" } };
    }
    const folderId = folderIdForBlob(layout, descriptor.kind);
    const folderName = folderNameForBlob(descriptor.kind);
    const path = devicePath(
      GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
      GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
      folderName,
      descriptor.filename,
    );
    if (folderId === null) {
      return { ok: false, error: { kind: "pending", code: "ENOENT" } };
    }
    try {
      const file = await this.findChildByName(folderId, descriptor.filename);
      if (!file) {
        return { ok: false, error: { kind: "pending", code: "ENOENT" } };
      }
      const bytes = await this.client.downloadFile(
        file.id,
        this.signal ? { signal: this.signal } : {},
      );
      const actualHash = createHash("sha256").update(bytes).digest("hex");
      if (actualHash !== descriptor.sha256) {
        return { ok: false, error: { kind: "corrupt", code: "EHASHMISMATCH" } };
      }
      return {
        ok: true,
        kind: descriptor.kind,
        sha256: descriptor.sha256,
        ext: descriptor.ext,
        filename: descriptor.filename,
        path,
        bytes,
      };
    } catch (error) {
      return { ok: false, error: mapDriveError(error, "read") };
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.layout = null;
  }
}
