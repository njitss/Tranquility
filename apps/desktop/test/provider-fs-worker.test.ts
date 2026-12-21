import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";
import { ProviderFsError } from "../src/main/core/provider-file-system.js";
import {
  type ProviderFsWorker,
  WorkerProviderFileSystem,
} from "../src/main/core/provider-fs-worker-client.js";

interface WorkerRequest {
  id: number;
  method: string;
  args: unknown[];
}

class FakeWorker {
  readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  readonly posted: WorkerRequest[] = [];
  terminateCalls = 0;
  private onPost?: (message: WorkerRequest) => void;

  constructor(onPost?: (message: WorkerRequest) => void) {
    this.onPost = onPost;
  }

  postMessage(message: WorkerRequest): void {
    this.posted.push(message);
    this.onPost?.(message);
  }

  on(event: string, listener: (...args: unknown[]) => void): this {
    const listeners = this.listeners.get(event) ?? [];
    listeners.push(listener);
    this.listeners.set(event, listeners);
    return this;
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) {
      listener(...args);
    }
  }

  respond(message: WorkerRequest, value: unknown): void {
    this.emit("message", { id: message.id, ok: true, value });
  }

  async terminate(): Promise<number> {
    this.terminateCalls += 1;
    return 0;
  }
}

const STATS = { isDirectory: false, isFile: true, isSymbolicLink: false, size: 7 };

