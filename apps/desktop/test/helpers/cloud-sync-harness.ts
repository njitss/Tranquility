import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AppSettings,
  AppSettingsSchema,
  type Book,
  DEFAULT_APP_SETTINGS,
  type LibraryChangeEvent,
  type LibraryRpcRequest,
  type LibrarySeedData,
  type PartialAppSettings,
  PartialAppSettingsSchema,
  type SyncRecords,
  type SyncStateSnapshot,
} from "@tranquility/shared";
import { expect, vi } from "vitest";
import type { AppController } from "../../src/main/core/app-controller.js";
import { BookBlobStore } from "../../src/main/core/book-blob-store.js";
import { createBookBlobPass } from "../../src/main/core/book-blob-sync.js";
import {
  type CustomVoiceFallbackState,
  reconcileSyncedCustomVoices,
} from "../../src/main/core/custom-voice-reconciliation.js";
import { CustomVoiceStore } from "../../src/main/core/custom-voice-store.js";
import { createGoogleDriveSyncTransportFactory } from "../../src/main/core/google-drive-sync-controller.js";
import {
  GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
  GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
} from "../../src/main/core/google-drive-transport.js";
import type { ProviderFileStats } from "../../src/main/core/provider-file-system.js";
import {
  type DisposableProviderFileSystem,
  createProviderSyncTransportFactory,
} from "../../src/main/core/provider-sync-transport.js";
import type { SettingsStore } from "../../src/main/core/settings-store.js";
import { SqliteLibraryRepository } from "../../src/main/core/sqlite-library-repository.js";
import {
  LIBRARY_SYNC_DEBOUNCE_MS,
  SyncEngine,
  type SyncEngineTimers,
} from "../../src/main/core/sync-engine.js";
import { parseSyncSnapshotText } from "../../src/main/core/sync-snapshot.js";
import { registerIpcHandlers } from "../../src/main/ipc-handlers.js";
import { FakeGoogleDriveClient } from "./fake-google-drive.js";

export const FIXED_NOW = "2026-12-20T05:00:00.000Z";
export const REMOTE_DEVICE = "device-remote";
export const DEFAULT_BOOK_ID = "book-real";

export type CloudSyncProviderKind = "icloud-folder" | "google-drive";

export interface FakeTimers {
  readonly timers: SyncEngineTimers;
  readonly scheduled: Map<number, { callback: () => void; delayMs: number }>;
  fireAll(): void;
}

export function createFakeTimers(): FakeTimers {
  let nextId = 1;
  const scheduled = new Map<number, { callback: () => void; delayMs: number }>();
  return {
    timers: {
      setTimeout: (callback, delayMs) => {
        const id = nextId++;
        scheduled.set(id, { callback, delayMs });
        return id as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeout: (handle) => {
        scheduled.delete(handle as unknown as number);
      },
    },
    scheduled,
    fireAll() {
      const entries = [...scheduled.values()];
      scheduled.clear();
      for (const entry of entries) {
        entry.callback();
      }
    },
  };
}

export function createFakeSettingsStore(
  initial: Partial<AppSettings["storage"]> = {},
  extras: Partial<Omit<AppSettings, "storage">> = {},
) {
  let settings = AppSettingsSchema.parse({
    ...DEFAULT_APP_SETTINGS,
    ...extras,
    storage: {
      ...DEFAULT_APP_SETTINGS.storage,
      ...initial,
    },
  });
  const updates: PartialAppSettings[] = [];
  const store: Pick<SettingsStore, "get" | "update"> = {
    get: () => structuredClone(settings),
    update: (patch) => {
      const parsed = PartialAppSettingsSchema.parse(patch);
      updates.push(parsed);
      settings = AppSettingsSchema.parse({
        ...settings,
        ...(parsed.general ? { general: { ...settings.general, ...parsed.general } } : {}),
        ...(parsed.stt ? { stt: { ...settings.stt, ...parsed.stt } } : {}),
        ...(parsed.tts ? { tts: { ...settings.tts, ...parsed.tts } } : {}),
        storage: { ...settings.storage, ...(parsed.storage ?? {}) },
      });
      return structuredClone(settings);
    },
  };
  return { store, updates, get: () => structuredClone(settings) };
}

export type FakeSettingsStore = ReturnType<typeof createFakeSettingsStore>;

export function createSeedBook(overrides: Partial<Book> = {}): Book {
  return {
    id: "book-template",
    title: "Seed Book",
    author: "Clara Vance",
    category: "Essays",
    coverTone: "sage",
    epubSha256: "a".repeat(64),
    coverSha256: null,
    coverExt: null,
    collectionIds: [],
    totalPages: 60,
    currentPage: 12,
    progressPercent: 20,
    currentChapterId: "chapter-1",
    currentCfi: "epubcfi(/6/4!/4/2/1:0)",
    pendingBlobs: [],
    annotationCount: 0,
    addedAt: "2026-11-16T08:00:00.000Z",
    lastOpenedAt: "2026-12-10T09:30:00.000Z",
    chapters: [
      {
        id: "chapter-1",
        title: "I. Morning Light",
        order: 0,
        startPage: 1,
        endPage: 60,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 1,
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            paragraphs: ["Early light enters the room."],
          },
        ],
      },
    ],
    ...overrides,
  };
}

