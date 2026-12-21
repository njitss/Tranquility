import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { FolderCloudSummaryReader } from "../src/main/core/folder-cloud-summary.js";
import {
  type ProviderFileStats,
  type ProviderFileSystem,
  ProviderFsError,
} from "../src/main/core/provider-file-system.js";
import {
  legacyV5SnapshotRecords,
  makeBook,
  makeVoice,
  serializeSnapshotFixture,
} from "./helpers/sync-snapshot-fixtures.js";

const ROOT = "/Volumes/Sync/Tranquility";
const DEVICES_DIR = join(ROOT, "Tranquility", "devices");
const EPUBS_DIR = join(ROOT, "Tranquility", "blobs", "epubs");
const VOICES_DIR = join(ROOT, "Tranquility", "blobs", "voices");

type FsMethod = keyof ProviderFileSystem;

class FakeFolderFs implements ProviderFileSystem {
  readonly directories = new Set<string>();
  readonly files = new Map<string, Uint8Array>();
  readonly symlinks = new Set<string>();
  readonly calls: Array<{ method: FsMethod; path: string }> = [];
  readonly hooks: { onReadFile?: (path: string) => Promise<void> | void } = {};
  private readonly failures = new Map<FsMethod, Error[]>();

  failNext(method: FsMethod, error: Error): void {
    const queue = this.failures.get(method) ?? [];
    queue.push(error);
    this.failures.set(method, queue);
  }

  private record(method: FsMethod, path: string): void {
    this.calls.push({ method, path });
  }

  private maybeFail(method: FsMethod): void {
    const queue = this.failures.get(method);
    const error = queue?.shift();
    if (error) {
      throw error;
    }
  }

  seedDir(path: string): void {
    let current = path;
    while (current !== "" && current !== "/") {
      this.directories.add(current);
      current = dirname(current);
    }
    this.directories.add("/");
  }

  seedFile(path: string, contents: string | Uint8Array): void {
    this.seedDir(dirname(path));
    this.files.set(
      path,
      typeof contents === "string" ? new TextEncoder().encode(contents) : new Uint8Array(contents),
    );
  }

  seedSymlink(path: string): void {
    this.seedDir(dirname(path));
    this.symlinks.add(path);
  }

  seedRoot(): void {
    this.seedDir(ROOT);
  }

  assertReadOnly(): void {
    const writes = this.calls.filter(
      (call) =>
        call.method === "mkdir" ||
        call.method === "writeFile" ||
        call.method === "rename" ||
        call.method === "unlink",
    );
    expect(writes).toEqual([]);
    for (const call of this.calls) {
      expect(["realpath", "lstat", "stat", "readdir", "readFile"]).toContain(call.method);
    }
  }

  private statsFor(path: string): ProviderFileStats {
    if (this.symlinks.has(path)) {
      return { isDirectory: false, isFile: false, isSymbolicLink: true, size: 0 };
    }
    if (this.directories.has(path)) {
      return { isDirectory: true, isFile: false, isSymbolicLink: false, size: 0 };
    }
    const file = this.files.get(path);
    if (file) {
      return { isDirectory: false, isFile: true, isSymbolicLink: false, size: file.byteLength };
    }
    throw new ProviderFsError("ENOENT", "No such file or directory.");
  }

  async realpath(path: string): Promise<string> {
    this.record("realpath", path);
    this.maybeFail("realpath");
    return path;
  }

  async lstat(path: string): Promise<ProviderFileStats> {
    this.record("lstat", path);
    this.maybeFail("lstat");
    return this.statsFor(path);
  }

  async stat(path: string): Promise<ProviderFileStats> {
    this.record("stat", path);
    this.maybeFail("stat");
    return this.statsFor(path);
  }

