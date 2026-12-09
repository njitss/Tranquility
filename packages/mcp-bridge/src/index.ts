#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { TranquilityWorkerSpeechClient } from "./client.js";
import { createMcpBridgeServer } from "./server.js";

async function main(): Promise<void> {
  const baseUrl = process.env.TRANQUILITY_WORKER_URL ?? "http://127.0.0.1:8765";
  const token = process.env.TRANQUILITY_WORKER_TOKEN ?? "";
  if (!token) {
    throw new Error("TRANQUILITY_WORKER_TOKEN is required to connect to the Tranquility worker.");
  }

  const client = new TranquilityWorkerSpeechClient({ baseUrl, token });
  const server = createMcpBridgeServer(client);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`Fatal MCP bridge error: ${String(err)}\n`);
  process.exit(1);
});
