import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { repoRoot } from "./file-kinds.ts";

const node = process.execPath;
const baselineScript = fileURLToPath(new URL("./baseline.ts", import.meta.url));
const pluginPath = fileURLToPath(new URL("./plugin.ts", import.meta.url));
const oxlintBin = join(repoRoot, "node_modules", ".bin", "oxlint");

const workspaces: string[] = [];

const makeWorkspace = (): string => {
  const root = mkdtempSync(join(tmpdir(), "tranquility-baseline-test-"));

  workspaces.push(root);
  return root;
};

const write = (root: string, relPath: string, content: string): void => {
  const path = join(root, relPath);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};

const writeConfig = (root: string): string => {
  const configPath = join(root, "oxlint.config.json");

  write(
    root,
    "oxlint.config.json",
    JSON.stringify(
      {
        jsPlugins: [{ name: "tranquility", specifier: pluginPath }],
        categories: {
          correctness: "off",
          suspicious: "off",
          perf: "off",
          pedantic: "off",
          style: "off",
          restriction: "off",
          nursery: "off",
        },
        rules: { "tranquility/no-electron-outside-desktop-shell": "error" },
      },
      null,
      2,
    ),
  );

  return configPath;
};

const writeBaseline = (root: string, count: number): string => {
  const path = join(root, "scripts/oxlint/baselines.json");

  write(
    root,
    "scripts/oxlint/baselines.json",
    `${JSON.stringify(
      {
        version: 1,
        rules: {
          "tranquility/no-electron-outside-desktop-shell": {
            "apps/desktop/src/renderer/src/example.ts": count,
          },
        },
      },
      null,
      2,
    )}\n`,
  );

  return path;
};

const runBaseline = (
  mode: "--check" | "--update",
  root: string,
  config: string,
  baseline: string,
): { readonly status: number | null; readonly stdout: string; readonly stderr: string } => {
  const result = spawnSync(
    node,
    [baselineScript, mode, "--root", root, "--config", config, "--baseline", baseline],
    { cwd: repoRoot, env: process.env, encoding: "utf8" },
  );

  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
};

const lintDiagnostics = (
  root: string,
  config: string,
  env: NodeJS.ProcessEnv = process.env,
): readonly { code?: string }[] => {
  const result = spawnSync(oxlintBin, ["--format", "json", "--config", config, "."], {
    cwd: root,
    env,
    encoding: "utf8",
  });
  const parsed = JSON.parse((result.stdout ?? "").trim()) as {
    diagnostics?: readonly { code?: string }[];
  };

  return parsed.diagnostics ?? [];
};

after(() => {
  for (const root of workspaces) rmSync(root, { recursive: true, force: true });
});

describe("shrink-only baseline tooling", () => {
  it("suppresses baseline entries at lint time and updates/checks them shrink-only", () => {
    const root = makeWorkspace();
    const config = writeConfig(root);

    write(
      root,
      "apps/desktop/src/renderer/src/example.ts",
      'import { ipcRenderer } from "electron";\nexport const bridge = ipcRenderer;\n',
    );

    const baseline = writeBaseline(root, 1);
    const raw = lintDiagnostics(root, config, { ...process.env, TRANQUILITY_BASELINE: "off" });
    const suppressed = lintDiagnostics(root, config);

    assert.equal(raw.length, 1);
    assert.equal(suppressed.length, 0);

    const checked = runBaseline("--check", root, config, baseline);

    assert.equal(checked.status, 0, checked.stderr + checked.stdout);

    writeBaseline(root, 2);
    const stale = runBaseline("--check", root, config, baseline);

    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /stale:/u);

    const updated = runBaseline("--update", root, config, baseline);

    assert.equal(updated.status, 0, updated.stderr);
    const afterUpdate = JSON.parse(readFileSync(baseline, "utf8")) as {
      rules: Record<string, Record<string, number>>;
    };

    assert.equal(
      afterUpdate.rules["tranquility/no-electron-outside-desktop-shell"]?.[
        "apps/desktop/src/renderer/src/example.ts"
      ],
      1,
    );
    assert.equal(runBaseline("--check", root, config, baseline).status, 0);

    write(
      root,
      "apps/desktop/src/renderer/src/example.ts",
      'import { ipcRenderer } from "electron";\nexport const first = ipcRenderer;\nexport const second = require("electron");\n',
    );
    const raised = runBaseline("--check", root, config, baseline);

    assert.equal(raised.status, 1);
    assert.match(raised.stderr, /raised:/u);

    assert.equal(runBaseline("--update", root, config, baseline).status, 0);

    const stillCapped = JSON.parse(readFileSync(baseline, "utf8")) as {
      rules: Record<string, Record<string, number>>;
    };

    assert.equal(
      stillCapped.rules["tranquility/no-electron-outside-desktop-shell"]?.[
        "apps/desktop/src/renderer/src/example.ts"
      ],
      1,
    );

    write(
      root,
      "apps/desktop/src/renderer/src/example.ts",
      'import { ipcRenderer } from "electron";\nexport const bridge = ipcRenderer;\n',
    );
    write(
      root,
      "apps/desktop/src/renderer/src/new-file.ts",
      'import { shell } from "electron";\nexport const opener = shell.openExternal;\n',
    );

    const newFile = runBaseline("--check", root, config, baseline);

    assert.equal(newFile.status, 1);
    assert.match(newFile.stderr, /not in baseline:.*new-file\.ts/u);

    assert.equal(runBaseline("--update", root, config, baseline).status, 0);
    const afterNew = JSON.parse(readFileSync(baseline, "utf8")) as {
      rules: Record<string, Record<string, number>>;
    };

    assert.equal(
      afterNew.rules["tranquility/no-electron-outside-desktop-shell"]?.[
        "apps/desktop/src/renderer/src/new-file.ts"
      ],
      undefined,
    );
  });

  it("fails check mode for findings from a rule absent from the baseline", () => {
    const root = makeWorkspace();
    const config = writeConfig(root);
    const baseline = join(root, "scripts/oxlint/baselines.json");

    write(root, "scripts/oxlint/baselines.json", '{"version":1,"rules":{}}\n');
    write(
      root,
      "apps/desktop/src/renderer/src/example.ts",
      'import { ipcRenderer } from "electron";\nexport const bridge = ipcRenderer;\n',
    );

    const checked = runBaseline("--check", root, config, baseline);

    assert.equal(checked.status, 1);
    assert.match(
      checked.stderr,
      /not in baseline: tranquility\/no-electron-outside-desktop-shell/u,
    );
  });
});
