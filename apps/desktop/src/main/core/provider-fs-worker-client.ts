import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import {
  type ProviderFileStats,
  type ProviderFileSystem,
  ProviderFsError,
} from "./provider-file-system.js";

export interface ProviderFsWorker {
  postMessage(message: unknown): void;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  terminate(): Promise<number> | number | undefined;
}

export interface WorkerProviderFileSystemOptions {
  maxConcurrency?: number;
  timeoutMs?: number;
  workerFactory?: () => ProviderFsWorker;
}

type WorkerMethod =
  | "realpath"
  | "lstat"
  | "stat"
  | "readdir"
  | "mkdir"
  | "readFile"
  | "writeFile"
  | "rename"
  | "unlink";

interface PendingRequest {
  id: number;
  method: WorkerMethod;
  args: unknown[];
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

interface WorkerResponse {
  id: number;
  ok: boolean;
  value?: unknown;
  error?: { code?: unknown; message?: unknown };
}

const DEFAULT_MAX_CONCURRENCY = 4;
const DEFAULT_TIMEOUT_MS = 5000;

function defaultWorkerFactory(): ProviderFsWorker {
  const scriptPath = join(dirname(fileURLToPath(import.meta.url)), "provider-fs-worker.mjs");
  const worker = new Worker(pathToFileURL(scriptPath));
  return {
    postMessage: (message) => worker.postMessage(message),
    on: (event, listener) => worker.on(event, listener),
    terminate: () => worker.terminate(),
  };
}

function isWorkerResponse(value: unknown): value is WorkerResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof (value as { id?: unknown }).id === "number" &&
    "ok" in value &&
    typeof (value as { ok?: unknown }).ok === "boolean"
  );
}

