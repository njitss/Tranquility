import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  DEV_RELAUNCH_EXIT_CODE,
  SUPERVISOR_SIGNALS,
  createDevSupervisor,
} from "../scripts/dev-supervisor.mjs";

class FakeChild extends EventEmitter {
  public pid = 4242;
  public kill = vi.fn();
}

function createHarness(
  options: {
    terminationTimeoutMs?: number;
    groupPollIntervalMs?: number;
    isProcessGroupAlive?: () => boolean;
    isWorkerGroupAlive?: () => boolean;
    workerPid?: number | null;
    workerPidFile?: string;
    electronExecPath?: string | null;
  } = {},
) {
  const children: FakeChild[] = [];
  const spawnFn = vi.fn(() => {
    const child = new FakeChild();
    children.push(child);
    return child;
  });
  const exit = vi.fn();
  const log = vi.fn();
  const signalProcess = vi.fn();
  const isProcessGroupAlive = vi.fn(() => options.isProcessGroupAlive?.() ?? false);
  const isWorkerGroupAlive = vi.fn(() => options.isWorkerGroupAlive?.() ?? false);
  const readWorkerPid = vi.fn(() => options.workerPid ?? null);
  const removeWorkerPidFile = vi.fn();
  const supervisor = createDevSupervisor({
    spawnFn,
    exit,
    log,
    signalProcess,
    isProcessGroupAlive,
    isWorkerGroupAlive,
    readWorkerPid,
    removeWorkerPidFile,
    workerPidFile: options.workerPidFile,
    electronExecPath: options.electronExecPath,
    terminationTimeoutMs: options.terminationTimeoutMs ?? 1000,
    groupPollIntervalMs: options.groupPollIntervalMs ?? 10,
    command: process.execPath,
    commandArgs: ["electron-vite.js", "dev"],
  });
  return {
    children,
    spawnFn,
    exit,
    log,
    signalProcess,
    isProcessGroupAlive,
    isWorkerGroupAlive,
    readWorkerPid,
    removeWorkerPidFile,
    supervisor,
  };
}

