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
  spawnFn?: SpawnFn;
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
  private readonly allocatePortFn: () => Promise<number>;
  private readonly fetchFn: typeof fetch;
  private child: ChildProcess | null = null;
  private info: RunningWorkerInfo | null = null;
  private stderrTail = "";
  private writtenDiscoveryPath: string | null = null;

  constructor(options: WorkerManagerOptions) {
    this.options = options;
    this.spawnFn = options.spawnFn ?? spawn;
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

  async stop(): Promise<void> {
    const child = this.child;
    this.child = null;
    this.info = null;
    this.removeDiscoveryFile();

    if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) {
      return;
    }

    const shutdownTimeoutMs = this.options.shutdownTimeoutMs ?? 3_000;

    await new Promise<void>((resolve) => {
      let finished = false;
      const done = () => {
        if (!finished) {
          finished = true;
          clearTimeout(killTimer);
          child.off("exit", done);
          resolve();
        }
      };

      child.once("exit", done);

      const killTimer = setTimeout(() => {
        if (!finished) {
          child.kill("SIGKILL");
          done();
        }
      }, shutdownTimeoutMs);

      child.kill("SIGTERM");
    });
  }
}
