import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { traceModuleGraph } from "./helpers/module-graph.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const coreDir = join(__dirname, "../src/main/core");
const repoRoot = join(__dirname, "../../..");

function filesystemImports(filePath: string): string[] {
  return (traceModuleGraph(filePath, { repoRoot }).modules.get(filePath)?.imports ?? []).filter(
    (specifier) =>
      specifier === "fs" ||
      specifier === "node:fs" ||
      specifier === "fs/promises" ||
      specifier === "node:fs/promises",
  );
}

describe("provider filesystem isolation", () => {
  it("keeps filesystem imports and synchronous filesystem APIs out of main-thread provider modules", () => {
    const mainThreadModules = [
      "cloud-folder-detector.ts",
      "connected-folder-transport.ts",
      "provider-file-system.ts",
      "provider-fs-worker-client.ts",
    ];

    for (const filename of mainThreadModules) {
      const graph = traceModuleGraph(join(coreDir, filename), { repoRoot });
      for (const sourceModule of graph.modules.values()) {
        expect(filesystemImports(sourceModule.filePath), sourceModule.filePath).toEqual([]);
        expect(sourceModule.syncFsIdentifiers, sourceModule.filePath).toEqual([]);
      }
    }
  });

  it("runs provider filesystem operations in a worker script that uses only asynchronous fs APIs", () => {
    const workerEntry = join(coreDir, "provider-fs-worker.mjs");
    const workerGraph = traceModuleGraph(workerEntry, { repoRoot });
    const workerModule = workerGraph.modules.get(workerEntry);
    expect(workerModule?.imports).toContain("node:worker_threads");
    for (const sourceModule of workerGraph.modules.values()) {
      expect(sourceModule.syncFsIdentifiers, sourceModule.filePath).toEqual([]);
    }
    const workerFsImports = filesystemImports(workerEntry);
    expect(workerFsImports.length).toBeGreaterThan(0);
    expect(
      workerFsImports.every(
        (specifier) =>
          specifier === "node:fs" ||
          specifier === "node:fs/promises" ||
          specifier === "fs/promises",
      ),
    ).toBe(true);

    const clientEntry = join(coreDir, "provider-fs-worker-client.ts");
    const clientGraph = traceModuleGraph(clientEntry, { repoRoot });
    const clientModule = clientGraph.modules.get(clientEntry);
    expect(clientModule?.imports).toContain("node:worker_threads");
    expect(clientModule?.newExpressions).toContain("Worker");
  });
});
