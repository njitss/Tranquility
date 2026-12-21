import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";

export type SpawnFn = typeof spawn;

export interface WorkerManagerOptions {
  inferenceDir: string;
  userDataDir?: string;
  voicesDir?: string;
  mockMode: boolean;
  attachUrl?: string;
  attachToken?: string;
  pythonBin?: string;
  startupTimeoutMs?: number;
  shutdownTimeoutMs?: number;
  unloadTimeoutMs?: number;
  retainedGroupPollMs?: number;
  spawnFn?: SpawnFn;
  signalChildFn?: (child: ChildProcess, signal: NodeJS.Signals) => void;
  isProcessGroupAlive?: (pid: number) => boolean;
  allocatePortFn?: () => Promise<number>;
  fetchFn?: typeof fetch;
}

export interface RunningWorkerInfo {
  baseUrl: string;
  token: string;
  managed: boolean;
  pid: number | null;
}

async function defaultAllocateLoopbackPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Failed to allocate loopback port."));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolve(port);
        }
      });
    });
  });
}

function defaultIsProcessGroupAlive(pid: number): boolean {
  if (process.platform === "win32") {
    return false;
  }
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function defaultSignalChildProcess(child: ChildProcess, signal: NodeJS.Signals): void {
  if (process.platform !== "win32" && typeof child.pid === "number" && child.pid > 0) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // Fall back to signaling the direct child when the process group is already gone.
    }
  }
  try {
    child.kill(signal);
  } catch {
    // Ignore already-exited children.
  }
}

function hasChildExited(child: ChildProcess | null | undefined): boolean {
  return typeof child?.exitCode === "number" || typeof child?.signalCode === "string";
}

function isBundledRuntimeLayout(inferenceDir: string): boolean {
  return (
    existsSync(join(inferenceDir, "runtime.json")) &&
    existsSync(join(inferenceDir, "site-packages")) &&
    existsSync(join(inferenceDir, "python", "bin", "python3"))
  );
}

export function resolvePythonInvocation(
  inferenceDir: string,
  explicitPythonBin?: string,
): { command: string; prefixArgs: string[] } {
  if (explicitPythonBin) {
    return { command: explicitPythonBin, prefixArgs: [] };
  }

  const venvUnix = join(inferenceDir, ".venv", "bin", "python");
  if (existsSync(venvUnix)) {
    return { command: venvUnix, prefixArgs: [] };
  }

  const venvWin = join(inferenceDir, ".venv", "Scripts", "python.exe");
  if (existsSync(venvWin)) {
    return { command: venvWin, prefixArgs: [] };
  }

  if (isBundledRuntimeLayout(inferenceDir)) {
    return {
      command: join(inferenceDir, "python", "bin", "python3"),
      prefixArgs: [],
    };
  }

  return { command: "uv", prefixArgs: ["run", "--directory", inferenceDir, "python"] };
}

export class WorkerManager {
  private readonly options: WorkerManagerOptions;
  private readonly spawnFn: SpawnFn;
  private readonly signalChildFn: (child: ChildProcess, signal: NodeJS.Signals) => void;
  private readonly isProcessGroupAlive: (pid: number) => boolean;
  private readonly unloadTimeoutMs: number;
  private readonly retainedGroupPollMs: number;
  private readonly allocatePortFn: () => Promise<number>;
  private readonly fetchFn: typeof fetch;
  private child: ChildProcess | null = null;
  private info: RunningWorkerInfo | null = null;
  private stderrTail = "";
  private writtenDiscoveryPath: string | null = null;
  private writtenWorkerPidPath: string | null = null;
  private retainedProcessGroup: { child: ChildProcess; pid: number } | null = null;
  private retainedGroupMonitor: ReturnType<typeof setTimeout> | null = null;

