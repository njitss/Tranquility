import {
  SYNC_SNAPSHOT_FORMAT_VERSION,
  type SyncConnectErrorReason,
  type SyncConnectResult,
  type SyncErrorReason,
  type SyncStateSnapshot,
} from "@tranquility/shared";
import type {
  BlobReadResult,
  BlobScanResult,
  BlobWriteResult,
  ConnectedFolderValidationReason,
  ConnectedFolderValidationResult,
  ProviderErrorInfo,
  PutBlobRequest,
  ReadBlobRequest,
  SnapshotReadResult,
  SnapshotScanResult,
  SnapshotWriteResult,
} from "./connected-folder-transport.js";
import type { LibraryRestoreSyncHold } from "./library-restore-sync-port.js";
import { getProviderErrorCode } from "./provider-file-system.js";
import type { SettingsStore } from "./settings-store.js";
import {
  applyRemoteSyncSnapshots,
  createSyncSnapshot,
  deviceSnapshotFileName,
  parseSyncSnapshotText,
  scanSyncSnapshots,
  serializeSyncSnapshot,
} from "./sync-snapshot.js";
import type { SyncStoragePort } from "./sync-storage-port.js";

export const LIBRARY_SYNC_DEBOUNCE_MS = 2_000;

export interface SyncTransport {
  validateFolder(): Promise<ConnectedFolderValidationResult>;
  scanSnapshots(): Promise<SnapshotScanResult>;
  readSnapshot(deviceId: string): Promise<SnapshotReadResult>;
  writeSnapshot(deviceId: string, snapshot: string): Promise<SnapshotWriteResult>;
  scanBlobs?(kind: "epub" | "cover"): Promise<BlobScanResult>;
  putBlob?(request: PutBlobRequest): Promise<BlobWriteResult>;
  readBlob?(request: ReadBlobRequest): Promise<BlobReadResult>;
  dispose?(): Promise<void> | void;
}

export interface SyncTransportContext {
  readonly signal: AbortSignal;
}

export type SyncTransportFactory = (
  folderPath: string,
  context: SyncTransportContext,
) => SyncTransport;

export interface SyncBlobPassContext {
  readonly transport: SyncTransport;
  readonly storage: SyncStoragePort;
  readonly folderPath: string;
  readonly signal: AbortSignal;
  readonly onLibraryChanged: () => void;
}

export interface SyncBlobPassResult {
  readonly pendingCount?: number;
}

export type SyncBlobPassHook = (
  context: SyncBlobPassContext,
) => Promise<SyncBlobPassResult | undefined> | SyncBlobPassResult | undefined;

export interface SyncEngineTimers {
  setTimeout(callback: () => void, delayMs: number): ReturnType<typeof setTimeout>;
  clearTimeout(handle: ReturnType<typeof setTimeout>): void;
}

export interface SyncEngineOptions {
  settingsStore: Pick<SettingsStore, "get" | "update">;
  storage: SyncStoragePort;
  appVersion: string;
  createTransport: SyncTransportFactory;
  runBlobPass?: SyncBlobPassHook;
  clock?: () => Date;
  timers?: SyncEngineTimers;
  onLibraryChanged?: () => void;
}

const DEFAULT_TIMERS: SyncEngineTimers = {
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => clearTimeout(handle),
};

type SyncMode = "sync" | "connect";

type PassOutcome =
  | { readonly status: "aborted" }
  | { readonly status: "error"; readonly reason: SyncConnectErrorReason }
  | { readonly status: "newer-format"; readonly canonicalPath: string }
  | {
      readonly status: "completed";
      readonly canonicalPath: string;
      readonly pendingCount: number;
      readonly corruptRemote: boolean;
    };

interface SyncCycle {
  readonly controller: AbortController;
  promise: Promise<SyncStateSnapshot>;
}

interface ConnectOperation {
  readonly controller: AbortController;
  readonly done: Promise<void>;
}

interface RestoreHoldState {
  depth: number;
  priorState: SyncStateSnapshot;
  completed: boolean;
  ready: Promise<void>;
}

function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function mapValidationReasonForSync(reason: ConnectedFolderValidationReason): SyncErrorReason {
  switch (reason) {
    case "invalid-layout":
      return "corrupt-remote";
    case "permission-denied":
      return "permission-denied";
    case "unavailable":
      return "folder-unavailable";
    case "timeout":
      return "provider-timeout";
    case "write-failed":
      return "write-failed";
  }
}

function mapValidationReasonForConnect(
  reason: ConnectedFolderValidationReason,
): SyncConnectErrorReason {
  switch (reason) {
    case "invalid-layout":
      return "invalid-folder";
    case "permission-denied":
      return "permission-denied";
    case "unavailable":
      return "folder-unavailable";
    case "timeout":
      return "provider-timeout";
    case "write-failed":
      return "write-failed";
  }
}