export function createDefaultSeed(blobStore: BookBlobStore): LibrarySeedData {
  const epub = blobStore.putEpubBytes(new TextEncoder().encode("tranquility-default-epub-bytes"));
  const cover = blobStore.putCover(
    new TextEncoder().encode("tranquility-default-cover-bytes"),
    "png",
  );
  return {
    books: [
      createSeedBook({
        id: DEFAULT_BOOK_ID,
        title: "Lanterns at Dusk",
        epubSha256: epub.sha256,
        coverSha256: cover.sha256,
        coverExt: "png",
      }),
    ],
    collections: [],
    highlights: [],
    notes: [],
    bookmarks: [],
  };
}

type FsOperationHook = (method: keyof DisposableProviderFileSystem, args: unknown[]) => void;

export class LocalProviderFs implements DisposableProviderFileSystem {
  constructor(
    private readonly calls: Array<{ method: keyof DisposableProviderFileSystem; paths: string[] }>,
    private readonly getHook: () => FsOperationHook | null,
  ) {}

  private record(method: keyof DisposableProviderFileSystem, args: unknown[]): void {
    this.calls.push({
      method,
      paths: args.filter((arg): arg is string => typeof arg === "string"),
    });
    this.getHook()?.(method, args);
  }

  async realpath(path: string): Promise<string> {
    this.record("realpath", [path]);
    return realpathSync(path);
  }

  async lstat(path: string): Promise<ProviderFileStats> {
    this.record("lstat", [path]);
    const stats = lstatSync(path);
    return {
      isDirectory: stats.isDirectory(),
      isFile: stats.isFile(),
      isSymbolicLink: stats.isSymbolicLink(),
      size: stats.size,
    };
  }

  async stat(path: string): Promise<ProviderFileStats> {
    this.record("stat", [path]);
    const stats = statSync(path);
    return {
      isDirectory: stats.isDirectory(),
      isFile: stats.isFile(),
      isSymbolicLink: stats.isSymbolicLink(),
      size: stats.size,
    };
  }

  async readdir(path: string): Promise<string[]> {
    this.record("readdir", [path]);
    return readdirSync(path);
  }

  async mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
    this.record("mkdir", [path]);
    mkdirSync(path, options);
  }

  async readFile(path: string): Promise<Uint8Array> {
    this.record("readFile", [path]);
    return new Uint8Array(readFileSync(path));
  }

  async writeFile(path: string, data: Uint8Array): Promise<void> {
    this.record("writeFile", [path]);
    writeFileSync(path, data);
  }

  async rename(fromPath: string, toPath: string): Promise<void> {
    this.record("rename", [fromPath, toPath]);
    renameSync(fromPath, toPath);
  }

  async unlink(path: string): Promise<void> {
    this.record("unlink", [path]);
    unlinkSync(path);
  }

  async dispose(): Promise<void> {}
}

export function createFakeController() {
  return {
    getSettings: vi.fn(() => ({})),
    updateSettings: vi.fn(async (patch: unknown) => patch),
    getState: vi.fn(() => ({})),
    setAudioHostConnected: vi.fn(),
    onSettingsChanged: vi.fn(() => () => {}),
    onStateChanged: vi.fn(() => () => {}),
  };
}

export function waitForNextSyncOutcome(engine: SyncEngine): Promise<SyncStateSnapshot> {
  return new Promise<SyncStateSnapshot>((resolve) => {
    let started = false;
    const unsubscribe = engine.onSyncStateChanged((state) => {
      if (state.phase === "syncing") {
        started = true;
        return;
      }
      if (started && (state.phase === "synced" || state.phase === "error")) {
        unsubscribe();
        resolve(state);
      }
    });
  });
}

