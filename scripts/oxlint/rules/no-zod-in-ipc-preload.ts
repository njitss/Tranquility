import type { Context, ESTree } from "@oxlint/plugins";
import { type LintedFile, defineRule } from "../define-rule.ts";
import { type ModuleReference, moduleReference } from "../imports.ts";

const isZodSpecifier = (specifier: string): boolean =>
  specifier === "zod" || specifier.startsWith("zod/");

const isGuardedPath = (path: string): boolean =>
  path === "packages/shared/src/ipc-channels.ts" || path.startsWith("apps/desktop/src/preload/");

const reportReference = (
  context: Context,
  ref: ModuleReference | undefined,
  file: LintedFile,
): void => {
  if (ref === undefined || !isZodSpecifier(ref.specifier)) return;
  if (!isGuardedPath(file.path)) return;

  context.report({ node: ref.node, messageId: "forbidden", data: { specifier: ref.specifier } });
};

export const noZodInIpcPreloadRule = defineRule({
  name: "no-zod-in-ipc-preload",
  reason: "architecture",
  why: "The preload bundle must load only Electron and the channel names, so `packages/shared/src/ipc-channels.ts` and preload stay Zod-free. Schema validation belongs in main-process IPC handlers and shared validation modules, keeping the preload bootstrap small and independent of Node-only modules.",
  description:
    "Forbid `zod` imports in the shared IPC channel definitions and preload bridge production source.",
  file: "apps/desktop/src/preload/index.ts",
  fileKinds: ["desktop-preload", "shared"],
  goodExample: {
    code: 'import { contextBridge } from "electron";\nimport { IPC_CHANNELS } from "@tranquility/shared/ipc-channels";\nvoid contextBridge;\nexport const channels = IPC_CHANNELS;',
    file: "apps/desktop/src/preload/index.ts",
  },
  cases: {
    fires: [
      {
        name: "preload imports zod",
        code: 'import { z } from "zod";\nexport const schema = z.object({});',
        file: "apps/desktop/src/preload/index.ts",
        message: "zod",
      },
      {
        name: "shared IPC channels import zod",
        code: 'import { z } from "zod";\nexport const channelSchema = z.string();',
        file: "packages/shared/src/ipc-channels.ts",
      },
      {
        name: "preload requires zod",
        code: 'export const z = require("zod");',
        file: "apps/desktop/src/preload/index.ts",
      },
      {
        name: "preload re-exports zod subpath",
        code: 'export { z } from "zod/v4";',
        file: "apps/desktop/src/preload/index.ts",
      },
    ],
    passes: [
      {
        name: "preload imports electron and IPC channels",
        code: 'import { contextBridge } from "electron";\nimport { IPC_CHANNELS } from "@tranquility/shared/ipc-channels";\nvoid contextBridge;\nexport const channels = IPC_CHANNELS;',
      },
      {
        name: "other shared modules may use zod",
        code: 'import { z } from "zod";\nexport const settingsSchema = z.object({ libraryPath: z.string() });',
        file: "packages/shared/src/settings.ts",
      },
      {
        name: "main process validates with zod",
        code: 'import { z } from "zod";\nexport const requestSchema = z.object({ id: z.string() });',
        file: "apps/desktop/src/main/ipc-handlers.ts",
      },
      {
        name: "test files are not preload runtime",
        code: 'import { z } from "zod";\nexport const schema = z.string();',
        file: "apps/desktop/test/preload.test.ts",
      },
    ],
    bypasses: [
      {
        name: "dynamic zod import in preload",
        code: 'export const load = () => import("zod");',
        file: "apps/desktop/src/preload/index.ts",
        status: "caught",
      },
      {
        name: "computed specifier",
        code: 'const name = "zod";\nexport const load = () => import(name);',
        file: "apps/desktop/src/preload/index.ts",
        status: "gap",
      },
    ],
  },
  meta: {
    messages: {
      forbidden:
        'Keep "{{specifier}}" out of the preload/ipc-channels path. Put validation in the main-process handler or a separate shared module and pass plain channel names through the preload bridge.',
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
