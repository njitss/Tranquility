import {
  type AppSettings,
  SYNC_SNAPSHOT_FORMAT_VERSION,
  type SyncConnectErrorReason,
  type SyncConnectResult,
  type SyncErrorReason,
  type SyncStateSnapshot,
} from "@tranquility/shared";
import type {
  BlobKind,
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
  scanBlobs?(kind: BlobKind): Promise<BlobScanResult>;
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

export type GoogleDriveSyncTransportFactory = (context: SyncTransportContext) => SyncTransport;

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
  createGoogleDriveTransport?: GoogleDriveSyncTransportFactory;
  runBlobPass?: SyncBlobPassHook;
  clock?: () => Date;
  timers?: SyncEngineTimers;
  onLibraryChanged?: () => void;
}

type StorageConnection =
  | { readonly provider: "local-folder"; readonly folderPath: string; readonly key: string }
  | { readonly provider: "google-drive"; readonly key: string };

function localFolderConnection(folderPath: string): StorageConnection {
  return { provider: "local-folder", folderPath, key: `local-folder:${folderPath}` };
}

const GOOGLE_DRIVE_CONNECTION: StorageConnection = {
  provider: "google-drive",
  key: "google-drive",
};

function connectionFromStorage(storage: AppSettings["storage"]): StorageConnection | null {
  if (storage.syncProvider === "google-drive" && storage.googleDriveConnection != null) {
    return GOOGLE_DRIVE_CONNECTION;
  }
  if (storage.syncFolderPath !== null) {
    return localFolderConnection(storage.syncFolderPath);
  }
  return null;
}

function connectionStateFields(
  connection: StorageConnection | null,
): Pick<SyncStateSnapshot, "connectedFolderPath" | "connectedProvider"> {
  if (connection?.provider === "local-folder") {
    return { connectedFolderPath: connection.folderPath, connectedProvider: undefined };
  }
  if (connection?.provider === "google-drive") {
    return { connectedFolderPath: null, connectedProvider: "google-drive" };
  }
  return { connectedFolderPath: null, connectedProvider: undefined };
}

function withoutUndefinedProvider(state: SyncStateSnapshot): SyncStateSnapshot {
  if (state.connectedProvider !== undefined) {
    return state;
  }
  const { connectedProvider: _connectedProvider, ...rest } = state;
  return rest;
}

function connectionFromState(state: SyncStateSnapshot): StorageConnection | null {
  if (state.connectedProvider === "google-drive") {
    return GOOGLE_DRIVE_CONNECTION;
  }
  if (state.connectedFolderPath !== null) {
    return localFolderConnection(state.connectedFolderPath);
  }
  return null;
}