  async readdir(path: string): Promise<string[]> {
    this.record("readdir", path);
    this.maybeFail("readdir");
    if (!this.directories.has(path)) {
      throw new ProviderFsError("ENOENT", "No such directory.");
    }
    const children = new Set<string>();
    for (const directory of this.directories) {
      if (dirname(directory) === path && directory !== path) {
        children.add(directory.slice(path.length + 1));
      }
    }
    for (const file of this.files.keys()) {
      if (dirname(file) === path) {
        children.add(file.slice(path.length + 1));
      }
    }
    return [...children].sort();
  }

  async mkdir(path: string): Promise<void> {
    this.record("mkdir", path);
    this.seedDir(path);
  }

  async readFile(path: string): Promise<Uint8Array> {
    this.record("readFile", path);
    await this.hooks.onReadFile?.(path);
    this.maybeFail("readFile");
    const file = this.files.get(path);
    if (!file) {
      throw new ProviderFsError("ENOENT", "No such file.");
    }
    return new Uint8Array(file);
  }

  async writeFile(path: string, data: Uint8Array): Promise<void> {
    this.record("writeFile", path);
    this.seedFile(path, data);
  }

  async rename(fromPath: string, toPath: string): Promise<void> {
    this.record("rename", fromPath);
    const file = this.files.get(fromPath);
    if (file) {
      this.files.delete(fromPath);
      this.seedFile(toPath, file);
    }
  }

  async unlink(path: string): Promise<void> {
    this.record("unlink", path);
    this.files.delete(path);
  }
}