describe("WorkerProviderFileSystem", () => {
  const tempDirs: string[] = [];
  const clients: WorkerProviderFileSystem[] = [];

  const makeTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-provider-worker-"));
    tempDirs.push(dir);
    return dir;
  };

  const makeClient = (
    options?: ConstructorParameters<typeof WorkerProviderFileSystem>[0],
  ): WorkerProviderFileSystem => {
    const client = new WorkerProviderFileSystem(options);
    clients.push(client);
    return client;
  };

  afterEach(async () => {
    for (const client of clients.splice(0)) {
      await client.dispose();
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("performs real filesystem operations in a dedicated worker thread", async () => {
    const fs = makeClient();
    const root = makeTempDir();
    const dir = join(root, "nested", "folder");
    await fs.mkdir(dir, { recursive: true });
    expect((await fs.lstat(dir)).isDirectory).toBe(true);

    const source = join(dir, "source.txt");
    const renamed = join(dir, "renamed.txt");
    await fs.writeFile(source, new Uint8Array([1, 2, 3, 4]));
    expect(Array.from(await fs.readFile(source))).toEqual([1, 2, 3, 4]);
    expect((await fs.stat(source)).isFile).toBe(true);
    expect(await fs.realpath(source)).toContain("source.txt");
    expect(await fs.readdir(dir)).toContain("source.txt");

    await fs.rename(source, renamed);
    expect(await fs.readdir(dir)).toEqual(["renamed.txt"]);
    await fs.unlink(renamed);
    await expect(fs.readFile(renamed)).rejects.toMatchObject({
      name: "ProviderFsError",
      code: "ENOENT",
    });
  });

  it("bounds concurrent worker requests and preserves each result", async () => {
    const worker = new FakeWorker();
    const client = makeClient({
      maxConcurrency: 2,
      timeoutMs: 1000,
      workerFactory: () => worker as unknown as ProviderFsWorker,
    });

    const pending = [
      client.lstat("a"),
      client.lstat("b"),
      client.lstat("c"),
      client.lstat("d"),
      client.lstat("e"),
    ];
    await Promise.resolve();
    expect(worker.posted).toHaveLength(2);

    worker.respond(worker.posted[0] as WorkerRequest, { ...STATS, size: 0 });
    worker.respond(worker.posted[1] as WorkerRequest, { ...STATS, size: 1 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(worker.posted).toHaveLength(4);

    worker.respond(worker.posted[2] as WorkerRequest, { ...STATS, size: 2 });
    worker.respond(worker.posted[3] as WorkerRequest, { ...STATS, size: 3 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(worker.posted).toHaveLength(5);

    worker.respond(worker.posted[4] as WorkerRequest, { ...STATS, size: 4 });
    const results = await Promise.all(pending);
    expect(results.map((result) => result.size)).toEqual([0, 1, 2, 3, 4]);
  });

  it("maps worker error responses back to structured ProviderFsError", async () => {
    const worker = new FakeWorker((message) => {
      queueMicrotask(() => {
        worker.emit("message", {
          id: message.id,
          ok: false,
          error: { code: "EACCES", message: "permission denied" },
        });
      });
    });
    const client = makeClient({
      timeoutMs: 1000,
      workerFactory: () => worker as unknown as ProviderFsWorker,
    });

    await expect(client.lstat("secret")).rejects.toMatchObject({
      name: "ProviderFsError",
      code: "EACCES",
      message: "permission denied",
    });
  });

  it("times out hanging work, terminates and recycles the worker, and continues queued work", async () => {
    const hanging = new FakeWorker();
    const healthy = new FakeWorker((message) => {
      queueMicrotask(() => healthy.respond(message, STATS));
    });
    const workers = [hanging, healthy];
    let factoryCalls = 0;
    const client = makeClient({
      maxConcurrency: 1,
      timeoutMs: 30,
      workerFactory: () => {
        const worker = workers[factoryCalls];
        factoryCalls += 1;
        if (!worker) {
          throw new Error("No worker available");
        }
        return worker as unknown as ProviderFsWorker;
      },
    });

    const first = client.lstat("hangs");
    const second = client.lstat("queued");
    const firstError = await first.catch((error: unknown) => error);
    expect(firstError).toBeInstanceOf(ProviderFsError);
    expect((firstError as ProviderFsError).code).toBe("ETIMEDOUT");
    await expect(second).resolves.toEqual(STATS);
    expect(hanging.terminateCalls).toBe(1);
    expect(factoryCalls).toBe(2);
  });

  it("recovers after an unexpected worker exit and rejects in-flight work", async () => {
    const first = new FakeWorker((message) => {
      queueMicrotask(() => first.emit("exit", 1));
      void message;
    });
    const second = new FakeWorker((message) => {
      queueMicrotask(() => second.respond(message, STATS));
    });
    const workers = [first, second];
    let factoryCalls = 0;
    const client = makeClient({
      timeoutMs: 1000,
      workerFactory: () => {
        const worker = workers[factoryCalls];
        factoryCalls += 1;
        if (!worker) {
          throw new Error("No worker available");
        }
        return worker as unknown as ProviderFsWorker;
      },
    });

    await expect(client.lstat("boom")).rejects.toMatchObject({
      name: "ProviderFsError",
      code: "EIO",
    });
    await expect(client.lstat("after")).resolves.toEqual(STATS);
    expect(factoryCalls).toBe(2);
  });

  it("terminates real worker threads that hang on a request and replaces them", async () => {
    const dir = makeTempDir();
    const scriptPath = join(dir, "hanging-worker.mjs");
    writeFileSync(
      scriptPath,
      `
import { parentPort } from "node:worker_threads";
parentPort.on("message", (request) => {
  if (request.method === "lstat" && request.args[0] === "hang") {
    return;
  }
  if (request.method === "lstat") {
    parentPort.postMessage({
      id: request.id,
      ok: true,
      value: { isDirectory: false, isFile: true, isSymbolicLink: false, size: 7 },
    });
  }
});
`,
      "utf-8",
    );

    let spawned = 0;
    const client = makeClient({
      maxConcurrency: 1,
      timeoutMs: 250,
      workerFactory: () => {
        spawned += 1;
        return new Worker(pathToFileURL(scriptPath)) as unknown as ProviderFsWorker;
      },
    });

    await expect(client.lstat("hang")).rejects.toMatchObject({
      name: "ProviderFsError",
      code: "ETIMEDOUT",
    });
    await expect(client.lstat("ok")).resolves.toEqual(STATS);
    expect(spawned).toBe(2);
  });

  it("rejects pending work and terminates the worker on dispose", async () => {
    const worker = new FakeWorker();
    const client = makeClient({
      timeoutMs: 1000,
      workerFactory: () => worker as unknown as ProviderFsWorker,
    });
    const pending = client.lstat("pending");
    await Promise.resolve();
    await client.dispose();

    await expect(pending).rejects.toMatchObject({
      name: "ProviderFsError",
      code: "EIO",
    });
    expect(worker.terminateCalls).toBe(1);
    await expect(client.lstat("after-dispose")).rejects.toMatchObject({
      name: "ProviderFsError",
      code: "EIO",
    });
  });

  it("rejects worker startup failures, ignores malformed messages, converts ArrayBuffers, and maps default worker errors", async () => {
    const failedStart = makeClient({
      workerFactory: () => {
        throw new Error("boot failed");
      },
    });
    await expect(failedStart.realpath("/tmp/any")).rejects.toMatchObject({
      code: "EIO",
      message: "Provider worker could not be started.",
    });

    const worker = new FakeWorker();
    const fs = makeClient({ workerFactory: () => worker });
    const readPromise = fs.readFile("/tmp/data");
    const readRequest = worker.posted.at(-1);
    if (!readRequest) {
      throw new Error("Expected readFile request");
    }
    worker.emit("message", "not-a-response");
    worker.emit("message", { id: 9999, ok: true });
    worker.respond(readRequest, new ArrayBuffer(3));
    const bytes = await readPromise;
    expect(Array.from(bytes)).toEqual([0, 0, 0]);

    const invalidRead = fs.readFile("/tmp/invalid");
    const invalidRequest = worker.posted.at(-1);
    if (!invalidRequest) {
      throw new Error("Expected invalid readFile request");
    }
    worker.respond(invalidRequest, "not-bytes");
    await expect(invalidRead).rejects.toMatchObject({
      code: "EIO",
      message: "Provider worker returned invalid file data.",
    });

    const failedStat = fs.stat("/tmp/missing");
    const statRequest = worker.posted.at(-1);
    if (!statRequest) {
      throw new Error("Expected stat request");
    }
    worker.emit("message", {
      id: statRequest.id,
      ok: false,
      error: { code: 123, message: null },
    });
    await expect(failedStat).rejects.toMatchObject({
      code: "EUNKNOWN",
      message: "Provider operation failed.",
    });
  });

  it("recycles workers on errors, exits, and post failures while ignoring stale listeners and handling dispose idempotently", async () => {
    class ThrowingTerminateWorker extends FakeWorker {
      terminate(): Promise<number> {
        throw new Error("terminate failed");
      }
    }

    const firstWorker = new ThrowingTerminateWorker();
    const secondWorker = new FakeWorker();
    let factoryCalls = 0;
    const fs = makeClient({
      workerFactory: () => {
        factoryCalls += 1;
        return factoryCalls === 1 ? firstWorker : secondWorker;
      },
    });

    const firstRequest = fs.readdir("/tmp/first");
    firstWorker.emit("error", "worker boom");
    await expect(firstRequest).rejects.toMatchObject({ code: "EIO", message: "worker boom" });

    const secondRequest = fs.lstat("/tmp/second");
    expect(firstWorker.posted).toHaveLength(1);
    firstWorker.emit("message", { id: 1, ok: true, value: [] });
    firstWorker.emit("exit", 1);
    const secondWorkerRequest = secondWorker.posted.at(-1);
    if (!secondWorkerRequest) {
      throw new Error("Expected second worker request");
    }
    secondWorker.respond(secondWorkerRequest, STATS);
    await expect(secondRequest).resolves.toEqual(STATS);

    const exitingRequest = fs.stat("/tmp/exit");
    secondWorker.emit("exit", 7);
    await expect(exitingRequest).rejects.toMatchObject({
      code: "EIO",
      message: "Provider worker exited unexpectedly (7).",
    });

    class ThrowingPostWorker extends FakeWorker {
      postMessage(): void {
        throw new Error("post failed");
      }
    }
    const postWorker = new ThrowingPostWorker();
    const postClient = makeClient({ workerFactory: () => postWorker });
    await expect(postClient.realpath("/tmp/post")).rejects.toMatchObject({
      code: "EIO",
      message: "post failed",
    });

    const disposeWorker = new ThrowingTerminateWorker();
    const disposeClient = makeClient({ workerFactory: () => disposeWorker });
    const pending = disposeClient.readdir("/tmp/pending");
    const pendingExpectation = expect(pending).rejects.toMatchObject({
      code: "EIO",
      message: "Provider worker was disposed.",
    });
    await disposeClient.dispose();
    await pendingExpectation;
    await disposeClient.dispose();
    await expect(disposeClient.stat("/tmp/after")).rejects.toMatchObject({
      code: "EIO",
      message: "Provider worker was disposed.",
    });
  });
});
