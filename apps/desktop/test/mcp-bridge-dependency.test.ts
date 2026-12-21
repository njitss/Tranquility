import { describe, expect, it } from "vitest";

describe("@tranquility/mcp-bridge desktop dependency", () => {
  it("resolves the bridge server, client, and discovery library subpaths", async () => {
    const server = await import("@tranquility/mcp-bridge/server");
    const client = await import("@tranquility/mcp-bridge/client");
    const discovery = await import("@tranquility/mcp-bridge/discovery");

    expect(typeof server.createMcpBridgeServer).toBe("function");
    expect(typeof client.TranquilityWorkerSpeechClient).toBe("function");
    expect(typeof discovery.discoverWorker).toBe("function");
  });
});
