import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { repoRoot } from "./file-kinds.ts";

const node = process.execPath;
const escapesScript = fileURLToPath(new URL("./escapes.ts", import.meta.url));
const workspaces: string[] = [];

const makeWorkspace = (): string => {
  const root = mkdtempSync(join(tmpdir(), "tranquility-escapes-test-"));

  workspaces.push(root);
  return root;
};

const write = (root: string, relPath: string, content: string): void => {
  const path = join(root, relPath);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};

const runEscapes = (root: string, json = false) =>
  spawnSync(node, [escapesScript, "--root", root, ...(json ? ["--json"] : [])], {
    cwd: repoRoot,
    env: process.env,
    encoding: "utf8",
  });

interface EscapeScan {
  escapes: { kind: string; file: string; line: number; rule: string; reason: string }[];
  unparseable: { file: string; line: number; problem: string }[];
}

after(() => {
  for (const root of workspaces) rmSync(root, { recursive: true, force: true });
});

describe("typed escapes scanner", () => {
  it("lists typed disables and ignores directive-looking strings", () => {
    const root = makeWorkspace();

    write(
      root,
      "apps/desktop/src/main/core/sample.ts",
      [
        "// oxlint-disable-next-line tranquility/no-electron-outside-desktop-shell -- preload bridge exception",
        "export const value = 1;",
        'export const text = "// oxlint-disable-next-line";',
        "",
      ].join("\n"),
    );

    const result = runEscapes(root, true);

    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout) as EscapeScan;

    assert.equal(parsed.unparseable.length, 0);
    assert.equal(parsed.escapes.length, 1);
    assert.equal(parsed.escapes[0]?.kind, "oxlint");
    assert.equal(parsed.escapes[0]?.rule, "tranquility/no-electron-outside-desktop-shell");
    assert.equal(parsed.escapes[0]?.reason, "preload bridge exception");
  });

  it("reports bare and unexplained disables as unparseable and exits 1", () => {
    const root = makeWorkspace();

    write(
      root,
      "apps/desktop/src/main/core/sample.ts",
      "// oxlint-disable-next-line\nexport const a = 1;\n// oxlint-disable-next-line eslint/no-unused-vars\nexport const b = 2;\n",
    );

    const result = runEscapes(root, true);

    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stdout) as EscapeScan;

    assert.equal(parsed.unparseable.length, 2);
    assert.match(parsed.unparseable[0]?.problem ?? "", /needs `<plugin>\/<rule> -- <reason>`/u);
    assert.match(result.stderr, /sample\.ts:1/u);
  });
});
