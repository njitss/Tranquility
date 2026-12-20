import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { detectSyncFolders } from "../src/main/core/cloud-folder-detector.js";
import { ConnectedFolderTransport } from "../src/main/core/connected-folder-transport.js";
import { WorkerProviderFileSystem } from "../src/main/core/provider-fs-worker-client.js";

// Manual, environment-gated real-provider verification. Never runs in CI:
// TRANQUILITY_REAL_PROVIDER_CHECK=1 optionally with TRANQUILITY_REAL_PROVIDER_FOLDER=/path/to/folder
const enabled = process.env.TRANQUILITY_REAL_PROVIDER_CHECK === "1";
const folder = process.env.TRANQUILITY_REAL_PROVIDER_FOLDER;

describe.skipIf(!enabled)("manual real cloud-provider check", () => {
  it("detects visible real provider folders and optionally validates an explicit folder", async () => {
    const fs = new WorkerProviderFileSystem();
    try {
      const homeDir = homedir();
      const candidates = await detectSyncFolders({ homeDir, fs });
      expect(Array.isArray(candidates)).toBe(true);
      for (const candidate of candidates) {
        expect(candidate.label.length).toBeGreaterThan(0);
        expect(candidate.path.startsWith(homeDir)).toBe(true);
      }

      if (folder) {
        const userDataDir =
          process.env.TRANQUILITY_USER_DATA_DIR ??
          join(homedir(), "Library", "Application Support", "Tranquility");
        const appBundlePath =
          process.env.TRANQUILITY_APP_PATH ?? join(homedir(), "Applications", "Tranquility.app");
        const transport = new ConnectedFolderTransport({
          folderPath: folder,
          fs,
          homeDir,
          userDataDir,
          appBundlePath,
        });
        const result = await transport.validateFolder();
        expect(result.ok).toBe(true);
      }
    } finally {
      await fs.dispose();
    }
  }, 30_000);
});
