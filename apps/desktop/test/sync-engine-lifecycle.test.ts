import { SyncSnapshotSchema, SyncStateSnapshotSchema } from "@tranquility/shared";
import { describe, expect, it } from "vitest";

import { LIBRARY_SYNC_DEBOUNCE_MS } from "../src/main/core/sync-engine.js";

import {
  DEVICE_ID,
  FIXED_NOW,
  FOLDER,
  REMOTE_DEVICE,
  createHarness,
  deferred,
  emptyRecords,
  makeCollection,
  ownSnapshotRecords,
  waitForState,
} from "./helpers/sync-engine-fixtures.js";

describe("sync engine lifecycle", () => {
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

  it("upgrades an unchanged v1 own snapshot to formatVersion 6 and merges v1 and v2 remote records", async () => {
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
    expect(parsed.formatVersion).toBe(6);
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
    harness.world.putSnapshot(FOLDER, REMOTE_DEVICE, remote, 7);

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
});
