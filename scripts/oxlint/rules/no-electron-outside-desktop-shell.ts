import type { Context, ESTree } from "@oxlint/plugins";
import { type LintedFile, defineRule } from "../define-rule.ts";
import { PRODUCTION_FILE_KINDS } from "../file-kinds.ts";
import { type ModuleReference, moduleReference } from "../imports.ts";

const SHELL_FILES = new Set([
  "apps/desktop/src/main/index.ts",
  "apps/desktop/src/main/bootstrap.ts",
  "apps/desktop/src/main/ipc-handlers.ts",
]);

const SHELL_PREFIXES = ["apps/desktop/src/main/windows/", "apps/desktop/src/preload/"];

const isDesktopShell = (path: string): boolean =>
  SHELL_FILES.has(path) || SHELL_PREFIXES.some((prefix) => path.startsWith(prefix));

const isElectronSpecifier = (specifier: string): boolean =>
  specifier === "electron" || specifier.startsWith("electron/");

const reportReference = (
  context: Context,
  ref: ModuleReference | undefined,
  file: LintedFile,
): void => {
  if (ref === undefined || !isElectronSpecifier(ref.specifier)) return;
  if (isDesktopShell(file.path)) return;

  context.report({
    node: ref.node,
    messageId: "forbidden",
    data: { path: file.path },
  });
};

export const noElectronOutsideDesktopShellRule = defineRule({
  name: "no-electron-outside-desktop-shell",
  reason: "architecture",
  why: "Electron is the desktop shell's boundary to the operating system. Core logic, adapters, renderer code, and shared packages must stay independent of Electron so they can be tested with plain Node or a browser-like environment and cannot gain OS capabilities without an explicit preload/adaptor seam.",
  description:
    "Allow `electron` imports only in the desktop main entry/bootstrap/IPC registration/window modules and the preload bridge; forbid them everywhere else in production source.",
  file: "apps/desktop/src/renderer/src/main.tsx",
  fileKinds: PRODUCTION_FILE_KINDS,
  goodExample: {
    code: 'import { ipcRenderer } from "electron";\nexport const shellBridge = { ipcRenderer };',
    file: "apps/desktop/src/preload/index.ts",
  },
  cases: {
    fires: [
      {
        name: "renderer imports electron",
        code: 'import { ipcRenderer } from "electron";\nexport const bridge = ipcRenderer;',
      },
      {
        name: "main core imports electron",
        code: 'import { app } from "electron";\nexport const path = app.getPath("userData");',
        file: "apps/desktop/src/main/core/app-controller.ts",
        message: "Electron may only be imported",
      },
      {
        name: "main adapter imports electron",
        code: 'import { shell } from "electron";\nexport const opener = shell.openExternal;',
        file: "apps/desktop/src/main/adapters/platform/darwin.ts",
      },
      {
        name: "shared package imports electron",
        code: 'import { clipboard } from "electron";\nexport const reader = clipboard;',
        file: "packages/shared/src/library.ts",
      },
      {
        name: "renderer re-exports electron",
        code: 'export { ipcRenderer as bridge } from "electron";',
      },
      {
        name: "renderer dynamically imports electron",
        code: 'export const load = () => import("electron");',
      },
      {
        name: "renderer requires electron",
        code: 'export const electron = require("electron");',
      },
    ],
    passes: [
      {
        name: "main entry imports electron",
        code: 'import { app } from "electron";\nexport const name = app.getName();',
        file: "apps/desktop/src/main/index.ts",
      },
      {
        name: "bootstrap imports electron",
        code: 'import { app } from "electron";\nexport const ready = app.whenReady();',
        file: "apps/desktop/src/main/bootstrap.ts",
      },
      {
        name: "window module imports electron",
        code: 'import { BrowserWindow } from "electron";\nexport const Window = BrowserWindow;',
        file: "apps/desktop/src/main/windows/settings-window.ts",
      },
      {
        name: "preload bridge imports electron",
        code: 'import { contextBridge } from "electron";\nexport const bridge = contextBridge;',
        file: "apps/desktop/src/preload/index.ts",
      },
      {
        name: "renderer imports shared code instead",
        code: 'import { IPC_CHANNELS } from "@tranquility/shared/ipc-channels";\nexport const channels = IPC_CHANNELS;',
      },
      {
        name: "test files may import electron",
        code: 'import { app } from "electron";\nexport const name = app.getName();',
        file: "apps/desktop/test/app-lifecycle.test.ts",
      },
    ],
    bypasses: [
      {
        name: "require hidden inside a function",
        code: 'export function load() { return require("electron"); }',
        status: "caught",
      },
      {
        name: "computed module name",
        code: 'const name = "electron";\nexport const load = () => import(name);',
        status: "gap",
      },
    ],
  },
  meta: {
    messages: {
      forbidden:
        "Electron may only be imported by the desktop main entry/bootstrap/IPC registration/window modules and the preload bridge; {{path}} must reach OS capabilities through an adapter or preload channel.",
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
