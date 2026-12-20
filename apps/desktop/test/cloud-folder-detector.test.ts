import { describe, expect, it, vi } from "vitest";
import {
  CloudFolderDetector,
  type PickSyncFolderHook,
  createNativeSyncFolderPicker,
  detectSyncFolders,
} from "../src/main/core/cloud-folder-detector.js";
import {
  type ProviderFileStats,
  type ProviderFileSystem,
  ProviderFsError,
} from "../src/main/core/provider-file-system.js";

const DIRECTORY: ProviderFileStats = {
  isDirectory: true,
  isFile: false,
  isSymbolicLink: false,
  size: 0,
};
const FILE: ProviderFileStats = {
  isDirectory: false,
  isFile: true,
  isSymbolicLink: false,
  size: 12,
};
const SYMLINK: ProviderFileStats = {
  isDirectory: false,
  isFile: false,
  isSymbolicLink: true,
  size: 0,
};

class FakeDetectorFs implements ProviderFileSystem {
  readonly calls: Array<{ method: string; path: string }> = [];
  readonly entries = new Map<string, ProviderFileStats | ProviderFsError>();
  readonly directoryEntries = new Map<string, string[] | ProviderFsError>();

  async realpath(path: string): Promise<string> {
    this.calls.push({ method: "realpath", path });
    return path;
  }

  async lstat(path: string): Promise<ProviderFileStats> {
    this.calls.push({ method: "lstat", path });
    const value = this.entries.get(path);
    if (value instanceof ProviderFsError) {
      throw value;
    }
    if (!value) {
      throw new ProviderFsError("ENOENT", `Missing ${path}`);
    }
    return value;
  }

  async stat(path: string): Promise<ProviderFileStats> {
    return this.lstat(path);
  }

  async readdir(path: string): Promise<string[]> {
    this.calls.push({ method: "readdir", path });
    const value = this.directoryEntries.get(path);
    if (value instanceof ProviderFsError) {
      throw value;
    }
    if (!value) {
      throw new ProviderFsError("ENOENT", `Missing ${path}`);
    }
    return value;
  }

  async mkdir(): Promise<void> {}
  async readFile(): Promise<Uint8Array> {
    return new Uint8Array();
  }
  async writeFile(): Promise<void> {}
  async rename(): Promise<void> {}
  async unlink(): Promise<void> {}
}

describe("cloud folder detection", () => {
  it("probes iCloud Drive directly and scans visible CloudStorage provider folders with stable labels", async () => {
    const homeDir = "/Users/tester";
    const iCloudPath = `${homeDir}/Library/Mobile Documents/com~apple~CloudDocs`;
    const cloudStoragePath = `${homeDir}/Library/CloudStorage`;
    const fs = new FakeDetectorFs();
    fs.entries.set(iCloudPath, DIRECTORY);
    fs.directoryEntries.set(cloudStoragePath, [
      "OneDrive-Personal",
      ".hidden",
      "GoogleDrive-tester@example.com",
      "NotAFolder",
      "LinkedDrive",
      "Dropbox",
      "Box-Box",
      "FileNamedGoogleDrive",
    ]);
    fs.entries.set(`${cloudStoragePath}/OneDrive-Personal`, DIRECTORY);
    fs.entries.set(`${cloudStoragePath}/.hidden`, DIRECTORY);
    fs.entries.set(`${cloudStoragePath}/GoogleDrive-tester@example.com`, DIRECTORY);
    fs.entries.set(`${cloudStoragePath}/NotAFolder`, FILE);
    fs.entries.set(`${cloudStoragePath}/LinkedDrive`, SYMLINK);
    fs.entries.set(`${cloudStoragePath}/Dropbox`, DIRECTORY);
    fs.entries.set(`${cloudStoragePath}/Box-Box`, DIRECTORY);
    fs.entries.set(`${cloudStoragePath}/FileNamedGoogleDrive`, FILE);

    await expect(detectSyncFolders({ homeDir, fs })).resolves.toEqual([
      { label: "iCloud Drive", path: iCloudPath },
      { label: "Box-Box", path: `${cloudStoragePath}/Box-Box` },
      { label: "Dropbox", path: `${cloudStoragePath}/Dropbox` },
      {
        label: "Google Drive",
        path: `${cloudStoragePath}/GoogleDrive-tester@example.com`,
      },
      { label: "OneDrive-Personal", path: `${cloudStoragePath}/OneDrive-Personal` },
    ]);

    const readdirPaths = fs.calls.filter((call) => call.method === "readdir").map((c) => c.path);
    expect(readdirPaths).toEqual([cloudStoragePath]);
    expect(fs.calls.some((call) => call.path === `${homeDir}/Library/Mobile Documents`)).toBe(
      false,
    );
    expect(fs.calls.some((call) => call.path === iCloudPath && call.method === "readdir")).toBe(
      false,
    );
    expect(fs.calls).toContainEqual({ method: "lstat", path: iCloudPath });
  });

  it("skips missing or permission-denied candidates without throwing", async () => {
    const homeDir = "/Users/tester";
    const iCloudPath = `${homeDir}/Library/Mobile Documents/com~apple~CloudDocs`;
    const cloudStoragePath = `${homeDir}/Library/CloudStorage`;

    const denied = new FakeDetectorFs();
    denied.entries.set(iCloudPath, new ProviderFsError("EPERM", "denied"));
    denied.directoryEntries.set(cloudStoragePath, new ProviderFsError("EPERM", "denied"));
    await expect(detectSyncFolders({ homeDir, fs: denied })).resolves.toEqual([]);

    const mixed = new FakeDetectorFs();
    mixed.directoryEntries.set(cloudStoragePath, ["DeniedProvider", "UsableProvider"]);
    mixed.entries.set(
      `${cloudStoragePath}/DeniedProvider`,
      new ProviderFsError("EACCES", "denied"),
    );
    mixed.entries.set(`${cloudStoragePath}/UsableProvider`, DIRECTORY);
    await expect(detectSyncFolders({ homeDir, fs: mixed })).resolves.toEqual([
      { label: "UsableProvider", path: `${cloudStoragePath}/UsableProvider` },
    ]);
  });

  it("supports an injectable native folder picker hook and adapter", async () => {
    const pickFolder = vi.fn<PickSyncFolderHook>();
    pickFolder.mockResolvedValueOnce("/Users/tester/Chosen Drive");
    const detector = new CloudFolderDetector({
      homeDir: "/Users/tester",
      fs: new FakeDetectorFs(),
      pickFolder,
    });

    await expect(detector.pickFolder("/Users/tester/Suggested")).resolves.toEqual({
      status: "picked",
      path: "/Users/tester/Chosen Drive",
    });
    expect(pickFolder).toHaveBeenCalledWith({
      title: "Choose a Sync Folder",
      defaultPath: "/Users/tester/Suggested",
    });

    pickFolder.mockResolvedValueOnce(null);
    await expect(detector.pickFolder()).resolves.toEqual({ status: "cancelled" });

    const showOpenDialog = vi.fn();
    const nativePicker = createNativeSyncFolderPicker(showOpenDialog);
    showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    await expect(nativePicker({ defaultPath: "/Users/tester/Drive" })).resolves.toBeNull();
    expect(showOpenDialog).toHaveBeenLastCalledWith({
      title: "Choose a Sync Folder",
      properties: ["openDirectory", "createDirectory"],
      defaultPath: "/Users/tester/Drive",
    });

    showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: ["/Users/tester/Picked"],
    });
    await expect(nativePicker({})).resolves.toBe("/Users/tester/Picked");
  });
});