function messageFromUnknown(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class WorkerProviderFileSystem implements ProviderFileSystem {
  private readonly maxConcurrency: number;
  private readonly timeoutMs: number;
  private readonly workerFactory: () => ProviderFsWorker;
  private worker: ProviderFsWorker | null = null;
  private readonly queue: PendingRequest[] = [];
  private readonly inflight = new Map<number, PendingRequest>();
  private nextId = 1;
  private disposed = false;

  constructor(options: WorkerProviderFileSystemOptions = {}) {
    this.maxConcurrency = Math.max(
      1,
      Math.floor(options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY),
    );
    this.timeoutMs = Math.max(1, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    this.workerFactory = options.workerFactory ?? defaultWorkerFactory;
  }

  realpath(path: string): Promise<string> {
    return this.request<string>("realpath", [path]);
  }

  lstat(path: string): Promise<ProviderFileStats> {
    return this.request<ProviderFileStats>("lstat", [path]);
  }

  stat(path: string): Promise<ProviderFileStats> {
    return this.request<ProviderFileStats>("stat", [path]);
  }

  readdir(path: string): Promise<string[]> {
    return this.request<string[]>("readdir", [path]);
  }

  async mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
    await this.request<void>("mkdir", [path, options ?? {}]);
  }

  async readFile(path: string): Promise<Uint8Array> {
    const value = await this.request<unknown>("readFile", [path]);
    if (value instanceof Uint8Array) {
      return value;
    }
    if (value instanceof ArrayBuffer) {
      return new Uint8Array(value);
    }
    throw new ProviderFsError("EIO", "Provider worker returned invalid file data.");
  }

  async writeFile(path: string, data: Uint8Array): Promise<void> {
    await this.request<void>("writeFile", [path, data]);
  }

  async rename(fromPath: string, toPath: string): Promise<void> {
    await this.request<void>("rename", [fromPath, toPath]);
  }

  async unlink(path: string): Promise<void> {
    await this.request<void>("unlink", [path]);
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    const disposeError = new ProviderFsError("EIO", "Provider worker was disposed.");
    this.rejectQueue(disposeError);
    const worker = this.worker;
    this.worker = null;
    this.rejectInflight(disposeError);
    if (worker) {
      try {
        await Promise.resolve(worker.terminate());
      } catch {
        // The worker may already be gone.
      }
    }
  }

  private request<T>(method: WorkerMethod, args: unknown[]): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new ProviderFsError("EIO", "Provider worker was disposed."));
    }
    return new Promise<T>((resolve, reject) => {
      const pending: PendingRequest = {
        id: this.nextId,
        method,
        args,
        resolve: resolve as (value: unknown) => void,
        reject,
        timer: null,
      };
      this.nextId += 1;
      this.queue.push(pending);
      this.pump();
    });
  }

  private ensureWorker(): ProviderFsWorker | null {
    if (this.worker) {
      return this.worker;
    }
    let worker: ProviderFsWorker;
    try {
      worker = this.workerFactory();
    } catch {
      return null;
    }
    this.worker = worker;
    worker.on("message", (message: unknown) => {
      if (this.worker !== worker) {
        return;
      }
      this.handleMessage(message);
    });
    worker.on("error", (error: unknown) => {
      if (this.worker !== worker) {
        return;
      }
      this.recycleCurrentWorker("EIO", messageFromUnknown(error));
    });
    worker.on("exit", (code: unknown) => {
      if (this.worker !== worker) {
        return;
      }
      this.recycleCurrentWorker("EIO", `Provider worker exited unexpectedly (${String(code)}).`);
    });
    return worker;
  }

  private pump(): void {
    if (this.disposed) {
      return;
    }
    while (this.inflight.size < this.maxConcurrency && this.queue.length > 0) {
      const pending = this.queue.shift();
      if (!pending) {
        return;
      }
      const worker = this.ensureWorker();
      if (!worker) {
        pending.reject(new ProviderFsError("EIO", "Provider worker could not be started."));
        continue;
      }
      this.inflight.set(pending.id, pending);
      pending.timer = setTimeout(() => {
        if (this.inflight.get(pending.id) !== pending) {
          return;
        }
        this.recycleCurrentWorker(
          "ETIMEDOUT",
          `Provider ${pending.method} timed out after ${this.timeoutMs}ms.`,
        );
      }, this.timeoutMs);
      try {
        worker.postMessage({ id: pending.id, method: pending.method, args: pending.args });
      } catch (error) {
        this.recycleCurrentWorker("EIO", messageFromUnknown(error));
      }
    }
  }

  private handleMessage(rawMessage: unknown): void {
    if (!isWorkerResponse(rawMessage)) {
      return;
    }
    const pending = this.inflight.get(rawMessage.id);
    if (!pending) {
      return;
    }
    this.inflight.delete(pending.id);
    if (pending.timer) {
      clearTimeout(pending.timer);
      pending.timer = null;
    }
    if (rawMessage.ok) {
      pending.resolve(rawMessage.value);
    } else {
      const code =
        typeof rawMessage.error?.code === "string" && rawMessage.error.code.length > 0
          ? rawMessage.error.code
          : "EUNKNOWN";
      const message =
        typeof rawMessage.error?.message === "string"
          ? rawMessage.error.message
          : "Provider operation failed.";
      pending.reject(new ProviderFsError(code, message));
    }
    this.pump();
  }

  private recycleCurrentWorker(code: string, message: string): void {
    const worker = this.worker;
    this.worker = null;
    if (worker) {
      try {
        const result = worker.terminate();
        if (result && typeof (result as Promise<unknown>).catch === "function") {
          void (result as Promise<unknown>).catch(() => undefined);
        }
      } catch {
        // Best-effort termination of a hung worker.
      }
    }
    this.rejectInflight(new ProviderFsError(code, message));
    this.pump();
  }

  private rejectInflight(error: ProviderFsError): void {
    const pending = [...this.inflight.values()];
    this.inflight.clear();
    for (const request of pending) {
      if (request.timer) {
        clearTimeout(request.timer);
        request.timer = null;
      }
      request.reject(new ProviderFsError(error.code, error.message));
    }
  }

  private rejectQueue(error: ProviderFsError): void {
    for (const pending of this.queue.splice(0)) {
      pending.reject(new ProviderFsError(error.code, error.message));
    }
  }
}
