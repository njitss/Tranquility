import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppSettingsSchema, PartialAppSettingsSchema, type SyncRecords } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ProviderFileSystem, ProviderFsError } from "../src/main/core/provider-file-system.js";
import type { ProviderFileStats } from "../src/main/core/provider-file-system.js";
import { WorkerProviderFileSystem } from "../src/main/core/provider-fs-worker-client.js";
import {
  type DisposableProviderFileSystem,
  createProviderSyncTransportFactory,
} from "../src/main/core/provider-sync-transport.js";
import type { SettingsStore } from "../src/main/core/settings-store.js";
import { SyncEngine } from "../src/main/core/sync-engine.js";
import type { SyncStoragePort } from "../src/main/core/sync-storage-port.js";

const FIXED_NOW = "2026-12-20T05:00:00.000Z";
const DEVICE_ID = "device-local";

const emptyRecords = (): SyncRecords => ({
  books: [],
  collections: [],
  bookCollections: [],
  highlights: [],
  notes: [],
  bookmarks: [],
  highlightPalette: [],
  pronunciationEntries: [],
  narrationSettings: [],
  spokenPlaces: [],
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

class GatedFileSystem implements DisposableProviderFileSystem {
  private readonly inner = new WorkerProviderFileSystem();
  private readonly dismissed = deferred<void>();
  private disposed = false;

  constructor(
    private readonly blockRename: (fromPath: string, toPath: string) => boolean,
    private readonly gate: {
      started: ReturnType<typeof deferred<void>>;
      release: ReturnType<typeof deferred<void>>;
    },
    private readonly applyBeforeWait = false,
  ) {}

  private assertActive(): void {
    if (this.disposed) {
      throw new ProviderFsError("EIO", "Provider worker was disposed.");
    }
  }

  realpath(path: string): Promise<string> {
    this.assertActive();
    return this.inner.realpath(path);
  }

  lstat(path: string): Promise<ProviderFileStats> {
    this.assertActive();
    return this.inner.lstat(path);
  }

  stat(path: string): Promise<ProviderFileStats> {
    this.assertActive();
    return this.inner.stat(path);
  }

  readdir(path: string): Promise<string[]> {
    this.assertActive();
    return this.inner.readdir(path);
  }

  async mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
    this.assertActive();
    await this.inner.mkdir(path, options);
  }

  async readFile(path: string): Promise<Uint8Array> {
    this.assertActive();
    return this.inner.readFile(path);
  }

  async writeFile(path: string, data: Uint8Array): Promise<void> {
    this.assertActive();
    await this.inner.writeFile(path, data);
  }

  async rename(fromPath: string, toPath: string): Promise<void> {
    this.assertActive();
    if (this.blockRename(fromPath, toPath)) {
      if (this.applyBeforeWait) {
        await this.inner.rename(fromPath, toPath);
      }
      this.gate.started.resolve();
      await Promise.race([this.gate.release.promise, this.dismissed.promise]);
      this.assertActive();
      if (this.applyBeforeWait) {
        return;
      }
    }
    await this.inner.rename(fromPath, toPath);
  }

  async unlink(path: string): Promise<void> {
    this.assertActive();
    await this.inner.unlink(path);
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.dismissed.resolve();
    await this.inner.dispose();
  }
}

function createFakeSettingsStore(folderPath: string | null) {
  let settings = AppSettingsSchema.parse({
    storage: { syncFolderPath: folderPath },
  });
  const store: Pick<SettingsStore, "get" | "update"> = {
    get: () => structuredClone(settings),
    update: (patch) => {
      const parsed = PartialAppSettingsSchema.parse(patch);
      settings = AppSettingsSchema.parse({
        ...settings,
        storage: { ...settings.storage, ...(parsed.storage ?? {}) },
      });
      return structuredClone(settings);
    },
  };
  return store;
}

function createEmptyStorage(): SyncStoragePort {
  return {
    deviceId: DEVICE_ID,
    exportSyncRecords: () => emptyRecords(),
    writeSyncMerge: () => false,
  };
}

describe("provider sync transport temp cleanup", () => {
  const tempDirs: string[] = [];

  const makeTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-provider-sync-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(["dispose", "disconnect"] as const)(
    "cleans hidden snapshot temp files on %s without deleting remote data",
    async (action) => {
      const root = makeTempDir();
      const folderPath = join(root, "Drive");
      const devicesPath = join(folderPath, "Tranquility", "devices");
      mkdirSync(devicesPath, { recursive: true });
      const remoteContent = JSON.stringify({
        formatVersion: 1,
        writerDeviceId: "device-remote",
        appVersion: "0.1.0",
        exportedAt: "2026-12-20T04:00:00.000Z",
        records: emptyRecords(),
      });
      const remotePath = join(devicesPath, "device-remote.json");
      writeFileSync(remotePath, remoteContent, "utf-8");

      const gate = { started: deferred<void>(), release: deferred<void>() };
      const factory = createProviderSyncTransportFactory({
        userDataDir: join(root, "userData"),
        appBundlePath: join(root, "Tranquility.app"),
        createFileSystem: () =>
          new GatedFileSystem(
            (fromPath) =>
              fromPath.includes(`${join("devices", `.${DEVICE_ID}.json.`)}`) &&
              fromPath.endsWith(".tmp"),
            gate,
          ),
      });
      const engine = new SyncEngine({
        settingsStore: createFakeSettingsStore(folderPath),
        storage: createEmptyStorage(),
        appVersion: "0.1.0",
        createTransport: factory,
        clock: () => new Date(FIXED_NOW),
      });

      const run = engine.syncNow();
      await gate.started.promise;
      expect(readdirSync(devicesPath).some((name) => name.endsWith(".tmp"))).toBe(true);
      expect(existsSync(join(devicesPath, `${DEVICE_ID}.json`))).toBe(false);

      if (action === "dispose") {
        await engine.dispose();
      } else {
        await engine.disconnectSyncFolder();
        await engine.dispose();
      }
      await run;

      expect(readdirSync(devicesPath)).toEqual(["device-remote.json"]);
      expect(readFileSync(remotePath, "utf-8")).toBe(remoteContent);
      expect(existsSync(join(devicesPath, `${DEVICE_ID}.json`))).toBe(false);
    },
  );

  it("cleans hidden probe temp files when disposal interrupts a completed probe rename", async () => {
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath, { recursive: true });
    const gate = { started: deferred<void>(), release: deferred<void>() };
    const factory = createProviderSyncTransportFactory({
      userDataDir: join(root, "userData"),
      appBundlePath: join(root, "Tranquility.app"),
      createFileSystem: () =>
        new GatedFileSystem(
          (fromPath) =>
            fromPath.includes(`${join("Tranquility", ".tranquility-probe-")}`) &&
            fromPath.endsWith("-a.tmp"),
          gate,
          true,
        ),
    });
    const transport = factory(folderPath, { signal: new AbortController().signal });
    const validation = transport.validateFolder();
    await gate.started.promise;
    const tranquilityPath = join(folderPath, "Tranquility");
    expect(
      readdirSync(tranquilityPath).some((name) => name.startsWith(".tranquility-probe-")),
    ).toBe(true);

    await transport.dispose?.();
    await validation;

    expect(
      readdirSync(tranquilityPath).filter((name) => name.startsWith(".tranquility-probe-")),
    ).toEqual([]);
    expect(readdirSync(join(tranquilityPath, "devices"))).toEqual([]);
  });

  it("cleans hidden blob temp files when disposing during a blob write without deleting existing blobs", async () => {
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath, { recursive: true });
    const bytes = new TextEncoder().encode("epub-bytes");
    const sha = createHash("sha256").update(bytes).digest("hex");
    const existingSha = "b".repeat(64);
    const gate = { started: deferred<void>(), release: deferred<void>() };
    const factory = createProviderSyncTransportFactory({
      userDataDir: join(root, "userData"),
      appBundlePath: join(root, "Tranquility.app"),
      createFileSystem: () =>
        new GatedFileSystem(
          (fromPath) =>
            fromPath.includes(`${join("epubs", `.${sha}.epub.`)}`) && fromPath.endsWith(".tmp"),
          gate,
        ),
    });
    const transport = factory(folderPath, { signal: new AbortController().signal });
    const validation = await transport.validateFolder();
    expect(validation.ok).toBe(true);
    if (!validation.ok) {
      return;
    }
    const existingPath = join(validation.epubsPath, `${existingSha}.epub`);
    writeFileSync(existingPath, "existing-blob", "utf-8");

    const blobWrite = transport.putBlob?.({
      kind: "epub",
      sha256: sha,
      bytes,
    });
    expect(blobWrite).toBeDefined();
    await gate.started.promise;
    expect(readdirSync(validation.epubsPath).some((name) => name.endsWith(".tmp"))).toBe(true);

    await transport.dispose?.();
    await blobWrite;

    expect(readdirSync(validation.epubsPath)).toEqual([`${existingSha}.epub`]);
    expect(readFileSync(existingPath, "utf-8")).toBe("existing-blob");
    expect(existsSync(join(validation.epubsPath, `${sha}.epub`))).toBe(false);
  });

  it("supports the default worker factory, explicit homeDir, pre-aborted contexts, and dispose failures", async () => {
    const root = makeTempDir();
    const defaultFactory = createProviderSyncTransportFactory({
      userDataDir: join(root, "userData"),
      appBundlePath: join(root, "Tranquility.app"),
      homeDir: join(root, "home"),
    });
    const defaultTransport = defaultFactory(join(root, "Folder"), {
      signal: new AbortController().signal,
    });
    await expect(defaultTransport.dispose?.()).resolves.toBeUndefined();

    const abortedController = new AbortController();
    abortedController.abort();
    const failingFs = {
      dispose: vi.fn(async () => {
        throw new Error("worker dispose failed");
      }),
    } as unknown as DisposableProviderFileSystem;
    const abortedFactory = createProviderSyncTransportFactory({
      userDataDir: join(root, "userData"),
      appBundlePath: join(root, "Tranquility.app"),
      createFileSystem: () => failingFs,
    });
    const abortedTransport = abortedFactory(join(root, "Folder"), {
      signal: abortedController.signal,
    });
    expect(failingFs.dispose).toHaveBeenCalledTimes(1);
    await expect(abortedTransport.dispose?.()).resolves.toBeUndefined();
    expect(failingFs.dispose).toHaveBeenCalledTimes(1);
  });
});
