import { builtinModules } from "node:module";
import type { Context, ESTree } from "@oxlint/plugins";
import { type LintedFile, defineRule } from "../define-rule.ts";
import { type ModuleReference, moduleReference } from "../imports.ts";

const NODE_BUILTINS = new Set(builtinModules.map((name) => name.replace(/^node:/u, "")));

const isNodeBuiltin = (specifier: string): boolean => {
  if (specifier.startsWith("node:")) return true;
  if (NODE_BUILTINS.has(specifier)) return true;
  if (specifier.startsWith("@")) return false;

  const base = specifier.split("/")[0] ?? "";

  return NODE_BUILTINS.has(base);
};

const reportReference = (
  context: Context,
  ref: ModuleReference | undefined,
  file: LintedFile,
): void => {
  if (ref === undefined || !isNodeBuiltin(ref.specifier)) return;
  context.report({
    node: ref.node,
    messageId: "forbidden",
    data: { specifier: ref.specifier, path: file.path },
  });
};

export const noNodeBuiltinsInSandboxedCodeRule = defineRule({
  name: "no-node-builtins-in-sandboxed-code",
  reason: "architecture",
  why: "Renderer and preload code run in a sandboxed browser/Electron context, and shared package code is imported by both sandboxed and Node code. Node built-in imports in those layers either fail at runtime or force the sandbox open; capabilities belong in the Electron main process behind an explicit IPC/preload contract.",
  description:
    "Forbid Node built-in module imports in production desktop renderer, preload, and shared package source files.",
  file: "apps/desktop/src/renderer/src/lib/clipboard.ts",
  fileKinds: ["desktop-renderer", "desktop-preload", "shared"],
  goodExample: {
    code: 'import { IPC_CHANNELS } from "@tranquility/shared/ipc-channels";\nexport const channels = IPC_CHANNELS;',
    file: "apps/desktop/src/preload/index.ts",
  },
  cases: {
    fires: [
      {
        name: "renderer imports node:fs",
        code: 'import { readFileSync } from "node:fs";\nexport const load = readFileSync;',
        file: "apps/desktop/src/renderer/src/lib/clipboard.ts",
        message: "Node built-in",
      },
      {
        name: "preload imports bare path",
        code: 'import { join } from "path";\nexport const path = join;',
        file: "apps/desktop/src/preload/index.ts",
      },
      {
        name: "shared package requires crypto",
        code: 'export const random = require("crypto");',
        file: "packages/shared/src/library.ts",
      },
      {
        name: "shared package dynamically imports os",
        code: 'export const load = () => import("os");',
        file: "packages/shared/src/library.ts",
      },
    ],
    passes: [
      {
        name: "mcp bridge is a Node process",
        code: 'import { createServer } from "node:http";\nexport const server = createServer;',
        file: "packages/mcp-bridge/src/server.ts",
      },
      {
        name: "main process uses Node builtins",
        code: 'import { readFileSync } from "node:fs";\nexport const load = readFileSync;',
        file: "apps/desktop/src/main/index.ts",
      },
      {
        name: "renderer imports a dependency",
        code: 'import { z } from "zod";\nexport const schema = z;',
        file: "apps/desktop/src/renderer/src/lib/clipboard.ts",
      },
      {
        name: "test files may import node builtins",
        code: 'import { mkdtempSync } from "node:fs";\nexport const temp = mkdtempSync;',
        file: "apps/desktop/test/app-lifecycle.test.ts",
      },
    ],
    bypasses: [
      {
        name: "require inside an expression",
        code: 'export const files = (() => require("fs"))();',
        file: "apps/desktop/src/renderer/src/lib/clipboard.ts",
        status: "caught",
      },
      {
        name: "computed module name",
        code: 'const name = "node:fs";\nexport const load = () => import(name);',
        file: "apps/desktop/src/renderer/src/lib/clipboard.ts",
        status: "gap",
      },
    ],
  },
  meta: {
    messages: {
      forbidden:
        'Node built-in "{{specifier}}" is unavailable or unsafe in {{path}}. Move file-system, process, network, or crypto work to the Electron main process and expose a typed preload channel instead.',
    },
  },
  create(context, file) {
    const check = (node: ESTree.Node) => reportReference(context, moduleReference(node), file);

    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      ImportExpression: check,
      CallExpression: check,
      TSImportEqualsDeclaration: check,
    };
  },
});
