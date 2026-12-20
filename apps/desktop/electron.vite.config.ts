import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import { type Plugin, loadEnv } from "vite";

const providerFsWorkerPlugin: Plugin = {
  name: "emit-provider-fs-worker",
  generateBundle() {
    this.emitFile({
      type: "asset",
      fileName: "provider-fs-worker.mjs",
      source: readFileSync(resolve(__dirname, "src/main/core/provider-fs-worker.mjs"), "utf-8"),
    });
  },
};

const GOOGLE_OAUTH_CLIENT_SECRET_ENV = "TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET";

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function resolveGoogleOAuthClientSecret(
  mode: string,
  envDir: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const fromProcess = nonEmpty(env[GOOGLE_OAUTH_CLIENT_SECRET_ENV]);
  if (fromProcess) {
    return fromProcess;
  }
  const previous = env[GOOGLE_OAUTH_CLIENT_SECRET_ENV];
  delete env[GOOGLE_OAUTH_CLIENT_SECRET_ENV];
  try {
    const fileEnv = loadEnv(mode, envDir, "");
    return nonEmpty(fileEnv[GOOGLE_OAUTH_CLIENT_SECRET_ENV]) ?? "";
  } finally {
    if (previous !== undefined) {
      env[GOOGLE_OAUTH_CLIENT_SECRET_ENV] = previous;
    }
  }
}

export default defineConfig(({ mode }) => {
  const googleOAuthClientSecret = resolveGoogleOAuthClientSecret(mode, __dirname);
  return {
    main: {
      define: {
        __TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET__: JSON.stringify(googleOAuthClientSecret),
      },
      plugins: [
        providerFsWorkerPlugin,
        externalizeDepsPlugin({
          exclude: ["@tranquility/shared", "@tranquility/mcp-bridge", "@modelcontextprotocol/sdk"],
        }),
      ],
      build: {
        rollupOptions: {
          input: {
            index: resolve(__dirname, "src/main/index.ts"),
          },
        },
      },
    },
    preload: {
      plugins: [externalizeDepsPlugin({ exclude: ["@tranquility/shared"] })],
      build: {
        rollupOptions: {
          input: {
            index: resolve(__dirname, "src/preload/index.ts"),
          },
          output: {
            format: "cjs",
            entryFileNames: "index.cjs",
          },
        },
      },
    },
    renderer: {
      plugins: [react(), tailwindcss()],
      build: {
        rollupOptions: {
          input: {
            index: resolve(__dirname, "src/renderer/index.html"),
            overlay: resolve(__dirname, "src/renderer/overlay.html"),
          },
        },
      },
    },
  };
});
