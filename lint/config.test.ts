import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(testDir, "..");
const oxlintBin = join(repoRoot, "node_modules", ".bin", "oxlint");
const configPath = join(repoRoot, "oxlint.config.ts");
const suffix = `${process.pid}-${randomUUID().slice(0, 8)}`;

const fileFor = (directory: string, label: string, extension = ".ts"): string =>
  `${directory}/__lint-config-${suffix}-${label}${extension}`;

interface BoundaryCase {
  readonly name: string;
  readonly file: string;
  readonly code: string;
  readonly expected: readonly string[];
}

const cases: readonly BoundaryCase[] = [
  {
    name: "renderer forbids electron imports",
    file: fileFor("apps/desktop/src/renderer/src", "renderer-electron"),
    code: 'import { app } from "electron";\nexport const application = app;',
    expected: ["no-restricted-imports"],
  },
  {
    name: "renderer forbids dynamic electron imports",
    file: fileFor("apps/desktop/src/renderer/src", "renderer-electron-dynamic"),
    code: 'export const load = () => import("electron");',
    expected: ["no-restricted-imports"],
  },
  {
    name: "renderer forbids electron re-exports",
    file: fileFor("apps/desktop/src/renderer/src", "renderer-electron-reexport"),
    code: 'export { ipcRenderer as bridge } from "electron";',
    expected: ["no-restricted-imports"],
  },
  {
    name: "renderer forbids Node builtin imports",
    file: fileFor("apps/desktop/src/renderer/src", "renderer-node"),
    code: 'import { readFileSync } from "node:fs";\nexport const load = readFileSync;',
    expected: ["no-restricted-imports"],
  },
  {
    name: "renderer forbids require calls",
    file: fileFor("apps/desktop/src/renderer/src", "renderer-require"),
    code: 'export const load = () => require("node:fs");',
    expected: ["no-require-imports"],
  },
  {
    name: "renderer forbids production type escapes",
    file: fileFor("apps/desktop/src/renderer/src", "renderer-type-escape"),
    code: "export const value: any = 1;",
    expected: ["no-type-escapes"],
  },
  {
    name: "renderer allows zod",
    file: fileFor("apps/desktop/src/renderer/src", "renderer-zod"),
    code: 'import { z } from "zod";\nexport const schema = z;',
    expected: [],
  },
  {
    name: "preload allows electron",
    file: fileFor("apps/desktop/src/preload", "preload-electron"),
    code: 'import { contextBridge } from "electron";\nexport const bridge = contextBridge;',
    expected: [],
  },
  {
    name: "preload forbids Node builtins",
    file: fileFor("apps/desktop/src/preload", "preload-node"),
    code: 'import { join } from "path";\nexport const path = join;',
    expected: ["no-restricted-imports"],
  },
  {
    name: "preload forbids zod require",
    file: fileFor("apps/desktop/src/preload", "preload-zod"),
    code: 'export const z = require("zod");',
    expected: ["no-require-imports"],
  },
  {
    name: "main core forbids electron imports",
    file: fileFor("apps/desktop/src/main/core", "main-electron"),
    code: 'import { app } from "electron";\nexport const path = app;',
    expected: ["no-restricted-imports"],
  },
  {
    name: "main core forbids electron require",
    file: fileFor("apps/desktop/src/main/core", "main-require"),
    code: 'export const app = require("electron");',
    expected: ["no-require-imports"],
  },
  {
    name: "main core allows the wordnet-db require",
    file: fileFor("apps/desktop/src/main/core", "main-wordnet"),
    code: 'export const wordnet = require("wordnet-db");',
    expected: [],
  },
  {
    name: "main shell windows allow electron",
    file: fileFor("apps/desktop/src/main/windows", "main-window-electron"),
    code: 'import { BrowserWindow } from "electron";\nexport const Window = BrowserWindow;',
    expected: [],
  },
  {
    name: "shared forbids electron imports",
    file: fileFor("packages/shared/src", "shared-electron"),
    code: 'import { clipboard } from "electron";\nexport const reader = clipboard;',
    expected: ["no-restricted-imports"],
  },
  {
    name: "shared forbids require calls",
    file: fileFor("packages/shared/src", "shared-require"),
    code: 'export const random = require("crypto");',
    expected: ["no-require-imports"],
  },
  {
    name: "shared allows zod outside ipc channels",
    file: fileFor("packages/shared/src", "shared-zod"),
    code: 'import { z } from "zod";\nexport const schema = z.object({});',
    expected: [],
  },
  {
    name: "design system forbids electron imports",
    file: fileFor("packages/design-system/src", "design-system-electron"),
    code: 'import { app } from "electron";\nexport const application = app;',
    expected: ["no-restricted-imports"],
  },
  {
    name: "mcp bridge forbids electron imports",
    file: fileFor("packages/mcp-bridge/src", "mcp-electron"),
    code: 'import { app } from "electron";\nexport const application = app;',
    expected: ["no-restricted-imports"],
  },
  {
    name: "mcp bridge allows Node builtins",
    file: fileFor("packages/mcp-bridge/src", "mcp-node"),
    code: 'import { createServer } from "node:http";\nexport const server = createServer;',
    expected: [],
  },
  {
    name: "test files are exempt from production boundaries and type escapes",
    file: fileFor("apps/desktop/test", "exempt", ".test.ts"),
    code: 'import { app } from "electron";\nexport const value: any = app;',
    expected: [],
  },
];