  constructor(options: WorkerManagerOptions) {
    this.options = options;
    this.spawnFn = options.spawnFn ?? spawn;
    this.signalChildFn = options.signalChildFn ?? defaultSignalChildProcess;
    this.isProcessGroupAlive = options.isProcessGroupAlive ?? defaultIsProcessGroupAlive;
    this.unloadTimeoutMs = Math.max(1, options.unloadTimeoutMs ?? 1_000);
    this.retainedGroupPollMs = Math.max(1, options.retainedGroupPollMs ?? 250);
    this.allocatePortFn = options.allocatePortFn ?? defaultAllocateLoopbackPort;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  getInfo(): RunningWorkerInfo | null {
    return this.info;
  }

  async start(): Promise<RunningWorkerInfo> {
    if (this.info) {
      return this.info;
    }

    if (this.options.attachUrl) {
      const token = this.options.attachToken ?? "";
      if (!token) {
        throw new Error("attachToken is required when attachUrl is configured.");
      }
      const baseUrl = this.options.attachUrl.replace(/\/+$/, "");
      await this.waitForReady(baseUrl, token, null);
      this.info = {
        baseUrl,
        token,
        managed: false,
        pid: null,
      };
      return this.info;
    }

    const port = await this.allocatePortFn();
    const token = randomBytes(32).toString("hex");
    const baseUrl = `http://127.0.0.1:${port}`;
    const { command, prefixArgs } = resolvePythonInvocation(
      this.options.inferenceDir,
      this.options.pythonBin,
    );

    const args = [
      ...prefixArgs,
      "-m",
      "tranquility_inference",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
    ];
    if (this.options.mockMode) {
      args.push("--mock-mode");
    }

    const bundledRuntime = isBundledRuntimeLayout(this.options.inferenceDir);
    const pythonPathEntries = bundledRuntime
      ? [join(this.options.inferenceDir, "site-packages")]
      : [join(this.options.inferenceDir, "src")];
    if (!bundledRuntime && process.env.PYTHONPATH) {
      pythonPathEntries.push(process.env.PYTHONPATH);
    }

    const modelsDir =
      process.env.TRANQUILITY_MODELS_DIR ||
      (this.options.userDataDir ? join(this.options.userDataDir, "models", "hf-cache") : undefined);
    const voicesDir =
      this.options.voicesDir ||
      process.env.TRANQUILITY_VOICES_DIR ||
      (this.options.userDataDir ? join(this.options.userDataDir, "voices") : undefined);

    const workerEnv: NodeJS.ProcessEnv = {
      ...process.env,
      PYTHONPATH: pythonPathEntries.join(process.platform === "win32" ? ";" : ":"),
      TRANQUILITY_WORKER_TOKEN: token,
      TRANQUILITY_MOCK_MODE: this.options.mockMode ? "1" : "0",
      ...(modelsDir ? { TRANQUILITY_MODELS_DIR: modelsDir } : {}),
      ...(voicesDir ? { TRANQUILITY_VOICES_DIR: voicesDir } : {}),
    };
    if (bundledRuntime) {
      Reflect.deleteProperty(workerEnv, "PYTHONHOME");
      workerEnv.PYTHONNOUSERSITE = "1";
      workerEnv.PYTHONDONTWRITEBYTECODE = "1";
    }

    const child = this.spawnFn(command, args, {
      cwd: this.options.inferenceDir,
      shell: false,
      stdio: ["ignore", "ignore", "pipe"],
      env: workerEnv,
      detached: process.platform !== "win32",
    });
    this.child = child;
    this.stderrTail = "";

    let spawnError: Error | null = null;
    child.once("error", (err) => {
      spawnError = err;
      if (this.child === child) {
        this.child = null;
        this.info = null;
      }
    });
    child.once("exit", () => {
      if (this.child === child) {
        this.child = null;
        this.info = null;
        this.removeDiscoveryFile();
        if (
          typeof child.pid === "number" &&
          child.pid > 0 &&
          process.platform !== "win32" &&
          this.isProcessGroupAlive(child.pid)
        ) {
          this.clearRetainedGroupMonitor();
          this.retainedProcessGroup = { child, pid: child.pid };
          this.monitorRetainedProcessGroup();
        } else {
          this.removeWorkerPidFile();
        }
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      this.stderrTail = (this.stderrTail + chunk.toString("utf-8")).slice(-2000);
    });

    await this.waitForReady(baseUrl, token, child, () => spawnError);
    this.info = {
      baseUrl,
      token,
      managed: true,
      pid: child.pid ?? null,
    };
    this.writeDiscoveryFile(this.info);
    this.writeWorkerPidFile(this.info);
    return this.info;
  }

  private resolveDiscoveryPath(): string | null {
    const configured =
      process.env.TRANQUILITY_DISCOVERY_FILE ||
      (this.options.userDataDir ? join(this.options.userDataDir, "inference-worker.json") : "");
    return configured || null;
  }

  private writeDiscoveryFile(info: RunningWorkerInfo): void {
    const targetPath = this.resolveDiscoveryPath();
    if (!targetPath) {
      return;
    }
    mkdirSync(dirname(targetPath), { recursive: true });
    const tmpPath = `${targetPath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    const payload = JSON.stringify(
      {
        url: info.baseUrl,
        token: info.token,
        pid: info.pid,
        started_at: new Date().toISOString(),
      },
      null,
      2,
    );
    writeFileSync(tmpPath, payload, { encoding: "utf-8", mode: 0o600 });
    if (process.platform !== "win32") {
      chmodSync(tmpPath, 0o600);
    }
    renameSync(tmpPath, targetPath);
    this.writtenDiscoveryPath = targetPath;
  }

  private removeDiscoveryFile(): void {
    if (!this.writtenDiscoveryPath) {
      return;
    }
    const targetPath = this.writtenDiscoveryPath;
    this.writtenDiscoveryPath = null;
    try {
      rmSync(targetPath, { force: true });
    } catch {
      // Ignore cleanup errors if the file was already removed.
    }
  }

  private clearRetainedGroupMonitor(): void {
    if (this.retainedGroupMonitor !== null) {
      clearTimeout(this.retainedGroupMonitor);
      this.retainedGroupMonitor = null;
    }
  }

  private monitorRetainedProcessGroup(): void {
    this.clearRetainedGroupMonitor();
    const poll = (): void => {
      this.retainedGroupMonitor = null;
      const retained = this.retainedProcessGroup;
      if (!retained) {
        return;
      }
      if (!this.isProcessGroupAlive(retained.pid)) {
        this.retainedProcessGroup = null;
        this.removeWorkerPidFile();
        return;
      }
      this.retainedGroupMonitor = setTimeout(poll, this.retainedGroupPollMs);
      this.retainedGroupMonitor.unref?.();
    };
    this.retainedGroupMonitor = setTimeout(poll, this.retainedGroupPollMs);
    this.retainedGroupMonitor.unref?.();
  }

  private resolveWorkerPidPath(): string | null {
    const configured = process.env.TRANQUILITY_WORKER_PID_FILE?.trim();
    return configured || null;
  }

  private writeWorkerPidFile(info: RunningWorkerInfo): void {
    const targetPath = this.resolveWorkerPidPath();
    if (!targetPath || typeof info.pid !== "number" || info.pid <= 0) {
      return;
    }
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, `${info.pid}\n`, { encoding: "utf-8", mode: 0o600 });
    if (process.platform !== "win32") {
      chmodSync(targetPath, 0o600);
    }
    this.writtenWorkerPidPath = targetPath;
  }

  private removeWorkerPidFile(): void {
    const targetPath = this.writtenWorkerPidPath ?? this.resolveWorkerPidPath();
    this.writtenWorkerPidPath = null;
    if (!targetPath) {
      return;
    }
    try {
      rmSync(targetPath, { force: true });
    } catch {
      // Ignore cleanup errors if the file was already removed.
    }
  }

  private async waitForReady(
    baseUrl: string,
    token: string,
    child: ChildProcess | null,
    getSpawnError?: () => Error | null,
  ): Promise<void> {
    const deadline = Date.now() + (this.options.startupTimeoutMs ?? 15_000);
    let exitError: Error | null = null;

    if (child) {
      child.once("exit", (code, signal) => {
        exitError = new Error(
          `Worker exited early (code=${String(code)}, signal=${String(signal)}): ${this.stderrTail}`,
        );
      });
    }

    const throwIfChildFailed = () => {
      const spawnErr = getSpawnError?.();
      if (spawnErr) {
        throw spawnErr;
      }
      if (exitError) {
        throw exitError;
      }
    };

    while (Date.now() < deadline) {
      throwIfChildFailed();

      try {
        const res = await this.fetchFn(`${baseUrl}/health`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        if (res.ok) {
          return;
        }
      } catch {
        // Worker still binding; retry until deadline.
      }

      throwIfChildFailed();

      await new Promise((resolve) => setTimeout(resolve, 40));
    }

    throwIfChildFailed();
    await this.stop();
    throw new Error(`Timed out waiting for inference worker at ${baseUrl}. ${this.stderrTail}`);
  }

  private unloadModelBestEffort(info: RunningWorkerInfo, kind: "stt" | "tts"): Promise<void> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const request = Promise.resolve()
      .then(() =>
        this.fetchFn(`${info.baseUrl}/v1/models/unload`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${info.token}`,
          },
          body: JSON.stringify({ kind }),
          signal: controller.signal,
        }),
      )
      .then(
        () => undefined,
        () => undefined,
      );
    return new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        controller.abort();
        resolve();
      };
      timer = setTimeout(finish, this.unloadTimeoutMs);
      timer.unref?.();
      void request.then(finish);
    });
  }

  private async unloadAllModelsBestEffort(info: RunningWorkerInfo | null): Promise<void> {
    if (!info) {
      return;
    }
    await Promise.all([
      this.unloadModelBestEffort(info, "stt"),
      this.unloadModelBestEffort(info, "tts"),
    ]);
  }

  private terminateProcessTarget(target: {
    child: ChildProcess;
    pid: number;
    exitSeen: boolean;
  }): Promise<void> {
    const { child, pid } = target;
    const trackProcessGroup = process.platform !== "win32";
    const shutdownTimeoutMs = this.options.shutdownTimeoutMs ?? 3_000;
    return new Promise<void>((resolve) => {
      let finished = false;
      let exitSeen = target.exitSeen;
      let killTimer: ReturnType<typeof setTimeout> | null = null;
      let groupPollTimer: ReturnType<typeof setTimeout> | null = null;
      const groupAlive = (): boolean => trackProcessGroup && this.isProcessGroupAlive(pid);
      const done = (): void => {
        if (finished) {
          return;
        }
        finished = true;
        if (killTimer !== null) {
          clearTimeout(killTimer);
          killTimer = null;
        }
        if (groupPollTimer !== null) {
          clearTimeout(groupPollTimer);
          groupPollTimer = null;
        }
        child.off("exit", onExit);
        resolve();
      };
      const pollGroupUntilGone = (): void => {
        if (finished) {
          return;
        }
        if (!groupAlive()) {
          done();
          return;
        }
        groupPollTimer = setTimeout(pollGroupUntilGone, 25);
      };
      const finishAfterChildExit = (): void => {
        if (!exitSeen) {
          return;
        }
        if (!groupAlive()) {
          done();
          return;
        }
        pollGroupUntilGone();
      };
      const onExit = (): void => {
        exitSeen = true;
        finishAfterChildExit();
      };

      if (exitSeen && !groupAlive()) {
        done();
        return;
      }
      if (!exitSeen) {
        child.once("exit", onExit);
      }
      killTimer = setTimeout(() => {
        if (finished) {
          return;
        }
        this.signalChildFn(child, "SIGKILL");
        done();
      }, shutdownTimeoutMs);

      this.signalChildFn(child, "SIGTERM");
      if (!exitSeen && hasChildExited(child)) {
        exitSeen = true;
        finishAfterChildExit();
      } else if (exitSeen) {
        finishAfterChildExit();
      }
    });
  }

  async stop(): Promise<void> {
    const child = this.child;
    const info = this.info;
    this.clearRetainedGroupMonitor();
    const retained = this.retainedProcessGroup;
    this.child = null;
    this.info = null;
    this.retainedProcessGroup = null;
    this.removeDiscoveryFile();

    await this.unloadAllModelsBestEffort(info);

    const targets: Array<{ child: ChildProcess; pid: number; exitSeen: boolean }> = [];
    if (child?.pid) {
      targets.push({ child, pid: child.pid, exitSeen: hasChildExited(child) });
    }
    if (retained && !targets.some((target) => target.pid === retained.pid)) {
      targets.push({ child: retained.child, pid: retained.pid, exitSeen: true });
    }
    if (targets.length > 0) {
      await Promise.all(targets.map((target) => this.terminateProcessTarget(target)));
    }
    this.removeWorkerPidFile();
  }
}
