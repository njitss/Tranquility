import { createHash } from "node:crypto";
import {
  GOOGLE_DRIVE_FOLDER_MIME_TYPE,
  GoogleDriveApiError,
  type GoogleDriveClient,
  type GoogleDriveFile,
  type GoogleDriveListOptions,
  type GoogleDriveRequestOptions,
  type GoogleDriveUpdateRequest,
  type GoogleDriveUploadRequest,
} from "../../src/main/core/google-drive-api.js";

export interface FakeDriveItem {
  id: string;
  parentId: string;
  name: string;
  mimeType: string;
  bytes: Uint8Array;
  trashed: boolean;
}

export interface FakeDriveHooks {
  onList?: (parentId: string, options?: GoogleDriveListOptions) => Promise<void> | void;
  onCreateFolder?: (parentId: string, name: string) => Promise<void> | void;
  onUpload?: (request: GoogleDriveUploadRequest) => Promise<void> | void;
  onUpdate?: (request: GoogleDriveUpdateRequest) => Promise<void> | void;
  onDownload?: (fileId: string) => Promise<void> | void;
}

type FakeOperation = "list" | "createFolder" | "upload" | "update" | "download";

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export class FakeGoogleDriveClient implements GoogleDriveClient {
  readonly items = new Map<string, FakeDriveItem>();
  readonly requests: Array<{ operation: FakeOperation; detail: string }> = [];
  readonly hooks: FakeDriveHooks = {};
  private readonly failures = new Map<FakeOperation, GoogleDriveApiError[]>();
  private nextId = 1;

  private nextFileId(prefix = "file"): string {
    return `${prefix}-${String(this.nextId++).padStart(4, "0")}`;
  }

  private record(operation: FakeOperation, detail: string): void {
    this.requests.push({ operation, detail });
  }

  failNext(operation: FakeOperation, error: GoogleDriveApiError): void {
    const queue = this.failures.get(operation) ?? [];
    queue.push(error);
    this.failures.set(operation, queue);
  }

  private maybeFail(operation: FakeOperation): void {
    const queue = this.failures.get(operation);
    const error = queue?.shift();
    if (error) {
      throw error;
    }
  }

  resetRequests(): void {
    this.requests.length = 0;
  }

  count(operation: FakeOperation): number {
    return this.requests.filter((request) => request.operation === operation).length;
  }

  ensureSeededFolder(parentId: string, name: string): FakeDriveItem {
    for (const item of this.items.values()) {
      if (
        item.parentId === parentId &&
        item.name === name &&
        item.mimeType === GOOGLE_DRIVE_FOLDER_MIME_TYPE &&
        !item.trashed
      ) {
        return item;
      }
    }
    const folder: FakeDriveItem = {
      id: this.nextFileId("folder"),
      parentId,
      name,
      mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
      bytes: new Uint8Array(),
      trashed: false,
    };
    this.items.set(folder.id, folder);
    return folder;
  }

  seedFolderPath(path: readonly string[]): FakeDriveItem {
    let parentId = "appDataFolder";
    let current: FakeDriveItem | null = null;
    for (const segment of path) {
      current = this.ensureSeededFolder(parentId, segment);
      parentId = current.id;
    }
    if (!current) {
      throw new Error("Folder path must include at least one segment.");
    }
    return current;
  }

  seedFile(
    folderPath: readonly string[],
    name: string,
    bytes: Uint8Array | string,
    options: { mimeType?: string; id?: string; trashed?: boolean } = {},
  ): FakeDriveItem {
    const folder = this.seedFolderPath(folderPath);
    const item: FakeDriveItem = {
      id: options.id ?? this.nextFileId("file"),
      parentId: folder.id,
      name,
      mimeType: options.mimeType ?? "application/octet-stream",
      bytes: typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes,
      trashed: options.trashed ?? false,
    };
    this.items.set(item.id, item);
    return item;
  }

  findChild(parentId: string, name: string): FakeDriveItem | null {
    const matches = [...this.items.values()]
      .filter((item) => item.parentId === parentId && item.name === name && !item.trashed)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return matches[0] ?? null;
  }

  findFileByPath(folderPath: readonly string[], name: string): FakeDriveItem | null {
    let parentId = "appDataFolder";
    for (const segment of folderPath) {
      const child = this.findChild(parentId, segment);
      if (!child) {
        return null;
      }
      parentId = child.id;
    }
    return this.findChild(parentId, name);
  }

  filesUnder(folderPath: readonly string[]): FakeDriveItem[] {
    let parentId = "appDataFolder";
    for (const segment of folderPath) {
      const child = this.findChild(parentId, segment);
      if (!child) {
        return [];
      }
      parentId = child.id;
    }
    return [...this.items.values()].filter((item) => item.parentId === parentId);
  }

  private toDriveFile(item: FakeDriveItem): GoogleDriveFile {
    return {
      id: item.id,
      name: item.name,
      mimeType: item.mimeType,
      parents: [item.parentId],
      trashed: item.trashed,
    };
  }

  async listChildren(
    parentId: string,
    options: GoogleDriveListOptions = {},
  ): Promise<GoogleDriveFile[]> {
    this.record("list", parentId);
    await this.hooks.onList?.(parentId, options);
    this.maybeFail("list");
    if (options.signal?.aborted) {
      throw new GoogleDriveApiError("unavailable", "ABORTED", "aborted");
    }
    return [...this.items.values()]
      .filter(
        (item) =>
          item.parentId === parentId &&
          !item.trashed &&
          (options.name === undefined || item.name === options.name) &&
          (options.mimeType === undefined || item.mimeType === options.mimeType),
      )
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((item) => this.toDriveFile(item));
  }

  async createFolder(
    parentId: string,
    name: string,
    options: GoogleDriveRequestOptions = {},
  ): Promise<GoogleDriveFile> {
    this.record("createFolder", name);
    await this.hooks.onCreateFolder?.(parentId, name);
    this.maybeFail("createFolder");
    if (options.signal?.aborted) {
      throw new GoogleDriveApiError("unavailable", "ABORTED", "aborted");
    }
    const folder: FakeDriveItem = {
      id: this.nextFileId("folder"),
      parentId,
      name,
      mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
      bytes: new Uint8Array(),
      trashed: false,
    };
    this.items.set(folder.id, folder);
    return this.toDriveFile(folder);
  }

  async uploadFile(request: GoogleDriveUploadRequest): Promise<GoogleDriveFile> {
    this.record("upload", request.name);
    await this.hooks.onUpload?.(request);
    this.maybeFail("upload");
    if (request.signal?.aborted) {
      throw new GoogleDriveApiError("unavailable", "ABORTED", "aborted");
    }
    const file: FakeDriveItem = {
      id: this.nextFileId("file"),
      parentId: request.parentId,
      name: request.name,
      mimeType: request.mimeType,
      bytes: new Uint8Array(request.bytes),
      trashed: false,
    };
    this.items.set(file.id, file);
    return this.toDriveFile(file);
  }

  async updateFile(request: GoogleDriveUpdateRequest): Promise<GoogleDriveFile> {
    this.record("update", request.fileId);
    await this.hooks.onUpdate?.(request);
    this.maybeFail("update");
    if (request.signal?.aborted) {
      throw new GoogleDriveApiError("unavailable", "ABORTED", "aborted");
    }
    const existing = this.items.get(request.fileId);
    if (!existing || existing.trashed) {
      throw new GoogleDriveApiError("not-found", "NOT_FOUND", "missing", 404);
    }
    existing.name = request.name ?? existing.name;
    existing.mimeType = request.mimeType;
    existing.bytes = new Uint8Array(request.bytes);
    return this.toDriveFile(existing);
  }

  async downloadFile(fileId: string, options: GoogleDriveRequestOptions = {}): Promise<Uint8Array> {
    this.record("download", fileId);
    await this.hooks.onDownload?.(fileId);
    this.maybeFail("download");
    if (options.signal?.aborted) {
      throw new GoogleDriveApiError("unavailable", "ABORTED", "aborted");
    }
    const file = this.items.get(fileId);
    if (!file || file.trashed) {
      throw new GoogleDriveApiError("not-found", "NOT_FOUND", "missing", 404);
    }
    return new Uint8Array(file.bytes);
  }
}

export function sha256Of(bytes: Uint8Array | string): string {
  return sha256Hex(typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes);
}