describe("FolderCloudSummaryReader", () => {
  it("merges active book and voice totals without writes or internal details", async () => {
    const fs = new FakeFolderFs();
    fs.seedRoot();
    fs.seedFile(
      join(DEVICES_DIR, "device-a.json"),
      serializeSnapshotFixture("device-a", {
        books: [
          makeBook({
            id: "book-1",
            title: "Middlemarch",
            author: "George Eliot",
            updatedAt: "2026-12-10T00:00:00.000Z",
          }),
          makeBook({ id: "book-2", title: "Emma", author: "Jane Austen", deviceId: "device-a" }),
          makeBook({
            id: "book-3",
            title: "Deleted Book",
            author: "Someone",
            updatedAt: "2026-12-09T00:00:00.000Z",
          }),
        ],
        voices: [
          makeVoice({
            id: "voice-1",
            deviceId: "device-a",
            updatedAt: "2026-12-10T00:00:00.000Z",
          }),
          makeVoice({
            id: "voice-2",
            deviceId: "device-a",
            updatedAt: "2026-12-11T00:00:00.000Z",
            deletedAt: "2026-12-11T00:00:00.000Z",
          }),
        ],
      }),
    );
    fs.seedFile(
      join(DEVICES_DIR, "device-b.json"),
      serializeSnapshotFixture("device-b", {
        books: [
          makeBook({
            id: "book-1",
            title: "Middlemarch: A Study",
            author: "George Eliot",
            deviceId: "device-b",
            updatedAt: "2026-12-15T00:00:00.000Z",
          }),
          makeBook({
            id: "book-3",
            title: "Deleted Book",
            author: "Someone",
            deviceId: "device-b",
            updatedAt: "2026-12-11T00:00:00.000Z",
            deletedAt: "2026-12-11T00:00:00.000Z",
          }),
          makeBook({
            id: "book-4",
            title: "Emma",
            author: "Jane Austen",
            deviceId: "device-b",
            updatedAt: "2026-12-12T00:00:00.000Z",
          }),
        ],
        voices: [
          makeVoice({
            id: "voice-1",
            name: "Updated Voice",
            deviceId: "device-b",
            updatedAt: "2026-12-15T00:00:00.000Z",
          }),
          makeVoice({
            id: "voice-2",
            deviceId: "device-b",
            updatedAt: "2026-12-12T00:00:00.000Z",
            deletedAt: "2026-12-12T00:00:00.000Z",
          }),
          makeVoice({ id: "voice-3", deviceId: "device-b" }),
        ],
      }),
    );
    fs.seedFile(join(EPUBS_DIR, `${"b".repeat(64)}.epub`), "orphan book blob");
    fs.seedFile(join(VOICES_DIR, `${"c".repeat(64)}.wav`), "orphan voice blob");
    fs.seedFile(join(DEVICES_DIR, "notes.txt"), "unrelated");
    fs.seedFile(join(DEVICES_DIR, "device-bad.json"), "not json");
    fs.seedFile(join(DEVICES_DIR, "device-empty.json"), "{}");
    fs.seedSymlink(join(DEVICES_DIR, "device-link.json"));
    fs.seedDir(join(DEVICES_DIR, "device-dir.json"));
    fs.seedFile(
      join(DEVICES_DIR, "device-c.json"),
      serializeSnapshotFixture("device-other", {
        books: [
          makeBook({
            id: "book-wrong",
            title: "Wrong Device",
            author: "No One",
            deviceId: "device-other",
          }),
        ],
      }),
    );
    fs.seedFile(
      join(DEVICES_DIR, "device-future.json"),
      serializeSnapshotFixture("device-future", { formatVersion: 99 }),
    );

    const lister = new FolderCloudSummaryReader({
      folderPath: ROOT,
      fs,
      isConnected: () => true,
    });

    const result = await lister.getSummary();

    expect(result).toEqual({
      status: "ready",
      summary: { books: 3, voices: 2 },
    });
    const serialized = JSON.stringify(result);
    for (const hidden of [
      ROOT,
      "device-a",
      "device-b",
      "Tranquility",
      "devices",
      ".json",
      "epub",
      ".epub",
      "wav",
      ".wav",
      "b".repeat(64),
      "c".repeat(64),
    ]) {
      expect(serialized).not.toContain(hidden);
    }
    expect(fs.calls.filter((call) => call.method === "readdir")).toHaveLength(1);
    expect(fs.calls.filter((call) => call.method === "readFile")).toHaveLength(6);
    fs.assertReadOnly();
  });

  it("reports the connected root folder as unavailable and returns a calm empty list when only Tranquility or devices is missing", async () => {
    const missingRoot = new FakeFolderFs();
    const missingRootLister = new FolderCloudSummaryReader({
      folderPath: ROOT,
      fs: missingRoot,
      isConnected: () => true,
    });
    await expect(missingRootLister.getSummary()).resolves.toEqual({
      status: "error",
      reason: "offline",
    });
    missingRoot.assertReadOnly();

    const missingTranquility = new FakeFolderFs();
    missingTranquility.seedRoot();
    const missingTranquilityLister = new FolderCloudSummaryReader({
      folderPath: ROOT,
      fs: missingTranquility,
      isConnected: () => true,
    });
    await expect(missingTranquilityLister.getSummary()).resolves.toEqual({
      status: "ready",
      summary: { books: 0, voices: 0 },
    });
    missingTranquility.assertReadOnly();

    const missingDevices = new FakeFolderFs();
    missingDevices.seedRoot();
    missingDevices.seedDir(join(ROOT, "Tranquility"));
    const missingDevicesLister = new FolderCloudSummaryReader({
      folderPath: ROOT,
      fs: missingDevices,
      isConnected: () => true,
    });
    await expect(missingDevicesLister.getSummary()).resolves.toEqual({
      status: "ready",
      summary: { books: 0, voices: 0 },
    });
    missingDevices.assertReadOnly();

    const emptyDevices = new FakeFolderFs();
    emptyDevices.seedRoot();
    emptyDevices.seedDir(DEVICES_DIR);
    const emptyDevicesLister = new FolderCloudSummaryReader({
      folderPath: ROOT,
      fs: emptyDevices,
      isConnected: () => true,
    });
    await expect(emptyDevicesLister.getSummary()).resolves.toEqual({
      status: "ready",
      summary: { books: 0, voices: 0 },
    });
    emptyDevices.assertReadOnly();
  });

  it("maps permission, timeout, unavailable, cancelled, and disconnected errors safely", async () => {
    const cases: Array<{ method: FsMethod; error: Error; reason: string }> = [
      { method: "readdir", error: new ProviderFsError("EACCES", "denied"), reason: "permission" },
      { method: "readdir", error: new ProviderFsError("EPERM", "denied"), reason: "permission" },
      { method: "readdir", error: new ProviderFsError("ETIMEDOUT", "timeout"), reason: "timeout" },
      { method: "readdir", error: new ProviderFsError("EIO", "io error"), reason: "offline" },
      { method: "readdir", error: new ProviderFsError("ENOTDIR", "not a dir"), reason: "offline" },
      { method: "readdir", error: new Error("boom"), reason: "error" },
    ];
    for (const testCase of cases) {
      const fs = new FakeFolderFs();
      fs.seedFile(join(DEVICES_DIR, "device-a.json"), serializeSnapshotFixture("device-a"));
      fs.failNext(testCase.method, testCase.error);
      const lister = new FolderCloudSummaryReader({
        folderPath: ROOT,
        fs,
        isConnected: () => true,
      });
      await expect(lister.getSummary()).resolves.toEqual({
        status: "error",
        reason: testCase.reason,
      });
      fs.assertReadOnly();
    }

    for (const testCase of cases) {
      const fs = new FakeFolderFs();
      fs.seedFile(join(DEVICES_DIR, "device-a.json"), serializeSnapshotFixture("device-a"));
      fs.failNext("readFile", testCase.error);
      const lister = new FolderCloudSummaryReader({
        folderPath: ROOT,
        fs,
        isConnected: () => true,
      });
      await expect(lister.getSummary()).resolves.toEqual({
        status: "error",
        reason: testCase.reason,
      });
      fs.assertReadOnly();
    }

    const rootFile = new FakeFolderFs();
    rootFile.seedFile(ROOT, "not a folder");
    const rootFileLister = new FolderCloudSummaryReader({
      folderPath: ROOT,
      fs: rootFile,
      isConnected: () => true,
    });
    await expect(rootFileLister.getSummary()).resolves.toEqual({
      status: "error",
      reason: "error",
    });
    rootFile.assertReadOnly();

    const symlinkRoot = new FakeFolderFs();
    symlinkRoot.seedSymlink(ROOT);
    const symlinkRootLister = new FolderCloudSummaryReader({
      folderPath: ROOT,
      fs: symlinkRoot,
      isConnected: () => true,
    });
    await expect(symlinkRootLister.getSummary()).resolves.toEqual({
      status: "error",
      reason: "error",
    });
    symlinkRoot.assertReadOnly();

    const timedOut = new FakeFolderFs();
    timedOut.seedFile(join(DEVICES_DIR, "device-a.json"), serializeSnapshotFixture("device-a"));
    timedOut.hooks.onReadFile = () => new Promise<void>(() => {});
    const timedOutLister = new FolderCloudSummaryReader({
      folderPath: ROOT,
      fs: timedOut,
      isConnected: () => true,
      operationTimeoutMs: 15,
    });
    await expect(timedOutLister.getSummary()).resolves.toEqual({
      status: "error",
      reason: "timeout",
    });
    timedOut.assertReadOnly();

    const disconnectedFs = new FakeFolderFs();
    const disconnected = new FolderCloudSummaryReader({
      folderPath: ROOT,
      fs: disconnectedFs,
      isConnected: () => false,
    });
    await expect(disconnected.getSummary()).resolves.toEqual({
      status: "error",
      reason: "disconnected",
    });
    expect(disconnectedFs.calls).toEqual([]);
  });

  it("honors cancellation and disconnect while loading safely", async () => {
    const cancelledFs = new FakeFolderFs();
    const controller = new AbortController();
    controller.abort();
    const cancelled = new FolderCloudSummaryReader({
      folderPath: ROOT,
      fs: cancelledFs,
      isConnected: () => true,
    });
    await expect(cancelled.getSummary({ signal: controller.signal })).resolves.toEqual({
      status: "error",
      reason: "cancelled",
    });
    expect(cancelledFs.calls).toEqual([]);

    const abortingFs = new FakeFolderFs();
    abortingFs.seedFile(join(DEVICES_DIR, "device-a.json"), serializeSnapshotFixture("device-a"));
    const abortController = new AbortController();
    abortingFs.hooks.onReadFile = () => {
      abortController.abort();
    };
    const aborting = new FolderCloudSummaryReader({
      folderPath: ROOT,
      fs: abortingFs,
      isConnected: () => true,
    });
    await expect(aborting.getSummary({ signal: abortController.signal })).resolves.toEqual({
      status: "error",
      reason: "cancelled",
    });
    abortingFs.assertReadOnly();

    let connected = true;
    const disconnectingFs = new FakeFolderFs();
    disconnectingFs.seedFile(
      join(DEVICES_DIR, "device-a.json"),
      serializeSnapshotFixture("device-a"),
    );
    disconnectingFs.hooks.onReadFile = () => {
      connected = false;
    };
    const disconnecting = new FolderCloudSummaryReader({
      folderPath: ROOT,
      fs: disconnectingFs,
      isConnected: () => connected,
    });
    await expect(disconnecting.getSummary()).resolves.toEqual({
      status: "error",
      reason: "disconnected",
    });
    disconnectingFs.assertReadOnly();
  });

  it("skips corrupt snapshots safely without exposing raw data", async () => {
    const fs = new FakeFolderFs();
    fs.seedRoot();
    const malformed = JSON.stringify({
      formatVersion: 5,
      writerDeviceId: "device-a",
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T04:00:00.000Z",
      records: {
        ...legacyV5SnapshotRecords(),
        books: [{ id: "invalid" }],
      },
    });
    fs.seedFile(join(DEVICES_DIR, "device-a.json"), malformed);
    fs.seedFile(join(DEVICES_DIR, "device-corrupt.json"), "{not valid json");
    fs.seedFile(
      join(DEVICES_DIR, "device-b.json"),
      serializeSnapshotFixture("device-b", {
        books: [
          makeBook({
            id: "book-3",
            title: "Persuasion",
            author: "Jane Austen",
            deviceId: "device-b",
          }),
        ],
      }),
    );
    const lister = new FolderCloudSummaryReader({
      folderPath: ROOT,
      fs,
      isConnected: () => true,
    });

    await expect(lister.getSummary()).resolves.toEqual({
      status: "ready",
      summary: { books: 1, voices: 0 },
    });
    fs.assertReadOnly();

    const onlyCorrupt = new FakeFolderFs();
    onlyCorrupt.seedRoot();
    onlyCorrupt.seedFile(join(DEVICES_DIR, "device-a.json"), "{not valid json");
    const onlyCorruptLister = new FolderCloudSummaryReader({
      folderPath: ROOT,
      fs: onlyCorrupt,
      isConnected: () => true,
    });
    await expect(onlyCorruptLister.getSummary()).resolves.toEqual({
      status: "error",
      reason: "corrupt",
    });
    onlyCorrupt.assertReadOnly();

    const noReadableSnapshots = new FakeFolderFs();
    noReadableSnapshots.seedRoot();
    noReadableSnapshots.seedFile(join(DEVICES_DIR, "device-a.json"), "{not valid json");
    noReadableSnapshots.seedFile(join(DEVICES_DIR, "device-empty.json"), "{}");
    noReadableSnapshots.seedFile(
      join(DEVICES_DIR, "device-b.json"),
      serializeSnapshotFixture("device-other", {
        books: [makeBook({ id: "book-wrong", title: "Wrong Device", author: "No One" })],
      }),
    );
    noReadableSnapshots.seedFile(
      join(DEVICES_DIR, "device-future.json"),
      serializeSnapshotFixture("device-future", { formatVersion: 99 }),
    );
    const noReadableSnapshotsLister = new FolderCloudSummaryReader({
      folderPath: ROOT,
      fs: noReadableSnapshots,
      isConnected: () => true,
    });
    await expect(noReadableSnapshotsLister.getSummary()).resolves.toEqual({
      status: "error",
      reason: "corrupt",
    });
    noReadableSnapshots.assertReadOnly();
  });
});
