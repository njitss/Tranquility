import type {
  AppSettings,
  LibraryChangeEvent,
  PartialAppSettings,
  SyncBookRecord,
  SyncBookmarkRecord,
  SyncCollectionRecord,
  SyncErrorReason,
  SyncHighlightRecord,
  SyncNoteRecord,
  SyncRecords,
  SyncStateSnapshot,
} from "@tranquility/shared";
import {
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
  PartialAppSettingsSchema,
  SyncSnapshotSchema,
  SyncStateSnapshotSchema,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import type {
  ConnectedFolderValidationResult,
  ProviderErrorInfo,
  SnapshotScanResult,
  SnapshotWriteResult,
  TransportOperationFailure,
} from "../src/main/core/connected-folder-transport.js";
import { ProviderFsError } from "../src/main/core/provider-file-system.js";
import type { SettingsStore } from "../src/main/core/settings-store.js";
import {
  LIBRARY_SYNC_DEBOUNCE_MS,
  type SyncBlobPassHook,
  SyncEngine,
  type SyncEngineOptions,
  type SyncEngineTimers,
  type SyncTransport,
  type SyncTransportContext,
  type SyncTransportFactory,
} from "../src/main/core/sync-engine.js";
import { mergeSyncRecords } from "../src/main/core/sync-merge.js";
import {
  deviceSnapshotFileName,
  parseSyncSnapshotText,
  serializeSyncSnapshot,
} from "../src/main/core/sync-snapshot.js";
import type { SyncStoragePort } from "../src/main/core/sync-storage-port.js";

const FOLDER = "/Users/tester/Drive";
const OTHER_FOLDER = "/Users/tester/OtherDrive";
const DEVICE_ID = "device-local";
const REMOTE_DEVICE = "device-remote";
const FIXED_NOW = "2026-12-20T05:00:00.000Z";

const emptyRecords = (): SyncRecords => ({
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

const makeCollection = (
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

const makeBook = (id: string, title: string): SyncBookRecord => ({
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

const makeHighlight = (id: string, bookId: string): SyncHighlightRecord => ({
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

const makeNote = (id: string, bookId: string, highlightId: string): SyncNoteRecord => ({
  id,
  bookId,
  highlightId,
  body: "Opening image.",
  createdAt: "2026-12-09T19:12:00.000Z",
  updatedAt: "2026-12-15T00:00:00.000Z",
  deletedAt: null,
  deviceId: REMOTE_DEVICE,
});

const makeBookmark = (id: string, bookId: string): SyncBookmarkRecord => ({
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

function makeSnapshotText(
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeTimers() {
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

function createFakeSettingsStore(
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

function createFakeStorage(initialRecords: SyncRecords = emptyRecords()) {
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

interface FakeTransportBinding {
  folderPath: string;
  signal: AbortSignal;
  transport: FakeTransport;
  disposeCount: number;
}

class FakeTransport implements SyncTransport {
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

class FakeSyncWorld {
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

function createHarness(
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

function waitForState(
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

function ownSnapshotRecords(content: string, deviceId = DEVICE_ID): SyncRecords {
  const parsed = parseSyncSnapshotText(content, { expectedWriterDeviceId: deviceId });
  if (parsed.status !== "valid") {
    throw new Error(`Expected valid own snapshot, got ${parsed.status}`);
  }
  return parsed.snapshot.records;
}

describe("SyncEngine lifecycle", () => {
  it("runs an asynchronous startup sync when connected and not paused", async () => {
    const local = emptyRecords();
    local.collections = [makeCollection("col-local", "Local Notes", { deviceId: DEVICE_ID })];
    const remote = emptyRecords();
    remote.collections = [makeCollection("col-remote", "Remote Notes")];
    const harness = createHarness({ localRecords: local, folderPath: FOLDER });
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, remote);

    const synced = waitForState(
      harness.engine,
      (state) => state.phase === "synced" && state.lastSyncedAt === FIXED_NOW,
    );
    harness.engine.start();
    expect(harness.engine.getSyncState().phase).toBe("syncing");
    const state = await synced;

    expect(state).toEqual({
      phase: "synced",
      connectedFolderPath: FOLDER,
      lastSyncedAt: FIXED_NOW,
      pendingCount: 0,
      errorReason: null,
    });
    SyncStateSnapshotSchema.parse(state);
    expect(harness.world.ops("validate")).toEqual([FOLDER]);
    expect(harness.world.ops("write")).toEqual([`${FOLDER}:${DEVICE_ID}`]);
    expect(harness.blobPass).toHaveBeenCalledTimes(1);

    const own = harness.world.folderSnapshots(FOLDER).get(DEVICE_ID);
    expect(own).toBeDefined();
    const parsed = SyncSnapshotSchema.parse(JSON.parse(own ?? "{}"));
    expect(parsed.writerDeviceId).toBe(DEVICE_ID);
    expect(parsed.appVersion).toBe("0.1.0");
    expect(parsed.records.collections.map((collection) => collection.id).sort()).toEqual([
      "col-local",
      "col-remote",
    ]);
    expect(harness.settings.get().storage.lastSyncedAt).toBe(FIXED_NOW);
    expect(harness.libraryChanges).toHaveBeenCalledTimes(1);
    expect(harness.world.totalDisposals()).toBe(1);
  });

  it("reports not-connected or paused and does not sync on startup", async () => {
    const disconnected = createHarness({ folderPath: null });
    disconnected.engine.start();
    expect(disconnected.engine.getSyncState()).toEqual({
      phase: "not-connected",
      connectedFolderPath: null,
      lastSyncedAt: null,
      pendingCount: 0,
      errorReason: null,
    });
    expect(disconnected.world.bindings).toHaveLength(0);

    const paused = createHarness({ paused: true, lastSyncedAt: FIXED_NOW });
    paused.engine.start();
    expect(paused.engine.getSyncState()).toEqual({
      phase: "paused",
      connectedFolderPath: FOLDER,
      lastSyncedAt: FIXED_NOW,
      pendingCount: 0,
      errorReason: null,
    });
    expect(paused.world.bindings).toHaveLength(0);
    await expect(paused.engine.syncNow()).resolves.toMatchObject({ phase: "paused" });
    expect(paused.world.bindings).toHaveLength(0);
  });

  it("writes its own snapshot only when content changed or repair is needed and runs blob propagation on every successful run", async () => {
    const harness = createHarness();
    const startupDone = waitForState(
      harness.engine,
      (state) => state.phase === "synced" && state.lastSyncedAt === FIXED_NOW,
    );
    harness.engine.start();
    await startupDone;
    expect(harness.world.ops("write")).toHaveLength(1);
    const firstContent = harness.world.folderSnapshots(FOLDER).get(DEVICE_ID);

    await harness.engine.syncNow();
    expect(harness.world.ops("write")).toHaveLength(1);
    expect(harness.world.folderSnapshots(FOLDER).get(DEVICE_ID)).toBe(firstContent);
    expect(harness.blobPass).toHaveBeenCalledTimes(2);

    harness.storage.storage.mutateLocal((records) => ({
      ...records,
      collections: [
        ...records.collections,
        makeCollection("col-local", "Fresh Local", { deviceId: DEVICE_ID }),
      ],
    }));
    await harness.engine.syncNow();
    expect(harness.world.ops("write")).toHaveLength(2);
    const changed = harness.world.folderSnapshots(FOLDER).get(DEVICE_ID) ?? "";
    expect(ownSnapshotRecords(changed).collections.map((collection) => collection.id)).toEqual([
      "col-local",
    ]);

    harness.world.putRawSnapshot(FOLDER, DEVICE_ID, "{corrupt");
    await harness.engine.syncNow();
    expect(harness.world.ops("write")).toHaveLength(3);
    expect(harness.engine.getSyncState()).toMatchObject({
      phase: "synced",
      errorReason: null,
    });
    expect(
      ownSnapshotRecords(harness.world.folderSnapshots(FOLDER).get(DEVICE_ID) ?? "").collections,
    ).toHaveLength(1);
  });

  it("upgrades an unchanged v1 own snapshot to formatVersion 5 and merges v1 and v2 remote records", async () => {
    const local = emptyRecords();
    const localCollection = makeCollection("col-local", "Local", { deviceId: DEVICE_ID });
    local.collections = [localCollection];
    const harness = createHarness({ localRecords: local });
    harness.world.putRawSnapshot(
      FOLDER,
      DEVICE_ID,
      JSON.stringify({
        formatVersion: 1,
        writerDeviceId: DEVICE_ID,
        appVersion: "0.1.0",
        exportedAt: "2026-12-20T04:00:00.000Z",
        records: {
          books: [],
          collections: [localCollection],
          bookCollections: [],
          highlights: [],
          notes: [],
          bookmarks: [],
        },
      }),
    );
    const v1Remote = emptyRecords();
    v1Remote.collections = [makeCollection("col-v1-remote", "Legacy Remote")];
    harness.world.putRawSnapshot(
      FOLDER,
      REMOTE_DEVICE,
      JSON.stringify({
        formatVersion: 1,
        writerDeviceId: REMOTE_DEVICE,
        appVersion: "0.1.0",
        exportedAt: "2026-12-20T04:00:00.000Z",
        records: {
          books: [],
          collections: v1Remote.collections,
          bookCollections: [],
          highlights: [],
          notes: [],
          bookmarks: [],
        },
      }),
    );

    const v2Remote = emptyRecords();
    v2Remote.collections = [makeCollection("col-v2-remote", "Current Remote")];
    harness.world.putRawSnapshot(
      FOLDER,
      "device-v2",
      JSON.stringify({
        formatVersion: 2,
        writerDeviceId: "device-v2",
        appVersion: "0.1.0",
        exportedAt: "2026-12-20T04:00:00.000Z",
        records: {
          books: [],
          collections: v2Remote.collections,
          bookCollections: [],
          highlights: [],
          notes: [],
          bookmarks: [],
          narrationSettings: [],
          pronunciationEntries: [],
          spokenPlaces: [],
        },
      }),
    );

    const state = await harness.engine.syncNow();
    expect(state.phase).toBe("synced");
    expect(harness.world.ops("write")).toHaveLength(1);
    const ownContent = harness.world.folderSnapshots(FOLDER).get(DEVICE_ID) ?? "";
    const parsed = SyncSnapshotSchema.parse(JSON.parse(ownContent));
    expect(parsed.formatVersion).toBe(5);
    expect(parsed.records.collections.map((collection) => collection.id)).toEqual([
      "col-local",
      "col-v1-remote",
      "col-v2-remote",
    ]);
    expect(parsed.records).toMatchObject({
      highlightPalette: [],
      narrationSettings: [],
      pronunciationEntries: [],
      spokenPlaces: [],
    });
  });

  it("blocks writes and merges for a newer snapshot format and clears the notice on a later read-only recheck", async () => {
    const local = emptyRecords();
    local.collections = [makeCollection("col-local", "Local", { deviceId: DEVICE_ID })];
    const remote = emptyRecords();
    remote.collections = [makeCollection("col-remote", "Remote")];
    const harness = createHarness({
      localRecords: local,
      lastSyncedAt: "2026-12-19T00:00:00.000Z",
    });
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, remote, 6);

    await harness.engine.syncNow();
    expect(harness.engine.getSyncState()).toEqual({
      phase: "error",
      connectedFolderPath: FOLDER,
      lastSyncedAt: "2026-12-19T00:00:00.000Z",
      pendingCount: 0,
      errorReason: "newer-format",
    });
    expect(harness.world.ops("write")).toHaveLength(0);
    expect(harness.storage.snapshot().collections.map((collection) => collection.id)).toEqual([
      "col-local",
    ]);
    expect(harness.libraryChanges).not.toHaveBeenCalled();
    expect(harness.blobPass).not.toHaveBeenCalled();
    expect(harness.timers.scheduled.size).toBe(0);

    harness.world.removeSnapshot(FOLDER, REMOTE_DEVICE);
    await harness.engine.syncNow();
    expect(harness.engine.getSyncState()).toMatchObject({
      phase: "synced",
      errorReason: null,
      lastSyncedAt: FIXED_NOW,
    });
    expect(harness.world.ops("write")).toHaveLength(1);
  });

  it("debounces Library mutations for 2 seconds and coalesces bursts into one run", async () => {
    const harness = createHarness();
    harness.engine.notifyLibraryChanged();
    harness.engine.notifyLibraryChanged();
    harness.engine.notifyLibraryChanged();
    expect(harness.timers.scheduled.size).toBe(1);
    const [timer] = [...harness.timers.scheduled.values()];
    expect(timer?.delayMs).toBe(LIBRARY_SYNC_DEBOUNCE_MS);
    expect(LIBRARY_SYNC_DEBOUNCE_MS).toBe(2_000);
    expect(harness.world.bindings).toHaveLength(0);

    const synced = waitForState(
      harness.engine,
      (state) => state.phase === "synced" && state.lastSyncedAt === FIXED_NOW,
    );
    harness.timers.fireAll();
    await synced;
    expect(harness.world.bindings).toHaveLength(1);
    expect(harness.world.ops("validate")).toHaveLength(1);
  });

  it("syncs on app focus only when connected and not paused", async () => {
    const harness = createHarness();
    let validations = 0;
    let secondStarted!: () => void;
    const secondValidation = new Promise<void>((resolve) => {
      secondStarted = resolve;
    });
    harness.world.hooks.onValidate = () => {
      validations += 1;
      if (validations === 2) {
        secondStarted();
      }
    };
    const firstDone = waitForState(
      harness.engine,
      (state) => state.phase === "synced" && state.lastSyncedAt === FIXED_NOW,
    );
    harness.engine.notifyAppFocused();
    await firstDone;
    expect(harness.world.bindings).toHaveLength(1);
    expect(validations).toBe(1);

    harness.engine.notifyAppFocused();
    await secondValidation;
    await waitForState(
      harness.engine,
      (state) => state.phase === "synced" && state.lastSyncedAt === FIXED_NOW,
    );
    expect(harness.world.bindings).toHaveLength(2);

    const paused = createHarness({ paused: true });
    paused.engine.notifyAppFocused();
    expect(paused.world.bindings).toHaveLength(0);
    const disconnected = createHarness({ folderPath: null });
    disconnected.engine.notifyAppFocused();
    expect(disconnected.world.bindings).toHaveLength(0);
  });

  it("keeps at most one in-flight run, queues one dirty rerun, and resolves manual triggers after it", async () => {
    const remote = emptyRecords();
    remote.collections = [makeCollection("col-remote", "Remote")];
    const harness = createHarness();
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, remote);
    const readGate = deferred<void>();
    let readCount = 0;
    harness.world.hooks.onRead = async () => {
      readCount += 1;
      if (readCount === 1) {
        await readGate.promise;
      }
    };

    const first = harness.engine.syncNow();
    await Promise.resolve();
    await Promise.resolve();
    expect(harness.world.bindings).toHaveLength(1);
    harness.engine.notifyAppFocused();
    harness.engine.notifyLibraryChanged();
    const second = harness.engine.syncNow();
    readGate.resolve();
    const [firstState, secondState] = await Promise.all([first, second]);

    expect(firstState.phase).toBe("synced");
    expect(secondState).toEqual({
      phase: "synced",
      connectedFolderPath: FOLDER,
      lastSyncedAt: FIXED_NOW,
      pendingCount: 0,
      errorReason: null,
    });
    expect(harness.world.bindings).toHaveLength(2);
    expect(harness.world.ops("validate")).toHaveLength(2);
    expect(harness.blobPass).toHaveBeenCalledTimes(2);
  });

  it("preserves local mutations made during an in-flight run and avoids redundant dirty loops after merges", async () => {
    const local = emptyRecords();
    local.collections = [makeCollection("col-local", "Local", { deviceId: DEVICE_ID })];
    const remote = emptyRecords();
    remote.collections = [makeCollection("col-remote", "Remote")];
    const harness = createHarness({ localRecords: local });
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, remote);
    const readGate = deferred<void>();
    let readCount = 0;
    harness.world.hooks.onRead = async () => {
      readCount += 1;
      if (readCount === 1) {
        await readGate.promise;
      }
    };

    const run = harness.engine.syncNow();
    await Promise.resolve();
    await Promise.resolve();
    harness.storage.storage.mutateLocal((records) => ({
      ...records,
      collections: [
        ...records.collections,
        makeCollection("col-midflight", "Mid-flight", { deviceId: DEVICE_ID }),
      ],
    }));
    readGate.resolve();
    await run;

    const own = harness.world.folderSnapshots(FOLDER).get(DEVICE_ID) ?? "";
    expect(
      ownSnapshotRecords(own)
        .collections.map((collection) => collection.id)
        .sort(),
    ).toEqual(["col-local", "col-midflight", "col-remote"]);
    expect(harness.libraryChanges).toHaveBeenCalledTimes(1);
    expect(harness.world.bindings).toHaveLength(1);
    expect(harness.timers.scheduled.size).toBe(0);
  });

  it("clears debounce timers and aborts in-flight work on quit without writing, merging, or deleting remote data", async () => {
    const timerHarness = createHarness();
    timerHarness.engine.notifyLibraryChanged();
    expect(timerHarness.timers.scheduled.size).toBe(1);
    await timerHarness.engine.dispose();
    expect(timerHarness.timers.scheduled.size).toBe(0);
    timerHarness.timers.fireAll();
    expect(timerHarness.world.bindings).toHaveLength(0);

    const remote = emptyRecords();
    remote.collections = [makeCollection("col-remote", "Remote")];
    const harness = createHarness();
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, remote);
    const readGate = deferred<void>();
    harness.world.hooks.onRead = async () => {
      await readGate.promise;
    };
    const run = harness.engine.syncNow();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(harness.world.bindings).toHaveLength(1);
    const binding = harness.world.lastBinding();
    expect(binding.signal.aborted).toBe(false);

    const stateBeforeDispose = harness.engine.getSyncState();
    await harness.engine.dispose();
    expect(binding.signal.aborted).toBe(true);
    expect(binding.disposeCount).toBeGreaterThanOrEqual(1);
    expect(harness.timers.scheduled.size).toBe(0);
    readGate.resolve();
    await run;

    expect(harness.world.ops("write")).toHaveLength(0);
    expect(harness.storage.snapshot().collections.map((collection) => collection.id)).toEqual([]);
    expect(harness.libraryChanges).not.toHaveBeenCalled();
    expect(harness.world.folderSnapshots(FOLDER).has(REMOTE_DEVICE)).toBe(true);
    expect(harness.engine.getSyncState()).toEqual(stateBeforeDispose);
  });

  it("connects by validating, scanning, merging remote state before writing its own snapshot, running blob propagation, and persisting", async () => {
    const local = emptyRecords();
    local.collections = [makeCollection("col-local", "Local", { deviceId: DEVICE_ID })];
    const remote = emptyRecords();
    remote.collections = [makeCollection("col-remote", "Remote")];
    remote.books = [makeBook("book-remote", "Remote Book")];
    const order: string[] = [];
    const harness = createHarness({
      folderPath: null,
      localRecords: local,
      onLibraryChanged: () => {
        order.push("merge");
      },
    });
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, remote);
    harness.world.hooks.onValidate = () => {
      order.push("validate");
    };
    harness.world.hooks.onRead = () => {
      order.push("read");
    };
    harness.world.hooks.onWrite = () => {
      order.push("write");
    };
    harness.world.hooks.onDispose = () => {
      order.push("dispose");
    };
    harness.blobPass.mockImplementationOnce(async () => {
      order.push("blob");
      return { pendingCount: 2 };
    });

    await expect(harness.engine.connectSyncFolder(FOLDER)).resolves.toEqual({
      status: "connected",
    });

    expect(order).toEqual(["validate", "read", "merge", "write", "blob", "dispose"]);
    expect(harness.engine.getSyncState()).toEqual({
      phase: "synced",
      connectedFolderPath: FOLDER,
      lastSyncedAt: FIXED_NOW,
      pendingCount: 2,
      errorReason: null,
    });
    expect(harness.settings.get().storage).toEqual({
      syncFolderPath: FOLDER,
      syncPaused: false,
      lastSyncedAt: FIXED_NOW,
    });
    const own = harness.world.folderSnapshots(FOLDER).get(DEVICE_ID) ?? "";
    const records = ownSnapshotRecords(own);
    expect(records.collections.map((collection) => collection.id).sort()).toEqual([
      "col-local",
      "col-remote",
    ]);
    expect(records.books.map((book) => book.id)).toEqual(["book-remote"]);
    expect(own).not.toContain("syncFolderPath");
    expect(own).not.toContain("syncPaused");
    expect(own).not.toContain(FOLDER);
  });

  it("rejects a first connect on a newer snapshot format without writes, merge, or persisting the connection", async () => {
    const local = emptyRecords();
    local.collections = [makeCollection("col-local", "Local", { deviceId: DEVICE_ID })];
    const remote = emptyRecords();
    remote.collections = [makeCollection("col-remote", "Remote")];
    const harness = createHarness({ folderPath: null, localRecords: local });
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, remote, 6);

    await expect(harness.engine.connectSyncFolder(FOLDER)).resolves.toEqual({
      status: "error",
      reason: "newer-format",
    });
    expect(harness.world.ops("write")).toHaveLength(0);
    expect(harness.blobPass).not.toHaveBeenCalled();
    expect(harness.libraryChanges).not.toHaveBeenCalled();
    expect(harness.storage.snapshot().collections.map((collection) => collection.id)).toEqual([
      "col-local",
    ]);
    expect(harness.engine.getSyncState()).toEqual({
      phase: "not-connected",
      connectedFolderPath: null,
      lastSyncedAt: null,
      pendingCount: 0,
      errorReason: null,
    });
    expect(harness.settings.get().storage).toEqual({
      syncFolderPath: null,
      syncPaused: false,
      lastSyncedAt: null,
    });
    expect(harness.world.folderSnapshots(FOLDER).has(DEVICE_ID)).toBe(false);

    harness.world.removeSnapshot(FOLDER, REMOTE_DEVICE);
    await expect(harness.engine.connectSyncFolder(FOLDER)).resolves.toEqual({
      status: "connected",
    });
    expect(harness.engine.getSyncState()).toEqual({
      phase: "synced",
      connectedFolderPath: FOLDER,
      lastSyncedAt: FIXED_NOW,
      pendingCount: 0,
      errorReason: null,
    });
    expect(harness.world.ops("write")).toHaveLength(1);
  });

  it("does not persist a new folder or copy old sync state when changing folders onto a newer-format snapshot", async () => {
    const harness = createHarness();
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, emptyRecords());
    const started = waitForState(
      harness.engine,
      (state) => state.phase === "synced" && state.lastSyncedAt === FIXED_NOW,
    );
    harness.engine.start();
    await started;
    const previousState = harness.engine.getSyncState();
    const writesBefore = harness.world.ops("write").length;
    const blobCallsBefore = harness.blobPass.mock.calls.length;
    harness.world.putSnapshot(OTHER_FOLDER, REMOTE_DEVICE, emptyRecords(), 6);

    await expect(harness.engine.connectSyncFolder(OTHER_FOLDER)).resolves.toEqual({
      status: "error",
      reason: "newer-format",
    });
    expect(harness.engine.getSyncState()).toEqual(previousState);
    expect(harness.settings.get().storage).toEqual({
      syncFolderPath: FOLDER,
      syncPaused: false,
      lastSyncedAt: FIXED_NOW,
    });
    expect(harness.world.ops("write")).toHaveLength(writesBefore);
    expect(harness.blobPass).toHaveBeenCalledTimes(blobCallsBefore);
    expect(harness.world.folderSnapshots(OTHER_FOLDER).has(DEVICE_ID)).toBe(false);
    expect(harness.world.folderSnapshots(OTHER_FOLDER).has(REMOTE_DEVICE)).toBe(true);
  });

  it("surfaces a newer-format notice for the already-selected folder without rewriting its connection settings", async () => {
    const harness = createHarness();
    await harness.engine.syncNow();
    const writesBefore = harness.world.ops("write").length;
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, emptyRecords(), 6);

    await expect(harness.engine.connectSyncFolder(FOLDER)).resolves.toEqual({
      status: "error",
      reason: "newer-format",
    });
    expect(harness.engine.getSyncState()).toEqual({
      phase: "error",
      connectedFolderPath: FOLDER,
      lastSyncedAt: FIXED_NOW,
      pendingCount: 0,
      errorReason: "newer-format",
    });
    expect(harness.settings.get().storage.syncFolderPath).toBe(FOLDER);
    expect(harness.settings.get().storage.lastSyncedAt).toBe(FIXED_NOW);
    expect(harness.world.ops("write")).toHaveLength(writesBefore);
  });

  it("repairs its own snapshot when a valid own file skipped a malformed record", async () => {
    const local = emptyRecords();
    local.collections = [makeCollection("col-valid", "Valid", { deviceId: DEVICE_ID })];
    const harness = createHarness({ localRecords: local });
    const damagedOwn = JSON.stringify({
      formatVersion: 4,
      writerDeviceId: DEVICE_ID,
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T04:00:00.000Z",
      records: {
        books: [],
        collections: [
          makeCollection("col-valid", "Valid", { deviceId: DEVICE_ID }),
          { id: "col-bad", name: "", parentId: null, createdAt: "bad" },
        ],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        highlightPalette: [],
        narrationSettings: [],
        pronunciationEntries: [],
        spokenPlaces: [],
      },
    });
    harness.world.putRawSnapshot(FOLDER, DEVICE_ID, damagedOwn);

    const state = await harness.engine.syncNow();
    expect(state).toEqual({
      phase: "synced",
      connectedFolderPath: FOLDER,
      lastSyncedAt: FIXED_NOW,
      pendingCount: 0,
      errorReason: null,
    });
    expect(harness.world.ops("write")).toEqual([`${FOLDER}:${DEVICE_ID}`]);
    const repairedContent = harness.world.folderSnapshots(FOLDER).get(DEVICE_ID) ?? "";
    const parsed = parseSyncSnapshotText(repairedContent, {
      expectedWriterDeviceId: DEVICE_ID,
    });
    expect(parsed.status).toBe("valid");
    if (parsed.status === "valid") {
      expect(parsed.skippedRecordCount).toBe(0);
      expect(parsed.snapshot.records.collections.map((collection) => collection.id)).toEqual([
        "col-valid",
      ]);
    }
    expect(repairedContent).not.toContain("col-bad");
  });

  it("ignores focus and manual sync triggers while connecting another folder and avoids stale folder cycles", async () => {
    const harness = createHarness({ folderPath: null });
    await expect(harness.engine.connectSyncFolder(FOLDER)).resolves.toEqual({
      status: "connected",
    });
    const writesBefore = harness.world.ops("write").length;
    harness.world.putSnapshot(OTHER_FOLDER, REMOTE_DEVICE, emptyRecords());
    const readStarted = deferred<void>();
    const readGate = deferred<void>();
    harness.world.hooks.onRead = async (folderPath) => {
      if (folderPath === OTHER_FOLDER) {
        readStarted.resolve();
        await readGate.promise;
      }
    };

    const connectPromise = harness.engine.connectSyncFolder(OTHER_FOLDER);
    await readStarted.promise;
    const bindingsDuringConnect = harness.world.bindings.length;
    const validationsDuringConnect = harness.world.ops("validate").length;
    harness.engine.notifyAppFocused();
    const manualState = await harness.engine.syncNow();
    expect(manualState.connectedFolderPath).toBe(OTHER_FOLDER);
    expect(harness.world.bindings).toHaveLength(bindingsDuringConnect);
    expect(harness.world.ops("validate")).toHaveLength(validationsDuringConnect);

    readGate.resolve();
    await expect(connectPromise).resolves.toEqual({ status: "connected" });
    expect(harness.engine.getSyncState()).toMatchObject({
      phase: "synced",
      connectedFolderPath: OTHER_FOLDER,
      errorReason: null,
    });
    expect(harness.settings.get().storage.syncFolderPath).toBe(OTHER_FOLDER);
    expect(harness.world.ops("validate")).toEqual([FOLDER, OTHER_FOLDER]);
    expect(harness.world.ops("write")).toHaveLength(writesBefore + 1);
    expect(harness.world.ops("write").at(-1)).toBe(`${OTHER_FOLDER}:${DEVICE_ID}`);
  });

  it("queues a dirty rerun when a Library mutation arrives during the first connect", async () => {
    const harness = createHarness({ folderPath: null });
    harness.blobPass.mockImplementationOnce(async () => {
      harness.storage.storage.mutateLocal((records) => ({
        ...records,
        collections: [
          ...records.collections,
          makeCollection("col-during-connect", "During Connect", { deviceId: DEVICE_ID }),
        ],
      }));
      harness.engine.notifyLibraryChanged();
      return { pendingCount: 0 };
    });

    await expect(harness.engine.connectSyncFolder(FOLDER)).resolves.toEqual({
      status: "connected",
    });
    expect(harness.engine.getSyncState()).toEqual({
      phase: "synced",
      connectedFolderPath: FOLDER,
      lastSyncedAt: FIXED_NOW,
      pendingCount: 0,
      errorReason: null,
    });
    expect(harness.settings.get().storage.syncFolderPath).toBe(FOLDER);
    expect(harness.world.ops("write")).toHaveLength(2);
    expect(harness.blobPass).toHaveBeenCalledTimes(2);
    const own = harness.world.folderSnapshots(FOLDER).get(DEVICE_ID) ?? "";
    expect(ownSnapshotRecords(own).collections.map((collection) => collection.id)).toEqual([
      "col-during-connect",
    ]);
    expect(harness.storage.snapshot().collections.map((collection) => collection.id)).toEqual([
      "col-during-connect",
    ]);
  });

  it("keeps the connect guard through transport disposal and drains mutations queued during disposal", async () => {
    const harness = createHarness({ folderPath: null });
    let disposalHookRan = false;
    let bindingsDuringDisposal = -1;
    let syncDuringDisposal: SyncStateSnapshot | null = null;
    harness.world.hooks.onDispose = async (folderPath) => {
      if (folderPath !== FOLDER || disposalHookRan) {
        return;
      }
      disposalHookRan = true;
      harness.storage.storage.mutateLocal((records) => ({
        ...records,
        collections: [
          ...records.collections,
          makeCollection("col-during-dispose", "During Dispose", { deviceId: DEVICE_ID }),
        ],
      }));
      harness.engine.notifyAppFocused();
      harness.engine.notifyLibraryChanged();
      const syncPromise = harness.engine.syncNow().then((state) => {
        syncDuringDisposal = state;
      });
      bindingsDuringDisposal = harness.world.bindings.length;
      await syncPromise;
    };

    await expect(harness.engine.connectSyncFolder(FOLDER)).resolves.toEqual({
      status: "connected",
    });
    expect(disposalHookRan).toBe(true);
    expect(bindingsDuringDisposal).toBe(1);
    expect(syncDuringDisposal).toMatchObject({
      phase: "synced",
      connectedFolderPath: FOLDER,
    });
    expect(harness.world.ops("write")).toHaveLength(2);
    expect(harness.blobPass).toHaveBeenCalledTimes(2);
    const own = harness.world.folderSnapshots(FOLDER).get(DEVICE_ID) ?? "";
    expect(ownSnapshotRecords(own).collections.map((collection) => collection.id)).toEqual([
      "col-during-dispose",
    ]);
    expect(harness.engine.getSyncState()).toEqual({
      phase: "synced",
      connectedFolderPath: FOLDER,
      lastSyncedAt: FIXED_NOW,
      pendingCount: 0,
      errorReason: null,
    });
  });

  it("returns calm connect errors without persisting or clobbering a working connection", async () => {
    const invalid = createHarness({ folderPath: null });
    invalid.world.validationFailures.set(FOLDER, {
      ok: false,
      reason: "invalid-layout",
      detail: "dangerous-root",
      code: "EINVAL",
    });
    await expect(invalid.engine.connectSyncFolder(FOLDER)).resolves.toEqual({
      status: "error",
      reason: "invalid-folder",
    });
    expect(invalid.engine.getSyncState().phase).toBe("not-connected");
    expect(invalid.settings.get().storage.syncFolderPath).toBeNull();
    expect(invalid.world.ops("scan")).toHaveLength(0);

    const local = emptyRecords();
    local.collections = [makeCollection("col-local", "Local", { deviceId: DEVICE_ID })];
    const harness = createHarness({ localRecords: local });
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, emptyRecords());
    const started = waitForState(
      harness.engine,
      (state) => state.phase === "synced" && state.lastSyncedAt === FIXED_NOW,
    );
    harness.engine.start();
    await started;
    const previousState = harness.engine.getSyncState();
    harness.world.validationFailures.set(OTHER_FOLDER, {
      ok: false,
      reason: "permission-denied",
      detail: "permission-denied",
      code: "EACCES",
    });
    await expect(harness.engine.connectSyncFolder(OTHER_FOLDER)).resolves.toEqual({
      status: "error",
      reason: "permission-denied",
    });
    expect(harness.engine.getSyncState()).toEqual(previousState);
    expect(harness.settings.get().storage.syncFolderPath).toBe(FOLDER);

    const writeFail = createHarness({ folderPath: null });
    writeFail.world.writeFailure = {
      ok: false,
      error: { kind: "write-failed", code: "ENOSPC" },
    };
    await expect(writeFail.engine.connectSyncFolder(FOLDER)).resolves.toEqual({
      status: "error",
      reason: "write-failed",
    });
    expect(writeFail.engine.getSyncState().phase).toBe("not-connected");
    expect(writeFail.settings.get().storage.syncFolderPath).toBeNull();
    expect(writeFail.blobPass).not.toHaveBeenCalled();
  });

  it("merges into the current local Library when changing folders without removing books or changing device identity", async () => {
    const local = emptyRecords();
    local.collections = [makeCollection("col-local", "Local", { deviceId: DEVICE_ID })];
    local.books = [makeBook("book-local", "Local Book")].map((book) => ({
      ...book,
      deviceId: DEVICE_ID,
    }));
    const oldRemote = emptyRecords();
    oldRemote.collections = [makeCollection("col-old", "Old Remote")];
    const newRemote = emptyRecords();
    newRemote.collections = [makeCollection("col-new", "New Remote")];
    const harness = createHarness({ folderPath: null, localRecords: local });
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, oldRemote);
    harness.world.putSnapshot(OTHER_FOLDER, REMOTE_DEVICE, newRemote);

    await expect(harness.engine.connectSyncFolder(FOLDER)).resolves.toEqual({
      status: "connected",
    });
    const firstOwn = harness.world.folderSnapshots(FOLDER).get(DEVICE_ID) ?? "";
    expect(
      ownSnapshotRecords(firstOwn)
        .collections.map((collection) => collection.id)
        .sort(),
    ).toEqual(["col-local", "col-old"]);

    await expect(harness.engine.connectSyncFolder(OTHER_FOLDER)).resolves.toEqual({
      status: "connected",
    });
    expect(harness.engine.getSyncState()).toMatchObject({
      phase: "synced",
      connectedFolderPath: OTHER_FOLDER,
    });
    expect(harness.settings.get().storage.syncFolderPath).toBe(OTHER_FOLDER);
    const secondOwn = harness.world.folderSnapshots(OTHER_FOLDER).get(DEVICE_ID) ?? "";
    expect(SyncSnapshotSchema.parse(JSON.parse(secondOwn)).writerDeviceId).toBe(DEVICE_ID);
    expect(
      ownSnapshotRecords(secondOwn)
        .collections.map((collection) => collection.id)
        .sort(),
    ).toEqual(["col-local", "col-new", "col-old"]);
    expect(ownSnapshotRecords(secondOwn).books.map((book) => book.id)).toEqual(["book-local"]);
    expect(harness.world.folderSnapshots(FOLDER).get(DEVICE_ID)).toBe(firstOwn);
    expect(harness.world.folderSnapshots(FOLDER).has(REMOTE_DEVICE)).toBe(true);
    expect(
      harness.storage
        .snapshot()
        .collections.map((collection) => collection.id)
        .sort(),
    ).toEqual(["col-local", "col-new", "col-old"]);
    expect(harness.storage.snapshot().books.map((book) => book.id)).toEqual(["book-local"]);
  });

  it("persists pause, disables triggers and Sync now across restarts, and resumes by syncing", async () => {
    const harness = createHarness();
    harness.blobPass.mockResolvedValueOnce({ pendingCount: 1 });
    await harness.engine.syncNow();
    expect(harness.engine.getSyncState()).toMatchObject({
      phase: "synced",
      lastSyncedAt: FIXED_NOW,
      pendingCount: 1,
    });

    const pausedState = await harness.engine.setSyncPaused(true);
    expect(pausedState).toEqual({
      phase: "paused",
      connectedFolderPath: FOLDER,
      lastSyncedAt: FIXED_NOW,
      pendingCount: 1,
      errorReason: null,
    });
    expect(harness.settings.get().storage.syncPaused).toBe(true);
    harness.engine.notifyLibraryChanged();
    harness.engine.notifyAppFocused();
    expect(harness.timers.scheduled.size).toBe(0);
    const bindingsWhilePaused = harness.world.bindings.length;
    await expect(harness.engine.syncNow()).resolves.toEqual(pausedState);
    expect(harness.world.bindings).toHaveLength(bindingsWhilePaused);

    await harness.engine.dispose();
    const restarted = new SyncEngine(harness.engineOptions);
    restarted.start();
    expect(restarted.getSyncState().phase).toBe("paused");
    expect(harness.world.bindings).toHaveLength(bindingsWhilePaused);

    harness.blobPass.mockResolvedValueOnce({ pendingCount: 0 });
    const resumed = await restarted.setSyncPaused(false);
    expect(resumed).toMatchObject({
      phase: "synced",
      lastSyncedAt: FIXED_NOW,
      pendingCount: 0,
      errorReason: null,
    });
    expect(harness.settings.get().storage.syncPaused).toBe(false);
    expect(harness.world.bindings.length).toBeGreaterThan(bindingsWhilePaused);
    await restarted.dispose();
  });

  it("disconnects without deleting local Library or remote files, resets pause, and reconnects with the same device ID", async () => {
    const local = emptyRecords();
    local.collections = [makeCollection("col-local", "Local", { deviceId: DEVICE_ID })];
    const harness = createHarness({ folderPath: null, localRecords: local });
    await expect(harness.engine.connectSyncFolder(FOLDER)).resolves.toEqual({
      status: "connected",
    });
    await harness.engine.setSyncPaused(true);
    expect(harness.settings.get().storage.syncPaused).toBe(true);
    const remoteBefore = new Map(harness.world.folderSnapshots(FOLDER));

    const disconnected = await harness.engine.disconnectSyncFolder();
    expect(disconnected).toEqual({
      phase: "not-connected",
      connectedFolderPath: null,
      lastSyncedAt: null,
      pendingCount: 0,
      errorReason: null,
    });
    expect(harness.settings.get().storage).toEqual({
      syncFolderPath: null,
      syncPaused: false,
      lastSyncedAt: null,
    });
    expect(harness.storage.snapshot().collections.map((collection) => collection.id)).toEqual([
      "col-local",
    ]);
    expect(harness.world.folderSnapshots(FOLDER)).toEqual(remoteBefore);
    expect(harness.world.totalDisposals()).toBeGreaterThanOrEqual(1);

    await expect(harness.engine.connectSyncFolder(FOLDER)).resolves.toEqual({
      status: "connected",
    });
    expect(harness.settings.get().storage.syncFolderPath).toBe(FOLDER);
    const own = harness.world.folderSnapshots(FOLDER).get(DEVICE_ID) ?? "";
    expect(SyncSnapshotSchema.parse(JSON.parse(own)).writerDeviceId).toBe(DEVICE_ID);
    expect(deviceSnapshotFileName(DEVICE_ID)).toBe(`${DEVICE_ID}.json`);
    expect(harness.world.folderSnapshots(FOLDER).get(REMOTE_DEVICE)).toBe(
      remoteBefore.get(REMOTE_DEVICE),
    );
  });

  it("aborts and disposes in-flight work on disconnect without tombstoning or writing remote data", async () => {
    const remote = emptyRecords();
    remote.collections = [makeCollection("col-remote", "Remote")];
    const harness = createHarness();
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, remote);
    const readGate = deferred<void>();
    harness.world.hooks.onRead = async () => {
      await readGate.promise;
    };
    const run = harness.engine.syncNow();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    const binding = harness.world.lastBinding();
    const disconnected = await harness.engine.disconnectSyncFolder();
    expect(disconnected.phase).toBe("not-connected");
    expect(binding.signal.aborted).toBe(true);
    expect(binding.disposeCount).toBeGreaterThanOrEqual(1);
    readGate.resolve();
    await run;
    expect(harness.world.ops("write")).toHaveLength(0);
    expect(harness.libraryChanges).not.toHaveBeenCalled();
    expect(harness.storage.snapshot().collections).toEqual([]);
    expect(harness.world.folderSnapshots(FOLDER).has(REMOTE_DEVICE)).toBe(true);
  });

  it("aborts active sync work for pre-disconnect cleanup without clearing connection metadata", async () => {
    const remote = emptyRecords();
    remote.collections = [makeCollection("col-remote", "Remote")];
    const harness = createHarness();
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, remote);
    const readGate = deferred<void>();
    harness.world.hooks.onRead = async () => {
      await readGate.promise;
    };
    const run = harness.engine.syncNow();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    const binding = harness.world.lastBinding();
    await harness.engine.abortActiveSyncWork();
    expect(binding.signal.aborted).toBe(true);
    expect(binding.disposeCount).toBeGreaterThanOrEqual(1);
    expect(harness.settings.get().storage.syncFolderPath).toBe(FOLDER);
    expect(harness.engine.getSyncState().phase).not.toBe("not-connected");
    readGate.resolve();
    await run;
    await harness.engine.dispose();
  });

  it("maps folder, permission, timeout, corrupt remote, and write failures to structured error reasons without retry loops", async () => {
    const previousSync = "2026-12-19T00:00:00.000Z";
    const remote = emptyRecords();
    remote.collections = [makeCollection("col-remote", "Remote")];

    type Scenario = (harness: ReturnType<typeof createHarness>) => void;
    const scenarios: Array<{ expected: SyncErrorReason; setup: Scenario; cleanup: Scenario }> = [
      {
        expected: "folder-unavailable",
        setup: (harness) => {
          harness.world.scanFailure = {
            ok: false,
            error: { kind: "unavailable", code: "EIO" },
          };
        },
        cleanup: (harness) => {
          harness.world.scanFailure = null;
        },
      },
      {
        expected: "permission-denied",
        setup: (harness) => {
          harness.world.validationFailures.set(FOLDER, {
            ok: false,
            reason: "permission-denied",
            detail: "permission-denied",
            code: "EACCES",
          });
        },
        cleanup: (harness) => {
          harness.world.validationFailures.delete(FOLDER);
        },
      },
      {
        expected: "provider-timeout",
        setup: (harness) => {
          harness.world.scanFailure = {
            ok: false,
            error: { kind: "timeout", code: "ETIMEDOUT" },
          };
        },
        cleanup: (harness) => {
          harness.world.scanFailure = null;
        },
      },
      {
        expected: "corrupt-remote",
        setup: (harness) => {
          harness.world.readFailures.set(REMOTE_DEVICE, {
            ok: false,
            error: { kind: "corrupt", code: "EHASHMISMATCH" },
          });
        },
        cleanup: (harness) => {
          harness.world.readFailures.clear();
        },
      },
      {
        expected: "write-failed",
        setup: (harness) => {
          harness.world.writeFailure = {
            ok: false,
            error: { kind: "write-failed", code: "ENOSPC" },
          };
        },
        cleanup: (harness) => {
          harness.world.writeFailure = null;
        },
      },
    ];

    for (const scenario of scenarios) {
      const local = emptyRecords();
      local.collections = [makeCollection("col-local", "Local", { deviceId: DEVICE_ID })];
      const harness = createHarness({
        localRecords: local,
        lastSyncedAt: previousSync,
      });
      harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, remote);
      scenario.setup(harness);

      const failed = await harness.engine.syncNow();
      expect(failed, scenario.expected).toMatchObject({
        phase: "error",
        connectedFolderPath: FOLDER,
        lastSyncedAt: previousSync,
        pendingCount: 0,
        errorReason: scenario.expected,
      });
      expect(harness.timers.scheduled.size, scenario.expected).toBe(0);
      expect(
        harness.storage.snapshot().collections.some((collection) => collection.id === "col-local"),
        scenario.expected,
      ).toBe(true);
      expect(harness.world.folderSnapshots(FOLDER).has(REMOTE_DEVICE), scenario.expected).toBe(
        true,
      );

      scenario.cleanup(harness);
      const recovered = await harness.engine.syncNow();
      expect(recovered, scenario.expected).toMatchObject({
        phase: "synced",
        lastSyncedAt: FIXED_NOW,
        errorReason: null,
      });
      await harness.engine.dispose();
    }
  });

  it("isolates a malformed snapshot file, merges valid records, and surfaces a quiet corrupt-remote notice", async () => {
    const local = emptyRecords();
    local.collections = [makeCollection("col-local", "Local", { deviceId: DEVICE_ID })];
    const remote = emptyRecords();
    remote.collections = [makeCollection("col-remote", "Remote")];
    const harness = createHarness({
      localRecords: local,
      lastSyncedAt: "2026-12-19T00:00:00.000Z",
    });
    harness.world.putRawSnapshot(FOLDER, "device-corrupt", "{broken");
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, remote);

    const state = await harness.engine.syncNow();
    expect(state).toEqual({
      phase: "error",
      connectedFolderPath: FOLDER,
      lastSyncedAt: "2026-12-19T00:00:00.000Z",
      pendingCount: 0,
      errorReason: "corrupt-remote",
    });
    expect(harness.libraryChanges).toHaveBeenCalledTimes(1);
    expect(
      harness.storage
        .snapshot()
        .collections.map((collection) => collection.id)
        .sort(),
    ).toEqual(["col-local", "col-remote"]);
    const own = harness.world.folderSnapshots(FOLDER).get(DEVICE_ID) ?? "";
    expect(
      ownSnapshotRecords(own)
        .collections.map((collection) => collection.id)
        .sort(),
    ).toEqual(["col-local", "col-remote"]);
    expect(harness.world.folderSnapshots(FOLDER).get("device-corrupt")).toBe("{broken");

    harness.world.removeSnapshot(FOLDER, "device-corrupt");
    const cleared = await harness.engine.syncNow();
    expect(cleared).toMatchObject({
      phase: "synced",
      errorReason: null,
      lastSyncedAt: FIXED_NOW,
    });
  });

  it("publishes pending counts from the blob pass in sync state while preserving them across errors", async () => {
    const harness = createHarness();
    harness.blobPass.mockResolvedValueOnce({ pendingCount: 2 });
    const synced = await harness.engine.syncNow();
    expect(synced).toEqual({
      phase: "synced",
      connectedFolderPath: FOLDER,
      lastSyncedAt: FIXED_NOW,
      pendingCount: 2,
      errorReason: null,
    });
    expect(harness.blobPass).toHaveBeenCalledWith(
      expect.objectContaining({
        folderPath: FOLDER,
        signal: expect.any(AbortSignal),
        onLibraryChanged: expect.any(Function),
      }),
    );
    const own = harness.world.folderSnapshots(FOLDER).get(DEVICE_ID) ?? "";
    expect(own).not.toContain("pendingCount");

    harness.blobPass.mockResolvedValueOnce({ pendingCount: 1 });
    await harness.engine.syncNow();
    expect(harness.engine.getSyncState().pendingCount).toBe(1);

    harness.world.scanFailure = {
      ok: false,
      error: { kind: "timeout", code: "ETIMEDOUT" },
    };
    const failed = await harness.engine.syncNow();
    expect(failed).toMatchObject({
      phase: "error",
      errorReason: "provider-timeout",
      pendingCount: 1,
      lastSyncedAt: FIXED_NOW,
    });
    expect(harness.timers.scheduled.size).toBe(0);
  });

  it("surfaces provider-level blob pass failures as structured sync errors after metadata work", async () => {
    const harness = createHarness();
    harness.blobPass.mockRejectedValueOnce(new ProviderFsError("EACCES", "denied"));

    const failed = await harness.engine.syncNow();

    expect(failed).toMatchObject({
      phase: "error",
      errorReason: "permission-denied",
      lastSyncedAt: null,
      pendingCount: 0,
    });
    expect(harness.world.folderSnapshots(FOLDER).get(DEVICE_ID)).toBeDefined();
    expect(harness.timers.scheduled.size).toBe(0);
  });

  it("queues a dirty rerun for a mutation notified after its own snapshot write", async () => {
    const harness = createHarness();
    let blobCalls = 0;
    harness.blobPass.mockImplementation(async () => {
      blobCalls += 1;
      if (blobCalls === 1) {
        harness.storage.storage.mutateLocal((records) => ({
          ...records,
          collections: [
            ...records.collections,
            makeCollection("col-late", "Late Mutation", { deviceId: DEVICE_ID }),
          ],
        }));
        harness.engine.notifyLibraryChanged();
      }
      return { pendingCount: blobCalls === 1 ? 1 : 0 };
    });

    const state = await harness.engine.syncNow();
    expect(state).toMatchObject({
      phase: "synced",
      pendingCount: 0,
      errorReason: null,
    });
    expect(harness.world.ops("write")).toHaveLength(2);
    expect(harness.blobPass).toHaveBeenCalledTimes(2);
    const own = harness.world.folderSnapshots(FOLDER).get(DEVICE_ID) ?? "";
    expect(ownSnapshotRecords(own).collections.map((collection) => collection.id)).toEqual([
      "col-late",
    ]);
  });
});

describe("SyncEngine export hold", () => {
  it("waits for in-flight sync, holds new runs without changing pause, and syncs dirty changes after release", async () => {
    const gate = deferred<void>();
    let validateCalls = 0;
    const harness = createHarness();
    harness.world.hooks.onValidate = async () => {
      validateCalls += 1;
      if (validateCalls === 1) {
        await gate.promise;
      }
    };
    harness.engine.start();
    expect(validateCalls).toBe(1);

    let taskStarted = false;
    let releaseTask!: () => void;
    const taskGate = new Promise<void>((resolve) => {
      releaseTask = resolve;
    });
    const holdPromise = harness.engine.withExportHold(async () => {
      taskStarted = true;
      await taskGate;
      return "exported";
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(taskStarted).toBe(false);
    expect(harness.settings.get().storage.syncPaused).toBe(false);

    gate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(taskStarted).toBe(true);
    expect(harness.engine.getSyncState()).toMatchObject({ phase: "synced" });
    const bindingsDuringHold = harness.world.bindings.length;
    await harness.engine.syncNow();
    harness.engine.notifyLibraryChanged();
    harness.engine.notifyAppFocused();
    harness.timers.fireAll();
    expect(harness.world.bindings).toHaveLength(bindingsDuringHold);
    expect(
      harness.settings.updates.filter((update) => update.storage?.syncPaused !== undefined),
    ).toEqual([]);

    releaseTask();
    await expect(holdPromise).resolves.toBe("exported");
    await waitForState(harness.engine, (state) => state.phase === "syncing");
    await waitForState(
      harness.engine,
      (state) => state.phase === "synced" && state.lastSyncedAt === FIXED_NOW,
    );
    expect(harness.world.ops("validate").length).toBeGreaterThanOrEqual(2);
    expect(harness.settings.get().storage.syncPaused).toBe(false);
  });
});

describe("SyncEngine restore hold", () => {
  it("cancels and awaits in-flight sync, blocks new runs without changing persisted pause, and resumes with a run after success", async () => {
    const gate = deferred<void>();
    let validateCalls = 0;
    const harness = createHarness();
    harness.world.hooks.onValidate = async () => {
      validateCalls += 1;
      if (validateCalls === 1) {
        await gate.promise;
      }
    };

    harness.engine.start();
    expect(validateCalls).toBe(1);
    expect(harness.engine.getSyncState().phase).toBe("syncing");

    let holdSettled = false;
    const holdPromise = harness.engine.beginRestoreHold().then((hold) => {
      holdSettled = true;
      return hold;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(holdSettled).toBe(false);
    expect(harness.world.lastBinding().signal.aborted).toBe(true);
    expect(harness.settings.get().storage.syncPaused).toBe(false);
    expect(
      harness.settings.updates.filter((update) => update.storage?.syncPaused !== undefined),
    ).toEqual([]);

    const bindingsDuringHold = harness.world.bindings.length;
    await harness.engine.syncNow();
    harness.engine.notifyLibraryChanged();
    harness.engine.notifyAppFocused();
    harness.timers.fireAll();
    expect(harness.world.bindings).toHaveLength(bindingsDuringHold);
    expect(harness.world.ops("validate")).toHaveLength(1);

    gate.resolve();
    const hold = await holdPromise;
    expect(holdSettled).toBe(true);
    expect(harness.engine.getSyncState()).toMatchObject({
      phase: "synced",
      connectedFolderPath: FOLDER,
    });
    expect(harness.settings.get().storage.syncPaused).toBe(false);

    const resumed = waitForState(
      harness.engine,
      (state) => state.phase === "synced" && state.lastSyncedAt === FIXED_NOW,
    );
    await hold.complete();
    await expect(resumed).resolves.toMatchObject({ phase: "synced", errorReason: null });
    expect(harness.world.ops("validate")).toHaveLength(2);
    expect(harness.world.ops("write").length).toBeGreaterThanOrEqual(1);
    expect(harness.settings.get().storage.syncPaused).toBe(false);
  });

  it("keeps manual Pause paused and remains disconnected after a successful restore", async () => {
    const paused = createHarness({ paused: true, lastSyncedAt: FIXED_NOW });
    paused.engine.start();
    const pausedHold = await paused.engine.beginRestoreHold();
    expect(paused.engine.getSyncState()).toMatchObject({
      phase: "paused",
      connectedFolderPath: FOLDER,
      lastSyncedAt: FIXED_NOW,
    });
    await paused.engine.syncNow();
    paused.engine.notifyLibraryChanged();
    paused.timers.fireAll();
    expect(paused.world.bindings).toHaveLength(0);
    await pausedHold.complete();
    expect(paused.engine.getSyncState()).toMatchObject({
      phase: "paused",
      connectedFolderPath: FOLDER,
      lastSyncedAt: FIXED_NOW,
      errorReason: null,
    });
    expect(paused.settings.get().storage.syncPaused).toBe(true);
    expect(paused.world.bindings).toHaveLength(0);

    const disconnected = createHarness({ folderPath: null });
    disconnected.engine.start();
    const disconnectedHold = await disconnected.engine.beginRestoreHold();
    await disconnectedHold.complete();
    expect(disconnected.engine.getSyncState()).toEqual({
      phase: "not-connected",
      connectedFolderPath: null,
      lastSyncedAt: null,
      pendingCount: 0,
      errorReason: null,
    });
    expect(disconnected.settings.get().storage.syncPaused).toBe(false);
    expect(disconnected.world.bindings).toHaveLength(0);
  });

  it("restores the prior suspension state on cancel or failure and surfaces post-restore sync errors without rolling back", async () => {
    const harness = createHarness({ lastSyncedAt: "2026-12-19T00:00:00.000Z" });
    const startup = waitForState(
      harness.engine,
      (state) => state.phase === "synced" && state.lastSyncedAt === FIXED_NOW,
    );
    harness.engine.start();
    await startup;

    const cancelledHold = await harness.engine.beginRestoreHold();
    await expect(harness.engine.syncNow()).resolves.toMatchObject({ phase: "synced" });
    expect(harness.world.ops("validate")).toHaveLength(1);
    await cancelledHold.cancel();
    expect(harness.engine.getSyncState()).toMatchObject({
      phase: "synced",
      errorReason: null,
    });
    await harness.engine.syncNow();
    expect(harness.world.ops("validate")).toHaveLength(2);

    harness.world.validationFailures.set(FOLDER, { ok: false, reason: "unavailable" });
    const failingHold = await harness.engine.beginRestoreHold();
    await failingHold.complete();
    const failed = await waitForState(harness.engine, (state) => state.phase === "error");
    expect(failed).toMatchObject({
      phase: "error",
      connectedFolderPath: FOLDER,
      errorReason: "folder-unavailable",
    });

    const erroredHold = await harness.engine.beginRestoreHold();
    await erroredHold.cancel();
    expect(harness.engine.getSyncState()).toMatchObject({
      phase: "error",
      errorReason: "folder-unavailable",
    });
    expect(harness.settings.get().storage.syncPaused).toBe(false);
  });

  it("aborts and awaits an in-flight connect during a restore hold without persisting partial connection state", async () => {
    const gate = deferred<void>();
    const harness = createHarness({ folderPath: null });
    harness.world.hooks.onValidate = async () => {
      await gate.promise;
    };

    let connectSettled = false;
    const connectPromise = harness.engine.connectSyncFolder(FOLDER).then((result) => {
      connectSettled = true;
      return result;
    });
    expect(harness.world.bindings).toHaveLength(1);
    expect(harness.world.lastBinding().signal.aborted).toBe(false);

    let holdSettled = false;
    const holdPromise = harness.engine.beginRestoreHold().then((hold) => {
      holdSettled = true;
      return hold;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(harness.world.lastBinding().signal.aborted).toBe(true);
    expect(holdSettled).toBe(false);
    expect(connectSettled).toBe(false);

    await expect(harness.engine.connectSyncFolder(OTHER_FOLDER)).resolves.toEqual({
      status: "error",
      reason: "folder-unavailable",
    });
    await harness.engine.setSyncPaused(true);
    await harness.engine.disconnectSyncFolder();
    expect(harness.world.bindings).toHaveLength(1);
    expect(harness.settings.get().storage).toMatchObject({
      syncFolderPath: null,
      syncPaused: false,
      lastSyncedAt: null,
    });

    gate.resolve();
    const hold = await holdPromise;
    expect(holdSettled).toBe(true);
    await expect(connectPromise).resolves.toEqual({
      status: "error",
      reason: "folder-unavailable",
    });
    expect(connectSettled).toBe(true);
    expect(harness.settings.get().storage.syncFolderPath).toBeNull();
    expect(harness.engine.getSyncState()).toEqual({
      phase: "not-connected",
      connectedFolderPath: null,
      lastSyncedAt: null,
      pendingCount: 0,
      errorReason: null,
    });

    await harness.engine.syncNow();
    expect(harness.world.bindings).toHaveLength(1);
    await hold.cancel();
    expect(harness.engine.getSyncState()).toEqual({
      phase: "not-connected",
      connectedFolderPath: null,
      lastSyncedAt: null,
      pendingCount: 0,
      errorReason: null,
    });
  });

  it("rejects pause, disconnect, and connect mutations while restore validation is holding sync and restores consistent state on cancel", async () => {
    const harness = createHarness({ lastSyncedAt: "2026-12-19T00:00:00.000Z" });
    const startup = waitForState(
      harness.engine,
      (state) => state.phase === "synced" && state.lastSyncedAt === FIXED_NOW,
    );
    harness.engine.start();
    await startup;
    const validateBeforeHold = harness.world.ops("validate").length;

    const hold = await harness.engine.beginRestoreHold();
    await expect(harness.engine.setSyncPaused(true)).resolves.toMatchObject({
      phase: "synced",
      connectedFolderPath: FOLDER,
    });
    await expect(harness.engine.disconnectSyncFolder()).resolves.toMatchObject({
      phase: "synced",
      connectedFolderPath: FOLDER,
    });
    await expect(harness.engine.connectSyncFolder(OTHER_FOLDER)).resolves.toEqual({
      status: "error",
      reason: "folder-unavailable",
    });
    expect(harness.settings.get().storage).toMatchObject({
      syncFolderPath: FOLDER,
      syncPaused: false,
      lastSyncedAt: FIXED_NOW,
    });
    expect(harness.world.bindings).toHaveLength(1);
    expect(harness.world.ops("validate")).toHaveLength(validateBeforeHold);

    await hold.cancel();

    expect(harness.engine.getSyncState()).toMatchObject({
      phase: "synced",
      connectedFolderPath: FOLDER,
      lastSyncedAt: FIXED_NOW,
      errorReason: null,
    });
    expect(harness.settings.get().storage.syncPaused).toBe(false);
    expect(harness.settings.get().storage.syncFolderPath).toBe(FOLDER);
    await harness.engine.syncNow();
    expect(harness.world.ops("validate")).toHaveLength(validateBeforeHold + 1);
  });
});
