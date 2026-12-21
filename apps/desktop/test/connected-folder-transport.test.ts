import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  ConnectedFolderTransport,
  blobFilename,
  classifyProviderReadError,
  parseBlobFilename,
  parseSnapshotFilename,
  snapshotFilename,
} from "../src/main/core/connected-folder-transport.js";
import {
  type ProviderFileStats,
  type ProviderFileSystem,
  ProviderFsError,
} from "../src/main/core/provider-file-system.js";
import { WorkerProviderFileSystem } from "../src/main/core/provider-fs-worker-client.js";

type Intercept = (
  method: keyof ProviderFileSystem,
  args: unknown[],
  proceed: () => Promise<unknown>,
) => Promise<unknown>;

class InterceptingProviderFs implements ProviderFileSystem {
  readonly calls: Array<{ method: keyof ProviderFileSystem; args: unknown[] }> = [];

  constructor(
    private readonly base: ProviderFileSystem,
    private readonly intercept?: Intercept,
  ) {}

  private async run<T>(
    method: keyof ProviderFileSystem,
    args: unknown[],
    proceed: () => Promise<T>,
  ): Promise<T> {
    this.calls.push({ method, args });
    if (this.intercept) {
      return (await this.intercept(method, args, proceed)) as T;
    }
    return proceed();
  }

  realpath(path: string): Promise<string> {
    return this.run("realpath", [path], () => this.base.realpath(path));
  }

  lstat(path: string): Promise<ProviderFileStats> {
    return this.run("lstat", [path], () => this.base.lstat(path));
  }

  stat(path: string): Promise<ProviderFileStats> {
    return this.run("stat", [path], () => this.base.stat(path));
  }

  readdir(path: string): Promise<string[]> {
    return this.run("readdir", [path], () => this.base.readdir(path));
  }

  mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
    return this.run("mkdir", [path, options], () => this.base.mkdir(path, options));
  }

  readFile(path: string): Promise<Uint8Array> {
    return this.run("readFile", [path], () => this.base.readFile(path));
  }

  writeFile(path: string, data: Uint8Array): Promise<void> {
    return this.run("writeFile", [path, data], () => this.base.writeFile(path, data));
  }

  rename(fromPath: string, toPath: string): Promise<void> {
    return this.run("rename", [fromPath, toPath], () => this.base.rename(fromPath, toPath));
  }

  unlink(path: string): Promise<void> {
    return this.run("unlink", [path], () => this.base.unlink(path));
  }
}

