import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));
const packageDir = resolve(__dirname, "..");
const packageJson = JSON.parse(readFileSync(resolve(packageDir, "package.json"), "utf-8")) as {
  bin: Record<string, string>;
  exports: Record<string, unknown>;
};

function runNodeEval(
  script: string,
): Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, ["--input-type=module", "--eval", script], {
      cwd: packageDir,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf-8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf-8");
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, 5_000);
    child.once("close", (code) => {
      clearTimeout(timer);
      resolvePromise({ code, stdout, stderr, timedOut });
    });
  });
}

describe("mcp-bridge package entrypoints", () => {
  it("exposes importable library subpaths while preserving the CLI bin", () => {
    expect(packageJson.bin).toEqual({
      "tranquility-mcp": "./dist/index.js",
    });
    expect(packageJson.exports).toMatchObject({
      "./server": {
        types: "./dist/server.d.ts",
        import: "./dist/server.js",
      },
      "./client": {
        types: "./dist/client.d.ts",
        import: "./dist/client.js",
      },
      "./discovery": {
        types: "./dist/discovery.d.ts",
        import: "./dist/discovery.js",
      },
    });
  });

  it("imports server, client, and discovery subpaths without starting the stdio CLI", async () => {
    const result = await runNodeEval(`
      const server = await import("@tranquility/mcp-bridge/server");
      const client = await import("@tranquility/mcp-bridge/client");
      const discovery = await import("@tranquility/mcp-bridge/discovery");
      process.stdout.write(JSON.stringify({
        createMcpBridgeServer: typeof server.createMcpBridgeServer,
        TranquilityWorkerSpeechClient: typeof client.TranquilityWorkerSpeechClient,
        discoverWorker: typeof discovery.discoverWorker,
      }));
    `);

    expect(result.timedOut).toBe(false);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({
      createMcpBridgeServer: "function",
      TranquilityWorkerSpeechClient: "function",
      discoverWorker: "function",
    });
  });

  it("runs the stdio CLI from the package bin entry", async () => {
    const binPath = resolve(packageDir, packageJson.bin["tranquility-mcp"] ?? "");
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [binPath],
      stderr: "pipe",
    });
    const client = new Client({ name: "entrypoint-test", version: "0.1.0" });
    try {
      await client.connect(transport);
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name).sort()).toEqual([
        "control",
        "list_voices",
        "speak",
        "speak_streaming",
      ]);
    } finally {
      await client.close().catch(() => {});
    }
  });
});