interface OxlintDiagnostic {
  readonly code?: string;
  readonly filename?: string;
  readonly message?: string;
}

const createdFiles: string[] = [];

for (const entry of cases) {
  const absolute = join(repoRoot, entry.file);

  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, entry.code);
  createdFiles.push(absolute);
}

let stdout = "";
let stderr = "";
let exitStatus: number | null = null;

try {
  const result = spawnSync(
    oxlintBin,
    ["--format", "json", "--config", configPath, ...createdFiles],
    { cwd: repoRoot, env: process.env, encoding: "utf8" },
  );

  stdout = (result.stdout ?? "").trim();
  stderr = (result.stderr ?? "").trim();
  exitStatus = result.status;
} finally {
  for (const file of createdFiles) rmSync(file, { force: true });
}

assert.ok(stdout.length > 0, `oxlint produced empty stdout (exit=${exitStatus}, stderr=${stderr})`);

const parsed = JSON.parse(stdout) as { readonly diagnostics?: readonly OxlintDiagnostic[] };
const normalizedRepoRoot = repoRoot.replaceAll("\\", "/").replace(/\/$/u, "");
const diagnosticsByFile = new Map<string, OxlintDiagnostic[]>();

for (const diagnostic of parsed.diagnostics ?? []) {
  const filename = (diagnostic.filename ?? "").replaceAll("\\", "/");
  const relative = filename.startsWith(`${normalizedRepoRoot}/`)
    ? filename.slice(normalizedRepoRoot.length + 1)
    : filename;
  const list = diagnosticsByFile.get(relative);

  if (list === undefined) diagnosticsByFile.set(relative, [diagnostic]);
  else list.push(diagnostic);
}

const BOUNDARY_RULES = ["no-restricted-imports", "no-require-imports", "no-type-escapes"] as const;

const boundaryRule = (code: string | undefined): string | undefined =>
  BOUNDARY_RULES.find((rule) => (code ?? "").includes(rule));

describe("Oxlint boundary configuration", () => {
  for (const entry of cases) {
    it(entry.name, () => {
      const diagnostics = diagnosticsByFile.get(entry.file) ?? [];
      const actual = diagnostics
        .map((diagnostic) => boundaryRule(diagnostic.code))
        .filter((rule): rule is string => rule !== undefined)
        .sort();

      assert.deepEqual(
        actual,
        [...entry.expected].sort(),
        diagnostics.map((diagnostic) => diagnostic.message).join("\n"),
      );
    });
  }
});