describe("ConnectedFolderTransport", () => {
  const tempDirs: string[] = [];
  let baseFs: WorkerProviderFileSystem;

  beforeAll(async () => {
    baseFs = new WorkerProviderFileSystem();
    await baseFs.realpath("/");
  });

  afterAll(async () => {
    await baseFs.dispose();
  });

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const makeTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-sync-transport-"));
    tempDirs.push(dir);
    return dir;
  };

  const makeSafeTransport = (folderPath: string) => {
    const root = makeTempDir();
    return new ConnectedFolderTransport({
      folderPath,
      fs: baseFs,
      homeDir: join(root, "home"),
      userDataDir: join(root, "user-data"),
      appBundlePath: join(root, "Tranquility.app"),
    });
  };

  it("validates a real folder, creates the complete Tranquility layout, and cleans its probe", async () => {
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath);

    const transport = makeSafeTransport(folderPath);
    const result = await transport.validateFolder();

    const canonicalPath = realpathSync(folderPath);
    expect(result).toEqual({
      ok: true,
      canonicalPath,
      tranquilityPath: join(canonicalPath, "Tranquility"),
      devicesPath: join(canonicalPath, "Tranquility", "devices"),
      blobsPath: join(canonicalPath, "Tranquility", "blobs"),
      epubsPath: join(canonicalPath, "Tranquility", "blobs", "epubs"),
      coversPath: join(canonicalPath, "Tranquility", "blobs", "covers"),
      voicesPath: join(canonicalPath, "Tranquility", "blobs", "voices"),
    });
    if (!result.ok) {
      return;
    }

    for (const directory of [
      result.tranquilityPath,
      result.devicesPath,
      result.blobsPath,
      result.epubsPath,
      result.coversPath,
      result.voicesPath,
    ]) {
      expect(statSync(directory).isDirectory()).toBe(true);
    }
    expect(readdirSync(result.tranquilityPath).sort()).toEqual(["blobs", "devices"]);
    expect(readdirSync(result.devicesPath)).toEqual([]);
    expect(readdirSync(result.epubsPath)).toEqual([]);
    expect(readdirSync(result.coversPath)).toEqual([]);
    expect(readdirSync(result.voicesPath)).toEqual([]);

    await expect(transport.validateFolder()).resolves.toEqual(result);
    expect(existsSync(result.tranquilityPath)).toBe(true);
  });
  it("rejects files, symlinks, packages, bundles, and dangerous roots with structured results", async () => {
    const root = makeTempDir();
    const homeDir = join(root, "home");
    const libraryDir = join(homeDir, "Library");
    const mobileDocumentsDir = join(libraryDir, "Mobile Documents");
    const cloudStorageDir = join(libraryDir, "CloudStorage");
    const preferencesDir = join(libraryDir, "Preferences");
    const userDataDir = join(root, "userData");
    const appBundlePath = join(root, "TranquilityApp");
    const appResourcesDir = join(appBundlePath, "Contents", "Resources");
    const ordinaryFolder = join(root, "ordinary");
    const symlinkTarget = join(root, "symlink-target");
    const selectedSymlink = join(root, "selected-link");
    const packageDir = join(root, "Bundle.app");
    const ordinaryFile = join(root, "notes.txt");
    for (const dir of [
      homeDir,
      libraryDir,
      mobileDocumentsDir,
      cloudStorageDir,
      preferencesDir,
      userDataDir,
      appResourcesDir,
      ordinaryFolder,
      symlinkTarget,
      packageDir,
    ]) {
      mkdirSync(dir, { recursive: true });
    }
    writeFileSync(ordinaryFile, "not a folder");
    symlinkSync(symlinkTarget, selectedSymlink);

    const validate = (folderPath: string) =>
      new ConnectedFolderTransport({
        folderPath,
        fs: baseFs,
        homeDir,
        userDataDir,
        appBundlePath,
      }).validateFolder();

    await expect(validate(ordinaryFile)).resolves.toMatchObject({
      ok: false,
      reason: "invalid-layout",
      detail: "not-directory",
    });
    await expect(validate(selectedSymlink)).resolves.toMatchObject({
      ok: false,
      reason: "invalid-layout",
      detail: "symlink",
    });
    await expect(validate(packageDir)).resolves.toMatchObject({
      ok: false,
      reason: "invalid-layout",
      detail: "package",
    });

    for (const dangerousPath of [
      "/",
      "/System",
      "/Library",
      homeDir,
      libraryDir,
      mobileDocumentsDir,
      cloudStorageDir,
      preferencesDir,
      userDataDir,
      appBundlePath,
      appResourcesDir,
    ]) {
      await expect(validate(dangerousPath)).resolves.toMatchObject({
        ok: false,
        reason: "invalid-layout",
        detail: "dangerous-root",
      });
    }

    const iCloudContainer = join(mobileDocumentsDir, "com~apple~CloudDocs");
    mkdirSync(iCloudContainer);
    await expect(validate(iCloudContainer)).resolves.toMatchObject({ ok: true });
    const providerRoot = join(cloudStorageDir, "GoogleDrive-user@example.com");
    mkdirSync(providerRoot);
    await expect(validate(providerRoot)).resolves.toMatchObject({ ok: true });
  });

  it("rejects Tranquility layout conflicts without destructively repairing them", async () => {
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath);
    const conflictingFile = join(folderPath, "Tranquility");
    writeFileSync(conflictingFile, "keep me");
    const transport = makeSafeTransport(folderPath);

    await expect(transport.validateFolder()).resolves.toMatchObject({
      ok: false,
      reason: "invalid-layout",
      detail: "layout-conflict",
    });
    expect(readdirSync(folderPath)).toEqual(["Tranquility"]);
    expect(statSync(conflictingFile).isFile()).toBe(true);

    const secondFolder = join(root, "Drive2");
    mkdirSync(join(secondFolder, "Tranquility"), { recursive: true });
    const outside = join(root, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "precious.txt"), "keep");
    symlinkSync(outside, join(secondFolder, "Tranquility", "devices"));
    const secondTransport = makeSafeTransport(secondFolder);

    await expect(secondTransport.validateFolder()).resolves.toMatchObject({
      ok: false,
      reason: "invalid-layout",
      detail: "layout-conflict",
    });
    expect(statSync(join(outside, "precious.txt")).isFile()).toBe(true);
    expect(readdirSync(outside)).toEqual(["precious.txt"]);
  });

  it("maps permission-denied provider errors during validation and probe without deleting data", async () => {
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath);

    const lstatDenied = new InterceptingProviderFs(baseFs, async (method, args, proceed) => {
      if (method === "lstat" && String(args[0]) === folderPath) {
        throw new ProviderFsError("EACCES", "denied");
      }
      return proceed();
    });
    await expect(
      new ConnectedFolderTransport({
        folderPath,
        fs: lstatDenied,
        homeDir: join(root, "home"),
        userDataDir: join(root, "userData"),
        appBundlePath: join(root, "TranquilityApp"),
      }).validateFolder(),
    ).resolves.toMatchObject({
      ok: false,
      reason: "permission-denied",
      code: "EACCES",
    });

    const mkdirDenied = new InterceptingProviderFs(baseFs, async (method, args, proceed) => {
      if (method === "mkdir" && String(args[0]).endsWith("/Tranquility")) {
        throw new ProviderFsError("EPERM", "denied");
      }
      return proceed();
    });
    await expect(
      new ConnectedFolderTransport({
        folderPath,
        fs: mkdirDenied,
        homeDir: join(root, "home"),
        userDataDir: join(root, "userData"),
        appBundlePath: join(root, "TranquilityApp"),
      }).validateFolder(),
    ).resolves.toMatchObject({
      ok: false,
      reason: "permission-denied",
      code: "EPERM",
    });

    const probeDenied = new InterceptingProviderFs(baseFs, async (method, args, proceed) => {
      if (method === "writeFile" && String(args[0]).includes(".tranquility-probe-")) {
        throw new ProviderFsError("EACCES", "denied");
      }
      return proceed();
    });
    await expect(
      new ConnectedFolderTransport({
        folderPath,
        fs: probeDenied,
        homeDir: join(root, "home"),
        userDataDir: join(root, "userData"),
        appBundlePath: join(root, "TranquilityApp"),
      }).validateFolder(),
    ).resolves.toMatchObject({
      ok: false,
      reason: "permission-denied",
      code: "EACCES",
    });
    expect(probeDenied.calls.some((call) => call.method === "unlink")).toBe(true);
  });

  it("returns unavailable and timeout results for provider failures, delays, and hangs", async () => {
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath);

    const missing = new InterceptingProviderFs(baseFs, async (method, args, proceed) => {
      if (method === "lstat" && String(args[0]) === folderPath) {
        throw new ProviderFsError("ENOENT", "offline");
      }
      return proceed();
    });
    await expect(
      new ConnectedFolderTransport({
        folderPath,
        fs: missing,
        homeDir: join(root, "home"),
        userDataDir: join(root, "userData"),
        appBundlePath: join(root, "TranquilityApp"),
      }).validateFolder(),
    ).resolves.toMatchObject({ ok: false, reason: "unavailable", code: "ENOENT" });

    const ioError = new InterceptingProviderFs(baseFs, async (method, args, proceed) => {
      if (method === "readFile" && String(args[0]).includes(".tranquility-probe-")) {
        throw new ProviderFsError("EIO", "provider offline");
      }
      return proceed();
    });
    await expect(
      new ConnectedFolderTransport({
        folderPath,
        fs: ioError,
        homeDir: join(root, "home"),
        userDataDir: join(root, "userData"),
        appBundlePath: join(root, "TranquilityApp"),
      }).validateFolder(),
    ).resolves.toMatchObject({ ok: false, reason: "unavailable", code: "EIO" });

    const deadlock = new InterceptingProviderFs(baseFs, async (method, args, proceed) => {
      if (method === "readFile" && String(args[0]).includes(".tranquility-probe-")) {
        throw new ProviderFsError("EDEADLK", "dataless deadlock");
      }
      return proceed();
    });
    await expect(
      new ConnectedFolderTransport({
        folderPath,
        fs: deadlock,
        homeDir: join(root, "home"),
        userDataDir: join(root, "userData"),
        appBundlePath: join(root, "TranquilityApp"),
      }).validateFolder(),
    ).resolves.toMatchObject({ ok: false, reason: "timeout", code: "EDEADLK" });

    const delayedHydration = new InterceptingProviderFs(baseFs, async (method, args, proceed) => {
      if (method === "readFile" && String(args[0]).includes(".tranquility-probe-")) {
        await Promise.resolve();
      }
      return proceed();
    });
    await expect(
      new ConnectedFolderTransport({
        folderPath,
        fs: delayedHydration,
        homeDir: join(root, "home"),
        userDataDir: join(root, "userData"),
        appBundlePath: join(root, "TranquilityApp"),
        probeTimeoutMs: 1000,
      }).validateFolder(),
    ).resolves.toMatchObject({ ok: true });

    const hangingWrite = new InterceptingProviderFs(baseFs, async (method, args, proceed) => {
      if (method === "writeFile" && String(args[0]).includes(".tranquility-probe-")) {
        return new Promise(() => undefined);
      }
      return proceed();
    });
    await expect(
      new ConnectedFolderTransport({
        folderPath,
        fs: hangingWrite,
        homeDir: join(root, "home"),
        userDataDir: join(root, "userData"),
        appBundlePath: join(root, "TranquilityApp"),
        operationTimeoutMs: 100,
        probeTimeoutMs: 30,
      }).validateFolder(),
    ).resolves.toMatchObject({ ok: false, reason: "timeout", code: "ETIMEDOUT" });
    expect(hangingWrite.calls.some((call) => call.method === "unlink")).toBe(true);
  });

  it("returns write-failed for probe write, rename, read mismatch, and remove failures with cleanup", async () => {
    const root = makeTempDir();
    for (const [index, failureMethod] of (
      ["writeFile", "rename", "readFile", "unlink"] as const
    ).entries()) {
      const folderPath = join(root, `Drive-${index}`);
      mkdirSync(folderPath);
      let unlinkFailureConsumed = false;
      const failing = new InterceptingProviderFs(baseFs, async (method, args, proceed) => {
        const isProbe = String(args[0]).includes(".tranquility-probe-");
        if (method === failureMethod && isProbe) {
          if (failureMethod === "unlink") {
            if (!unlinkFailureConsumed) {
              unlinkFailureConsumed = true;
              throw new ProviderFsError("ENOSPC", "probe failed");
            }
            return proceed();
          }
          if (failureMethod === "readFile") {
            return new Uint8Array([0, 1, 2, 3]);
          }
          throw new ProviderFsError("ENOSPC", "probe failed");
        }
        return proceed();
      });
      await expect(
        new ConnectedFolderTransport({
          folderPath,
          fs: failing,
          homeDir: join(root, "home"),
          userDataDir: join(root, "userData"),
          appBundlePath: join(root, "TranquilityApp"),
          operationTimeoutMs: 1000,
          probeTimeoutMs: 1000,
        }).validateFolder(),
      ).resolves.toMatchObject({ ok: false, reason: "write-failed" });

      const tranquilityPath = join(realpathSync(folderPath), "Tranquility");
      expect(readdirSync(tranquilityPath).sort()).toEqual(["blobs", "devices"]);
      const unlinkCalls = failing.calls.filter((call) => call.method === "unlink");
      expect(unlinkCalls.length).toBeGreaterThan(0);
      expect(index).toBeGreaterThanOrEqual(0);
    }
  });

  it("cleans probe temp files when rename fails on a real folder", async () => {
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath);
    const failingRename = new InterceptingProviderFs(baseFs, async (method, args, proceed) => {
      if (method === "rename" && String(args[0]).includes(".tranquility-probe-")) {
        throw new ProviderFsError("ENOSPC", "no space");
      }
      return proceed();
    });
    const transport = new ConnectedFolderTransport({
      folderPath,
      fs: failingRename,
      homeDir: join(root, "home"),
      userDataDir: join(root, "userData"),
      appBundlePath: join(root, "TranquilityApp"),
    });

    await expect(transport.validateFolder()).resolves.toMatchObject({
      ok: false,
      reason: "write-failed",
      detail: "probe-failed",
    });
    const tranquilityPath = join(realpathSync(folderPath), "Tranquility");
    expect(readdirSync(tranquilityPath).sort()).toEqual(["blobs", "devices"]);
  });

  it("enforces exact snapshot and blob filename grammars", () => {
    const deviceId = "11111111-2222-4333-8444-555555555555";
    expect(snapshotFilename(deviceId)).toBe(`${deviceId}.json`);
    expect(parseSnapshotFilename(`${deviceId}.json`)).toBe(deviceId);
    expect(parseSnapshotFilename("device-a.json")).toBe("device-a");
    for (const invalid of [
      `${deviceId}.json.tmp`,
      `.${deviceId}.json`,
      `${deviceId} 2.json`,
      `${deviceId} (1).json`,
      `${deviceId}.json.partial`,
      "device.a.json",
      "../device.json",
      "device.json.json",
      "device.JSON",
    ]) {
      expect(parseSnapshotFilename(invalid)).toBeNull();
    }
    expect(() => snapshotFilename("../escape")).toThrow();
    expect(() => snapshotFilename("device/name")).toThrow();

    const hash = "a".repeat(64);
    expect(blobFilename("epub", hash)).toBe(`${hash}.epub`);
    expect(blobFilename("cover", "B".repeat(64), ".PNG")).toBe(`${"b".repeat(64)}.png`);
    expect(parseBlobFilename(`${hash}.epub`)).toEqual({
      kind: "epub",
      sha256: hash,
      ext: "epub",
    });
    expect(parseBlobFilename(`${hash}.jpg`)).toEqual({
      kind: "cover",
      sha256: hash,
      ext: "jpg",
    });
    expect(blobFilename("voice", hash)).toBe(`${hash}.wav`);
    expect(parseBlobFilename(`${hash}.wav`)).toEqual({
      kind: "voice",
      sha256: hash,
      ext: "wav",
    });
    expect(parseBlobFilename(`${hash}.jpg`, "epub")).toBeNull();
    expect(parseBlobFilename(`${hash}.wav`, "cover")).toBeNull();
    for (const invalid of [
      `${hash.toUpperCase()}.epub`,
      `${hash}.epub.tmp`,
      `.${hash}.epub`,
      `${hash}.epub.partial`,
      `${hash}.epub (1)`,
      `${hash}.epub 2`,
      `${hash}.bmp`,
      `${hash}`,
    ]) {
      expect(parseBlobFilename(invalid)).toBeNull();
    }
    expect(() => blobFilename("epub", "../secret.epub")).toThrow();
    expect(() => blobFilename("cover", hash, "exe")).toThrow();
  });

  it("scans snapshots with exact filenames and ignores temp, partial, and conflict copies without deleting them", async () => {
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath);
    const transport = makeSafeTransport(folderPath);
    const validation = await transport.validateFolder();
    expect(validation.ok).toBe(true);
    if (!validation.ok) {
      return;
    }

    const validOne = "11111111-1111-4111-8111-111111111111.json";
    const validTwo = "device-a.json";
    const ignoredFiles = [
      `.${validOne}.123.abcd.tmp`,
      `${validOne}.tmp`,
      `${validOne}.partial`,
      `${validOne} (1).json`,
      `${validOne} 2.json`,
      `${validOne}.json.tmp`,
      `.${validTwo}.json`,
      "device.a.json",
      "notes$.json",
      "truncated",
      "linked-target.txt",
    ];
    writeFileSync(join(validation.devicesPath, validOne), '{"formatVersion":1}');
    writeFileSync(join(validation.devicesPath, validTwo), '{"partial":');
    for (const filename of ignoredFiles) {
      writeFileSync(join(validation.devicesPath, filename), "ignore-me");
    }
    mkdirSync(join(validation.devicesPath, "directory.json"));
    symlinkSync(
      join(validation.devicesPath, "linked-target.txt"),
      join(validation.devicesPath, "linked.json"),
    );

    const scan = await transport.scanSnapshots();
    expect(scan.ok).toBe(true);
    if (!scan.ok) {
      return;
    }
    expect(scan.snapshots.map((snapshot) => snapshot.filename)).toEqual([validOne, validTwo]);
    expect(scan.snapshots.map((snapshot) => snapshot.deviceId)).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "device-a",
    ]);
    expect(scan.ignored).toEqual([...ignoredFiles, "directory.json", "linked.json"].sort());
    for (const filename of [...ignoredFiles, "directory.json", "linked.json"]) {
      expect(existsSync(join(validation.devicesPath, filename))).toBe(true);
    }
    expect(readdirSync(validation.devicesPath)).toHaveLength(2 + ignoredFiles.length + 2);
    expect(existsSync(join(validation.devicesPath, validOne))).toBe(true);
    expect(existsSync(join(validation.devicesPath, validTwo))).toBe(true);
  });

  it("scans blobs for each kind with exact content-addressed filenames and ignores everything else", async () => {
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath);
    const transport = makeSafeTransport(folderPath);
    const validation = await transport.validateFolder();
    expect(validation.ok).toBe(true);
    if (!validation.ok) {
      return;
    }

    const epubHash = "a".repeat(64);
    const coverHash = "b".repeat(64);
    const voiceHash = "d".repeat(64);
    const epubFile = `${epubHash}.epub`;
    const coverFile = `${coverHash}.png`;
    const voiceFile = `${voiceHash}.wav`;
    writeFileSync(join(validation.epubsPath, epubFile), "epub-bytes");
    writeFileSync(join(validation.epubsPath, `${coverHash}.png`), "cover-in-wrong-folder");
    writeFileSync(join(validation.epubsPath, `${epubHash}.epub.tmp`), "temp");
    writeFileSync(join(validation.epubsPath, `${epubHash}.epub (1)`), "conflict");
    const uppercaseHash = "D".repeat(64);
    writeFileSync(join(validation.epubsPath, `${uppercaseHash}.epub`), "uppercase");
    writeFileSync(join(validation.epubsPath, `.${epubHash}.epub`), "hidden");
    mkdirSync(join(validation.epubsPath, `${"c".repeat(64)}.epub`));
    writeFileSync(join(validation.coversPath, coverFile), "cover-bytes");
    writeFileSync(join(validation.coversPath, `${coverHash}.JPG`), "uppercase-ext");
    writeFileSync(join(validation.coversPath, `${coverHash}.bmp`), "unsupported-ext");
    writeFileSync(join(validation.coversPath, `${coverHash}.png.partial`), "partial");
    writeFileSync(join(validation.coversPath, `${coverHash}.png.tmp`), "temp");
    writeFileSync(join(validation.voicesPath, voiceFile), "voice-bytes");
    writeFileSync(join(validation.voicesPath, `${voiceHash}.mp3`), "unsupported-ext");
    writeFileSync(join(validation.voicesPath, `${voiceHash}.wav.tmp`), "temp");

    const epubScan = await transport.scanBlobs("epub");
    expect(epubScan).toEqual({
      ok: true,
      kind: "epub",
      blobs: [
        {
          kind: "epub",
          sha256: epubHash,
          ext: "epub",
          filename: epubFile,
          path: join(validation.epubsPath, epubFile),
        },
      ],
      ignored: [
        `.${epubHash}.epub`,
        `${coverHash}.png`,
        `${epubHash}.epub (1)`,
        `${epubHash}.epub.tmp`,
        `${uppercaseHash}.epub`,
        `${"c".repeat(64)}.epub`,
      ].sort(),
    });

    const coverScan = await transport.scanBlobs("cover");
    expect(coverScan).toEqual({
      ok: true,
      kind: "cover",
      blobs: [
        {
          kind: "cover",
          sha256: coverHash,
          ext: "png",
          filename: coverFile,
          path: join(validation.coversPath, coverFile),
        },
      ],
      ignored: [
        `${coverHash}.JPG`,
        `${coverHash}.bmp`,
        `${coverHash}.png.partial`,
        `${coverHash}.png.tmp`,
      ].sort(),
    });
    const voiceScan = await transport.scanBlobs("voice");
    expect(voiceScan).toEqual({
      ok: true,
      kind: "voice",
      blobs: [
        {
          kind: "voice",
          sha256: voiceHash,
          ext: "wav",
          filename: voiceFile,
          path: join(validation.voicesPath, voiceFile),
        },
      ],
      ignored: [`${voiceHash}.mp3`, `${voiceHash}.wav.tmp`].sort(),
    });

    for (const file of [
      join(validation.epubsPath, `${epubHash}.epub.tmp`),
      join(validation.epubsPath, `${epubHash}.epub (1)`),
      join(validation.coversPath, `${coverHash}.png.tmp`),
      join(validation.coversPath, `${coverHash}.bmp`),
      join(validation.voicesPath, `${voiceHash}.wav.tmp`),
    ]) {
      expect(existsSync(file)).toBe(true);
    }
  });

  it("writes snapshots atomically with a hidden same-directory temp file and reports local-only durability", async () => {
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath);
    const wrappedFs = new InterceptingProviderFs(baseFs);
    const transport = new ConnectedFolderTransport({
      folderPath,
      fs: wrappedFs,
      homeDir: join(root, "home"),
      userDataDir: join(root, "userData"),
      appBundlePath: join(root, "TranquilityApp"),
    });
    const validation = await transport.validateFolder();
    expect(validation.ok).toBe(true);
    if (!validation.ok) {
      return;
    }
    wrappedFs.calls.length = 0;

    const deviceId = "11111111-2222-4333-8444-555555555555";
    const filename = `${deviceId}.json`;
    const targetPath = join(validation.devicesPath, filename);
    const firstContent = `{"formatVersion":1,"writerDeviceId":"${deviceId}"}`;

    const writeResult = await transport.writeSnapshot(deviceId, firstContent);
    expect(writeResult).toEqual({
      ok: true,
      status: "written",
      durableLocally: true,
      cloudUploadConfirmed: false,
      path: targetPath,
      filename,
    });
    const snapshotWrites = wrappedFs.calls.filter(
      (call) => call.method === "writeFile" && String(call.args[0]).includes(filename),
    );
    expect(snapshotWrites).toHaveLength(1);
    const tempPath = String(snapshotWrites[0]?.args[0]);
    expect(dirname(tempPath)).toBe(validation.devicesPath);
    expect(basename(tempPath).startsWith(`.${filename}.`)).toBe(true);
    expect(basename(tempPath).endsWith(".tmp")).toBe(true);
    expect(wrappedFs.calls).toContainEqual({
      method: "rename",
      args: [tempPath, targetPath],
    });
    expect(readdirSync(validation.devicesPath)).toEqual([filename]);
    expect(existsSync(tempPath)).toBe(false);
    expect(readFileSync(targetPath, "utf-8")).toBe(firstContent);

    const readResult = await transport.readSnapshot(deviceId);
    expect(readResult.ok).toBe(true);
    if (readResult.ok) {
      expect(new TextDecoder().decode(readResult.bytes)).toBe(firstContent);
      expect(readResult.path).toBe(targetPath);
      expect(readResult.filename).toBe(filename);
    }

    const secondContent = '{"formatVersion":1,"exportedAt":"2026-12-20T00:00:00.000Z"}';
    await expect(transport.writeSnapshot(deviceId, secondContent)).resolves.toMatchObject({
      ok: true,
      status: "written",
    });
    expect(readFileSync(targetPath, "utf-8")).toBe(secondContent);
    expect(readdirSync(validation.devicesPath)).toEqual([filename]);
  });

  it("preserves an existing snapshot and cleans the temp file when rename fails", async () => {
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath);
    const deviceId = "device-a";
    const filename = `${deviceId}.json`;
    const failingFs = new InterceptingProviderFs(baseFs, async (method, args, proceed) => {
      if (method === "rename" && String(args[1]).endsWith(filename)) {
        throw new ProviderFsError("ENOSPC", "no space");
      }
      return proceed();
    });
    const transport = new ConnectedFolderTransport({
      folderPath,
      fs: failingFs,
      homeDir: join(root, "home"),
      userDataDir: join(root, "userData"),
      appBundlePath: join(root, "TranquilityApp"),
    });
    const validation = await transport.validateFolder();
    expect(validation.ok).toBe(true);
    if (!validation.ok) {
      return;
    }
    failingFs.calls.length = 0;

    const targetPath = join(validation.devicesPath, filename);
    writeFileSync(targetPath, "previous-snapshot");

    await expect(transport.writeSnapshot(deviceId, "replacement")).resolves.toEqual({
      ok: false,
      error: { kind: "write-failed", code: "ENOSPC" },
    });
    expect(readFileSync(targetPath, "utf-8")).toBe("previous-snapshot");
    expect(readdirSync(validation.devicesPath)).toEqual([filename]);
    const tempWrites = failingFs.calls.filter((call) => call.method === "writeFile");
    expect(tempWrites).toHaveLength(1);
    const tempPath = String(tempWrites[0]?.args[0]);
    expect(failingFs.calls).toContainEqual({ method: "unlink", args: [tempPath] });
  });

  it("writes immutable content-addressed blobs, verifies hashes on read, and isolates corrupt or truncated reads", async () => {
    const { createHash } = await import("node:crypto");
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath);
    const wrappedFs = new InterceptingProviderFs(baseFs);
    const transport = new ConnectedFolderTransport({
      folderPath,
      fs: wrappedFs,
      homeDir: join(root, "home"),
      userDataDir: join(root, "userData"),
      appBundlePath: join(root, "TranquilityApp"),
    });
    const validation = await transport.validateFolder();
    expect(validation.ok).toBe(true);
    if (!validation.ok) {
      return;
    }
    wrappedFs.calls.length = 0;

    const epubBytes = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);
    const epubSha = createHash("sha256").update(epubBytes).digest("hex");
    const epubWrite = await transport.putBlob({
      kind: "epub",
      sha256: epubSha,
      bytes: epubBytes,
    });
    const epubPath = join(validation.epubsPath, `${epubSha}.epub`);
    expect(epubWrite).toEqual({
      ok: true,
      status: "written",
      durableLocally: true,
      cloudUploadConfirmed: false,
      kind: "epub",
      sha256: epubSha,
      ext: "epub",
      filename: `${epubSha}.epub`,
      path: epubPath,
    });
    expect(readFileSync(epubPath)).toEqual(Buffer.from(epubBytes));
    expect(readdirSync(validation.epubsPath)).toEqual([`${epubSha}.epub`]);

    const epubRead = await transport.readBlob({ kind: "epub", sha256: epubSha });
    expect(epubRead).toEqual({
      ok: true,
      kind: "epub",
      sha256: epubSha,
      ext: "epub",
      filename: `${epubSha}.epub`,
      path: epubPath,
      bytes: epubBytes,
    });

    const coverBytes = new Uint8Array([137, 80, 78, 71, 9, 8, 7]);
    const coverSha = createHash("sha256").update(coverBytes).digest("hex");
    await expect(
      transport.putBlob({ kind: "cover", sha256: coverSha, ext: ".PNG", bytes: coverBytes }),
    ).resolves.toMatchObject({
      ok: true,
      status: "written",
      kind: "cover",
      sha256: coverSha,
      ext: "png",
      filename: `${coverSha}.png`,
      path: join(validation.coversPath, `${coverSha}.png`),
    });
    await expect(
      transport.readBlob({ kind: "cover", sha256: coverSha, ext: "png" }),
    ).resolves.toMatchObject({ ok: true, bytes: coverBytes });

    const voiceBytes = new Uint8Array([82, 73, 70, 70, 87, 65, 86, 69]);
    const voiceSha = createHash("sha256").update(voiceBytes).digest("hex");
    await expect(
      transport.putBlob({ kind: "voice", sha256: voiceSha, bytes: voiceBytes }),
    ).resolves.toMatchObject({
      ok: true,
      status: "written",
      kind: "voice",
      sha256: voiceSha,
      ext: "wav",
      filename: `${voiceSha}.wav`,
      path: join(validation.voicesPath, `${voiceSha}.wav`),
    });
    await expect(transport.readBlob({ kind: "voice", sha256: voiceSha })).resolves.toMatchObject({
      ok: true,
      kind: "voice",
      sha256: voiceSha,
      ext: "wav",
      filename: `${voiceSha}.wav`,
      path: join(validation.voicesPath, `${voiceSha}.wav`),
      bytes: voiceBytes,
    });

    const truncated = new Uint8Array(epubBytes.slice(0, 3));
    writeFileSync(epubPath, truncated);
    await expect(transport.readBlob({ kind: "epub", sha256: epubSha })).resolves.toEqual({
      ok: false,
      error: { kind: "corrupt", code: "EHASHMISMATCH" },
    });
    expect(readFileSync(epubPath)).toEqual(Buffer.from(truncated));

    const invalidSnapshot = '{"formatVersion":1,"truncated":';
    const snapshotFile = join(validation.devicesPath, "device-b.json");
    writeFileSync(snapshotFile, invalidSnapshot);
    const snapshotRead = await transport.readSnapshot("device-b");
    expect(snapshotRead.ok).toBe(true);
    if (snapshotRead.ok) {
      expect(new TextDecoder().decode(snapshotRead.bytes)).toBe(invalidSnapshot);
    }
    expect(readFileSync(snapshotFile, "utf-8")).toBe(invalidSnapshot);
  });

  it("skips existing blobs without overwriting or deleting them and rejects mismatched blob content", async () => {
    const { createHash } = await import("node:crypto");
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath);
    const wrappedFs = new InterceptingProviderFs(baseFs);
    const transport = new ConnectedFolderTransport({
      folderPath,
      fs: wrappedFs,
      homeDir: join(root, "home"),
      userDataDir: join(root, "userData"),
      appBundlePath: join(root, "TranquilityApp"),
    });
    const validation = await transport.validateFolder();
    expect(validation.ok).toBe(true);
    if (!validation.ok) {
      return;
    }

    const bytes = new Uint8Array([1, 2, 3, 4, 37]);
    const sha = createHash("sha256").update(bytes).digest("hex");
    const targetPath = join(validation.epubsPath, `${sha}.epub`);
    const existingContent = "existing-provider-or-remote-blob";
    writeFileSync(targetPath, existingContent);
    wrappedFs.calls.length = 0;

    await expect(transport.putBlob({ kind: "epub", sha256: sha, bytes })).resolves.toEqual({
      ok: true,
      status: "skipped",
      reason: "already-exists",
      durableLocally: true,
      cloudUploadConfirmed: false,
      kind: "epub",
      sha256: sha,
      ext: "epub",
      filename: `${sha}.epub`,
      path: targetPath,
    });
    expect(readFileSync(targetPath, "utf-8")).toBe(existingContent);
    expect(wrappedFs.calls.some((call) => call.method === "unlink")).toBe(false);
    expect(wrappedFs.calls.some((call) => call.method === "rename")).toBe(false);

    const otherBytes = new Uint8Array([9, 9, 9]);
    const otherSha = createHash("sha256").update(otherBytes).digest("hex");
    const directoryBefore = readdirSync(validation.epubsPath);
    await expect(transport.putBlob({ kind: "epub", sha256: otherSha, bytes })).resolves.toEqual({
      ok: false,
      error: { kind: "corrupt", code: "EHASHMISMATCH" },
    });
    expect(readdirSync(validation.epubsPath)).toEqual(directoryBefore);
    expect(existsSync(join(validation.epubsPath, `${otherSha}.epub`))).toBe(false);
  });

  it("does not overwrite a blob that appears between the existence check and rename", async () => {
    const { createHash } = await import("node:crypto");
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath);
    const bytes = new Uint8Array([5, 6, 7, 8]);
    const sha = createHash("sha256").update(bytes).digest("hex");
    let targetPath = "";
    let firstLookup = true;
    const racingFs = new InterceptingProviderFs(baseFs, async (method, args, proceed) => {
      if (method === "lstat" && String(args[0]) === targetPath && firstLookup) {
        firstLookup = false;
        throw new ProviderFsError("ENOENT", "not yet visible");
      }
      if (
        method === "writeFile" &&
        String(args[0]).includes(sha) &&
        String(args[0]).endsWith(".tmp")
      ) {
        await proceed();
        await baseFs.writeFile(targetPath, new TextEncoder().encode("racing-writer"));
        return undefined;
      }
      return proceed();
    });
    const transport = new ConnectedFolderTransport({
      folderPath,
      fs: racingFs,
      homeDir: join(root, "home"),
      userDataDir: join(root, "userData"),
      appBundlePath: join(root, "TranquilityApp"),
    });
    const validation = await transport.validateFolder();
    expect(validation.ok).toBe(true);
    if (!validation.ok) {
      return;
    }
    targetPath = join(validation.epubsPath, `${sha}.epub`);

    await expect(transport.putBlob({ kind: "epub", sha256: sha, bytes })).resolves.toMatchObject({
      ok: true,
      status: "skipped",
      reason: "already-exists",
    });
    expect(readFileSync(targetPath, "utf-8")).toBe("racing-writer");
    expect(readdirSync(validation.epubsPath)).toEqual([`${sha}.epub`]);
  });

  it("maps provider read errors to pending, unavailable, permission, and timeout states without destructive actions", async () => {
    expect(classifyProviderReadError(new ProviderFsError("ENOENT", "x"))).toEqual({
      kind: "pending",
      code: "ENOENT",
    });
    expect(classifyProviderReadError(new ProviderFsError("EACCES", "x"))).toEqual({
      kind: "permission",
      code: "EACCES",
    });
    expect(classifyProviderReadError(new ProviderFsError("EPERM", "x"))).toEqual({
      kind: "permission",
      code: "EPERM",
    });
    expect(classifyProviderReadError(new ProviderFsError("EIO", "x"))).toEqual({
      kind: "unavailable",
      code: "EIO",
    });
    expect(classifyProviderReadError(new ProviderFsError("ETIMEDOUT", "x"))).toEqual({
      kind: "timeout",
      code: "ETIMEDOUT",
    });
    expect(classifyProviderReadError(new ProviderFsError("EDEADLK", "x"))).toEqual({
      kind: "timeout",
      code: "EDEADLK",
    });
    expect(classifyProviderReadError(new ProviderFsError("ENOSPC", "x"))).toEqual({
      kind: "unavailable",
      code: "ENOSPC",
    });

    const cases: Array<[string, "pending" | "unavailable" | "permission" | "timeout"]> = [
      ["ENOENT", "pending"],
      ["EACCES", "permission"],
      ["EPERM", "permission"],
      ["EIO", "unavailable"],
      ["ETIMEDOUT", "timeout"],
      ["EDEADLK", "timeout"],
    ];
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath);
    const sha = "a".repeat(64);

    for (const [code, kind] of cases) {
      const failingFs = new InterceptingProviderFs(baseFs, async (method, args, proceed) => {
        const path = String(args[0]);
        if (
          (method === "readFile" && (path.includes("/devices/") || path.includes("/blobs/"))) ||
          (method === "readdir" && (path.endsWith("/devices") || path.endsWith("/epubs")))
        ) {
          throw new ProviderFsError(code, "provider read failed");
        }
        return proceed();
      });
      const transport = new ConnectedFolderTransport({
        folderPath,
        fs: failingFs,
        homeDir: join(root, "home"),
        userDataDir: join(root, "userData"),
        appBundlePath: join(root, "TranquilityApp"),
      });
      const validation = await transport.validateFolder();
      expect(validation.ok).toBe(true);
      if (!validation.ok) {
        continue;
      }
      await baseFs.writeFile(join(validation.devicesPath, "device-a.json"), new Uint8Array([1]));
      await baseFs.writeFile(join(validation.epubsPath, `${sha}.epub`), new Uint8Array([1]));
      failingFs.calls.length = 0;

      await expect(transport.readSnapshot("device-a")).resolves.toEqual({
        ok: false,
        error: { kind, code },
      });
      await expect(transport.readBlob({ kind: "epub", sha256: sha })).resolves.toEqual({
        ok: false,
        error: { kind, code },
      });
      await expect(transport.scanSnapshots()).resolves.toEqual({
        ok: false,
        error: { kind, code },
      });
      await expect(transport.scanBlobs("epub")).resolves.toEqual({
        ok: false,
        error: { kind, code },
      });
      expect(
        failingFs.calls.every((call) => ["readFile", "readdir", "lstat"].includes(call.method)),
      ).toBe(true);
      expect(existsSync(join(validation.devicesPath, "device-a.json"))).toBe(true);
      expect(existsSync(join(validation.epubsPath, `${sha}.epub`))).toBe(true);
    }
  });
  it("rejects ..sync-like children of dangerous roots and allows genuine escapes", async () => {
    const root = makeTempDir();
    const homeDir = join(root, "home");
    const libraryDir = join(homeDir, "Library");
    const userDataDir = join(root, "userData");
    const appBundlePath = join(root, "TranquilityApp");
    const trickyPaths = [
      join(libraryDir, "..sync"),
      join(libraryDir, "..config"),
      join(userDataDir, "..sync"),
      join(appBundlePath, "..sync"),
    ];
    for (const dir of [libraryDir, userDataDir, appBundlePath, ...trickyPaths]) {
      mkdirSync(dir, { recursive: true });
    }
    const validate = (folderPath: string, fs: ProviderFileSystem = baseFs) =>
      new ConnectedFolderTransport({
        folderPath,
        fs,
        homeDir,
        userDataDir,
        appBundlePath,
      }).validateFolder();

    for (const trickyPath of trickyPaths) {
      await expect(validate(trickyPath)).resolves.toMatchObject({
        ok: false,
        reason: "invalid-layout",
        detail: "dangerous-root",
      });
    }

    const systemChildFs = new InterceptingProviderFs(baseFs, async (method, args, proceed) => {
      if (String(args[0]) === "/System/..sync") {
        if (method === "lstat" || method === "stat") {
          return { isDirectory: true, isFile: false, isSymbolicLink: false, size: 0 };
        }
        if (method === "realpath") {
          return "/System/..sync";
        }
      }
      return proceed();
    });
    await expect(validate("/System/..sync", systemChildFs)).resolves.toMatchObject({
      ok: false,
      reason: "invalid-layout",
      detail: "dangerous-root",
    });

    const escapedDrive = join(homeDir, "Drive");
    mkdirSync(escapedDrive);
    await expect(validate(join(libraryDir, "..", "Drive"))).resolves.toMatchObject({
      ok: true,
    });
  });

  it("rejects custom user-data descendants and dev app bundle ancestors even when not passed as the bundle path", async () => {
    const root = makeTempDir();
    const homeDir = join(root, "home");
    const userDataDir = join(root, "custom-user-data");
    const userDataChild = join(userDataDir, "Profiles", "..sync");
    const appBundlePath = join(root, "OtherApp");
    const devAppFolder = join(root, "TranquilityDev.app", "Contents", "Resources", "Drive");
    for (const dir of [homeDir, userDataChild, appBundlePath, devAppFolder]) {
      mkdirSync(dir, { recursive: true });
    }
    const makeTransport = (folderPath: string) =>
      new ConnectedFolderTransport({
        folderPath,
        fs: baseFs,
        homeDir,
        userDataDir,
        appBundlePath,
      });

    await expect(makeTransport(userDataChild).validateFolder()).resolves.toMatchObject({
      ok: false,
      reason: "invalid-layout",
      detail: "dangerous-root",
    });
    await expect(makeTransport(devAppFolder).validateFolder()).resolves.toMatchObject({
      ok: false,
      reason: "invalid-layout",
      detail: "package",
    });
  });

  it("refuses to read snapshot or blob symlinks and non-regular files outside the provider layout", async () => {
    const { createHash } = await import("node:crypto");
    const root = makeTempDir();
    const folderPath = join(root, "Drive");
    mkdirSync(folderPath);
    const wrappedFs = new InterceptingProviderFs(baseFs);
    const transport = new ConnectedFolderTransport({
      folderPath,
      fs: wrappedFs,
      homeDir: join(root, "home"),
      userDataDir: join(root, "userData"),
      appBundlePath: join(root, "TranquilityApp"),
    });
    const validation = await transport.validateFolder();
    expect(validation.ok).toBe(true);
    if (!validation.ok) {
      return;
    }
    const outsideDir = join(root, "outside");
    mkdirSync(outsideDir);
    const outsideSecret = join(outsideDir, "secret.epub");
    writeFileSync(outsideSecret, "outside-provider-folder-content");

    const linkedSnapshot = join(validation.devicesPath, "linked-device.json");
    symlinkSync(outsideSecret, linkedSnapshot);
    const sha = createHash("sha256").update("outside-provider-folder-content").digest("hex");
    const linkedBlob = join(validation.epubsPath, `${sha}.epub`);
    symlinkSync(outsideSecret, linkedBlob);
    const coverSha = "e".repeat(64);
    mkdirSync(join(validation.coversPath, `${coverSha}.png`));
    mkdirSync(join(validation.devicesPath, "folder-device.json"));
    wrappedFs.calls.length = 0;

    await expect(transport.readSnapshot("linked-device")).resolves.toEqual({
      ok: false,
      error: { kind: "invalid", code: "ELOOP" },
    });
    await expect(transport.readBlob({ kind: "epub", sha256: sha })).resolves.toEqual({
      ok: false,
      error: { kind: "invalid", code: "ELOOP" },
    });
    await expect(transport.readSnapshot("folder-device")).resolves.toEqual({
      ok: false,
      error: { kind: "invalid", code: "EINVAL" },
    });
    await expect(
      transport.readBlob({ kind: "cover", sha256: coverSha, ext: "png" }),
    ).resolves.toEqual({
      ok: false,
      error: { kind: "invalid", code: "EINVAL" },
    });
    expect(wrappedFs.calls.some((call) => call.method === "readFile")).toBe(false);
    expect(readFileSync(outsideSecret, "utf-8")).toBe("outside-provider-folder-content");
  });
});
