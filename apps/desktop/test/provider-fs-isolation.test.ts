import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));
const coreDir = join(__dirname, "../src/main/core");

describe("provider filesystem isolation", () => {
  it("keeps filesystem imports and synchronous filesystem APIs out of main-thread provider modules", () => {
    const mainThreadModules = [
      "cloud-folder-detector.ts",
      "connected-folder-transport.ts",
      "provider-file-system.ts",
      "provider-fs-worker-client.ts",
    ];
    const syncFsPattern =
      /\b(?:readFileSync|writeFileSync|renameSync|unlinkSync|mkdirSync|readdirSync|realpathSync|lstatSync|statSync|existsSync|rmSync|copyFileSync)\b/;

    for (const filename of mainThreadModules) {
      const source = readFileSync(join(coreDir, filename), "utf-8");
      expect(source, filename).not.toMatch(/from\s+["'](?:node:)?fs(?:\/promises)?["']/);
      expect(source, filename).not.toMatch(/require\(["'](?:node:)?fs(?:\/promises)?["']\)/);
      expect(source, filename).not.toMatch(syncFsPattern);
    }
  });

  it("runs provider filesystem operations in a worker script that uses only asynchronous fs APIs", () => {
    const workerSource = readFileSync(join(coreDir, "provider-fs-worker.mjs"), "utf-8");
    expect(workerSource).toContain("node:worker_threads");
    expect(workerSource).toContain("parentPort");
    expect(workerSource).not.toMatch(
      /\b(?:readFileSync|writeFileSync|renameSync|unlinkSync|mkdirSync|readdirSync|realpathSync|lstatSync|statSync|existsSync|rmSync|copyFileSync)\b/,
    );
    expect(workerSource).not.toMatch(/sync:\s*true/);
    const clientSource = readFileSync(join(coreDir, "provider-fs-worker-client.ts"), "utf-8");
    expect(clientSource).toContain("node:worker_threads");
    expect(clientSource).toContain("new Worker(");
  });
});
