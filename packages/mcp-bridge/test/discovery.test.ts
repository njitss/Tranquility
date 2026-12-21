import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DiscoveringSpeechClient } from "../src/client.js";
import { discoverWorker, parseLoopbackUrl, resolveDiscoveryPath } from "../src/discovery.js";

function makeHealthPayload() {
  return {
    status: "ok",
    version: "0.1.0",
    pid: process.pid,
    mock_mode: true,
    active_stt: {
      provider_id: null,
      model_id: null,
      state: "unloaded",
      error_message: null,
    },
    active_tts: {
      provider_id: "kokoro",
      model_id: "kokoro-82m",
      state: "ready",
      error_message: null,
    },
    playback_state: "idle",
  };
}

describe("discovery & loopback validation", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) {
      await cleanup();
    }
  });

  it("resolves default platform discovery paths and honors TRANQUILITY_DISCOVERY_FILE", () => {
    expect(resolveDiscoveryPath({ platform: "darwin", homeDir: "/Users/alice", env: {} })).toBe(
      "/Users/alice/Library/Application Support/Tranquility/inference-worker.json",
    );
    expect(
      resolveDiscoveryPath({
        platform: "win32",
        homeDir: "C:\\Users\\alice",
        env: { APPDATA: "C:\\Users\\alice\\AppData\\Roaming" },
      }),
    ).toBe(join("C:\\Users\\alice\\AppData\\Roaming", "Tranquility", "inference-worker.json"));
    expect(
      resolveDiscoveryPath({
        platform: "linux",
        homeDir: "/home/alice",
        env: { XDG_CONFIG_HOME: "/home/alice/.config" },
      }),
    ).toBe("/home/alice/.config/Tranquility/inference-worker.json");
    expect(
      resolveDiscoveryPath({
        platform: "darwin",
        homeDir: "/Users/alice",
        env: { TRANQUILITY_DISCOVERY_FILE: "  /tmp/custom-worker.json  " },
      }),
    ).toBe("/tmp/custom-worker.json");
  });

  it("validates loopback URLs, normalizes uppercase schemes, and rejects non-loopback hosts", () => {
    expect(parseLoopbackUrl("HTTP://127.0.0.1:8765/")).toEqual({
      baseUrl: "http://127.0.0.1:8765",
      wsBaseUrl: "ws://127.0.0.1:8765",
    });
    expect(parseLoopbackUrl("HTTPS://localhost:9443")).toEqual({
      baseUrl: "https://localhost:9443",
      wsBaseUrl: "wss://localhost:9443",
    });
    expect(parseLoopbackUrl("http://[::1]:8765")).toEqual({
      baseUrl: "http://[::1]:8765",
      wsBaseUrl: "ws://[::1]:8765",
    });

    expect(() => parseLoopbackUrl("http://192.168.1.5:8765")).toThrow(/loopback/i);
    expect(() => parseLoopbackUrl("http://example.com:8765")).toThrow(/loopback/i);
    expect(() => parseLoopbackUrl("ws://127.0.0.1:8765")).toThrow(/http/i);
    expect(() => parseLoopbackUrl("http://user:pass@127.0.0.1:8765")).toThrow(/credentials/i);
  });

  it("returns an actionable error instructing the user to open Tranquility when discovery file is missing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-mcp-missing-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const missingPath = join(dir, "inference-worker.json");

    await expect(discoverWorker({ discoveryPath: missingPath })).rejects.toThrow(
      /open Tranquility/i,
    );
  });

  it("rejects blank tokens and non-loopback URLs in discovery file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-mcp-invalid-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

    const blankTokenPath = join(dir, "blank-token.json");
    writeFileSync(
      blankTokenPath,
      JSON.stringify({ url: "http://127.0.0.1:8765", token: "   " }),
      "utf-8",
    );
    await expect(discoverWorker({ discoveryPath: blankTokenPath })).rejects.toThrow(/token/i);

    const remoteUrlPath = join(dir, "remote-url.json");
    writeFileSync(
      remoteUrlPath,
      JSON.stringify({ url: "http://10.0.0.5:8765", token: "secret" }),
      "utf-8",
    );
    await expect(discoverWorker({ discoveryPath: remoteUrlPath })).rejects.toThrow(/loopback/i);
  });

  it("verifies /health against a live local stub server and fails with an actionable error when stale", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-mcp-live-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const token = "valid-secret";

    let statusToReturn = 200;
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.headers.authorization !== `Bearer ${token}`) {
        res.writeHead(401).end("Unauthorized");
        return;
      }
      if (req.url === "/health") {
        if (statusToReturn !== 200) {
          res.writeHead(statusToReturn).end("Unavailable");
          return;
        }
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(makeHealthPayload()));
        return;
      }
      res.writeHead(404).end("Not Found");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const { port } = server.address() as AddressInfo;

    const discoveryPath = join(dir, "inference-worker.json");
    writeFileSync(
      discoveryPath,
      JSON.stringify({
        url: `HTTP://127.0.0.1:${port}`,
        token,
        pid: process.pid,
        started_at: "2026-01-01T00:00:00.000Z",
      }),
      "utf-8",
    );

    const discovered = await discoverWorker({ discoveryPath });
    expect(discovered.baseUrl).toBe(`http://127.0.0.1:${port}`);
    expect(discovered.token).toBe(token);
    expect(discovered.health.active_tts.provider_id).toBe("kokoro");

    statusToReturn = 500;
    await expect(discoverWorker({ discoveryPath })).rejects.toThrow(/open Tranquility/i);
  });

  it("DiscoveringSpeechClient reconnects when discovery file rotates to a new worker and fails cleanly when removed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-mcp-rotate-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const discoveryPath = join(dir, "inference-worker.json");

    async function startMiniWorker(token: string, sessionId: string) {
      const server = createServer((req: IncomingMessage, res: ServerResponse) => {
        if (req.headers.authorization !== `Bearer ${token}`) {
          res.writeHead(401).end("Unauthorized");
          return;
        }
        if (req.url === "/health") {
          res
            .writeHead(200, { "Content-Type": "application/json" })
            .end(JSON.stringify(makeHealthPayload()));
          return;
        }
        if (req.url === "/v1/tts/speak") {
          res
            .writeHead(200, { "Content-Type": "application/json" })
            .end(JSON.stringify({ session_id: sessionId, sentence_count: 1, status: "started" }));
          return;
        }
        res.writeHead(404).end("Not Found");
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
      const { port } = server.address() as AddressInfo;
      return `http://127.0.0.1:${port}`;
    }

    const urlA = await startMiniWorker("token-a", "sess-a");
    const urlB = await startMiniWorker("token-b", "sess-b");

    writeFileSync(discoveryPath, JSON.stringify({ url: urlA, token: "token-a" }), "utf-8");
    const client = new DiscoveringSpeechClient({ discoveryPath });
    const first = await client.speak({ text: "Hello A" });
    expect(first.sessionId).toBe("sess-a");

    writeFileSync(discoveryPath, JSON.stringify({ url: urlB, token: "token-b" }), "utf-8");
    const second = await client.speak({ text: "Hello B" });
    expect(second.sessionId).toBe("sess-b");

    unlinkSync(discoveryPath);
    await expect(client.speak({ text: "Hello C" })).rejects.toThrow(/open Tranquility/i);
  });
});