describe("dev supervisor", () => {
  it("spawns electron-vite dev with the dev restart env and restarts on the reload exit code", () => {
    const harness = createHarness();
    harness.supervisor.start();
    expect(harness.spawnFn).toHaveBeenCalledTimes(1);
    expect(harness.spawnFn).toHaveBeenCalledWith(
      process.execPath,
      ["electron-vite.js", "dev"],
      expect.objectContaining({
        stdio: "inherit",
        env: expect.objectContaining({ TRANQUILITY_DEV_RESTART: "1" }),
      }),
    );

    harness.children[0]?.emit("close", DEV_RELAUNCH_EXIT_CODE, null);
    expect(harness.spawnFn).toHaveBeenCalledTimes(2);
    expect(harness.supervisor.restarts).toBe(1);
    expect(harness.exit).not.toHaveBeenCalled();

    harness.children[1]?.emit("close", 0, null);
    expect(harness.exit).toHaveBeenCalledTimes(1);
    expect(harness.exit).toHaveBeenCalledWith(0);
  });

  it("passes the branded dev Electron executable through ELECTRON_EXEC_PATH", () => {
    const harness = createHarness({
      electronExecPath: "/tmp/Tranquility.app/Contents/MacOS/Electron",
    });
    harness.supervisor.start();
    expect(harness.spawnFn).toHaveBeenCalledWith(
      process.execPath,
      ["electron-vite.js", "dev"],
      expect.objectContaining({
        env: expect.objectContaining({
          ELECTRON_EXEC_PATH: "/tmp/Tranquility.app/Contents/MacOS/Electron",
        }),
      }),
    );
  });

  it("omits ELECTRON_EXEC_PATH when dev Electron identity setup is unavailable", () => {
    const child = new FakeChild();
    const spawnFn = vi.fn(() => child);
    const supervisor = createDevSupervisor({
      spawnFn,
      exit: vi.fn(),
      log: vi.fn(),
      env: {},
      electronExecPath: null,
      command: process.execPath,
      commandArgs: ["electron-vite.js", "dev"],
    });
    supervisor.start();
    expect(spawnFn).toHaveBeenCalledWith(
      process.execPath,
      ["electron-vite.js", "dev"],
      expect.objectContaining({
        env: {
          TRANQUILITY_DEV_RESTART: "1",
          TRANQUILITY_WORKER_PID_FILE: expect.any(String),
        },
      }),
    );
  });

  it("resolves the local electron-vite dev CLI by default", () => {
    const child = new FakeChild();
    const spawnFn = vi.fn(() => child);
    const supervisor = createDevSupervisor({
      spawnFn,
      exit: vi.fn(),
      log: vi.fn(),
    });
    supervisor.start();
    const [command, args, options] = spawnFn.mock.calls[0] as unknown as [
      string,
      string[],
      { env: Record<string, string> },
    ];
    expect(command).toBe(process.execPath);
    expect(args[0]).toMatch(/electron-vite[\\/]bin[\\/]electron-vite\.js$/);
    expect(args.slice(1)).toEqual(["dev"]);
    expect(options.env.TRANQUILITY_DEV_RESTART).toBe("1");
    expect(options.env.TRANQUILITY_WORKER_PID_FILE).toContain("tranquility-dev-");
    expect(options.env.TRANQUILITY_WORKER_PID_FILE).toContain("worker.pid");
  });

  it("does not restart on a normal quit exit or spawn error", () => {
    const normal = createHarness();
    normal.supervisor.start();
    normal.children[0]?.emit("close", 0, null);
    expect(normal.spawnFn).toHaveBeenCalledTimes(1);
    expect(normal.exit).toHaveBeenCalledWith(0);

    const failed = createHarness();
    failed.supervisor.start();
    failed.children[0]?.emit("error", new Error("spawn failed"));
    expect(failed.spawnFn).toHaveBeenCalledTimes(1);
    expect(failed.exit).toHaveBeenCalledWith(1);
  });

  it("forwards termination signals to the dev process group, stays alive until the group exits, escalates to SIGKILL, and never restarts", async () => {
    vi.useFakeTimers();
    try {
      let groupAlive = true;
      const harness = createHarness({
        terminationTimeoutMs: 15,
        groupPollIntervalMs: 5,
        isProcessGroupAlive: () => groupAlive,
      });
      harness.supervisor.start();
      const child = harness.children[0];
      if (!child) {
        throw new Error("Expected a child process");
      }
      harness.supervisor.stop("SIGINT");
      expect(harness.signalProcess).toHaveBeenCalledWith(child, "SIGINT", true);

      // electron-vite exits first, but Electron is still in the process group.
      child.emit("close", null, "SIGINT");
      await vi.advanceTimersByTimeAsync(5);
      expect(harness.exit).not.toHaveBeenCalled();
      expect(harness.signalProcess).not.toHaveBeenCalledWith(child, "SIGKILL", true);

      await vi.advanceTimersByTimeAsync(20);
      expect(harness.signalProcess).toHaveBeenCalledWith(child, "SIGKILL", true);
      expect(harness.exit).not.toHaveBeenCalled();

      groupAlive = false;
      await vi.advanceTimersByTimeAsync(5);
      expect(harness.exit).toHaveBeenCalledWith(0);
      expect(harness.spawnFn).toHaveBeenCalledTimes(1);
      expect(harness.supervisor.restarts).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("signals and escalates a surviving detached worker process group alongside the dev group on stop", async () => {
    vi.useFakeTimers();
    try {
      let devAlive = true;
      let workerAlive = true;
      const harness = createHarness({
        terminationTimeoutMs: 15,
        groupPollIntervalMs: 5,
        isProcessGroupAlive: () => devAlive,
        isWorkerGroupAlive: () => workerAlive,
        workerPid: 7777,
      });
      harness.supervisor.start();
      const child = harness.children[0];
      if (!child) {
        throw new Error("Expected a child process");
      }
      harness.supervisor.stop("SIGTERM");
      expect(harness.signalProcess).toHaveBeenCalledWith(child, "SIGTERM", true);
      expect(harness.signalProcess).toHaveBeenCalledWith({ pid: 7777 }, "SIGTERM", true);

      child.emit("close", null, "SIGTERM");
      devAlive = false;
      await vi.advanceTimersByTimeAsync(25);
      expect(harness.signalProcess).toHaveBeenCalledWith({ pid: 7777 }, "SIGKILL", true);
      expect(harness.exit).not.toHaveBeenCalled();

      workerAlive = false;
      await vi.advanceTimersByTimeAsync(5);
      expect(harness.exit).toHaveBeenCalledWith(0);
      expect(harness.removeWorkerPidFile).toHaveBeenCalled();
      expect(harness.spawnFn).toHaveBeenCalledTimes(1);
      expect(harness.supervisor.restarts).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reaps a surviving detached worker group before restarting on the reload exit code", async () => {
    let workerAlive = true;
    const harness = createHarness({
      workerPid: 7777,
      terminationTimeoutMs: 15,
      groupPollIntervalMs: 5,
      isWorkerGroupAlive: () => workerAlive,
    });
    harness.signalProcess.mockImplementation((target: unknown, signal: string) => {
      if (
        target &&
        typeof target === "object" &&
        "pid" in target &&
        (target as { pid?: number }).pid === 7777 &&
        signal === "SIGKILL"
      ) {
        workerAlive = false;
      }
    });
    harness.supervisor.start();
    harness.children[0]?.emit("close", DEV_RELAUNCH_EXIT_CODE, null);

    expect(harness.spawnFn).toHaveBeenCalledTimes(1);
    expect(harness.signalProcess).toHaveBeenCalledWith({ pid: 7777 }, "SIGTERM", true);
    await vi.waitFor(() =>
      expect(harness.signalProcess).toHaveBeenCalledWith({ pid: 7777 }, "SIGKILL", true),
    );
    await vi.waitFor(() => expect(harness.spawnFn).toHaveBeenCalledTimes(2));
    expect(harness.exit).not.toHaveBeenCalled();
    expect(harness.supervisor.restarts).toBe(1);
  });

  it("reaps a surviving detached worker group before exiting on a non-reload child close", async () => {
    let workerAlive = true;
    const harness = createHarness({
      workerPid: 7777,
      terminationTimeoutMs: 15,
      groupPollIntervalMs: 5,
      isWorkerGroupAlive: () => workerAlive,
    });
    harness.signalProcess.mockImplementation((target: unknown, signal: string) => {
      if (
        target &&
        typeof target === "object" &&
        "pid" in target &&
        (target as { pid?: number }).pid === 7777 &&
        signal === "SIGKILL"
      ) {
        workerAlive = false;
      }
    });
    harness.supervisor.start();
    harness.children[0]?.emit("close", 1, null);

    expect(harness.exit).not.toHaveBeenCalled();
    expect(harness.spawnFn).toHaveBeenCalledTimes(1);
    expect(harness.signalProcess).toHaveBeenCalledWith({ pid: 7777 }, "SIGTERM", true);
    await vi.waitFor(() =>
      expect(harness.signalProcess).toHaveBeenCalledWith({ pid: 7777 }, "SIGKILL", true),
    );
    await vi.waitFor(() => expect(harness.exit).toHaveBeenCalledWith(1));
    expect(harness.removeWorkerPidFile).toHaveBeenCalled();
  });

  it("does not signal a stale worker pid whose process group is dead", () => {
    const harness = createHarness({
      workerPid: 7777,
      isProcessGroupAlive: () => false,
      isWorkerGroupAlive: () => false,
    });
    harness.supervisor.start();
    const child = harness.children[0];
    harness.supervisor.stop("SIGTERM");
    expect(harness.signalProcess).toHaveBeenCalledWith(child, "SIGTERM", true);
    expect(harness.signalProcess).not.toHaveBeenCalledWith({ pid: 7777 }, "SIGTERM", true);
    expect(harness.exit).toHaveBeenCalledWith(0);
  });

  it("removes any pre-existing worker pid file before spawning", () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-supervisor-stale-"));
    const pidFile = join(dir, "worker.pid");
    writeFileSync(pidFile, "9999\n", "utf-8");
    try {
      const harness = createHarness({ workerPidFile: pidFile });
      harness.supervisor.start();
      expect(existsSync(pidFile)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("registers SIGHUP handling for terminal close", () => {
    expect(SUPERVISOR_SIGNALS).toEqual(["SIGINT", "SIGTERM", "SIGHUP"]);
  });
});
