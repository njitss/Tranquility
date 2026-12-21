import type { SyncStateSnapshot } from "@tranquility/shared";
import { SyncSnapshotSchema } from "@tranquility/shared";
import { describe, expect, it } from "vitest";

import { SyncEngine } from "../src/main/core/sync-engine.js";

import { deviceSnapshotFileName, parseSyncSnapshotText } from "../src/main/core/sync-snapshot.js";

import {
  DEVICE_ID,
  FIXED_NOW,
  FOLDER,
  OTHER_FOLDER,
  REMOTE_DEVICE,
  createHarness,
  deferred,
  emptyRecords,
  makeBook,
  makeCollection,
  ownSnapshotRecords,
  waitForState,
} from "./helpers/sync-engine-fixtures.js";

describe("sync engine connect pause", () => {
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
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, remote, 7);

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
    harness.world.putSnapshot(OTHER_FOLDER, REMOTE_DEVICE, emptyRecords(), 7);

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
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, emptyRecords(), 7);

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
});
