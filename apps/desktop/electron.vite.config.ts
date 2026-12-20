import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import type { Plugin } from "vite";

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

export default defineConfig({
  main: {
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
});
