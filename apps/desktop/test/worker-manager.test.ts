import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { WorkerManager, resolvePythonInvocation } from "../src/main/core/worker-manager.js";

class FakeChildProcess extends EventEmitter {
  public pid = 98765;
  public exitCode: number | null = null;
  public signalCode: NodeJS.Signals | null = null;
  public stderr = new EventEmitter();
  public killSignals: Array<NodeJS.Signals | number | undefined> = [];

  kill(signal?: NodeJS.Signals | number): boolean {
    this.killSignals.push(signal);
    this.signalCode = (typeof signal === "string" ? signal : "SIGTERM") as NodeJS.Signals;
    this.emit("exit", null, this.signalCode);
    return true;
  }
}

describe("WorkerManager", () => {
  it("spawns worker with shell: false, argument array, and env bearer token", async () => {
    const fakeChild = new FakeChildProcess();
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const fetchFn = vi.fn(
      async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 }),
    );

    const manager = new WorkerManager({
      inferenceDir: "/tmp/nonexistent-inference",
      mockMode: true,
      pythonBin: "/usr/bin/python3",
      spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
      allocatePortFn: async () => 19123,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    const info = await manager.start();
    expect(info.baseUrl).toBe("http://127.0.0.1:19123");
    expect(info.managed).toBe(true);
    expect(info.pid).toBe(98765);
    expect(info.token).toHaveLength(64);

    expect(spawnFn).toHaveBeenCalledTimes(1);
    const [cmd, args, opts] = spawnFn.mock.calls[0] as unknown as [
      string,
      string[],
      { shell: boolean; stdio: unknown; env: Record<string, string> },
    ];
    expect(cmd).toBe("/usr/bin/python3");
    expect(args).toEqual([
      "-m",
      "tranquility_inference",
      "--host",
      "127.0.0.1",
      "--port",
      "19123",
      "--mock-mode",
    ]);
    expect(args.join(" ")).not.toContain(info.token);
    expect(opts.shell).toBe(false);
    expect(opts.stdio).toEqual(["ignore", "ignore", "pipe"]);
    expect(opts.env.TRANQUILITY_WORKER_TOKEN).toBe(info.token);
    expect(opts.env.TRANQUILITY_MOCK_MODE).toBe("1");

    await manager.stop();
    expect(fakeChild.killSignals).toEqual(["SIGTERM"]);
    expect(manager.getInfo()).toBeNull();
  });

  it("supports attaching to an existing worker without spawning", async () => {
    const spawnFn = vi.fn();
    const fetchFn = vi.fn(
      async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 }),
    );

    const manager = new WorkerManager({
      inferenceDir: "/tmp/inference",
      mockMode: true,
      attachUrl: "http://127.0.0.1:8765/",
      attachToken: "dev-token",
      spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    const info = await manager.start();
    expect(info).toEqual({
      baseUrl: "http://127.0.0.1:8765",
      token: "dev-token",
      managed: false,
      pid: null,
    });
    expect(fetchFn).toHaveBeenCalledWith("http://127.0.0.1:8765/health", {
      headers: { Authorization: "Bearer dev-token" },
    });
    expect(spawnFn).not.toHaveBeenCalled();
  });

  it("falls back to uv invocation when no venv python exists", () => {
    const resolved = resolvePythonInvocation("/tmp/definitely-no-venv-here");
    expect(resolved.command).toBe("uv");
    expect(resolved.prefixArgs).toEqual([
      "run",
      "--directory",
      "/tmp/definitely-no-venv-here",
      "python",
    ]);
  });

  it("rejects start cleanly when child emits a spawn error", async () => {
    const fakeChild = new FakeChildProcess();
    (fakeChild as unknown as { pid: number | undefined }).pid = undefined;
    const spawnFn = vi.fn(() => {
      queueMicrotask(() => {
        fakeChild.emit(
          "error",
          Object.assign(new Error("spawn /missing ENOENT"), { code: "ENOENT" }),
        );
      });
      return fakeChild as unknown as ChildProcess;
    });
    const fetchFn = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });

    const manager = new WorkerManager({
      inferenceDir: "/tmp/inference",
      mockMode: true,
      pythonBin: "/missing",
      startupTimeoutMs: 5_000,
      spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
      allocatePortFn: async () => 19124,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    await expect(manager.start()).rejects.toThrow("ENOENT");
    expect(manager.getInfo()).toBeNull();
  });

  it("resolves stop immediately when child has no pid", async () => {
    const fakeChild = new FakeChildProcess();
    (fakeChild as unknown as { pid: number | undefined }).pid = undefined;
    fakeChild.kill = vi.fn(() => false);
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const fetchFn = vi.fn(
      async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 }),
    );

    const manager = new WorkerManager({
      inferenceDir: "/tmp/inference",
      mockMode: true,
      pythonBin: "/usr/bin/python3",
      shutdownTimeoutMs: 5_000,
      spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
      allocatePortFn: async () => 19125,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    await manager.start();
    await manager.stop();
    expect(fakeChild.kill).not.toHaveBeenCalled();
  });

  it("escalates SIGTERM to SIGKILL and resolves even if exit never fires", async () => {
    const fakeChild = new FakeChildProcess();
    fakeChild.kill = vi.fn((signal?: NodeJS.Signals | number) => {
      fakeChild.killSignals.push(signal);
      return true;
    });
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const fetchFn = vi.fn(
      async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 }),
    );

    const manager = new WorkerManager({
      inferenceDir: "/tmp/inference",
      mockMode: true,
      pythonBin: "/usr/bin/python3",
      shutdownTimeoutMs: 50,
      spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
      allocatePortFn: async () => 19126,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    await manager.start();
    await manager.stop();
    expect(fakeChild.killSignals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(manager.getInfo()).toBeNull();
  });
});