function mapProviderError(error: ProviderErrorInfo): SyncErrorReason {
  switch (error.kind) {
    case "permission":
      return "permission-denied";
    case "timeout":
      return "provider-timeout";
    case "write-failed":
      return "write-failed";
    case "corrupt":
    case "invalid":
      return "corrupt-remote";
    case "pending":
    case "unavailable":
      return "folder-unavailable";
  }
}

function mapThrownError(error: unknown): SyncErrorReason {
  const code = getProviderErrorCode(error).toUpperCase();
  if (code === "EACCES" || code === "EPERM") {
    return "permission-denied";
  }
  if (code === "ETIMEDOUT" || code === "EDEADLK") {
    return "provider-timeout";
  }
  if (code === "EIO" || code === "ENOENT") {
    return "folder-unavailable";
  }
  return "folder-unavailable";
}

function normalizePendingCount(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function ownSnapshotMatches(
  parsed: ReturnType<typeof parseSyncSnapshotText> | null,
  writerDeviceId: string,
  appVersion: string,
  records: ReturnType<SyncStoragePort["exportSyncRecords"]>,
): boolean {
  if (!parsed || parsed.status !== "valid") {
    return false;
  }
  if (parsed.skippedRecordCount > 0) {
    return false;
  }
  if (parsed.snapshot.formatVersion !== SYNC_SNAPSHOT_FORMAT_VERSION) {
    return false;
  }
  if (parsed.snapshot.writerDeviceId !== writerDeviceId) {
    return false;
  }
  if (parsed.snapshot.appVersion !== appVersion) {
    return false;
  }
  const normalizedExisting = createSyncSnapshot({
    writerDeviceId: parsed.snapshot.writerDeviceId,
    appVersion: parsed.snapshot.appVersion,
    exportedAt: parsed.snapshot.exportedAt,
    records: parsed.snapshot.records,
  }).records;
  const normalizedDesired = createSyncSnapshot({
    writerDeviceId,
    appVersion,
    exportedAt: parsed.snapshot.exportedAt,
    records,
  }).records;
  return JSON.stringify(normalizedExisting) === JSON.stringify(normalizedDesired);
}

function sameState(a: SyncStateSnapshot, b: SyncStateSnapshot): boolean {
  return (
    a.phase === b.phase &&
    a.connectedFolderPath === b.connectedFolderPath &&
    a.lastSyncedAt === b.lastSyncedAt &&
    a.pendingCount === b.pendingCount &&
    a.errorReason === b.errorReason
  );
}

/**
 * Main-process connected-folder sync lifecycle. Orchestrates connection
 * actions, startup/focus/debounced/manual triggers, single-flight runs with
 * one dirty rerun, pause/resume, and structured state for the Storage bridge.
 */
export class SyncEngine {
  private readonly options: SyncEngineOptions;
  private readonly clock: () => Date;
  private readonly timers: SyncEngineTimers;
  private readonly listeners = new Set<(state: SyncStateSnapshot) => void>();
  private readonly transportDisposals = new WeakMap<object, Promise<void>>();
  private readonly pendingDisposals = new Set<Promise<void>>();
  private state: SyncStateSnapshot;
  private cycle: SyncCycle | null = null;
  private connectOperation: ConnectOperation | null = null;
  private activeTransport: SyncTransport | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  private disposed = false;
  private connectionEpoch = 0;
  private restoreHold: RestoreHoldState | null = null;
  private exportHoldDepth = 0;

  constructor(options: SyncEngineOptions) {
    this.options = options;
    this.clock = options.clock ?? (() => new Date());
    this.timers = options.timers ?? DEFAULT_TIMERS;
    const storage = options.settingsStore.get().storage;
    this.state = {
      phase:
        storage.syncFolderPath === null
          ? "not-connected"
          : storage.syncPaused
            ? "paused"
            : "synced",
      connectedFolderPath: storage.syncFolderPath,
      lastSyncedAt: storage.lastSyncedAt,
      pendingCount: 0,
      errorReason: null,
    };
  }

  getSyncState(): SyncStateSnapshot {
    return { ...this.state };
  }

  onSyncStateChanged(listener: (state: SyncStateSnapshot) => void): () => void {
    if (this.disposed) {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  start(): void {
    if (this.disposed || this.restoreHold) {
      return;
    }
    if (this.exportHoldDepth > 0) {
      this.dirty = true;
      return;
    }
    const storage = this.options.settingsStore.get().storage;
    if (storage.syncFolderPath === null) {
      this.updateState({
        phase: "not-connected",
        connectedFolderPath: null,
        lastSyncedAt: storage.lastSyncedAt,
        pendingCount: 0,
        errorReason: null,
      });
      return;
    }
    if (storage.syncPaused) {
      this.updateState({
        phase: "paused",
        connectedFolderPath: storage.syncFolderPath,
        lastSyncedAt: storage.lastSyncedAt,
        errorReason: null,
      });
      return;
    }
    void this.startCycle();
  }

  notifyAppFocused(): void {
    if (this.disposed || this.connectOperation || this.restoreHold) {
      return;
    }
    if (this.exportHoldDepth > 0) {
      this.dirty = true;
      return;
    }
    const storage = this.options.settingsStore.get().storage;
    if (storage.syncFolderPath === null || storage.syncPaused) {
      return;
    }
    this.clearDebounceTimer();
    void this.startCycle();
  }

  notifyLibraryChanged(): void {
    if (this.disposed) {
      return;
    }
    if (this.restoreHold) {
      return;
    }
    if (this.exportHoldDepth > 0) {
      this.dirty = true;
      return;
    }
    if (this.connectOperation) {
      this.dirty = true;
      return;
    }
    const storage = this.options.settingsStore.get().storage;
    if (storage.syncFolderPath === null || storage.syncPaused) {
      return;
    }
    if (this.cycle) {
      this.dirty = true;
      return;
    }
    this.scheduleDebounce();
  }

  syncNow(): Promise<SyncStateSnapshot> {
    if (this.disposed || this.connectOperation || this.restoreHold) {
      return Promise.resolve(this.getSyncState());
    }
    const storage = this.options.settingsStore.get().storage;
    if (storage.syncFolderPath === null || storage.syncPaused) {
      return Promise.resolve(this.getSyncState());
    }
    if (this.exportHoldDepth > 0) {
      this.dirty = true;
      return Promise.resolve(this.getSyncState());
    }
    this.clearDebounceTimer();
    return this.startCycle();
  }

  /**
   * Serializes an export against sync runs: waits for in-flight work, blocks
   * new runs without touching persisted pause, and flushes dirty changes after.
   */
  async withExportHold<T>(task: () => Promise<T>): Promise<T> {
    if (this.disposed) {
      return task();
    }
    this.exportHoldDepth += 1;
    this.clearDebounceTimer();
    try {
      const cycle = this.cycle;
      if (cycle) {
        await cycle.promise.catch(() => this.getSyncState());
      }
      const connectOperation = this.connectOperation;
      if (connectOperation) {
        await connectOperation.done.catch(() => undefined);
      }
      return await task();
    } finally {
      this.exportHoldDepth = Math.max(0, this.exportHoldDepth - 1);
      if (this.exportHoldDepth === 0 && !this.disposed && !this.restoreHold) {
        const shouldRun = this.dirty;
        this.dirty = false;
        const storage = this.options.settingsStore.get().storage;
        if (shouldRun && storage.syncFolderPath !== null && !storage.syncPaused) {
          void this.startCycle();
        }
      }
    }
  }

  async beginRestoreHold(): Promise<LibraryRestoreSyncHold> {
    if (this.disposed) {
      return { complete: async () => {}, cancel: async () => {} };
    }
    if (!this.restoreHold) {
      const state: RestoreHoldState = {
        depth: 0,
        priorState: this.restorableState(),
        completed: false,
        ready: Promise.resolve(),
      };
      this.restoreHold = state;
      state.ready = this.suspendForRestore(state);
    }
    const state = this.restoreHold;
    state.depth += 1;
    await state.ready;
    let released = false;
    return {
      complete: async () => {
        if (released) {
          return;
        }
        released = true;
        await this.releaseRestoreHold(state, true);
      },
      cancel: async () => {
        if (released) {
          return;
        }
        released = true;
        await this.releaseRestoreHold(state, false);
      },
    };
  }

  private async suspendForRestore(state: RestoreHoldState): Promise<void> {
    this.clearDebounceTimer();
    this.dirty = false;
    const pending: Promise<unknown>[] = [];
    const cycle = this.cycle;
    if (cycle) {
      cycle.controller.abort();
      pending.push(cycle.promise.catch(() => undefined));
    }
    const connectOperation = this.connectOperation;
    if (connectOperation) {
      connectOperation.controller.abort();
      pending.push(connectOperation.done.catch(() => undefined));
    }
    if (pending.length > 0) {
      await Promise.all(pending);
    }
    if (this.restoreHold !== state || this.disposed) {
      return;
    }
    state.priorState = this.stateAfterRestoreSuspension(this.restorableState());
    this.updateState(state.priorState);
  }

  private stateAfterRestoreSuspension(fallback: SyncStateSnapshot): SyncStateSnapshot {
    const storage = this.options.settingsStore.get().storage;
    if (storage.syncFolderPath === null) {
      return {
        phase: "not-connected",
        connectedFolderPath: null,
        lastSyncedAt: storage.lastSyncedAt,
        pendingCount: 0,
        errorReason: null,
      };
    }
    if (storage.syncPaused) {
      return {
        phase: "paused",
        connectedFolderPath: storage.syncFolderPath,
        lastSyncedAt: storage.lastSyncedAt ?? fallback.lastSyncedAt,
        pendingCount: fallback.pendingCount,
        errorReason: null,
      };
    }
    if (fallback.connectedFolderPath === storage.syncFolderPath && fallback.phase === "error") {
      return {
        ...fallback,
        connectedFolderPath: storage.syncFolderPath,
        lastSyncedAt: storage.lastSyncedAt ?? fallback.lastSyncedAt,
      };
    }
    return {
      phase: "synced",
      connectedFolderPath: storage.syncFolderPath,
      lastSyncedAt: storage.lastSyncedAt ?? fallback.lastSyncedAt,
      pendingCount: fallback.pendingCount,
      errorReason: null,
    };
  }

  private async releaseRestoreHold(state: RestoreHoldState, completed: boolean): Promise<void> {
    if (this.restoreHold !== state) {
      return;
    }
    state.depth -= 1;
    if (completed) {
      state.completed = true;
    }
    if (state.depth > 0) {
      return;
    }
    this.restoreHold = null;
    if (this.disposed) {
      return;
    }
    if (!state.completed) {
      this.updateState(this.stateAfterRestoreSuspension(state.priorState));
      return;
    }
    const storage = this.options.settingsStore.get().storage;
    if (storage.syncFolderPath === null) {
      this.updateState({
        phase: "not-connected",
        connectedFolderPath: null,
        lastSyncedAt: storage.lastSyncedAt,
        pendingCount: 0,
        errorReason: null,
      });
      return;
    }
    if (storage.syncPaused) {
      this.updateState({
        phase: "paused",
        connectedFolderPath: storage.syncFolderPath,
        lastSyncedAt: this.state.lastSyncedAt ?? storage.lastSyncedAt,
        pendingCount: this.state.pendingCount,
        errorReason: null,
      });
      return;
    }
    void this.startCycle();
  }

  async setSyncPaused(paused: boolean): Promise<SyncStateSnapshot> {
    if (this.disposed || this.connectOperation || this.restoreHold) {
      return this.getSyncState();
    }
    const storage = this.options.settingsStore.get().storage;
    if (storage.syncFolderPath === null) {
      return this.getSyncState();
    }
    if (storage.syncPaused === paused) {
      return this.getSyncState();
    }
    if (paused) {
      this.options.settingsStore.update({ storage: { syncPaused: true } });
      this.clearDebounceTimer();
      this.dirty = false;
      this.updateState({
        phase: "paused",
        connectedFolderPath: storage.syncFolderPath,
        errorReason: null,
      });
      return this.getSyncState();
    }
    this.options.settingsStore.update({ storage: { syncPaused: false } });
    if (this.exportHoldDepth > 0) {
      this.dirty = true;
      return this.getSyncState();
    }
    return this.startCycle();
  }

  async connectSyncFolder(folderPath: string): Promise<SyncConnectResult> {
    if (this.disposed || this.restoreHold || this.exportHoldDepth > 0) {
      return { status: "error", reason: "folder-unavailable" };
    }
    this.abortCurrentWork();
    this.clearDebounceTimer();
    this.dirty = false;
    this.connectionEpoch += 1;
    const previousState = this.restorableState();
    const previousStoragePath = this.options.settingsStore.get().storage.syncFolderPath;
    const controller = new AbortController();
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    this.connectOperation = { controller, done };
    try {
      return await this.runConnectSyncFolder(
        folderPath,
        controller,
        previousState,
        previousStoragePath,
      );
    } finally {
      if (this.connectOperation?.controller === controller) {
        this.connectOperation = null;
      }
      resolveDone();
    }
  }

  private async runConnectSyncFolder(
    folderPath: string,
    controller: AbortController,
    previousState: SyncStateSnapshot,
    previousStoragePath: string | null,
  ): Promise<SyncConnectResult> {
    const signal = controller.signal;
    let transport: SyncTransport | null = null;
    let abortListener: (() => void) | null = null;
    let result: SyncConnectResult = { status: "error", reason: "folder-unavailable" };
    let connectedFolderPath: string | null = null;
    let shouldFollowUp = false;
    let keepGuardForFollowUp = false;
    const fail = (failure: SyncConnectResult): SyncConnectResult => {
      this.dirty = false;
      return failure;
    };
    try {
      transport = this.options.createTransport(folderPath, { signal });
      this.activeTransport = transport;
      abortListener = () => {
        if (transport) {
          void this.disposeTransport(transport);
        }
      };
      signal.addEventListener("abort", abortListener, { once: true });
      if (signal.aborted) {
        return fail({ status: "error", reason: "folder-unavailable" });
      }
      const now = this.clock().toISOString();
      const outcome = await this.performFolderSync(
        transport,
        signal,
        now,
        "connect",
        (validatedPath) => {
          if (
            !signal.aborted &&
            !this.disposed &&
            this.connectOperation?.controller === controller
          ) {
            this.updateState({
              phase: "syncing",
              connectedFolderPath: validatedPath,
              errorReason: null,
            });
          }
        },
      );
      if (
        this.disposed ||
        signal.aborted ||
        outcome.status === "aborted" ||
        this.connectOperation?.controller !== controller
      ) {
        return fail({ status: "error", reason: "folder-unavailable" });
      }
      if (outcome.status === "error") {
        this.restoreState(previousState);
        return fail({ status: "error", reason: outcome.reason });
      }
      const resolvedCanonicalPath = outcome.canonicalPath;
      if (outcome.status === "newer-format") {
        if (previousStoragePath === resolvedCanonicalPath) {
          this.updateState({
            phase: "error",
            connectedFolderPath: resolvedCanonicalPath,
            lastSyncedAt: previousState.lastSyncedAt,
            pendingCount: previousState.pendingCount,
            errorReason: "newer-format",
          });
        } else {
          this.restoreState(previousState);
        }
        return fail({ status: "error", reason: "newer-format" });
      }

      if (outcome.corruptRemote) {
        try {
          this.options.settingsStore.update({
            storage: { syncFolderPath: resolvedCanonicalPath },
          });
        } catch {
          this.restoreState(previousState);
          return fail({ status: "error", reason: "write-failed" });
        }
        const paused = this.options.settingsStore.get().storage.syncPaused;
        this.updateState({
          phase: paused ? "paused" : "error",
          connectedFolderPath: resolvedCanonicalPath,
          lastSyncedAt: previousState.lastSyncedAt,
          pendingCount: outcome.pendingCount,
          errorReason: paused ? null : "corrupt-remote",
        });
        result = { status: "connected" };
        connectedFolderPath = resolvedCanonicalPath;
        shouldFollowUp = true;
        keepGuardForFollowUp = true;
      } else {
        try {
          this.options.settingsStore.update({
            storage: {
              syncFolderPath: resolvedCanonicalPath,
              lastSyncedAt: now,
            },
          });
        } catch {
          this.restoreState(previousState);
          return fail({ status: "error", reason: "write-failed" });
        }
        const paused = this.options.settingsStore.get().storage.syncPaused;
        this.updateState({
          phase: paused ? "paused" : "synced",
          connectedFolderPath: resolvedCanonicalPath,
          lastSyncedAt: now,
          pendingCount: outcome.pendingCount,
          errorReason: null,
        });
        result = { status: "connected" };
        connectedFolderPath = resolvedCanonicalPath;
        shouldFollowUp = true;
        keepGuardForFollowUp = true;
      }
    } catch (error) {
      if (!this.disposed && !signal.aborted) {
        this.restoreState(previousState);
      }
      if (this.disposed || signal.aborted) {
        return fail({ status: "error", reason: "folder-unavailable" });
      }
      return fail({ status: "error", reason: mapThrownError(error) });
    } finally {
      if (abortListener) {
        signal.removeEventListener("abort", abortListener);
      }
      if (transport) {
        if (this.activeTransport === transport) {
          this.activeTransport = null;
        }
        await this.disposeTransport(transport);
      }
      if (!keepGuardForFollowUp && this.connectOperation?.controller === controller) {
        this.connectOperation = null;
      }
    }

    if (this.connectOperation?.controller === controller) {
      this.connectOperation = null;
    }
    if (shouldFollowUp && !this.disposed && connectedFolderPath !== null) {
      const storage = this.options.settingsStore.get().storage;
      if (storage.syncFolderPath === connectedFolderPath && !storage.syncPaused && this.dirty) {
        this.dirty = false;
        await this.startCycle();
      } else {
        this.dirty = false;
      }
    } else {
      this.dirty = false;
    }
    return result;
  }

  async disconnectSyncFolder(): Promise<SyncStateSnapshot> {
    if (this.disposed || this.restoreHold) {
      return this.getSyncState();
    }
    this.clearDebounceTimer();
    this.dirty = false;
    this.connectionEpoch += 1;
    const cycle = this.cycle;
    this.cycle = null;
    cycle?.controller.abort();
    const connectOperation = this.connectOperation;
    this.connectOperation = null;
    connectOperation?.controller.abort();
    const transport = this.activeTransport;
    this.activeTransport = null;
    if (transport) {
      await this.disposeTransport(transport);
    }
    this.options.settingsStore.update({
      storage: {
        syncFolderPath: null,
        syncPaused: false,
        lastSyncedAt: null,
      },
    });
    this.updateState({
      phase: "not-connected",
      connectedFolderPath: null,
      lastSyncedAt: null,
      pendingCount: 0,
      errorReason: null,
    });
    return this.getSyncState();
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.clearDebounceTimer();
    this.dirty = false;
    this.connectionEpoch += 1;
    this.restoreHold = null;
    const cycle = this.cycle;
    this.cycle = null;
    cycle?.controller.abort();
    const connectOperation = this.connectOperation;
    this.connectOperation = null;
    connectOperation?.controller.abort();
    const transport = this.activeTransport;
    this.activeTransport = null;
    this.listeners.clear();
    if (transport) {
      void this.disposeTransport(transport);
    }
    await Promise.allSettled([...this.pendingDisposals]);
  }

  private restorableState(): SyncStateSnapshot {
    const state = this.getSyncState();
    if (state.phase !== "syncing") {
      return state;
    }
    const storage = this.options.settingsStore.get().storage;
    return {
      ...state,
      phase: storage.syncPaused ? "paused" : "synced",
      errorReason: null,
    };
  }

  private startCycle(): Promise<SyncStateSnapshot> {
    if (this.disposed || this.connectOperation || this.restoreHold) {
      return Promise.resolve(this.getSyncState());
    }
    if (this.exportHoldDepth > 0) {
      this.dirty = true;
      return Promise.resolve(this.getSyncState());
    }
    if (this.cycle) {
      this.dirty = true;
      return this.cycle.promise;
    }
    const storage = this.options.settingsStore.get().storage;
    if (storage.syncFolderPath === null || storage.syncPaused) {
      return Promise.resolve(this.getSyncState());
    }
    this.clearDebounceTimer();
    const controller = new AbortController();
    let resolveCycle!: (state: SyncStateSnapshot) => void;
    const deferred = new Promise<SyncStateSnapshot>((resolve) => {
      resolveCycle = resolve;
    });
    const cycle: SyncCycle = { controller, promise: deferred };
    this.cycle = cycle;
    void this.runCycle(controller).then(
      (state) => {
        if (this.cycle === cycle) {
          this.cycle = null;
        }
        resolveCycle(state);
      },
      () => {
        if (this.cycle === cycle) {
          this.cycle = null;
        }
        resolveCycle(this.getSyncState());
      },
    );
    return cycle.promise;
  }

  private async runCycle(controller: AbortController): Promise<SyncStateSnapshot> {
    const signal = controller.signal;
    const runEpoch = this.connectionEpoch;
    let lastSyncedAt = this.state.lastSyncedAt;
    let pendingCount = this.state.pendingCount;
    while (!this.disposed && !signal.aborted && this.connectionEpoch === runEpoch) {
      const storage = this.options.settingsStore.get().storage;
      const folderPath = storage.syncFolderPath;
      if (folderPath === null || storage.syncPaused) {
        break;
      }
      this.dirty = false;
      this.updateState({
        phase: "syncing",
        connectedFolderPath: folderPath,
        errorReason: null,
      });
      const now = this.clock().toISOString();
      let transport: SyncTransport | null = null;
      let outcome: PassOutcome;
      try {
        transport = this.options.createTransport(folderPath, { signal });
        this.activeTransport = transport;
        outcome = await this.performFolderSync(transport, signal, now, "sync");
      } catch (error) {
        outcome =
          this.disposed || signal.aborted
            ? { status: "aborted" }
            : { status: "error", reason: mapThrownError(error) };
      } finally {
        if (transport) {
          if (this.activeTransport === transport) {
            this.activeTransport = null;
          }
          await this.disposeTransport(transport);
        }
      }
      if (
        this.disposed ||
        signal.aborted ||
        outcome.status === "aborted" ||
        this.connectionEpoch !== runEpoch ||
        this.connectOperation ||
        this.options.settingsStore.get().storage.syncFolderPath !== folderPath
      ) {
        break;
      }
      if (outcome.status === "newer-format") {
        this.dirty = false;
        this.releaseCycle(controller);
        this.applyErrorState(folderPath, "newer-format", lastSyncedAt, pendingCount);
        break;
      }
      if (outcome.status === "error") {
        this.dirty = false;
        this.releaseCycle(controller);
        this.applyErrorState(
          folderPath,
          outcome.reason === "invalid-folder" ? "folder-unavailable" : outcome.reason,
          lastSyncedAt,
          pendingCount,
        );
        break;
      }
      pendingCount = outcome.pendingCount;
      if (outcome.corruptRemote) {
        this.dirty = false;
        this.releaseCycle(controller);
        this.applyErrorState(folderPath, "corrupt-remote", lastSyncedAt, pendingCount);
        break;
      }
      try {
        this.options.settingsStore.update({ storage: { lastSyncedAt: now } });
      } catch {
        this.dirty = false;
        this.releaseCycle(controller);
        this.applyErrorState(folderPath, "write-failed", lastSyncedAt, pendingCount);
        break;
      }
      lastSyncedAt = now;
      const latest = this.options.settingsStore.get().storage;
      if (latest.syncFolderPath !== folderPath || this.connectionEpoch !== runEpoch) {
        break;
      }
      const shouldRerun = this.dirty && latest.syncFolderPath !== null && !latest.syncPaused;
      if (shouldRerun) {
        this.updateState({
          phase: "syncing",
          connectedFolderPath: folderPath,
          lastSyncedAt,
          pendingCount,
          errorReason: null,
        });
        continue;
      }
      this.releaseCycle(controller);
      if (latest.syncPaused) {
        this.updateState({
          phase: "paused",
          connectedFolderPath: folderPath,
          lastSyncedAt,
          pendingCount,
          errorReason: null,
        });
      } else {
        this.updateState({
          phase: "synced",
          connectedFolderPath: folderPath,
          lastSyncedAt,
          pendingCount,
          errorReason: null,
        });
      }
      break;
    }
    return this.getSyncState();
  }

  private releaseCycle(controller: AbortController): void {
    if (this.cycle?.controller === controller) {
      this.cycle = null;
    }
  }

  private async performFolderSync(
    transport: SyncTransport,
    signal: AbortSignal,
    nowIso: string,
    mode: SyncMode,
    onPrepared?: (canonicalPath: string) => void,
  ): Promise<PassOutcome> {
    if (signal.aborted || this.disposed) {
      return { status: "aborted" };
    }
    const validation = await transport.validateFolder();
    if (signal.aborted || this.disposed) {
      return { status: "aborted" };
    }
    if (!validation.ok) {
      return {
        status: "error",
        reason:
          mode === "connect"
            ? mapValidationReasonForConnect(validation.reason)
            : mapValidationReasonForSync(validation.reason),
      };
    }
    const canonicalPath = validation.canonicalPath;
    onPrepared?.(canonicalPath);

    const scan = await transport.scanSnapshots();
    if (signal.aborted || this.disposed) {
      return { status: "aborted" };
    }
    if (!scan.ok) {
      return { status: "error", reason: mapProviderError(scan.error) };
    }

    const files: Array<{ fileName: string; content: string }> = [];
    const snapshots = [...scan.snapshots].sort((a, b) => compareCodePoints(a.filename, b.filename));
    for (const snapshot of snapshots) {
      const read = await transport.readSnapshot(snapshot.deviceId);
      if (signal.aborted || this.disposed) {
        return { status: "aborted" };
      }
      if (!read.ok) {
        return { status: "error", reason: mapProviderError(read.error) };
      }
      files.push({
        fileName: snapshot.filename,
        content: new TextDecoder().decode(read.bytes),
      });
    }

    const scanned = scanSyncSnapshots(files);
    if (scanned.status === "newer-format") {
      return { status: "newer-format", canonicalPath };
    }
    if (scanned.status === "limit-exceeded") {
      return { status: "error", reason: "corrupt-remote" };
    }

    const ownFileName = deviceSnapshotFileName(this.options.storage.deviceId);
    const ownFile = files.find((file) => file.fileName === ownFileName);
    const ownParsed = ownFile
      ? parseSyncSnapshotText(ownFile.content, {
          expectedWriterDeviceId: this.options.storage.deviceId,
        })
      : null;

    let applyResult: ReturnType<typeof applyRemoteSyncSnapshots>;
    try {
      applyResult = applyRemoteSyncSnapshots(this.options.storage, files, {
        onCommitted: () => {
          this.options.onLibraryChanged?.();
        },
      });
    } catch {
      return { status: "error", reason: "write-failed" };
    }
    if (signal.aborted || this.disposed) {
      return { status: "aborted" };
    }
    if (applyResult.status === "blocked-newer-format") {
      return { status: "newer-format", canonicalPath };
    }
    if (applyResult.status === "blocked-limit-exceeded") {
      return { status: "error", reason: "corrupt-remote" };
    }

    const records = this.options.storage.exportSyncRecords();
    const ownUpToDate = ownSnapshotMatches(
      ownParsed,
      this.options.storage.deviceId,
      this.options.appVersion,
      records,
    );
    if (!ownUpToDate) {
      const serialized = serializeSyncSnapshot({
        writerDeviceId: this.options.storage.deviceId,
        appVersion: this.options.appVersion,
        exportedAt: nowIso,
        records,
      });
      const written = await transport.writeSnapshot(this.options.storage.deviceId, serialized);
      if (signal.aborted || this.disposed) {
        return { status: "aborted" };
      }
      if (!written.ok) {
        return { status: "error", reason: mapProviderError(written.error) };
      }
    }

    let pendingCount = 0;
    if (this.options.runBlobPass) {
      try {
        const blobResult = await this.options.runBlobPass({
          transport,
          storage: this.options.storage,
          folderPath: canonicalPath,
          signal,
          onLibraryChanged: () => {
            this.options.onLibraryChanged?.();
          },
        });
        if (signal.aborted || this.disposed) {
          return { status: "aborted" };
        }
        pendingCount = normalizePendingCount(blobResult?.pendingCount);
      } catch (error) {
        if (signal.aborted || this.disposed) {
          return { status: "aborted" };
        }
        return { status: "error", reason: mapThrownError(error) };
      }
    }

    const ownInvalidFile = ownFile && ownParsed?.status === "invalid" ? 1 : 0;
    const ownSkippedRecords =
      ownFile && ownParsed?.status === "valid" ? ownParsed.skippedRecordCount : 0;
    const corruptRemote =
      applyResult.diagnostics.invalidFileCount - ownInvalidFile > 0 ||
      applyResult.diagnostics.skippedRecordCount - ownSkippedRecords > 0;
    return { status: "completed", canonicalPath, pendingCount, corruptRemote };
  }

  private applyErrorState(
    folderPath: string,
    reason: SyncErrorReason,
    lastSyncedAt: string | null,
    pendingCount: number,
  ): void {
    if (this.disposed) {
      return;
    }
    if (this.options.settingsStore.get().storage.syncPaused) {
      this.updateState({
        phase: "paused",
        connectedFolderPath: folderPath,
        lastSyncedAt,
        pendingCount,
        errorReason: null,
      });
      return;
    }
    this.updateState({
      phase: "error",
      connectedFolderPath: folderPath,
      lastSyncedAt,
      pendingCount,
      errorReason: reason,
    });
  }

  private restoreState(state: SyncStateSnapshot): void {
    this.updateState(state);
  }

  private updateState(patch: Partial<SyncStateSnapshot>): void {
    const next: SyncStateSnapshot = { ...this.state, ...patch };
    if (sameState(this.state, next)) {
      return;
    }
    this.state = next;
    const snapshot = this.getSyncState();
    for (const listener of [...this.listeners]) {
      try {
        listener(snapshot);
      } catch {
        // State listeners must not break sync lifecycle transitions.
      }
    }
  }

  private scheduleDebounce(): void {
    this.clearDebounceTimer();
    this.debounceTimer = this.timers.setTimeout(() => {
      this.debounceTimer = null;
      if (this.disposed || this.restoreHold) {
        return;
      }
      const storage = this.options.settingsStore.get().storage;
      if (storage.syncFolderPath === null || storage.syncPaused) {
        return;
      }
      void this.startCycle();
    }, LIBRARY_SYNC_DEBOUNCE_MS);
  }

  private clearDebounceTimer(): void {
    if (this.debounceTimer === null) {
      return;
    }
    this.timers.clearTimeout(this.debounceTimer);
    this.debounceTimer = null;
  }

  private abortCurrentWork(): void {
    const cycle = this.cycle;
    this.cycle = null;
    cycle?.controller.abort();
    const connectOperation = this.connectOperation;
    this.connectOperation = null;
    connectOperation?.controller.abort();
    const transport = this.activeTransport;
    this.activeTransport = null;
    if (transport) {
      void this.disposeTransport(transport);
    }
  }

  private disposeTransport(transport: SyncTransport): Promise<void> {
    const existing = this.transportDisposals.get(transport);
    if (existing) {
      return existing;
    }
    let disposal: Promise<void>;
    try {
      disposal = Promise.resolve(transport.dispose?.()).then(
        () => undefined,
        () => undefined,
      );
    } catch {
      disposal = Promise.resolve();
    }
    this.transportDisposals.set(transport, disposal);
    this.pendingDisposals.add(disposal);
    void disposal.finally(() => {
      this.pendingDisposals.delete(disposal);
    });
    return disposal;
  }
}
