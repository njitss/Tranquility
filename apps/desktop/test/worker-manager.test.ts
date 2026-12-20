import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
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

  it("spawns a bundled runtime worker with isolated PYTHONPATH and environment", async () => {
    const bundledDir = mkdtempSync(join(tmpdir(), "tranquility-wm-bundled-spawn-"));
    const previousPythonPath = process.env.PYTHONPATH;
    const previousPythonHome = process.env.PYTHONHOME;
    process.env.PYTHONPATH = "/host/pythonpath";
    process.env.PYTHONHOME = "/host/pythonhome";

    try {
      mkdirSync(join(bundledDir, "python", "bin"), { recursive: true });
      mkdirSync(join(bundledDir, "site-packages"), { recursive: true });
      writeFileSync(join(bundledDir, "python", "bin", "python3"), "");
      writeFileSync(join(bundledDir, "runtime.json"), "{}");

      const fakeChild = new FakeChildProcess();
      const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
      const fetchFn = vi.fn(
        async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 }),
      );

      const manager = new WorkerManager({
        inferenceDir: bundledDir,
        mockMode: true,
        spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
        allocatePortFn: async () => 19127,
        fetchFn: fetchFn as unknown as typeof fetch,
      });

      await manager.start();

      expect(spawnFn).toHaveBeenCalledTimes(1);
      const [cmd, args, opts] = spawnFn.mock.calls[0] as unknown as [
        string,
        string[],
        { cwd: string; env: Record<string, string | undefined> },
      ];
      expect(cmd).toBe(join(bundledDir, "python", "bin", "python3"));
      expect(args).toEqual([
        "-m",
        "tranquility_inference",
        "--host",
        "127.0.0.1",
        "--port",
        "19127",
        "--mock-mode",
      ]);
      expect(opts.cwd).toBe(bundledDir);
      expect(opts.env.PYTHONPATH).toBe(join(bundledDir, "site-packages"));
      expect(opts.env.PYTHONNOUSERSITE).toBe("1");
      expect(opts.env.PYTHONDONTWRITEBYTECODE).toBe("1");
      expect(opts.env.PYTHONHOME).toBeUndefined();

      await manager.stop();
    } finally {
      if (previousPythonPath === undefined) {
        Reflect.deleteProperty(process.env, "PYTHONPATH");
      } else {
        process.env.PYTHONPATH = previousPythonPath;
      }
      if (previousPythonHome === undefined) {
        Reflect.deleteProperty(process.env, "PYTHONHOME");
      } else {
        process.env.PYTHONHOME = previousPythonHome;
      }
      rmSync(bundledDir, { recursive: true, force: true });
    }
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

  it("resolves the bundled runtime interpreter before falling back to uv", () => {
    const bundledDir = mkdtempSync(join(tmpdir(), "tranquility-wm-bundled-python-"));
    try {
      mkdirSync(join(bundledDir, "python", "bin"), { recursive: true });
      mkdirSync(join(bundledDir, "site-packages"), { recursive: true });
      writeFileSync(join(bundledDir, "python", "bin", "python3"), "");
      writeFileSync(join(bundledDir, "runtime.json"), "{}");

      const resolved = resolvePythonInvocation(bundledDir);

      expect(resolved.command).toBe(join(bundledDir, "python", "bin", "python3"));
      expect(resolved.prefixArgs).toEqual([]);
    } finally {
      rmSync(bundledDir, { recursive: true, force: true });
    }
  });

  it("requires the complete bundled runtime layout before selecting python/bin/python3", () => {
    const customDir = mkdtempSync(join(tmpdir(), "tranquility-wm-custom-layout-"));
    try {
      mkdirSync(join(customDir, "python", "bin"), { recursive: true });
      writeFileSync(join(customDir, "python", "bin", "python3"), "");

      expect(resolvePythonInvocation(customDir)).toEqual({
        command: "uv",
        prefixArgs: ["run", "--directory", customDir, "python"],
      });

      writeFileSync(join(customDir, "runtime.json"), "{}");
      expect(resolvePythonInvocation(customDir)).toEqual({
        command: "uv",
        prefixArgs: ["run", "--directory", customDir, "python"],
      });

      mkdirSync(join(customDir, "site-packages"), { recursive: true });
      expect(resolvePythonInvocation(customDir)).toEqual({
        command: join(customDir, "python", "bin", "python3"),
        prefixArgs: [],
      });
    } finally {
      rmSync(customDir, { recursive: true, force: true });
    }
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

  it("unloads STT and TTS models before terminating the managed worker process tree", async () => {
    const order: string[] = [];
    const fakeChild = new FakeChildProcess();
    const originalKill = fakeChild.kill.bind(fakeChild);
    fakeChild.kill = vi.fn((signal?: NodeJS.Signals | number) => {
      order.push(`kill:${String(signal)}`);
      return originalKill(signal);
    });
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const fetchFn = vi.fn(async (url: string | URL, init?: RequestInit) => {
      if (String(url).endsWith("/v1/models/unload")) {
        order.push(`unload:${String(JSON.parse(String(init?.body)).kind)}`);
      }
      return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
    });

    const manager = new WorkerManager({
      inferenceDir: "/tmp/inference",
      mockMode: true,
      pythonBin: "/usr/bin/python3",
      spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
      allocatePortFn: async () => 19140,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    await manager.start();
    expect(spawnFn).toHaveBeenCalledWith(
      "/usr/bin/python3",
      expect.any(Array),
      expect.objectContaining({ detached: process.platform !== "win32" }),
    );
    order.length = 0;
    await manager.stop();

    const unloadCalls = fetchFn.mock.calls.filter(([url]) =>
      String(url).endsWith("/v1/models/unload"),
    );
    expect(unloadCalls).toHaveLength(2);
    for (const [url, init] of unloadCalls) {
      expect(String(url)).toBe("http://127.0.0.1:19140/v1/models/unload");
      expect(init?.method).toBe("POST");
      expect(init?.headers).toMatchObject({
        Authorization: expect.stringMatching(/^Bearer [a-f0-9]{64}$/),
        "Content-Type": "application/json",
      });
    }
    expect(unloadCalls.map(([, init]) => JSON.parse(String(init?.body)).kind).sort()).toEqual([
      "stt",
      "tts",
    ]);
    expect(order.filter((entry) => entry.startsWith("unload:"))).toHaveLength(2);
    expect(order.at(-1)).toBe("kill:SIGTERM");
    expect(order.indexOf("kill:SIGTERM")).toBeGreaterThan(
      order.findLastIndex((entry) => entry.startsWith("unload:")),
    );
  });

  it("unloads models even for an attached worker without killing a process", async () => {
    const spawnFn = vi.fn();
    const fetchFn = vi.fn(async () => new Response("{}", { status: 200 }));
    const manager = new WorkerManager({
      inferenceDir: "/tmp/inference",
      mockMode: true,
      attachUrl: "http://127.0.0.1:8765",
      attachToken: "dev-token",
      spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    await manager.start();
    await manager.stop();

    const unloadCalls = fetchFn.mock.calls.filter(([url]) =>
      String(url).endsWith("/v1/models/unload"),
    );
    expect(unloadCalls).toHaveLength(2);
    expect(spawnFn).not.toHaveBeenCalled();
    expect(manager.getInfo()).toBeNull();
  });

  it("bounds model unload requests and still kills a hung worker", async () => {
    const fakeChild = new FakeChildProcess();
    fakeChild.kill = vi.fn((signal?: NodeJS.Signals | number) => {
      fakeChild.killSignals.push(signal);
      return true;
    });
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const fetchFn = vi.fn((url: string | URL) => {
      if (String(url).endsWith("/v1/models/unload")) {
        return new Promise<Response>(() => {});
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    const manager = new WorkerManager({
      inferenceDir: "/tmp/inference",
      mockMode: true,
      pythonBin: "/usr/bin/python3",
      shutdownTimeoutMs: 20,
      unloadTimeoutMs: 15,
      spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
      allocatePortFn: async () => 19141,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    await manager.start();
    await manager.stop();
    expect(fakeChild.killSignals).toEqual(["SIGTERM", "SIGKILL"]);
  });

  it("keeps SIGKILL escalation until the whole process group exits after a launcher child exits", async () => {
    const fakeChild = new FakeChildProcess();
    let groupAlive = true;
    const signals: NodeJS.Signals[] = [];
    const signalChildFn = vi.fn((_child: ChildProcess, signal: NodeJS.Signals) => {
      signals.push(signal);
      if (signal === "SIGTERM") {
        fakeChild.emit("exit", null, "SIGTERM");
      }
      if (signal === "SIGKILL") {
        groupAlive = false;
      }
    });
    const isProcessGroupAlive = vi.fn(() => groupAlive);
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const fetchFn = vi.fn(async () => new Response("{}", { status: 200 }));

    const manager = new WorkerManager({
      inferenceDir: "/tmp/inference",
      mockMode: true,
      pythonBin: "/usr/bin/python3",
      shutdownTimeoutMs: 20,
      signalChildFn,
      isProcessGroupAlive,
      spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
      allocatePortFn: async () => 19143,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    await manager.start();
    await manager.stop();
    expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(isProcessGroupAlive).toHaveBeenCalled();
  });

  it("signals the whole worker process group through an injectable tree killer", async () => {
    const fakeChild = new FakeChildProcess();
    const childKill = vi.spyOn(fakeChild, "kill");
    const signals: NodeJS.Signals[] = [];
    const signalChildFn = vi.fn((_child: ChildProcess, signal: NodeJS.Signals) => {
      signals.push(signal);
      if (signal === "SIGTERM") {
        fakeChild.emit("exit", null, signal);
      }
    });
    const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
    const fetchFn = vi.fn(async () => new Response("{}", { status: 200 }));

    const manager = new WorkerManager({
      inferenceDir: "/tmp/inference",
      mockMode: true,
      pythonBin: "/usr/bin/python3",
      signalChildFn,
      spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
      allocatePortFn: async () => 19142,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    await manager.start();
    await manager.stop();
    expect(signalChildFn).toHaveBeenCalledWith(fakeChild, "SIGTERM");
    expect(signals).toEqual(["SIGTERM"]);
    expect(childKill).not.toHaveBeenCalled();
  });

  it("writes TRANQUILITY_WORKER_PID_FILE on start and removes it on clean stop", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-wm-pidfile-"));
    const pidFile = join(dir, "worker.pid");
    process.env.TRANQUILITY_WORKER_PID_FILE = pidFile;
    try {
      const fakeChild = new FakeChildProcess();
      const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
      const fetchFn = vi.fn(async () => new Response("{}", { status: 200 }));
      const manager = new WorkerManager({
        inferenceDir: "/tmp/inference",
        mockMode: true,
        pythonBin: "/usr/bin/python3",
        spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
        allocatePortFn: async () => 19144,
        fetchFn: fetchFn as unknown as typeof fetch,
      });

      await manager.start();
      expect(readFileSync(pidFile, "utf-8")).toBe("98765\n");
      if (process.platform !== "win32") {
        expect(statSync(pidFile).mode & 0o777).toBe(0o600);
      }
      await manager.stop();
      expect(existsSync(pidFile)).toBe(false);
    } finally {
      Reflect.deleteProperty(process.env, "TRANQUILITY_WORKER_PID_FILE");
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("retains and kills a live process group after the managed worker child exits unexpectedly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-wm-retained-"));
    const pidFile = join(dir, "worker.pid");
    process.env.TRANQUILITY_WORKER_PID_FILE = pidFile;
    try {
      const fakeChild = new FakeChildProcess();
      let groupAlive = true;
      const signals: NodeJS.Signals[] = [];
      const signalChildFn = vi.fn((_child: ChildProcess, signal: NodeJS.Signals) => {
        signals.push(signal);
        if (signal === "SIGKILL") {
          groupAlive = false;
        }
      });
      const isProcessGroupAlive = vi.fn(() => groupAlive);
      const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
      const fetchFn = vi.fn(async () => new Response("{}", { status: 200 }));
      const manager = new WorkerManager({
        inferenceDir: "/tmp/inference",
        mockMode: true,
        pythonBin: "/usr/bin/python3",
        shutdownTimeoutMs: 15,
        signalChildFn,
        isProcessGroupAlive,
        spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
        allocatePortFn: async () => 19145,
        fetchFn: fetchFn as unknown as typeof fetch,
      });

      await manager.start();
      expect(readFileSync(pidFile, "utf-8")).toBe("98765\n");
      fakeChild.emit("exit", 1, null);
      expect(manager.getInfo()).toBeNull();
      expect(existsSync(pidFile)).toBe(true);

      await manager.stop();
      expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
      expect(signalChildFn).toHaveBeenCalledWith(fakeChild, "SIGTERM");
      expect(signalChildFn).toHaveBeenCalledWith(fakeChild, "SIGKILL");
      expect(existsSync(pidFile)).toBe(false);
    } finally {
      Reflect.deleteProperty(process.env, "TRANQUILITY_WORKER_PID_FILE");
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("clears the worker pid file when a retained process group exits on its own", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-wm-retained-gone-"));
    const pidFile = join(dir, "worker.pid");
    process.env.TRANQUILITY_WORKER_PID_FILE = pidFile;
    try {
      const fakeChild = new FakeChildProcess();
      let groupAlive = true;
      const signalChildFn = vi.fn();
      const isProcessGroupAlive = vi.fn(() => groupAlive);
      const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
      const fetchFn = vi.fn(async () => new Response("{}", { status: 200 }));
      const manager = new WorkerManager({
        inferenceDir: "/tmp/inference",
        mockMode: true,
        pythonBin: "/usr/bin/python3",
        retainedGroupPollMs: 5,
        signalChildFn,
        isProcessGroupAlive,
        spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
        allocatePortFn: async () => 19146,
        fetchFn: fetchFn as unknown as typeof fetch,
      });

      await manager.start();
      fakeChild.emit("exit", 1, null);
      expect(existsSync(pidFile)).toBe(true);
      groupAlive = false;
      await vi.waitFor(() => expect(existsSync(pidFile)).toBe(false));
      await manager.stop();
      expect(signalChildFn).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(process.env, "TRANQUILITY_WORKER_PID_FILE");
      rmSync(dir, { recursive: true, force: true });
    }
  });

  describe("models directory and discovery file lifecycle", () => {
    const tempDirs: string[] = [];

    afterEach(() => {
      for (const dir of tempDirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true });
      }
      Reflect.deleteProperty(process.env, "TRANQUILITY_DISCOVERY_FILE");
    });

    it("passes TRANQUILITY_MODELS_DIR, writes 0o600 discovery file after /health passes, and removes it on stop", async () => {
      const userDataDir = mkdtempSync(join(tmpdir(), "tranquility-wm-"));
      tempDirs.push(userDataDir);
      const discoveryPath = join(userDataDir, "inference-worker.json");

      const fakeChild = new FakeChildProcess();
      const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
      let discoveryExistedDuringHealthCheck = false;
      const fetchFn = vi.fn(async () => {
        discoveryExistedDuringHealthCheck = existsSync(discoveryPath);
        return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
      });

      const manager = new WorkerManager({
        inferenceDir: "/tmp/nonexistent-inference",
        userDataDir,
        mockMode: true,
        pythonBin: "/usr/bin/python3",
        spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
        allocatePortFn: async () => 19130,
        fetchFn: fetchFn as unknown as typeof fetch,
      });

      const info = await manager.start();
      expect(discoveryExistedDuringHealthCheck).toBe(false);

      const [, , opts] = spawnFn.mock.calls[0] as unknown as [
        string,
        string[],
        { env: Record<string, string> },
      ];
      expect(opts.env.TRANQUILITY_MODELS_DIR).toBe(join(userDataDir, "models", "hf-cache"));
      expect(opts.env.TRANQUILITY_VOICES_DIR).toBe(join(userDataDir, "voices"));

      expect(existsSync(discoveryPath)).toBe(true);
      if (process.platform !== "win32") {
        expect(statSync(discoveryPath).mode & 0o777).toBe(0o600);
      }

      const payload = JSON.parse(readFileSync(discoveryPath, "utf-8")) as {
        url: string;
        token: string;
        pid: number | null;
        started_at: string;
      };
      expect(payload.url).toBe("http://127.0.0.1:19130");
      expect(payload.token).toBe(info.token);
      expect(payload.pid).toBe(98765);
      expect(Number.isNaN(Date.parse(payload.started_at))).toBe(false);

      await manager.stop();
      expect(existsSync(discoveryPath)).toBe(false);
    });

    it("overrides discovery file location via TRANQUILITY_DISCOVERY_FILE", async () => {
      const userDataDir = mkdtempSync(join(tmpdir(), "tranquility-wm-env-"));
      tempDirs.push(userDataDir);
      const customPath = join(userDataDir, "nested", "custom-worker.json");
      process.env.TRANQUILITY_DISCOVERY_FILE = customPath;

      const fakeChild = new FakeChildProcess();
      const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
      const fetchFn = vi.fn(
        async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 }),
      );

      const manager = new WorkerManager({
        inferenceDir: "/tmp/nonexistent-inference",
        userDataDir,
        mockMode: true,
        pythonBin: "/usr/bin/python3",
        spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
        allocatePortFn: async () => 19131,
        fetchFn: fetchFn as unknown as typeof fetch,
      });

      await manager.start();
      expect(existsSync(customPath)).toBe(true);
      expect(existsSync(join(userDataDir, "inference-worker.json"))).toBe(false);

      await manager.stop();
      expect(existsSync(customPath)).toBe(false);
    });

    it("removes the discovery file if the managed worker exits unexpectedly", async () => {
      const userDataDir = mkdtempSync(join(tmpdir(), "tranquility-wm-crash-"));
      tempDirs.push(userDataDir);
      const discoveryPath = join(userDataDir, "inference-worker.json");

      const fakeChild = new FakeChildProcess();
      const spawnFn = vi.fn(() => fakeChild as unknown as ChildProcess);
      const fetchFn = vi.fn(
        async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 }),
      );

      const manager = new WorkerManager({
        inferenceDir: "/tmp/nonexistent-inference",
        userDataDir,
        mockMode: true,
        pythonBin: "/usr/bin/python3",
        spawnFn: spawnFn as unknown as typeof import("node:child_process").spawn,
        allocatePortFn: async () => 19132,
        fetchFn: fetchFn as unknown as typeof fetch,
      });

      await manager.start();
      expect(existsSync(discoveryPath)).toBe(true);

      fakeChild.emit("exit", 1, null);
      expect(existsSync(discoveryPath)).toBe(false);
    });
  });
});
