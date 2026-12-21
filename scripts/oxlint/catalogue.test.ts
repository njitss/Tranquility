import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CATALOGUE_RELATIVE_PATH, generateCatalogue } from "./catalogue.ts";
import { repoRoot } from "./file-kinds.ts";

const node = process.execPath;
const catalogueScript = fileURLToPath(new URL("./catalogue.ts", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "tranquility-catalogue-test-"));

after(() => rmSync(temp, { recursive: true, force: true }));

const runCatalogue = (args: readonly string[]) =>
  spawnSync(node, [catalogueScript, ...args], {
    cwd: repoRoot,
    env: process.env,
    encoding: "utf8",
  });

describe("generated lint rule catalogue", () => {
  it("keeps the repository catalogue in sync", () => {
    const actual = readFileSync(join(repoRoot, CATALOGUE_RELATIVE_PATH), "utf8");

    assert.equal(actual, generateCatalogue());
    const checked = runCatalogue(["--check"]);

    assert.equal(checked.status, 0, checked.stderr);
  });

  it("fails check mode when a catalogue file is stale", () => {
    const file = join(temp, "RULES.md");

    writeFileSync(file, "# stale\n");
    const stale = runCatalogue(["--check", "--file", file]);

    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /out of date/u);

    writeFileSync(file, generateCatalogue());
    const fresh = runCatalogue(["--check", "--file", file]);

    assert.equal(fresh.status, 0, fresh.stderr);
  });
});