const DEVICES_PATH = [GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME, "devices"];
const EPUBS_PATH = [GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME, GOOGLE_DRIVE_BLOBS_FOLDER_NAME, "epubs"];
const COVERS_PATH = [
  GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
  GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
  "covers",
];
const VOICES_PATH = [
  GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
  GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
  "voices",
];

export interface CloudSyncHarnessOptions {
  readonly kind: CloudSyncProviderKind;
  readonly invokeLibrary: (request: LibraryRpcRequest) => Promise<unknown>;
  readonly seedFactory?: (blobStore: BookBlobStore) => LibrarySeedData;
  readonly sharedFolderPath?: string;
  readonly sharedDriveClient?: FakeGoogleDriveClient;
}

export class CloudSyncHarness {
  readonly kind: CloudSyncProviderKind;
  readonly invokeLibrary: (request: LibraryRpcRequest) => Promise<unknown>;
  readonly rootDir: string;
  readonly homeDir: string;
  readonly folderPath: string | null;
  readonly userDataDir: string;
  readonly voicesDir: string;
  readonly blobStore: BookBlobStore;
  readonly driveClient: FakeGoogleDriveClient | null;
  readonly settings: FakeSettingsStore;
  readonly libraryChanged = vi.fn();
  readonly workerRefreshes = vi.fn();
  readonly fsCalls: Array<{ method: keyof DisposableProviderFileSystem; paths: string[] }> = [];
  fallbackRuntimeState: CustomVoiceFallbackState = {
    workerHealth: null,
    providers: { stt: [], tts: [] },
  };
  onLibraryMutated = vi.fn<(event: LibraryChangeEvent) => void>();
  repo!: SqliteLibraryRepository;
  voiceStore!: CustomVoiceStore;
  engine!: SyncEngine;
  timers!: FakeTimers;
  fsHook: FsOperationHook | null = null;
  private readonly seed: LibrarySeedData;
  private unregister!: () => void;
  private disposed = false;

  private constructor(options: CloudSyncHarnessOptions) {
    this.kind = options.kind;
    this.invokeLibrary = options.invokeLibrary;
    this.rootDir = mkdtempSync(join(tmpdir(), "tranquility-cloud-sync-crud-"));
    this.homeDir = join(this.rootDir, "home");
    this.folderPath =
      options.kind === "icloud-folder"
        ? (options.sharedFolderPath ??
          join(this.homeDir, "Library", "Mobile Documents", "com~apple~CloudDocs"))
        : null;
    if (this.folderPath) {
      mkdirSync(this.folderPath, { recursive: true });
    }
    this.userDataDir = join(this.rootDir, "userData");
    this.voicesDir = join(this.userDataDir, "voices");
    this.blobStore = new BookBlobStore(this.userDataDir);
    this.driveClient =
      options.kind === "google-drive"
        ? (options.sharedDriveClient ?? new FakeGoogleDriveClient())
        : null;
    this.settings = createFakeSettingsStore();
    this.seed = (options.seedFactory ?? createDefaultSeed)(this.blobStore);
  }

  static async create(options: CloudSyncHarnessOptions): Promise<CloudSyncHarness> {
    const harness = new CloudSyncHarness(options);
    await harness.open();
    return harness;
  }

  private async open(): Promise<void> {
    this.repo = await SqliteLibraryRepository.open({
      userDataDir: this.userDataDir,
      blobStore: this.blobStore,
      seed: this.seed,
    });
    this.voiceStore = new CustomVoiceStore({
      voicesDir: this.voicesDir,
      repository: this.repo,
    });
    this.createEngineAndIpc();
  }

  private createEngineAndIpc(): void {
    const timers = createFakeTimers();
    this.timers = timers;
    const folderFactory = createProviderSyncTransportFactory({
      userDataDir: this.userDataDir,
      appBundlePath: join(this.rootDir, "Tranquility.app"),
      homeDir: this.homeDir,
      createFileSystem: () => new LocalProviderFs(this.fsCalls, () => this.fsHook),
    });
    const driveFactory =
      this.kind === "google-drive" && this.driveClient
        ? createGoogleDriveSyncTransportFactory({
            getAccessToken: async () => "test-access-token",
            client: this.driveClient,
          })
        : null;
    const engine = new SyncEngine({
      settingsStore: this.settings.store,
      storage: this.repo,
      appVersion: "0.1.0",
      createTransport: (folderPath, context) => {
        if (this.kind !== "icloud-folder") {
          throw new Error("Local folder transport must not be used for Google Drive.");
        }
        return folderFactory(folderPath, context);
      },
      ...(driveFactory ? { createGoogleDriveTransport: driveFactory } : {}),
      runBlobPass: createBookBlobPass(this.blobStore),
      clock: () => new Date(FIXED_NOW),
      timers: timers.timers,
      onLibraryChanged: () => {
        void reconcileSyncedCustomVoices({
          customVoiceStore: this.voiceStore,
          getCurrentTts: () => this.settings.get().tts,
          getRuntimeState: () => this.fallbackRuntimeState,
          updateSettings: (patch) => {
            this.settings.store.update(patch);
          },
        }).catch(() => {
          // Derived voice projections are best-effort during sync change broadcasts.
        });
        this.libraryChanged();
        this.workerRefreshes();
      },
    });
    const onLibraryMutated = vi.fn((event: LibraryChangeEvent) => {
      engine.notifyLibraryChanged();
      return event;
    });
    this.onLibraryMutated = onLibraryMutated;
    this.unregister = registerIpcHandlers(
      createFakeController() as unknown as AppController,
      async () => true,
      this.repo,
      undefined,
      { onLibraryMutated },
    );
    this.engine = engine;
  }

