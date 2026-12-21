import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export function writeExplodedEpubDirectory(
  parentDir: string,
  name: string,
  entries: ReadonlyArray<{ name: string; data: Uint8Array | string }>,
): string {
  const rootDir = join(parentDir, name);
  mkdirSync(rootDir, { recursive: true });
  for (const entry of entries) {
    const targetPath = join(rootDir, ...entry.name.split("/"));
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, entry.data);
  }
  return rootDir;
}
