import type {
  AppSettings,
  LibraryChangeEvent,
  PartialAppSettings,
  SyncBookRecord,
  SyncBookmarkRecord,
  SyncCollectionRecord,
  SyncHighlightRecord,
  SyncNoteRecord,
  SyncRecords,
  SyncStateSnapshot,
} from "@tranquility/shared";
import {
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
  PartialAppSettingsSchema,
} from "@tranquility/shared";
import { vi } from "vitest";
import type {
  ConnectedFolderValidationResult,
  SnapshotScanResult,
  SnapshotWriteResult,
  TransportOperationFailure,
} from "../../src/main/core/connected-folder-transport.js";

import type { SettingsStore } from "../../src/main/core/settings-store.js";
import {
  type SyncBlobPassHook,
  SyncEngine,
  type SyncEngineOptions,
  type SyncEngineTimers,
  type SyncTransport,
  type SyncTransportContext,
  type SyncTransportFactory,
} from "../../src/main/core/sync-engine.js";
import { mergeSyncRecords } from "../../src/main/core/sync-merge.js";
import { parseSyncSnapshotText, serializeSyncSnapshot } from "../../src/main/core/sync-snapshot.js";
import type { SyncStoragePort } from "../../src/main/core/sync-storage-port.js";

export const FOLDER = "/Users/tester/Drive";
export const OTHER_FOLDER = "/Users/tester/OtherDrive";
export const DEVICE_ID = "device-local";
export const REMOTE_DEVICE = "device-remote";
export const FIXED_NOW = "2026-12-20T05:00:00.000Z";

export const emptyRecords = (): SyncRecords => ({
  books: [],
  collections: [],
  bookCollections: [],
  highlights: [],
  notes: [],
  bookmarks: [],
  highlightPalette: [],
  pronunciationEntries: [],
  narrationSettings: [],
  spokenPlaces: [],
});

export const makeCollection = (
  id: string,
  name: string,
  overrides: Partial<SyncCollectionRecord> = {},
): SyncCollectionRecord => ({
  id,
  name,
  parentId: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-15T00:00:00.000Z",
  deletedAt: null,
  deviceId: REMOTE_DEVICE,
  ...overrides,
});