  async connect(): Promise<void> {
    if (this.kind === "icloud-folder") {
      const result = await this.engine.connectSyncFolder(this.folderPath as string);
      if (result.status !== "connected") {
        throw new Error(`Folder connect failed: ${result.reason}`);
      }
      return;
    }
    const result = await this.engine.connectGoogleDrive();
    if (result.status !== "connected") {
      throw new Error(`Google Drive connect failed: ${result.reason}`);
    }
  }

  async syncNow(): Promise<SyncStateSnapshot> {
    return this.engine.syncNow();
  }

  async startAndAwaitSync(): Promise<SyncStateSnapshot> {
    const outcome = waitForNextSyncOutcome(this.engine);
    this.engine.start();
    return outcome;
  }

  async fireDebouncedSync(): Promise<SyncStateSnapshot> {
    if (this.timers.scheduled.size === 0) {
      throw new Error("Expected a debounced Cloud Sync timer to be scheduled.");
    }
    const outcome = waitForNextSyncOutcome(this.engine);
    this.timers.fireAll();
    return outcome;
  }

  async mutateAndSync<T = unknown>(
    request: LibraryRpcRequest,
    expectedEvent?: LibraryChangeEvent,
  ): Promise<T> {
    const callsBefore = this.onLibraryMutated.mock.calls.length;
    const result = await this.invokeLibrary(request);
    expect(this.onLibraryMutated.mock.calls.length).toBe(callsBefore + 1);
    if (expectedEvent) {
      expect(this.onLibraryMutated).toHaveBeenLastCalledWith(expectedEvent);
    }
    expect(this.timers.scheduled.size).toBe(1);
    const [timer] = [...this.timers.scheduled.values()];
    expect(timer?.delayMs).toBe(LIBRARY_SYNC_DEBOUNCE_MS);
    await this.fireDebouncedSync();
    expect(this.timers.scheduled.size).toBe(0);
    return result as T;
  }

  readRemoteSnapshot(deviceId: string): string | null {
    if (this.driveClient) {
      const file = this.driveClient.findFileByPath(DEVICES_PATH, `${deviceId}.json`);
      return file ? new TextDecoder().decode(file.bytes) : null;
    }
    const path = join(this.folderPath as string, "Tranquility", "devices", `${deviceId}.json`);
    return existsSync(path) ? readFileSync(path, "utf-8") : null;
  }

  writeRemoteSnapshot(deviceId: string, content: string): void {
    if (this.driveClient) {
      const existing = this.driveClient.findFileByPath(DEVICES_PATH, `${deviceId}.json`);
      if (existing) {
        const item = this.driveClient.items.get(existing.id);
        if (item) {
          item.bytes = new TextEncoder().encode(content);
        }
        return;
      }
      this.driveClient.seedFile(DEVICES_PATH, `${deviceId}.json`, content, {
        mimeType: "application/json",
      });
      return;
    }
    const devicesDir = join(this.folderPath as string, "Tranquility", "devices");
    mkdirSync(devicesDir, { recursive: true });
    writeFileSync(join(devicesDir, `${deviceId}.json`), content, "utf-8");
  }

  removeRemoteSnapshot(deviceId: string): void {
    if (this.driveClient) {
      const existing = this.driveClient.findFileByPath(DEVICES_PATH, `${deviceId}.json`);
      if (existing) {
        const item = this.driveClient.items.get(existing.id);
        if (item) {
          item.trashed = true;
        }
      }
      return;
    }
    const path = join(this.folderPath as string, "Tranquility", "devices", `${deviceId}.json`);
    if (existsSync(path)) {
      unlinkSync(path);
    }
  }

