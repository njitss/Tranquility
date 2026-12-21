import { defineConfig } from "oxlint";

const sourceFiles = "**/*.{ts,tsx,js,jsx,mts,cts,mjs,cjs}";
const rendererFiles = `apps/desktop/src/renderer/src/${sourceFiles}`;
const preloadFiles = `apps/desktop/src/preload/${sourceFiles}`;
const mainFiles = `apps/desktop/src/main/${sourceFiles}`;
const designSystemFiles = `packages/design-system/src/${sourceFiles}`;
const sharedFiles = `packages/shared/src/${sourceFiles}`;
const mcpBridgeFiles = `packages/mcp-bridge/src/${sourceFiles}`;
const productionFiles = [
  mainFiles,
  preloadFiles,
  rendererFiles,
  designSystemFiles,
  sharedFiles,
  mcpBridgeFiles,
];
const testExcludes = [
  "**/*.test.*",
  "**/*.spec.*",
  "**/{test,tests,__tests__}/**",
  "**/{e2e,fixtures}/**",
];

const NODE_BUILTIN_NAMES = [
  "assert",
  "async_hooks",
  "buffer",
  "child_process",
  "cluster",
  "console",
  "constants",
  "crypto",
  "dgram",
  "diagnostics_channel",
  "dns",
  "domain",
  "events",
  "fs",
  "http",
  "http2",
  "https",
  "inspector",
  "module",
  "net",
  "os",
  "path",
  "perf_hooks",
  "process",
  "punycode",
  "querystring",
  "readline",
  "repl",
  "stream",
  "string_decoder",
  "sys",
  "timers",
  "tls",
  "trace_events",
  "tty",
  "url",
  "util",
  "v8",
  "vm",
  "wasi",
  "worker_threads",
  "zlib",
];

const nodeBuiltinRestriction = {
  regex: `^(?:node:|(?:${NODE_BUILTIN_NAMES.join("|")})(?:/|$))`,
  message:
    "Node built-in modules are unavailable or unsafe in sandboxed or shared code. Move file-system, process, network, or crypto work to the Electron main process and expose a typed preload channel instead.",
};
const electronRestriction = {
  group: ["electron", "electron/*"],
  message:
    "Electron may only be imported by the desktop main entry/bootstrap/IPC registration/window modules and the preload bridge; reach OS capabilities through an adapter or preload channel.",
};
const zodRestriction = {
  group: ["zod", "zod/*"],
  message:
    "Keep zod out of the preload/ipc-channels path. Put validation in the main-process handler or a separate shared module and pass plain channel names through the preload bridge.",
};
const restrictedImports = (
  patterns: readonly {
    readonly group?: readonly string[];
    readonly regex?: string;
    readonly message: string;
  }[],
) => ["error", { patterns }] as const;

export default defineConfig({
  ignorePatterns: [
    "**/node_modules/**",
    "**/dist/**",
    "**/build/**",
    "**/out/**",
    "**/coverage/**",
    "**/.venv/**",
    "**/test-results/**",
    "**/playwright-report/**",
    "apps/desktop/out/**",
    "apps/desktop/src/renderer/src/vendor/**",
    "packages/design-system/src/generated/**",
    "packages/design-system/src/styles/generated/**",
    "packages/design-system/dist/**",
  ],
  jsPlugins: ["./lint/plugin.ts"],
  plugins: ["react", "typescript"],
  categories: {
    correctness: "error",
    suspicious: "off",
    perf: "off",
    pedantic: "off",
    style: "off",
    restriction: "off",
    nursery: "off",
  },
  rules: {
    "typescript/no-this-alias": "off",
    "react/rules-of-hooks": "error",
    "react/exhaustive-deps": "error",
    "react/refs": "off",
    "react/set-state-in-effect": "off",
    "tranquility/typed-suppression": "error",
  },
  overrides: [
    {
      files: productionFiles,
      excludeFiles: testExcludes,
      rules: {
        "tranquility/no-type-escapes": "error",
      },
    },
    {
      files: [rendererFiles, designSystemFiles],
      excludeFiles: testExcludes,
      rules: {
        "tranquility/no-transition-all": "error",
        "tranquility/prefer-dvh": "error",
        "tranquility/focus-visible": "error",
        "tranquility/no-dynamic-tailwind-class": "error",
        "tranquility/required-dialog-title": "error",
        "tranquility/no-clickable-div": "error",
      },
    },
    {
      files: [
        "**/*.{test,spec}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}",
        "**/{test,tests,__tests__}/**/*.{ts,tsx,js,jsx,mts,cts,mjs,cjs}",
        "**/{e2e,fixtures}/**/*.{ts,tsx,js,jsx,mts,cts,mjs,cjs}",
      ],
      rules: {
        "tranquility/test-determinism": "error",
      },
    },
    {
      files: [mainFiles],
      excludeFiles: [
        "apps/desktop/src/main/index.ts",
        "apps/desktop/src/main/bootstrap.ts",
        "apps/desktop/src/main/ipc-handlers.ts",
        "apps/desktop/src/main/windows/**",
        ...testExcludes,
      ],
      rules: {
        "no-restricted-imports": restrictedImports([electronRestriction]),
        "typescript/no-require-imports": ["error", { allow: ["^wordnet-db$"] }],
      },
    },
    {
      files: [rendererFiles],
      excludeFiles: testExcludes,
      rules: {
        "no-restricted-imports": restrictedImports([electronRestriction, nodeBuiltinRestriction]),
        "typescript/no-require-imports": "error",
      },
    },
    {
      files: [preloadFiles],
      excludeFiles: testExcludes,
      rules: {
        "no-restricted-imports": restrictedImports([nodeBuiltinRestriction, zodRestriction]),
        "typescript/no-require-imports": "error",
      },
    },
    {
      files: [designSystemFiles],
      excludeFiles: testExcludes,
      rules: {
        "no-restricted-imports": restrictedImports([electronRestriction]),
        "typescript/no-require-imports": "error",
      },
    },
    {
      files: [sharedFiles],
      excludeFiles: ["packages/shared/src/ipc-channels.ts", ...testExcludes],
      rules: {
        "no-restricted-imports": restrictedImports([electronRestriction, nodeBuiltinRestriction]),
        "typescript/no-require-imports": "error",
      },
    },
    {
      files: ["packages/shared/src/ipc-channels.ts"],
      rules: {
        "no-restricted-imports": restrictedImports([
          electronRestriction,
          nodeBuiltinRestriction,
          zodRestriction,
        ]),
        "typescript/no-require-imports": "error",
      },
    },
    {
      files: [mcpBridgeFiles],
      excludeFiles: testExcludes,
      rules: {
        "no-restricted-imports": restrictedImports([electronRestriction]),
        "typescript/no-require-imports": "error",
      },
    },
  ],
});
