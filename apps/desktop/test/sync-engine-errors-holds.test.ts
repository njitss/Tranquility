import type { SyncErrorReason } from "@tranquility/shared";

import { describe, expect, it } from "vitest";

import { ProviderFsError } from "../src/main/core/provider-file-system.js";

import {
  DEVICE_ID,
  FIXED_NOW,
  FOLDER,
  OTHER_FOLDER,
  REMOTE_DEVICE,
  createHarness,
  deferred,
  emptyRecords,
  makeCollection,
  ownSnapshotRecords,
  waitForState,
} from "./helpers/sync-engine-fixtures.js";

describe("sync engine errors holds", () => {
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
