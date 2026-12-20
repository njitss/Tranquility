import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { ProviderFileSystem } from "./provider-file-system.js";

export interface SyncFolderCandidate {
  label: string;
  path: string;
}

export interface SyncFolderPickerOptions {
  title?: string;
  defaultPath?: string;
}

export type PickSyncFolderHook = (options: SyncFolderPickerOptions) => Promise<string | null>;

export type SyncFolderPickResult = { status: "picked"; path: string } | { status: "cancelled" };

export interface DetectSyncFoldersOptions {
  homeDir?: string;
  fs: ProviderFileSystem;
  pickFolder?: PickSyncFolderHook;
}

export interface NativeFolderDialogPort {
  showOpenDialog(options: {
    title: string;
    properties: ["openDirectory", "createDirectory"];
    defaultPath?: string;
  }): Promise<{ canceled: boolean; filePaths: string[] }>;
}

export function createNativeSyncFolderPicker(
  showOpenDialog: NativeFolderDialogPort["showOpenDialog"],
): PickSyncFolderHook {
  return async (options = {}) => {
    const dialogOptions: {
      title: string;
      properties: ["openDirectory", "createDirectory"];
      defaultPath?: string;
    } = {
      title: options.title ?? "Choose a Sync Folder",
      properties: ["openDirectory", "createDirectory"],
    };
    if (options.defaultPath) {
      dialogOptions.defaultPath = options.defaultPath;
    }
    const result = await showOpenDialog(dialogOptions);
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0] ?? null;
  };
}

const ICLOUD_LABEL = "iCloud Drive";
const GOOGLE_DRIVE_LABEL = "Google Drive";

function providerLabelForCloudStorageEntry(entryName: string): string {
  if (entryName === "GoogleDrive" || entryName.startsWith("GoogleDrive-")) {
    return GOOGLE_DRIVE_LABEL;
  }
  return entryName;
}

export class CloudFolderDetector {
  private readonly homeDir: string;
  private readonly fs: ProviderFileSystem;
  private readonly picker?: PickSyncFolderHook;

  constructor(options: DetectSyncFoldersOptions) {
    this.homeDir = resolve(options.homeDir ?? homedir());
    this.fs = options.fs;
    this.picker = options.pickFolder;
  }

  async detectCandidates(): Promise<SyncFolderCandidate[]> {
    const candidates: SyncFolderCandidate[] = [];

    const iCloudPath = join(this.homeDir, "Library", "Mobile Documents", "com~apple~CloudDocs");
    try {
      const stats = await this.fs.lstat(iCloudPath);
      if (stats.isDirectory && !stats.isSymbolicLink) {
        candidates.push({ label: ICLOUD_LABEL, path: iCloudPath });
      }
    } catch {
      // Missing or inaccessible iCloud Drive is simply not suggested.
    }

    const cloudStoragePath = join(this.homeDir, "Library", "CloudStorage");
    try {
      const entries = await this.fs.readdir(cloudStoragePath);
      for (const entryName of [...entries].sort()) {
        if (!entryName || entryName.startsWith(".")) {
          continue;
        }
        const entryPath = join(cloudStoragePath, entryName);
        try {
          const stats = await this.fs.lstat(entryPath);
          if (stats.isDirectory && !stats.isSymbolicLink) {
            candidates.push({
              label: providerLabelForCloudStorageEntry(entryName),
              path: entryPath,
            });
          }
        } catch {
          // Skip inaccessible or vanished provider entries.
        }
      }
    } catch {
      // Missing or inaccessible CloudStorage is simply not scanned.
    }

    return candidates;
  }

  async pickFolder(defaultPath?: string): Promise<SyncFolderPickResult> {
    if (!this.picker) {
      throw new Error("No folder picker hook is configured.");
    }
    const options: SyncFolderPickerOptions = { title: "Choose a Sync Folder" };
    if (defaultPath) {
      options.defaultPath = defaultPath;
    }
    const picked = await this.picker(options);
    if (!picked) {
      return { status: "cancelled" };
    }
    return { status: "picked", path: picked };
  }
}

export function detectSyncFolders(
  options: DetectSyncFoldersOptions,
): Promise<SyncFolderCandidate[]> {
  return new CloudFolderDetector(options).detectCandidates();
}
