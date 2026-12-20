import type {
  UpdateCheckOutcome,
  UpdateReleaseMetadata,
  UpdateStateSnapshot,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import type { UpdateReleaseChecker } from "../src/main/core/update-release-checker.js";
import {
  LAUNCH_CHECK_DELAY_MS,
  UpdateService,
  type UpdateServiceOptions,
  type UpdateServiceTimers,
} from "../src/main/core/update-service.js";

const RELEASE: UpdateReleaseMetadata = {
  version: "0.2.0",
  tag: "v0.2.0",
  title: "Tranquility v0.2.0",
  notes: "Release notes",
  releaseUrl: "https://github.com/njitss/Tranquility/releases/tag/v0.2.0",
  publishedAt: "2026-12-20T12:00:00Z",
};

function createFakeTimers() {
  let nextId = 1;
  const scheduled = new Map<number, { callback: () => void; delayMs: number; cleared: boolean }>();
  const timers: UpdateServiceTimers = {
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

function createService(
  overrides: Partial<UpdateServiceOptions> & { outcome?: UpdateCheckOutcome } = {},
) {
  const { outcome = { status: "up-to-date" }, ...optionOverrides } = overrides;
  const check = vi.fn(async () => outcome);
  const checker: UpdateReleaseChecker = { check };
  const openExternal = vi.fn(async (_url: string) => {});
  const service = new UpdateService({
    currentVersion: "0.1.0",
    isPackaged: true,
    mockMode: false,
    headlessE2e: false,
    env: {},
    checker,
    openExternal,
    ...optionOverrides,
  });
  return { service, check, checker, openExternal };
}

function idleSnapshot(): UpdateStateSnapshot {
  return {
    phase: "idle",
    currentVersion: "0.1.0",
    checkingTrigger: null,
    release: null,
    failure: null,
    disabledReason: null,
  };
}

describe("UpdateService", () => {
  it("starts idle in packaged builds and disabled with the matching reason when gated", () => {
    expect(createService().service.getSnapshot()).toEqual(idleSnapshot());

    expect(createService({ mockMode: true }).service.getSnapshot()).toEqual({
      ...idleSnapshot(),
      phase: "disabled",
      disabledReason: "mock",
    });

    expect(createService({ headlessE2e: true }).service.getSnapshot()).toEqual({
      ...idleSnapshot(),
      phase: "disabled",
      disabledReason: "e2e",
    });

    expect(
      createService({ env: { TRANQUILITY_DISABLE_UPDATE_CHECKS: "1" } }).service.getSnapshot(),
    ).toEqual({
      ...idleSnapshot(),
      phase: "disabled",
      disabledReason: "kill-switch",
    });

    expect(
      createService({ env: { TRANQUILITY_DISABLE_UPDATE_CHECKS: "true" } }).service.getSnapshot(),
    ).toEqual(idleSnapshot());

    expect(createService({ isPackaged: false }).service.getSnapshot()).toEqual(idleSnapshot());
  });

  it("schedules one packaged launch check after the 12-second delay", async () => {
    const fakeTimers = createFakeTimers();
    const { service, check } = createService({ timers: fakeTimers.timers });

    service.scheduleLaunchCheck();
    service.scheduleLaunchCheck();

    expect(fakeTimers.scheduled.size).toBe(1);
    const [entry] = [...fakeTimers.scheduled.values()];
    expect(entry?.delayMs).toBe(LAUNCH_CHECK_DELAY_MS);
    expect(LAUNCH_CHECK_DELAY_MS).toBe(12_000);
    expect(check).not.toHaveBeenCalled();

    fakeTimers.fireAll();
    await Promise.resolve();
    await Promise.resolve();

    expect(check).toHaveBeenCalledTimes(1);
    expect(check.mock.calls[0]?.[0]).toBe("0.1.0");
    expect(check.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);
  });

  it("does not schedule launch checks in normal dev or disabled modes", () => {
    for (const overrides of [
      { isPackaged: false },
      { mockMode: true },
      { headlessE2e: true },
      { env: { TRANQUILITY_DISABLE_UPDATE_CHECKS: "1" } },
    ]) {
      const fakeTimers = createFakeTimers();
      const { service } = createService({ ...overrides, timers: fakeTimers.timers });
      service.scheduleLaunchCheck();
      expect(fakeTimers.scheduled.size).toBe(0);
    }
  });

  it("maps manual check transitions and outcomes with subscriptions", async () => {
    const { service, check } = createService({
      outcome: { status: "update-available", release: RELEASE },
    });
    const snapshots: UpdateStateSnapshot[] = [];
    const unsub = service.onStateChanged((state) => snapshots.push(state));

    const pending = service.checkForUpdates();
    expect(service.getSnapshot()).toEqual({
      ...idleSnapshot(),
      phase: "checking",
      checkingTrigger: "manual",
    });
    await expect(pending).resolves.toEqual({
      ...idleSnapshot(),
      phase: "update-available",
      release: RELEASE,
    });
    expect(check).toHaveBeenCalledTimes(1);
    expect(snapshots).toEqual([
      {
        ...idleSnapshot(),
        phase: "checking",
        checkingTrigger: "manual",
      },
      {
        ...idleSnapshot(),
        phase: "update-available",
        release: RELEASE,
      },
    ]);

    unsub();
    await service.checkForUpdates();
    expect(snapshots).toHaveLength(2);
  });

  it("maps outcome phases and structured failures with the trigger", async () => {
    const upToDate = createService({ outcome: { status: "up-to-date" } });
    await expect(upToDate.service.checkForUpdates()).resolves.toEqual({
      ...idleSnapshot(),
      phase: "up-to-date",
    });

    const unavailable = createService({
      outcome: { status: "unavailable", reason: "rate-limited" },
    });
    await expect(unavailable.service.checkForUpdates()).resolves.toEqual({
      ...idleSnapshot(),
      phase: "unavailable",
      failure: { reason: "rate-limited", trigger: "manual" },
    });

    const throwing = createService();
    throwing.check.mockRejectedValueOnce(new Error("boom"));
    await expect(throwing.service.checkForUpdates()).resolves.toEqual({
      ...idleSnapshot(),
      phase: "unavailable",
      failure: { reason: "network", trigger: "manual" },
    });
  });

  it("coalesces concurrent check triggers without another request", async () => {
    let resolveOutcome: ((outcome: UpdateCheckOutcome) => void) | null = null;
    const check = vi.fn(
      () =>
        new Promise<UpdateCheckOutcome>((resolve) => {
          resolveOutcome = resolve;
        }),
    );
    const { service } = createService({ checker: { check } });

    const first = service.checkForUpdates();
    const second = service.checkForUpdates();
    expect(check).toHaveBeenCalledTimes(1);
    expect(service.getSnapshot()).toEqual({
      ...idleSnapshot(),
      phase: "checking",
      checkingTrigger: "manual",
    });

    resolveOutcome?.({ status: "up-to-date" });
    await expect(Promise.all([first, second])).resolves.toEqual([
      { ...idleSnapshot(), phase: "up-to-date" },
      { ...idleSnapshot(), phase: "up-to-date" },
    ]);
  });

  it("promotes the reporting trigger to manual when a manual check coalesces into an automatic check", async () => {
    const fakeTimers = createFakeTimers();
    let resolveOutcome: ((outcome: UpdateCheckOutcome) => void) | null = null;
    const check = vi.fn(
      () =>
        new Promise<UpdateCheckOutcome>((resolve) => {
          resolveOutcome = resolve;
        }),
    );
    const { service } = createService({ checker: { check }, timers: fakeTimers.timers });
    const snapshots: UpdateStateSnapshot[] = [];
    service.onStateChanged((state) => snapshots.push(state));

    service.scheduleLaunchCheck();
    fakeTimers.fireAll();
    expect(service.getSnapshot()).toEqual({
      ...idleSnapshot(),
      phase: "checking",
      checkingTrigger: "automatic",
    });

    const manual = service.checkForUpdates();
    expect(check).toHaveBeenCalledTimes(1);
    expect(service.getSnapshot()).toEqual({
      ...idleSnapshot(),
      phase: "checking",
      checkingTrigger: "manual",
    });
    expect(snapshots).toContainEqual({
      ...idleSnapshot(),
      phase: "checking",
      checkingTrigger: "manual",
    });

    resolveOutcome?.({ status: "unavailable", reason: "timeout" });
    await expect(manual).resolves.toEqual({
      ...idleSnapshot(),
      phase: "unavailable",
      failure: { reason: "timeout", trigger: "manual" },
    });
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("keeps manual checks available in normal dev while disabled modes no-op", async () => {
    const dev = createService({ isPackaged: false });
    await expect(dev.service.checkForUpdates()).resolves.toEqual({
      ...idleSnapshot(),
      phase: "up-to-date",
    });
    expect(dev.check).toHaveBeenCalledTimes(1);

    for (const [overrides, reason] of [
      [{ mockMode: true }, "mock"],
      [{ headlessE2e: true }, "e2e"],
      [{ env: { TRANQUILITY_DISABLE_UPDATE_CHECKS: "1" } }, "kill-switch"],
    ] as const) {
      const gated = createService(overrides);
      const listener = vi.fn();
      gated.service.onStateChanged(listener);
      await expect(gated.service.checkForUpdates()).resolves.toEqual({
        ...idleSnapshot(),
        phase: "disabled",
        disabledReason: reason,
      });
      expect(gated.check).not.toHaveBeenCalled();
      expect(listener).not.toHaveBeenCalled();
    }
  });

  it("marks launch-triggered failures with the automatic trigger", async () => {
    const fakeTimers = createFakeTimers();
    const { service, check } = createService({
      timers: fakeTimers.timers,
      outcome: { status: "unavailable", reason: "timeout" },
    });

    service.scheduleLaunchCheck();
    fakeTimers.fireAll();
    await Promise.resolve();
    await Promise.resolve();

    expect(service.getSnapshot()).toEqual({
      ...idleSnapshot(),
      phase: "unavailable",
      failure: { reason: "timeout", trigger: "automatic" },
    });
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("clears the launch timer when a manual check supersedes it or on dispose", async () => {
    const supersededTimers = createFakeTimers();
    const superseded = createService({
      timers: supersededTimers.timers,
      outcome: { status: "update-available", release: RELEASE },
    });
    superseded.service.scheduleLaunchCheck();
    expect(supersededTimers.scheduled.size).toBe(1);

    await superseded.service.checkForUpdates();
    expect(supersededTimers.scheduled.size).toBe(0);
    supersededTimers.fireAll();
    expect(superseded.check).toHaveBeenCalledTimes(1);
    expect(superseded.check.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);

    const disposedTimers = createFakeTimers();
    const disposed = createService({ timers: disposedTimers.timers });
    disposed.service.scheduleLaunchCheck();
    disposed.service.dispose();
    expect(disposedTimers.scheduled.size).toBe(0);
    disposedTimers.fireAll();
    expect(disposed.check).not.toHaveBeenCalled();
  });

  it("suppresses a later launch schedule when a manual check already ran", async () => {
    const fakeTimers = createFakeTimers();
    const { service, check } = createService({ timers: fakeTimers.timers });

    await service.checkForUpdates();
    service.scheduleLaunchCheck();
    expect(fakeTimers.scheduled.size).toBe(0);

    fakeTimers.fireAll();
    await Promise.resolve();
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("never offers an equal or older release and rejects malformed release versions", async () => {
    const equal = createService({
      currentVersion: "0.2.0",
      outcome: {
        status: "update-available",
        release: { ...RELEASE, version: "0.2.0", tag: "v0.2.0" },
      },
    });
    await expect(equal.service.checkForUpdates()).resolves.toEqual({
      ...idleSnapshot(),
      currentVersion: "0.2.0",
      phase: "up-to-date",
    });

    const downgrade = createService({
      currentVersion: "0.3.0",
      outcome: {
        status: "update-available",
        release: { ...RELEASE, version: "0.2.9", tag: "v0.2.9" },
      },
    });
    await expect(downgrade.service.checkForUpdates()).resolves.toEqual({
      ...idleSnapshot(),
      currentVersion: "0.3.0",
      phase: "up-to-date",
    });

    const malformed = createService({
      outcome: { status: "update-available", release: { ...RELEASE, version: "not-semver" } },
    });
    await expect(malformed.service.checkForUpdates()).resolves.toEqual({
      ...idleSnapshot(),
      phase: "unavailable",
      failure: { reason: "malformed-response", trigger: "manual" },
    });
  });

  it("records completed attempt time through the injected clock without persisting it", async () => {
    const clock = vi.fn(() => new Date("2026-12-20T12:34:00.000Z"));
    const first = createService({
      outcome: { status: "update-available", release: RELEASE },
      clock,
    });
    expect(first.service.getLastCheckedAt()).toBeNull();
    await first.service.checkForUpdates();
    expect(clock).toHaveBeenCalledTimes(1);
    expect(first.service.getLastCheckedAt()).toBe("2026-12-20T12:34:00.000Z");
    expect(first.service.getSnapshot().phase).toBe("update-available");

    const failed = createService({
      outcome: { status: "unavailable", reason: "http-error" },
      clock,
    });
    await failed.service.checkForUpdates();
    expect(failed.service.getLastCheckedAt()).toBe("2026-12-20T12:34:00.000Z");

    const second = createService();
    expect(second.service.getSnapshot()).toEqual(idleSnapshot());
    expect(second.service.getLastCheckedAt()).toBeNull();
  });

  it("opens only the stored allowlisted release URL during update-available and swallows failures", async () => {
    const opened: string[] = [];
    const { service, openExternal } = createService({
      outcome: { status: "update-available", release: RELEASE },
      openExternal: (url) => {
        opened.push(url);
      },
    });

    await service.openUpdateRelease();
    expect(openExternal).not.toHaveBeenCalled();

    await service.checkForUpdates();
    await service.openUpdateRelease();
    expect(opened).toEqual([RELEASE.releaseUrl]);

    const fallback = createService({
      outcome: {
        status: "update-available",
        release: { ...RELEASE, releaseUrl: "https://github.com/njitss/Tranquility/releases" },
      },
    });
    await fallback.service.checkForUpdates();
    await fallback.service.openUpdateRelease();
    expect(fallback.openExternal).toHaveBeenCalledWith(
      "https://github.com/njitss/Tranquility/releases",
    );

    const rendererIgnoringOpener = vi.fn(async () => {});
    const ignoringRendererUrl = createService({
      outcome: { status: "update-available", release: RELEASE },
      openExternal: rendererIgnoringOpener,
    });
    await ignoringRendererUrl.service.checkForUpdates();
    await (ignoringRendererUrl.service.openUpdateRelease as (...args: unknown[]) => Promise<void>)(
      "https://evil.example",
    );
    expect(rendererIgnoringOpener).toHaveBeenCalledTimes(1);
    expect(rendererIgnoringOpener).toHaveBeenCalledWith(RELEASE.releaseUrl);

    for (const releaseUrl of [
      "http://github.com/njitss/Tranquility/releases/tag/v0.2.0",
      "https://evil.example/njitss/Tranquility/releases/tag/v0.2.0",
      "https://github.com:443/njitss/Tranquility/releases/tag/v0.2.0",
      "https://user@github.com/njitss/Tranquility/releases/tag/v0.2.0",
      "https://github.com/other/repo/releases/tag/v0.2.0",
      "not a url",
    ]) {
      const invalid = createService({
        outcome: { status: "update-available", release: { ...RELEASE, releaseUrl } },
      });
      await invalid.service.checkForUpdates();
      await invalid.service.openUpdateRelease();
      expect(invalid.openExternal).not.toHaveBeenCalled();
    }

    const rejected = createService({
      outcome: { status: "update-available", release: RELEASE },
      openExternal: vi.fn(async () => {
        throw new Error("no browser");
      }),
    });
    await rejected.service.checkForUpdates();
    await expect(rejected.service.openUpdateRelease()).resolves.toBeUndefined();

    const throwing = createService({
      outcome: { status: "update-available", release: RELEASE },
      openExternal: () => {
        throw new Error("sync failure");
      },
    });
    await throwing.service.checkForUpdates();
    await expect(throwing.service.openUpdateRelease()).resolves.toBeUndefined();
  });

  it("aborts in-flight checks and suppresses updates after dispose", async () => {
    let capturedSignal: AbortSignal | null = null;
    const check = vi.fn(
      (_version: string, signal: AbortSignal) =>
        new Promise<UpdateCheckOutcome>((resolve) => {
          capturedSignal = signal;
          signal.addEventListener("abort", () => {
            resolve({ status: "update-available", release: RELEASE });
          });
        }),
    );
    const { service } = createService({ checker: { check } });
    const listener = vi.fn();
    service.onStateChanged(listener);

    const pending = service.checkForUpdates();
    expect(service.getSnapshot().phase).toBe("checking");
    const emissionsBeforeDispose = listener.mock.calls.length;

    service.dispose();
    expect(capturedSignal?.aborted).toBe(true);
    await expect(pending).resolves.toEqual({
      ...idleSnapshot(),
      phase: "checking",
      checkingTrigger: "manual",
    });
    expect(listener).toHaveBeenCalledTimes(emissionsBeforeDispose);
    expect(service.getSnapshot().phase).toBe("checking");

    const lateListener = vi.fn();
    service.onStateChanged(lateListener);
    service.dispose();
    expect(lateListener).not.toHaveBeenCalled();
  });

  it("returns cloned snapshots that callers cannot mutate internally", async () => {
    const { service } = createService({
      outcome: { status: "update-available", release: RELEASE },
    });
    await service.checkForUpdates();

    const snapshot = service.getSnapshot();
    snapshot.phase = "idle";
    if (snapshot.release) {
      snapshot.release.version = "9.9.9";
    }

    expect(service.getSnapshot().phase).toBe("update-available");
    expect(service.getSnapshot().release?.version).toBe("0.2.0");
  });
});
