import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { request as httpRequest } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  ListVoicesResult,
  SpeechResult,
  SpeechServicePort,
} from "@tranquility/mcp-bridge/client";
import type { TTSControlResponse } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MCP_SERVER_DEFAULT_PORT,
  type McpDiscoveryFile,
  McpHttpServerController,
  type McpSpeechPort,
  resolveMcpDiscoveryPath,
} from "../src/main/core/mcp-http-server.js";

function createFakeSpeechPort(overrides?: Partial<McpSpeechPort>): McpSpeechPort & {
  speak: ReturnType<typeof vi.fn>;
  speakStreaming: ReturnType<typeof vi.fn>;
  control: ReturnType<typeof vi.fn>;
  listVoices: ReturnType<typeof vi.fn>;
  cancelOwnedSessions: ReturnType<typeof vi.fn>;
} {
  const listVoicesResult: ListVoicesResult = {
    active_engine_id: "mock-tts",
    active_engine_name: "Mock TTS",
    loaded_model_id: "mock-tts-qwen-warm",
    model_state: "ready",
    engines: [
      {
        id: "mock-tts",
        name: "Mock TTS",
        active_model_id: "mock-tts-qwen-warm",
        state: "ready",
        supported_languages: ["en"],
        voices: [{ id: "alba-en", name: "Alba", language: "en", gender: "female" }],
      },
    ],
    voices: [{ id: "alba-en", name: "Alba", language: "en", gender: "female" }],
    supported_languages: ["en"],
  };
  const speak = vi.fn(
    async (): Promise<SpeechResult> => ({
      sessionId: "sess-http-1",
      status: "started",
      sentenceCount: 2,
    }),
  );
  const speakStreaming = vi.fn(
    async (): Promise<SpeechResult> => ({
      sessionId: "sess-stream-1",
      status: "started",
      sentenceCount: 1,
    }),
  );
  const control = vi.fn(
    async (): Promise<TTSControlResponse> => ({
      session_id: "sess-http-1",
      status: "paused",
      sentence_index: 0,
    }),
  );
  const listVoices = vi.fn(async (): Promise<ListVoicesResult> => listVoicesResult);
  const cancelOwnedSessions = vi.fn(async (): Promise<void> => {});

  return {
    speak,
    speakStreaming,
    control,
    listVoices,
    cancelOwnedSessions,
    ...overrides,
  } as McpSpeechPort & {
    speak: ReturnType<typeof vi.fn>;
    speakStreaming: ReturnType<typeof vi.fn>;
    control: ReturnType<typeof vi.fn>;
    listVoices: ReturnType<typeof vi.fn>;
    cancelOwnedSessions: ReturnType<typeof vi.fn>;
  };
}

interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

function rawRequest(
  port: number,
  options: {
    method?: string;
    path?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port,
        method: options.method ?? "POST",
        path: options.path ?? "/mcp",
        headers: {
          Host: `127.0.0.1:${port}`,
          ...options.headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf-8"),
          });
        });
      },
    );
    req.on("error", reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

function allocateFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (!address || typeof address === "string") {
        probe.close();
        reject(new Error("Failed to allocate port"));
        return;
      }
      const { port } = address;
      probe.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function readDiscovery(path: string): McpDiscoveryFile {
  return JSON.parse(readFileSync(path, "utf-8")) as McpDiscoveryFile;
}

function waitForStatus(
  controller: McpHttpServerController,
  predicate: (status: ReturnType<McpHttpServerController["getStatus"]>) => boolean,
): Promise<void> {
  if (predicate(controller.getStatus())) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const unsub = controller.onStatusChanged((status) => {
      if (predicate(status)) {
        unsub();
        resolve();
      }
    });
  });
}