function sameConnection(left: StorageConnection | null, right: StorageConnection | null): boolean {
  return left?.key === right?.key;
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
    a.connectedProvider === b.connectedProvider &&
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
    const connection = connectionFromStorage(storage);
    this.state = withoutUndefinedProvider({
      phase: connection === null ? "not-connected" : storage.syncPaused ? "paused" : "synced",
      ...connectionStateFields(connection),
      lastSyncedAt: storage.lastSyncedAt,
      pendingCount: 0,
      errorReason: null,
    });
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
    const connection = connectionFromStorage(storage);
    if (connection === null) {
      this.updateState({
        ...connectionStateFields(null),
        phase: "not-connected",
        lastSyncedAt: storage.lastSyncedAt,
        pendingCount: 0,
        errorReason: null,
      });
      return;
    }
    if (storage.syncPaused) {
      this.updateState({
        ...connectionStateFields(connection),
        phase: "paused",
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
    if (connectionFromStorage(storage) === null || storage.syncPaused) {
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
    if (connectionFromStorage(storage) === null || storage.syncPaused) {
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
    if (connectionFromStorage(storage) === null || storage.syncPaused) {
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
        if (shouldRun && connectionFromStorage(storage) !== null && !storage.syncPaused) {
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
    const connection = connectionFromStorage(storage);
    if (connection === null) {
      return {
        ...connectionStateFields(null),
        phase: "not-connected",
        lastSyncedAt: storage.lastSyncedAt,
        pendingCount: 0,
        errorReason: null,
      };
    }
    if (storage.syncPaused) {
      return {
        ...connectionStateFields(connection),
        phase: "paused",
        lastSyncedAt: storage.lastSyncedAt ?? fallback.lastSyncedAt,
        pendingCount: fallback.pendingCount,
        errorReason: null,
      };
    }
    if (sameConnection(connectionFromState(fallback), connection) && fallback.phase === "error") {
      return {
        ...fallback,
        ...connectionStateFields(connection),
        lastSyncedAt: storage.lastSyncedAt ?? fallback.lastSyncedAt,
      };
    }
    return {
      ...connectionStateFields(connection),
      phase: "synced",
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
    const connection = connectionFromStorage(storage);
    if (connection === null) {
      this.updateState({
        ...connectionStateFields(null),
        phase: "not-connected",
        lastSyncedAt: storage.lastSyncedAt,
        pendingCount: 0,
        errorReason: null,
      });
      return;
    }
    if (storage.syncPaused) {
      this.updateState({
        ...connectionStateFields(connection),
        phase: "paused",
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
    const connection = connectionFromStorage(storage);
    if (connection === null) {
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
        ...connectionStateFields(connection),
        phase: "paused",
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
    return this.connectConnection(localFolderConnection(folderPath));
  }

  async connectGoogleDrive(options: { signal?: AbortSignal } = {}): Promise<SyncConnectResult> {
    return this.connectConnection(GOOGLE_DRIVE_CONNECTION, options.signal);
  }

  private async connectConnection(
    connection: StorageConnection,
    externalSignal?: AbortSignal,
  ): Promise<SyncConnectResult> {
    if (this.disposed || this.restoreHold || this.exportHoldDepth > 0) {
      return { status: "error", reason: "folder-unavailable" };
    }
    this.abortCurrentWork();
    this.clearDebounceTimer();
    this.dirty = false;
    this.connectionEpoch += 1;
    const previousState = this.restorableState();
    const previousConnection = connectionFromStorage(this.options.settingsStore.get().storage);
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    if (externalSignal?.aborted) {
      controller.abort();
    } else {
      externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
    }
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    this.connectOperation = { controller, done };
    try {
      return await this.runConnectConnection(
        connection,
        controller,
        previousState,
        previousConnection,
      );
    } finally {
      externalSignal?.removeEventListener("abort", onExternalAbort);
      if (this.connectOperation?.controller === controller) {
        this.connectOperation = null;
      }
      resolveDone();
    }
  }

  private createTransportForConnection(
    connection: StorageConnection,
    context: SyncTransportContext,
  ): SyncTransport {
    if (connection.provider === "google-drive") {
      if (!this.options.createGoogleDriveTransport) {
        throw new Error("Google Drive sync transport is unavailable.");
      }
      return this.options.createGoogleDriveTransport(context);
    }
    return this.options.createTransport(connection.folderPath, context);
  }

  private persistConnectSettings(
    connection: StorageConnection,
    nowIso: string,
    includeLastSyncedAt: boolean,
  ): void {
    const storage = this.options.settingsStore.get().storage;
    if (connection.provider === "google-drive") {
      const patch: Partial<AppSettings["storage"]> = {
        syncFolderPath: null,
        syncProvider: "google-drive",
        googleDriveConnection: { connectedAt: nowIso },
      };
      if (includeLastSyncedAt) {
        patch.lastSyncedAt = nowIso;
      }
      this.options.settingsStore.update({ storage: patch });
      return;
    }
    const patch: Partial<AppSettings["storage"]> = {
      syncFolderPath: connection.folderPath,
    };
    if (storage.syncProvider !== undefined || storage.googleDriveConnection !== undefined) {
      patch.syncProvider = null;
      patch.googleDriveConnection = null;
    }
    if (includeLastSyncedAt) {
      patch.lastSyncedAt = nowIso;
    }
    this.options.settingsStore.update({ storage: patch });
  }

  private async runConnectConnection(
    connection: StorageConnection,
    controller: AbortController,
    previousState: SyncStateSnapshot,
    previousConnection: StorageConnection | null,
  ): Promise<SyncConnectResult> {
    const signal = controller.signal;
    let transport: SyncTransport | null = null;
    let abortListener: (() => void) | null = null;
    let result: SyncConnectResult = { status: "error", reason: "folder-unavailable" };
    let connectedConnection: StorageConnection | null = null;
    let shouldFollowUp = false;
    let keepGuardForFollowUp = false;
    const fail = (failure: SyncConnectResult): SyncConnectResult => {
      this.dirty = false;
      return failure;
    };
    try {
      transport = this.createTransportForConnection(connection, { signal });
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
            const validatedConnection =
              connection.provider === "local-folder"
                ? localFolderConnection(validatedPath)
                : connection;
            this.updateState({
              ...connectionStateFields(validatedConnection),
              phase: "syncing",
              errorReason: null,
            });
          }
        },
      );
      const ownsConnect = this.connectOperation?.controller === controller;
      if (this.disposed || signal.aborted || outcome.status === "aborted" || !ownsConnect) {
        if (!this.disposed && ownsConnect) {
          this.restoreState(previousState);
        }
        return fail({ status: "error", reason: "folder-unavailable" });
      }
      if (outcome.status === "error") {
        this.restoreState(previousState);
        return fail({ status: "error", reason: outcome.reason });
      }
      const resolvedConnection =
        connection.provider === "local-folder"
          ? localFolderConnection(outcome.canonicalPath)
          : connection;
      if (outcome.status === "newer-format") {
        if (sameConnection(previousConnection, resolvedConnection)) {
          this.updateState({
            ...connectionStateFields(resolvedConnection),
            phase: "error",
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
          this.persistConnectSettings(resolvedConnection, now, false);
        } catch {
          this.restoreState(previousState);
          return fail({ status: "error", reason: "write-failed" });
        }
        const paused = this.options.settingsStore.get().storage.syncPaused;
        this.updateState({
          ...connectionStateFields(resolvedConnection),
          phase: paused ? "paused" : "error",
          lastSyncedAt: previousState.lastSyncedAt,
          pendingCount: outcome.pendingCount,
          errorReason: paused ? null : "corrupt-remote",
        });
        result = { status: "connected" };
        connectedConnection = resolvedConnection;
        shouldFollowUp = true;
        keepGuardForFollowUp = true;
      } else {
        try {
          this.persistConnectSettings(resolvedConnection, now, true);
        } catch {
          this.restoreState(previousState);
          return fail({ status: "error", reason: "write-failed" });
        }
        const paused = this.options.settingsStore.get().storage.syncPaused;
        this.updateState({
          ...connectionStateFields(resolvedConnection),
          phase: paused ? "paused" : "synced",
          lastSyncedAt: now,
          pendingCount: outcome.pendingCount,
          errorReason: null,
        });
        result = { status: "connected" };
        connectedConnection = resolvedConnection;
        shouldFollowUp = true;
        keepGuardForFollowUp = true;
      }
    } catch (error) {
      if (!this.disposed && (!signal.aborted || this.connectOperation?.controller === controller)) {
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
    if (shouldFollowUp && !this.disposed && connectedConnection !== null) {
      const storage = this.options.settingsStore.get().storage;
      if (
        sameConnection(connectionFromStorage(storage), connectedConnection) &&
        !storage.syncPaused &&
        this.dirty
      ) {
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

  async abortActiveSyncWork(): Promise<void> {
    if (this.disposed || this.restoreHold) {
      return;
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
  }

  async disconnectSyncFolder(): Promise<SyncStateSnapshot> {
    if (this.disposed || this.restoreHold) {
      return this.getSyncState();
    }
    await this.abortActiveSyncWork();
    const storage = this.options.settingsStore.get().storage;
    const patch: Partial<AppSettings["storage"]> = {
      syncFolderPath: null,
      syncPaused: false,
      lastSyncedAt: null,
    };
    if (storage.syncProvider !== undefined || storage.googleDriveConnection !== undefined) {
      patch.syncProvider = null;
      patch.googleDriveConnection = null;
    }
    this.options.settingsStore.update({ storage: patch });
    this.updateState({
      ...connectionStateFields(null),
      phase: "not-connected",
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
    if (connectionFromStorage(storage) === null || storage.syncPaused) {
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
      const connection = connectionFromStorage(storage);
      if (connection === null || storage.syncPaused) {
        break;
      }
      this.dirty = false;
      this.updateState({
        ...connectionStateFields(connection),
        phase: "syncing",
        errorReason: null,
      });
      const now = this.clock().toISOString();
      let transport: SyncTransport | null = null;
      let outcome: PassOutcome;
      try {
        transport = this.createTransportForConnection(connection, { signal });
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
        !sameConnection(connectionFromStorage(this.options.settingsStore.get().storage), connection)
      ) {
        break;
      }
      if (outcome.status === "newer-format") {
        this.dirty = false;
        this.releaseCycle(controller);
        this.applyErrorState(connection, "newer-format", lastSyncedAt, pendingCount);
        break;
      }
      if (outcome.status === "error") {
        this.dirty = false;
        this.releaseCycle(controller);
        this.applyErrorState(
          connection,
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
        this.applyErrorState(connection, "corrupt-remote", lastSyncedAt, pendingCount);
        break;
      }
      try {
        this.options.settingsStore.update({ storage: { lastSyncedAt: now } });
      } catch {
        this.dirty = false;
        this.releaseCycle(controller);
        this.applyErrorState(connection, "write-failed", lastSyncedAt, pendingCount);
        break;
      }
      lastSyncedAt = now;
      const latest = this.options.settingsStore.get().storage;
      if (
        !sameConnection(connectionFromStorage(latest), connection) ||
        this.connectionEpoch !== runEpoch
      ) {
        break;
      }
      const shouldRerun =
        this.dirty && connectionFromStorage(latest) !== null && !latest.syncPaused;
      if (shouldRerun) {
        this.updateState({
          ...connectionStateFields(connection),
          phase: "syncing",
          lastSyncedAt,
          pendingCount,
          errorReason: null,
        });
        continue;
      }
      this.releaseCycle(controller);
      if (latest.syncPaused) {
        this.updateState({
          ...connectionStateFields(connection),
          phase: "paused",
          lastSyncedAt,
          pendingCount,
          errorReason: null,
        });
      } else {
        this.updateState({
          ...connectionStateFields(connection),
          phase: "synced",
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
    connection: StorageConnection,
    reason: SyncErrorReason,
    lastSyncedAt: string | null,
    pendingCount: number,
  ): void {
    if (this.disposed) {
      return;
    }
    if (this.options.settingsStore.get().storage.syncPaused) {
      this.updateState({
        ...connectionStateFields(connection),
        phase: "paused",
        lastSyncedAt,
        pendingCount,
        errorReason: null,
      });
      return;
    }
    this.updateState({
      ...connectionStateFields(connection),
      phase: "error",
      lastSyncedAt,
      pendingCount,
      errorReason: reason,
    });
  }

  private restoreState(state: SyncStateSnapshot): void {
    this.commitState({ ...state });
  }

  private updateState(patch: Partial<SyncStateSnapshot>): void {
    this.commitState({ ...this.state, ...patch });
  }

  private commitState(nextState: SyncStateSnapshot): void {
    const next = withoutUndefinedProvider(nextState);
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
      if (connectionFromStorage(storage) === null || storage.syncPaused) {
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
