#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { DiscoveringSpeechClient } from "./client.js";
import { createMcpBridgeServer } from "./server.js";

async function main(): Promise<void> {
  const client = new DiscoveringSpeechClient();
  const server = createMcpBridgeServer(client);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`Fatal MCP bridge error: ${String(err)}\n`);
  process.exit(1);
});