export const makeBook = (id: string, title: string): SyncBookRecord => ({
  id,
  title,
  author: "Clara Vance",
  category: "Essays",
  coverTone: "sage",
  epubSha256: "a".repeat(64),
  coverSha256: null,
  coverExt: null,
  totalPages: 60,
  currentPage: 12,
  progressPercent: 20,
  currentChapterId: "ch-1",
  currentCfi: "epubcfi(/6/4!/4/2/1:0)",
  resumeQuote: "A quiet desk.",
  chapters: [
    {
      id: "ch-1",
      title: "I. Morning",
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
  addedAt: "2026-11-16T08:00:00.000Z",
  lastOpenedAt: "2026-12-10T09:30:00.000Z",
  updatedAt: "2026-12-15T00:00:00.000Z",
  deletedAt: null,
  deviceId: REMOTE_DEVICE,
});

export const makeHighlight = (id: string, bookId: string): SyncHighlightRecord => ({
  id,
  bookId,
  color: "botanical-sage",
  anchor: {
    cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
    chapterId: "ch-1",
    pageNumber: 1,
    quote: "Early light",
  },
  createdAt: "2026-12-09T19:10:00.000Z",
  updatedAt: "2026-12-15T00:00:00.000Z",
  deletedAt: null,
  deviceId: REMOTE_DEVICE,
});

export const makeNote = (id: string, bookId: string, highlightId: string): SyncNoteRecord => ({
  id,
  bookId,
  highlightId,
  body: "Opening image.",
  createdAt: "2026-12-09T19:12:00.000Z",
  updatedAt: "2026-12-15T00:00:00.000Z",
  deletedAt: null,
  deviceId: REMOTE_DEVICE,
});

export const makeBookmark = (id: string, bookId: string): SyncBookmarkRecord => ({
  id,
  bookId,
  anchor: {
    cfi: "epubcfi(/6/4!/4/2/1:0)",
    chapterId: "ch-1",
    pageNumber: 12,
  },
  label: "Chapter stop",
  createdAt: "2026-12-10T09:30:00.000Z",
  updatedAt: "2026-12-15T00:00:00.000Z",
  deletedAt: null,
  deviceId: REMOTE_DEVICE,
});

export function makeSnapshotText(
  writerDeviceId: string,
  records: SyncRecords,
  formatVersion = 5,
  appVersion = "0.1.0",
  exportedAt = "2026-12-20T04:00:00.000Z",
): string {
  if (formatVersion !== 5) {
    return JSON.stringify({
      formatVersion,
      writerDeviceId,
      appVersion,
      exportedAt,
      records,
    });
  }
  return serializeSyncSnapshot({ writerDeviceId, appVersion, exportedAt, records });
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function createFakeTimers() {
  let nextId = 1;
  const scheduled = new Map<number, { callback: () => void; delayMs: number; cleared: boolean }>();
  const timers: SyncEngineTimers = {
    setTimeout: (callback, delayMs) => {
      const id = nextId++;
      scheduled.set(id, { callback, delayMs, cleared: false });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout: (handle) => {
      const entry = scheduled.get(handle as unknown as number);
      if (entry) {
        entry.cleared = true;
      }
      scheduled.delete(handle as unknown as number);
    },
  };
  return {
    timers,
    scheduled,
    fireAll() {
      const entries = [...scheduled.entries()];
      scheduled.clear();
      for (const [, entry] of entries) {
        if (!entry.cleared) {
          entry.callback();
        }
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
  let failNextUpdate = false;
  const store: Pick<SettingsStore, "get" | "update"> = {
    get: () => structuredClone(settings),
    update: (patch) => {
      if (failNextUpdate) {
        failNextUpdate = false;
        throw new Error("settings write failed");
      }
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
  return {
    store,
    get: () => structuredClone(settings),
    updates,
    failNextUpdate: () => {
      failNextUpdate = true;
    },
  };
}

export function createFakeStorage(initialRecords: SyncRecords = emptyRecords()) {
  let records = structuredClone(initialRecords);
  const changes: Array<{ kind: LibraryChangeEvent["kind"] }> = [];
  const writes: SyncRecords[] = [];
  const storage: SyncStoragePort & {
    mutateLocal: (mutate: (records: SyncRecords) => SyncRecords) => void;
    committedCount: () => number;
  } = {
    deviceId: DEVICE_ID,
    exportSyncRecords: () => structuredClone(records),
    writeSyncMerge: (incoming, options) => {
      const merged = mergeSyncRecords([records, incoming]);
      const changed = JSON.stringify(merged) !== JSON.stringify(records);
      if (changed) {
        records = merged;
        writes.push(structuredClone(incoming));
      }
      if (changed) {
        options?.onCommitted?.();
      }
      return changed;
    },
    mutateLocal: (mutate) => {
      records = mutate(structuredClone(records));
    },
    committedCount: () => writes.length,
  };
  return {
    storage,
    snapshot: () => structuredClone(records),
    writes,
    committedCount: () => writes.length,
    changes,
  };
}

export interface FakeTransportBinding {
  folderPath: string;
  signal: AbortSignal;
  transport: FakeTransport;
  disposeCount: number;
}

export class FakeTransport implements SyncTransport {
  constructor(
    private readonly world: FakeSyncWorld,
    private readonly folderPath: string,
    private readonly context: SyncTransportContext,
  ) {}

  async validateFolder(): Promise<ConnectedFolderValidationResult> {
    this.world.record("validate", this.folderPath);
    await this.world.hooks.onValidate?.(this.folderPath);
    const failure = this.world.validationFailures.get(this.folderPath);
    if (failure) {
      return failure;
    }
    const root = this.folderPath;
    return {
      ok: true,
      canonicalPath: root,
      tranquilityPath: `${root}/Tranquility`,
      devicesPath: `${root}/Tranquility/devices`,
      blobsPath: `${root}/Tranquility/blobs`,
      epubsPath: `${root}/Tranquility/blobs/epubs`,
      coversPath: `${root}/Tranquility/blobs/covers`,
    };
  }

  async scanSnapshots(): Promise<SnapshotScanResult> {
    this.world.record("scan", this.folderPath);
    await this.world.hooks.onScan?.(this.folderPath);
    const scanFailure = this.world.scanFailure;
    if (scanFailure) {
      return scanFailure;
    }
    const snapshots = [...this.world.folderSnapshots(this.folderPath).keys()]
      .sort()
      .map((deviceId) => ({
        deviceId,
        filename: `${deviceId}.json`,
        path: `${this.folderPath}/Tranquility/devices/${deviceId}.json`,
      }));
    return { ok: true, snapshots, ignored: [] };
  }

  async readSnapshot(deviceId: string) {
    this.world.record("read", `${this.folderPath}:${deviceId}`);
    await this.world.hooks.onRead?.(this.folderPath, deviceId);
    const failure = this.world.readFailures.get(deviceId);
    if (failure) {
      return failure;
    }
    const content = this.world.folderSnapshots(this.folderPath).get(deviceId);
    if (content === undefined) {
      return { ok: false as const, error: { kind: "pending" as const, code: "ENOENT" } };
    }
    return {
      ok: true as const,
      path: `${this.folderPath}/Tranquility/devices/${deviceId}.json`,
      filename: `${deviceId}.json`,
      bytes: new TextEncoder().encode(content),
    };
  }

  async writeSnapshot(deviceId: string, snapshot: string): Promise<SnapshotWriteResult> {
    this.world.record("write", `${this.folderPath}:${deviceId}`);
    await this.world.hooks.onWrite?.(this.folderPath, deviceId, snapshot);
    const failure = this.world.writeFailure;
    if (failure) {
      return failure;
    }
    this.world.folderSnapshots(this.folderPath).set(deviceId, snapshot);
    return {
      ok: true,
      status: "written",
      durableLocally: true,
      cloudUploadConfirmed: false,
      path: `${this.folderPath}/Tranquility/devices/${deviceId}.json`,
      filename: `${deviceId}.json`,
    };
  }

  async dispose(): Promise<void> {
    const binding = this.world.bindings.find((entry) => entry.transport === this);
    if (binding) {
      binding.disposeCount += 1;
    }
    this.world.record("dispose", this.folderPath);
    await this.world.hooks.onDispose?.(this.folderPath);
  }
}

export class FakeSyncWorld {
  readonly validationFailures = new Map<string, ConnectedFolderValidationResult>();
  readonly readFailures = new Map<string, TransportOperationFailure>();
  scanFailure: TransportOperationFailure | null = null;
  writeFailure: TransportOperationFailure | null = null;
  readonly bindings: FakeTransportBinding[] = [];
  readonly events: Array<{ op: string; target: string }> = [];
  readonly hooks: {
    onValidate?: (folderPath: string) => Promise<void> | void;
    onScan?: (folderPath: string) => Promise<void> | void;
    onRead?: (folderPath: string, deviceId: string) => Promise<void> | void;
    onWrite?: (folderPath: string, deviceId: string, snapshot: string) => Promise<void> | void;
    onDispose?: (folderPath: string) => Promise<void> | void;
  } = {};
  private readonly snapshotsByFolder = new Map<string, Map<string, string>>();

  readonly factory: SyncTransportFactory = (folderPath, context) => {
    const transport = new FakeTransport(this, folderPath, context);
    this.bindings.push({
      folderPath,
      signal: context.signal,
      transport,
      disposeCount: 0,
    });
    return transport;
  };

  folderSnapshots(folderPath: string): Map<string, string> {
    let map = this.snapshotsByFolder.get(folderPath);
    if (!map) {
      map = new Map();
      this.snapshotsByFolder.set(folderPath, map);
    }
    return map;
  }

  putSnapshot(folderPath: string, deviceId: string, records: SyncRecords, formatVersion = 5) {
    this.folderSnapshots(folderPath).set(
      deviceId,
      makeSnapshotText(deviceId, records, formatVersion),
    );
  }

  putRawSnapshot(folderPath: string, deviceId: string, content: string) {
    this.folderSnapshots(folderPath).set(deviceId, content);
  }

  removeSnapshot(folderPath: string, deviceId: string) {
    this.folderSnapshots(folderPath).delete(deviceId);
  }

  record(op: string, target: string) {
    this.events.push({ op, target });
  }

  ops(op: string): string[] {
    return this.events.filter((event) => event.op === op).map((event) => event.target);
  }

  lastBinding(): FakeTransportBinding {
    const binding = this.bindings.at(-1);
    if (!binding) {
      throw new Error("Expected a transport binding");
    }
    return binding;
  }

  totalDisposals(): number {
    return this.bindings.reduce((sum, binding) => sum + binding.disposeCount, 0);
  }
}

export function createHarness(
  options: {
    folderPath?: string | null;
    paused?: boolean;
    lastSyncedAt?: string | null;
    localRecords?: SyncRecords;
    appVersion?: string;
    clock?: () => Date;
    blobPass?: SyncBlobPassHook;
    onLibraryChanged?: () => void;
  } = {},
) {
  const folderPath = options.folderPath === undefined ? FOLDER : options.folderPath;
  const settings = createFakeSettingsStore({
    syncFolderPath: folderPath,
    syncPaused: options.paused ?? false,
    lastSyncedAt: options.lastSyncedAt ?? null,
  });
  const storage = createFakeStorage(options.localRecords);
  const world = new FakeSyncWorld();
  const timers = createFakeTimers();
  const blobPass = options.blobPass ?? vi.fn<SyncBlobPassHook>(async () => ({ pendingCount: 0 }));
  const libraryChanges = vi.fn();
  const onLibraryChanged = options.onLibraryChanged ?? libraryChanges;
  const now = options.clock ?? (() => new Date(FIXED_NOW));
  const engineOptions: SyncEngineOptions = {
    settingsStore: settings.store,
    storage: storage.storage,
    appVersion: options.appVersion ?? "0.1.0",
    createTransport: world.factory,
    runBlobPass: blobPass,
    clock: now,
    timers: timers.timers,
    onLibraryChanged,
  };
  const engine = new SyncEngine(engineOptions);
  return {
    engine,
    engineOptions,
    settings,
    storage,
    world,
    timers,
    blobPass,
    libraryChanges,
  };
}

export function waitForState(
  engine: SyncEngine,
  predicate: (state: SyncStateSnapshot) => boolean,
): Promise<SyncStateSnapshot> {
  if (predicate(engine.getSyncState())) {
    return Promise.resolve(engine.getSyncState());
  }
  return new Promise((resolve) => {
    const unsubscribe = engine.onSyncStateChanged((state) => {
      if (predicate(state)) {
        unsubscribe();
        resolve(state);
      }
    });
  });
}

export function ownSnapshotRecords(content: string, deviceId = DEVICE_ID): SyncRecords {
  const parsed = parseSyncSnapshotText(content, { expectedWriterDeviceId: deviceId });
  if (parsed.status !== "valid") {
    throw new Error(`Expected valid own snapshot, got ${parsed.status}`);
  }
  return parsed.snapshot.records;
}