describe("McpHttpServerController", () => {
  const dirs: string[] = [];

  const makeDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-mcp-http-"));
    dirs.push(dir);
    return dir;
  };

  afterEach(() => {
    Reflect.deleteProperty(process.env, "TRANQUILITY_MCP_DISCOVERY_FILE");
    for (const dir of dirs.splice(0)) {
      try {
        chmodSync(dir, 0o755);
      } catch {
        // Ignore if the directory was already removed.
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("serves the four MCP tools over stateless Streamable HTTP with SDK client auth and JSON results", async () => {
    const dir = makeDir();
    const speechPort = createFakeSpeechPort();
    const controller = new McpHttpServerController({
      userDataDir: dir,
      speechPort,
      preferredPort: 0,
    });
    const status = await controller.start();
    expect(status).toMatchObject({
      status: "running",
      error: null,
    });
    expect(status.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);

    const discoveryPath = join(dir, "mcp-server.json");
    const discovery = readDiscovery(discoveryPath);
    expect(discovery.url).toBe(status.url);
    expect(discovery.version).toBe(1);
    expect(discovery.pid).toBe(process.pid);

    const client = new Client({ name: "mcp-http-test", version: "0.1.0" });
    const transport = new StreamableHTTPClientTransport(new URL(discovery.url), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${discovery.token}`,
        },
      },
    });
    try {
      await client.connect(transport);
      const tools = await client.listTools();
      expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
        "control",
        "list_voices",
        "speak",
        "speak_streaming",
      ]);

      const speakResult = await client.callTool({
        name: "speak",
        arguments: { text: "Hello world", wait: true },
      });
      expect(speakResult.isError).toBe(false);
      expect(JSON.parse((speakResult.content as Array<{ text: string }>)[0]?.text ?? "{}")).toEqual(
        {
          sessionId: "sess-http-1",
          status: "started",
          sentenceCount: 2,
        },
      );
      expect(speechPort.speak).toHaveBeenCalledWith(
        expect.objectContaining({ text: "Hello world", policy: "interrupt" }),
        { wait: true },
      );

      const streamingResult = await client.callTool({
        name: "speak_streaming",
        arguments: { text: "Chunk two", session_id: "sess-http-1" },
      });
      expect(streamingResult.isError).toBe(false);
      expect(speechPort.speakStreaming).toHaveBeenCalledWith(
        expect.objectContaining({ text: "Chunk two", session_id: "sess-http-1" }),
      );

      const controlResult = await client.callTool({
        name: "control",
        arguments: { action: "pause", session_id: "sess-http-1" },
      });
      expect(controlResult.isError).toBe(false);
      expect(
        JSON.parse((controlResult.content as Array<{ text: string }>)[0]?.text ?? "{}"),
      ).toEqual({
        session_id: "sess-http-1",
        status: "paused",
        sentence_index: 0,
      });

      const voicesResult = await client.callTool({
        name: "list_voices",
        arguments: {},
      });
      expect(voicesResult.isError).toBe(false);
      expect(
        JSON.parse((voicesResult.content as Array<{ text: string }>)[0]?.text ?? "{}"),
      ).toMatchObject({
        active_engine_id: "mock-tts",
        loaded_model_id: "mock-tts-qwen-warm",
      });
    } finally {
      await client.close().catch(() => {});
    }

    const stopped = await controller.stop();
    expect(stopped).toEqual({ status: "stopped", url: null, token: null, error: null });
    expect(existsSync(discoveryPath)).toBe(false);
    expect(speechPort.cancelOwnedSessions).toHaveBeenCalledTimes(1);
  });

  it("reports tool error results and thrown errors as MCP isError responses", async () => {
    const dir = makeDir();
    const speechPort = createFakeSpeechPort();
    speechPort.speak.mockResolvedValueOnce({
      sessionId: "sess-error",
      status: "error",
      sentenceCount: 0,
      errorMessage: "Synthesis failed",
    });
    speechPort.control.mockRejectedValueOnce(new Error("Unknown session"));
    const controller = new McpHttpServerController({
      userDataDir: dir,
      speechPort,
      preferredPort: 0,
    });
    const status = await controller.start();
    const discovery = readDiscovery(join(dir, "mcp-server.json"));
    const client = new Client({ name: "mcp-http-error-test", version: "0.1.0" });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(status.url ?? ""), {
          requestInit: { headers: { Authorization: `Bearer ${discovery.token}` } },
        }),
      );
      const errorResult = await client.callTool({
        name: "speak",
        arguments: { text: "Bad" },
      });
      expect(errorResult.isError).toBe(true);
      expect(
        JSON.parse((errorResult.content as Array<{ text: string }>)[0]?.text ?? "{}"),
      ).toMatchObject({ status: "error", errorMessage: "Synthesis failed" });

      const thrownResult = await client.callTool({
        name: "control",
        arguments: { action: "cancel", session_id: "missing" },
      });
      expect(thrownResult.isError).toBe(true);
      expect((thrownResult.content as Array<{ text: string }>)[0]?.text).toContain(
        "Unknown session",
      );
    } finally {
      await client.close().catch(() => {});
      await controller.stop();
    }
  });

  it("enforces Host, Origin, path, method, no-CORS, and timing-safe Bearer auth rules", async () => {
    const dir = makeDir();
    const speechPort = createFakeSpeechPort();
    const controller = new McpHttpServerController({
      userDataDir: dir,
      speechPort,
      preferredPort: 0,
    });
    const status = await controller.start();
    const discovery = readDiscovery(join(dir, "mcp-server.json"));
    const port = Number(new URL(status.url ?? "").port);
    const authHeader = { Authorization: `Bearer ${discovery.token}` };

    // Missing/wrong/query-string tokens all return 401 + WWW-Authenticate and no CORS headers
    for (const headers of [
      { "Content-Type": "application/json" },
      { "Content-Type": "application/json", Authorization: "Bearer wrong-token" },
      { "Content-Type": "application/json", Authorization: `Basic ${discovery.token}` },
    ] as const) {
      const res = await rawRequest(port, { headers, body: "{}" });
      expect(res.status).toBe(401);
      expect(String(res.headers["www-authenticate"])).toContain("Bearer");
      expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    }
    const queryTokenRes = await rawRequest(port, {
      path: `/mcp?token=${discovery.token}`,
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(queryTokenRes.status).toBe(401);

    // Invalid Host rejected even with valid auth
    const badHostRes = await rawRequest(port, {
      headers: { ...authHeader, Host: "evil.example" },
      body: "{}",
    });
    expect(badHostRes.status).toBe(403);
    expect(badHostRes.headers["access-control-allow-origin"]).toBeUndefined();

    // Any Origin rejected (including loopback origins) and no CORS headers emitted
    for (const origin of ["https://evil.example", `http://127.0.0.1:${port}`]) {
      const originRes = await rawRequest(port, {
        headers: { ...authHeader, Origin: origin },
        body: "{}",
      });
      expect(originRes.status).toBe(403);
      expect(originRes.headers["access-control-allow-origin"]).toBeUndefined();
      expect(originRes.headers["access-control-allow-methods"]).toBeUndefined();
    }

    // Unknown path 404 with valid auth
    const notFoundRes = await rawRequest(port, {
      path: "/other",
      headers: authHeader,
      body: "{}",
    });
    expect(notFoundRes.status).toBe(404);

    // GET/DELETE 405 with Allow: POST and no CORS
    for (const method of ["GET", "DELETE"]) {
      const res = await rawRequest(port, { method, headers: authHeader });
      expect(res.status).toBe(405);
      expect(res.headers.allow).toBe("POST");
      expect(res.headers["access-control-allow-origin"]).toBeUndefined();
      expect(JSON.parse(res.body)).toMatchObject({ jsonrpc: "2.0" });
    }

    await controller.stop();
  });

  it("writes mode-0600 atomic discovery with a persistent 32-byte token, env override, and never touches inference-worker.json", async () => {
    const dir = makeDir();
    const workerDiscoveryPath = join(dir, "inference-worker.json");
    writeFileSync(workerDiscoveryPath, '{"keep":"me"}\n', "utf-8");
    const speechPort = createFakeSpeechPort();
    const controller = new McpHttpServerController({
      userDataDir: dir,
      speechPort,
      preferredPort: 0,
    });
    await controller.start();

    const discoveryPath = join(dir, "mcp-server.json");
    const discovery = readDiscovery(discoveryPath);
    expect(discovery).toMatchObject({
      version: 1,
      pid: process.pid,
    });
    expect(discovery.token).toMatch(/^[a-f0-9]{64}$/);
    expect(Buffer.from(discovery.token, "hex")).toHaveLength(32);
    expect(new Date(discovery.started_at).toISOString()).toBe(discovery.started_at);
    if (process.platform !== "win32") {
      expect(statSync(discoveryPath).mode & 0o777).toBe(0o600);
    }
    expect(readFileSync(workerDiscoveryPath, "utf-8")).toBe('{"keep":"me"}\n');

    await controller.stop();
    expect(existsSync(discoveryPath)).toBe(false);
    expect(readFileSync(workerDiscoveryPath, "utf-8")).toBe('{"keep":"me"}\n');

    // Token persists per installation across stop/start and across controller instances
    const secondController = new McpHttpServerController({
      userDataDir: dir,
      speechPort,
      preferredPort: 0,
    });
    await secondController.start();
    const secondDiscovery = readDiscovery(discoveryPath);
    expect(secondDiscovery.token).toBe(discovery.token);
    await secondController.stop();

    // Env override directs discovery to an alternate path
    const overrideDir = makeDir();
    const overridePath = join(overrideDir, "custom-mcp.json");
    process.env.TRANQUILITY_MCP_DISCOVERY_FILE = overridePath;
    expect(resolveMcpDiscoveryPath(dir)).toBe(overridePath);
    const thirdController = new McpHttpServerController({
      userDataDir: dir,
      speechPort,
      preferredPort: 0,
    });
    await thirdController.start();
    expect(existsSync(overridePath)).toBe(true);
    expect(existsSync(discoveryPath)).toBe(false);
    expect(readDiscovery(overridePath).url).toBe(thirdController.getStatus().url);
    await thirdController.stop();
    expect(existsSync(overridePath)).toBe(false);
  });

  it("regenerates the token by restarting the listener, updating discovery, and invalidating old tokens immediately", async () => {
    const dir = makeDir();
    const speechPort = createFakeSpeechPort();
    const controller = new McpHttpServerController({
      userDataDir: dir,
      speechPort,
      preferredPort: 0,
    });
    const before = await controller.start();
    expect(before.status).toBe("running");
    expect(before.token).toMatch(/^[a-f0-9]{64}$/);
    const discoveryPath = join(dir, "mcp-server.json");
    expect(readDiscovery(discoveryPath).token).toBe(before.token);

    const rotated = await controller.regenerateToken();
    expect(rotated.status).toBe("running");
    expect(rotated.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    expect(rotated.token).toMatch(/^[a-f0-9]{64}$/);
    expect(rotated.token).not.toBe(before.token);
    const discovery = readDiscovery(discoveryPath);
    expect(discovery.url).toBe(rotated.url);
    expect(discovery.token).toBe(rotated.token);

    const newPort = Number(new URL(rotated.url ?? "").port);
    const oldTokenResponse = await rawRequest(newPort, {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${before.token}`,
      },
      body: "{}",
    });
    expect(oldTokenResponse.status).toBe(401);
    expect(oldTokenResponse.headers["www-authenticate"]).toContain("Bearer");

    const client = new Client({ name: "mcp-rotate-test", version: "0.1.0" });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(rotated.url ?? ""), {
          requestInit: { headers: { Authorization: `Bearer ${rotated.token}` } },
        }),
      );
      const tools = await client.listTools();
      expect(tools.tools.map((tool) => tool.name)).toContain("speak");
    } finally {
      await client.close().catch(() => {});
      await controller.stop();
    }
  });

  it("prefers the stable high port and falls back to an ephemeral port on EADDRINUSE", async () => {
    expect(MCP_SERVER_DEFAULT_PORT).toBeGreaterThanOrEqual(1024);
    const dir = makeDir();
    const speechPort = createFakeSpeechPort();
    const freePort = await allocateFreePort();
    const first = new McpHttpServerController({
      userDataDir: dir,
      speechPort,
      preferredPort: freePort,
    });
    const firstStatus = await first.start();
    expect(new URL(firstStatus.url ?? "").port).toBe(String(freePort));
    await first.stop();

    const blocker = createNetServer();
    await new Promise<void>((resolve, reject) => {
      blocker.once("error", reject);
      blocker.listen(0, "127.0.0.1", () => resolve());
    });
    const blockerAddress = blocker.address();
    if (!blockerAddress || typeof blockerAddress === "string") {
      blocker.close();
      throw new Error("Blocker did not bind a port");
    }
    const occupiedPort = blockerAddress.port;
    const fallback = new McpHttpServerController({
      userDataDir: dir,
      speechPort,
      preferredPort: occupiedPort,
    });
    try {
      const fallbackStatus = await fallback.start();
      expect(fallbackStatus.status).toBe("running");
      const actualPort = Number(new URL(fallbackStatus.url ?? "").port);
      expect(actualPort).not.toBe(occupiedPort);
      expect(readDiscovery(join(dir, "mcp-server.json")).url).toBe(fallbackStatus.url);
    } finally {
      await fallback.stop();
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });

  it("surfaces non-port failures as status errors without crashing or writing discovery, and supports Retry", async () => {
    const dir = makeDir();
    const speechPort = createFakeSpeechPort();
    const invalidController = new McpHttpServerController({
      userDataDir: dir,
      speechPort,
      preferredPort: 70_000,
    });
    const errorStatus = await invalidController.start();
    expect(errorStatus.status).toBe("error");
    expect(errorStatus.url).toBeNull();
    expect(errorStatus.error).toBeTruthy();
    expect(existsSync(join(dir, "mcp-server.json"))).toBe(false);
    const retried = await invalidController.retry();
    expect(retried.status).toBe("error");
    expect(existsSync(join(dir, "mcp-server.json"))).toBe(false);
    await invalidController.stop();

    // Read-only userData directory triggers a non-port failure; fixing permissions allows Retry.
    const retryDir = makeDir();
    if (process.platform !== "win32") {
      chmodSync(retryDir, 0o555);
    }
    const retryController = new McpHttpServerController({
      userDataDir: retryDir,
      speechPort,
      preferredPort: 0,
    });
    try {
      if (process.platform === "win32") {
        // Windows chmod does not deny writes; just exercise the error/retry path via invalid port.
        await retryController.stop();
        return;
      }
      const failed = await retryController.start();
      expect(failed.status).toBe("error");
      expect(existsSync(join(retryDir, "mcp-server.json"))).toBe(false);
      chmodSync(retryDir, 0o755);
      const recovered = await retryController.retry();
      expect(recovered.status).toBe("running");
      expect(recovered.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
      expect(existsSync(join(retryDir, "mcp-server.json"))).toBe(true);
    } finally {
      chmodSync(retryDir, 0o755);
      await retryController.stop();
    }
  });

  it("bounds hung speech-session cancellation on stop and remains error-safe", async () => {
    const dir = makeDir();
    const hangingPort = createFakeSpeechPort({
      cancelOwnedSessions: vi.fn(() => new Promise<void>(() => {})),
    });
    const controller = new McpHttpServerController({
      userDataDir: dir,
      speechPort: hangingPort,
      preferredPort: 0,
      closeTimeoutMs: 20,
    });
    await controller.start();
    const discoveryPath = join(dir, "mcp-server.json");
    expect(existsSync(discoveryPath)).toBe(true);
    const outcome = await Promise.race([
      controller.stop().then((status) => status),
      new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), 250)),
    ]);
    expect(outcome).not.toBe("timeout");
    expect(outcome).toMatchObject({ status: "stopped", url: null, token: null });
    expect(existsSync(discoveryPath)).toBe(false);
    expect(hangingPort.cancelOwnedSessions).toHaveBeenCalledTimes(1);

    const rejectingDir = makeDir();
    const rejectingPort = createFakeSpeechPort({
      cancelOwnedSessions: vi.fn(async () => {
        throw new Error("cancel failed");
      }),
    });
    const rejectingController = new McpHttpServerController({
      userDataDir: rejectingDir,
      speechPort: rejectingPort,
      preferredPort: 0,
    });
    await rejectingController.start();
    await expect(rejectingController.stop()).resolves.toMatchObject({ status: "stopped" });
  });

  it("serializes rapid enable/disable transitions and cleans up servers, discovery, and active clients", async () => {
    const dir = makeDir();
    const speechPort = createFakeSpeechPort();
    const controller = new McpHttpServerController({
      userDataDir: dir,
      speechPort,
      preferredPort: 0,
      closeTimeoutMs: 100,
    });
    const transitions: string[] = [];
    controller.onStatusChanged((status) => transitions.push(status.status));

    const enablePromise = controller.setEnabled(true);
    const disablePromise = controller.setEnabled(false);
    await Promise.all([enablePromise, disablePromise]);
    expect(controller.getStatus()).toEqual({
      status: "stopped",
      url: null,
      token: null,
      error: null,
    });
    expect(existsSync(join(dir, "mcp-server.json"))).toBe(false);

    const status = await controller.start();
    const discovery = readDiscovery(join(dir, "mcp-server.json"));
    expect(status.status).toBe("running");

    // A connected SDK client is closed cleanly on shutdown and the endpoint stops accepting connections.
    const client = new Client({ name: "mcp-shutdown-test", version: "0.1.0" });
    const transport = new StreamableHTTPClientTransport(new URL(status.url ?? ""), {
      requestInit: { headers: { Authorization: `Bearer ${discovery.token}` } },
    });
    await client.connect(transport);
    await client.listTools();
    const closeClient = client.close().catch(() => {});
    const stopped = await controller.stop();
    await closeClient;
    expect(stopped.status).toBe("stopped");
    expect(existsSync(join(dir, "mcp-server.json"))).toBe(false);
    await expect(fetch(status.url ?? "", { method: "POST" })).rejects.toThrow();
    expect(transitions).toContain("starting");
    expect(transitions).toContain("running");
    expect(transitions.at(-1)).toBe("stopped");
  });

  it("replaces corrupt token state, keeps start/retry idempotent, unsubscribes listeners, and regenerates stopped tokens", async () => {
    const dir = makeDir();
    const tokenPath = join(dir, "mcp-server-token.json");
    writeFileSync(tokenPath, "{not-valid-json");
    const controller = new McpHttpServerController({
      userDataDir: dir,
      speechPort: createFakeSpeechPort(),
      preferredPort: 0,
    });
    const listener = vi.fn();
    const unsubscribe = controller.onStatusChanged(listener);
    unsubscribe();

    const started = await controller.start();
    expect(started.status).toBe("running");
    expect(listener).not.toHaveBeenCalled();
    const persisted = JSON.parse(readFileSync(tokenPath, "utf-8")) as { token: string };
    expect(persisted.token).toHaveLength(64);

    const startedAgain = await controller.start();
    expect(startedAgain).toEqual(started);
    const retriedWhileRunning = await controller.retry();
    expect(retriedWhileRunning).toEqual(started);

    const stopped = await controller.stop();
    expect(stopped.status).toBe("stopped");
    const regenerated = await controller.regenerateToken();
    expect(regenerated.status).toBe("stopped");
    const regeneratedToken = JSON.parse(readFileSync(tokenPath, "utf-8")) as { token: string };
    expect(regeneratedToken.token).toHaveLength(64);
    expect(regeneratedToken.token).not.toBe(persisted.token);
  });

  it("reports sanitized token write failures when regenerating fails", async () => {
    const dir = makeDir();
    const tokenDirectory = join(dir, "token-write-target");
    mkdirSync(tokenDirectory);
    const controller = new McpHttpServerController({
      userDataDir: dir,
      speechPort: createFakeSpeechPort(),
      preferredPort: 0,
      tokenFilePath: tokenDirectory,
    });

    const status = await controller.regenerateToken();
    expect(status.status).toBe("error");
    expect(status.url).toBeNull();
    expect(status.token).toBeNull();
    expect(status.error).toContain(tokenDirectory);
    expect(status.error).not.toMatch(/[a-f0-9]{64}/);
    expect(statSync(tokenDirectory).isDirectory()).toBe(true);
  });
});