  readOwnSnapshot(): SyncRecords {
    const content = this.readRemoteSnapshot(this.repo.deviceId);
    if (content === null) {
      throw new Error("Expected the device's own remote snapshot to exist.");
    }
    const parsed = parseSyncSnapshotText(content, { expectedWriterDeviceId: this.repo.deviceId });
    if (parsed.status !== "valid") {
      throw new Error(`Expected a valid own snapshot, got ${parsed.status}.`);
    }
    return parsed.snapshot.records;
  }

  private writeRemoteBlob(
    folderPath: string[],
    folderName: string,
    filename: string,
    bytes: Uint8Array,
  ): void {
    if (this.driveClient) {
      const existing = this.driveClient.findFileByPath(folderPath, filename);
      if (existing) {
        const item = this.driveClient.items.get(existing.id);
        if (item) {
          item.bytes = new Uint8Array(bytes);
        }
        return;
      }
      this.driveClient.seedFile(folderPath, filename, bytes);
      return;
    }
    const directory = join(this.folderPath as string, "Tranquility", "blobs", folderName);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, filename), bytes);
  }

  private readRemoteBlob(
    folderPath: string[],
    folderName: string,
    filename: string,
  ): Uint8Array | null {
    if (this.driveClient) {
      const file = this.driveClient.findFileByPath(folderPath, filename);
      return file ? new Uint8Array(file.bytes) : null;
    }
    const path = join(this.folderPath as string, "Tranquility", "blobs", folderName, filename);
    return existsSync(path) ? new Uint8Array(readFileSync(path)) : null;
  }

  writeRemoteEpub(sha256: string, bytes: Uint8Array): void {
    this.writeRemoteBlob(EPUBS_PATH, "epubs", `${sha256}.epub`, bytes);
  }

  remoteEpubBytes(sha256: string): Uint8Array | null {
    return this.readRemoteBlob(EPUBS_PATH, "epubs", `${sha256}.epub`);
  }

  writeRemoteCover(sha256: string, ext: string, bytes: Uint8Array): void {
    this.writeRemoteBlob(COVERS_PATH, "covers", `${sha256}.${ext}`, bytes);
  }

  remoteCoverBytes(sha256: string, ext: string): Uint8Array | null {
    return this.readRemoteBlob(COVERS_PATH, "covers", `${sha256}.${ext}`);
  }

  writeRemoteVoice(sha256: string, bytes: Uint8Array): void {
    this.writeRemoteBlob(VOICES_PATH, "voices", `${sha256}.wav`, bytes);
  }

  remoteVoiceBytes(sha256: string): Uint8Array | null {
    return this.readRemoteBlob(VOICES_PATH, "voices", `${sha256}.wav`);
  }

  localVoiceBytes(sha256: string): Uint8Array | null {
    return this.blobStore.hasVoice(sha256)
      ? new Uint8Array(readFileSync(this.blobStore.getVoicePath(sha256)))
      : null;
  }

  localEpubBytes(sha256: string): Uint8Array | null {
    return this.blobStore.hasEpub(sha256)
      ? new Uint8Array(readFileSync(this.blobStore.getEpubPath(sha256)))
      : null;
  }

  localCoverBytes(sha256: string, ext: string): Uint8Array | null {
    return this.blobStore.hasCover(sha256, ext)
      ? new Uint8Array(readFileSync(this.blobStore.getCoverPath(sha256, ext)))
      : null;
  }

  blobWriteOperations(): Array<{ method: keyof DisposableProviderFileSystem; paths: string[] }> {
    return this.fsCalls.filter(
      (call) =>
        (call.method === "writeFile" || call.method === "rename") &&
        call.paths.some((path) => path.includes("/Tranquility/blobs/")),
    );
  }

  async restart(): Promise<void> {
    await this.engine.dispose();
    this.unregister();
    this.repo.close();
    this.repo = await SqliteLibraryRepository.open({
      userDataDir: this.userDataDir,
      blobStore: this.blobStore,
      seed: this.seed,
    });
    this.voiceStore = new CustomVoiceStore({
      voicesDir: this.voicesDir,
      repository: this.repo,
    });
    this.createEngineAndIpc();
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    await this.engine.dispose();
    this.unregister();
    this.repo.close();
  }
}

export async function createCloudSyncHarness(
  options: CloudSyncHarnessOptions,
): Promise<CloudSyncHarness> {
  return CloudSyncHarness.create(options);
}
