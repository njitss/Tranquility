import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { TTSControlResponse } from "@tranquility/shared";
import { afterEach, describe, expect, it } from "vitest";
import { type WebSocket, WebSocketServer } from "ws";
import {
  DiscoveringSpeechClient,
  type ListVoicesResult,
  type SpeechResult,
  type SpeechServicePort,
} from "../src/client.js";
import { createMcpBridgeServer } from "../src/server.js";

interface RecordedSpeakCall {
  text: string;
  policy?: string;
  session_id?: string;
  voice_id?: string;
  speed?: number;
  language?: string;
  instruct?: string;
}

interface StubWorkerHarness {
  discoveryPath: string;
  baseUrl: string;
  token: string;
  speakCalls: RecordedSpeakCall[];
  controlCalls: Array<{ action: string; session_id?: string }>;
  wsPaths: string[];
  nextTerminalEvent: "completed" | "cancelled" | "error";
  nextErrorMessage: string;
  close(): Promise<void>;
}

async function startStubWorker(): Promise<StubWorkerHarness> {
  const dir = mkdtempSync(join(tmpdir(), "tranquility-mcp-e2e-"));
  const token = "e2e-secret-token";
  const speakCalls: RecordedSpeakCall[] = [];
  const controlCalls: Array<{ action: string; session_id?: string }> = [];
  const wsPaths: string[] = [];
  const sockets = new Set<WebSocket>();
  const activeSessions = new Map<string, { cancelled: boolean; sentences: number }>();
  let sessionCounter = 0;

  const harness: StubWorkerHarness = {
    discoveryPath: join(dir, "inference-worker.json"),
    baseUrl: "",
    token,
    speakCalls,
    controlCalls,
    wsPaths,
    nextTerminalEvent: "completed",
    nextErrorMessage: "Synthetic engine failure",
    close: async () => {},
  };

  const providersPayload = {
    stt: [],
    tts: [
      {
        id: "kokoro",
        name: "Kokoro-82M",
        kind: "tts",
        version: "1.0.0",
        description: "Local neural Speech Engine",
        capabilities: {
          streaming_input: true,
          streaming_output: true,
          native_speed: true,
          voice_cloning: false,
          offline: true,
          native_pitch: false,
          expressiveness: false,
        },
        supported_languages: ["en", "ja"],
        voices: [
          { id: "af_heart", name: "Heart", language: "en", gender: "female" },
          { id: "am_adam", name: "Adam", language: "en", gender: "male" },
        ],
        settings_schema: {
          type: "object",
          properties: {},
          required: [],
          additionalProperties: false,
        },
        models: [
          {
            id: "kokoro-82m",
            name: "Kokoro 82M",
            provider_id: "kokoro",
            kind: "tts",
            installed: true,
            state: "ready",
            supported_languages: ["en", "ja"],
            voices: [
              { id: "af_heart", name: "Heart", language: "en", gender: "female" },
              { id: "am_adam", name: "Adam", language: "en", gender: "male" },
            ],
            hardware: {
              cpu: true,
              cuda: false,
              mps: true,
              estimated_ram_mb: 350,
              compatible: true,
              reason: null,
            },
            settings_schema: {
              type: "object",
              properties: {},
              required: [],
              additionalProperties: false,
            },
          },
        ],
        active_model_id: "kokoro-82m",
        state: "ready",
        error_message: null,
      },
      {
        id: "apple-tts",
        name: "Apple System Voices",
        kind: "tts",
        version: "1.0.0",
        description: "macOS system Speech Engine",
        capabilities: {
          streaming_input: true,
          streaming_output: true,
          native_speed: true,
          voice_cloning: false,
          offline: true,
          native_pitch: true,
          expressiveness: false,
        },
        supported_languages: ["en", "nl"],
        voices: [{ id: "ellen-nl", name: "Ellen", language: "nl", gender: "female" }],
        settings_schema: {
          type: "object",
          properties: {},
          required: [],
          additionalProperties: false,
        },
        models: [],
        active_model_id: null,
        state: "unloaded",
        error_message: null,
      },
    ],
  };

  async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf-8")) as Record<string, unknown>;
  }

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401).end("Unauthorized");
      return;
    }

    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          status: "ok",
          version: "0.1.0",
          pid: process.pid,
          mock_mode: false,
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
        }),
      );
      return;
    }

    if (req.method === "GET" && req.url === "/v1/providers") {
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(providersPayload));
      return;
    }

    if (req.method === "POST" && req.url === "/v1/tts/speak") {
      const body = (await readJsonBody(req)) as unknown as RecordedSpeakCall;
      speakCalls.push(body);

      if (body.policy === "append") {
        const existing = body.session_id ? activeSessions.get(body.session_id) : undefined;
        if (!existing || existing.cancelled) {
          res.writeHead(404, { "Content-Type": "application/json" }).end(
            JSON.stringify({
              code: "unknown_session",
              message: `Unknown or cancelled session '${body.session_id ?? ""}'`,
            }),
          );
          return;
        }
        existing.sentences += 1;
        res.writeHead(200, { "Content-Type": "application/json" }).end(
          JSON.stringify({
            session_id: body.session_id,
            sentence_count: existing.sentences,
            status: "started",
          }),
        );
        return;
      }

      sessionCounter += 1;
      const sessionId = `sess-${sessionCounter}`;
      activeSessions.set(sessionId, { cancelled: false, sentences: 1 });

      const terminal = harness.nextTerminalEvent;
      const errorMessage = harness.nextErrorMessage;
      setTimeout(() => {
        for (const ws of sockets) {
          if (ws.readyState !== 1) {
            continue;
          }
          if (terminal === "completed") {
            ws.send(
              JSON.stringify({
                type: "completed",
                session_id: sessionId,
                total_sentences: 1,
                timestamp_ms: Date.now(),
              }),
            );
          } else if (terminal === "cancelled") {
            ws.send(
              JSON.stringify({
                type: "cancelled",
                session_id: sessionId,
                sentence_index: 0,
                timestamp_ms: Date.now(),
              }),
            );
          } else {
            ws.send(
              JSON.stringify({
                type: "error",
                session_id: sessionId,
                message: errorMessage,
                recoverable: false,
                timestamp_ms: Date.now(),
              }),
            );
          }
        }
      }, 10);

      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          session_id: sessionId,
          sentence_count: 1,
          status: "started",
        }),
      );
      return;
    }

    if (req.method === "POST" && req.url === "/v1/tts/control") {
      const body = (await readJsonBody(req)) as { action: string; session_id?: string };
      controlCalls.push(body);
      if (body.action === "cancel" && body.session_id) {
        const existing = activeSessions.get(body.session_id);
        if (existing) {
          existing.cancelled = true;
        }
      }
      const statusMap: Record<string, string> = {
        pause: "paused",
        resume: "speaking",
        cancel: "cancelled",
        skip_next: "speaking",
      };
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          session_id: body.session_id ?? null,
          status: statusMap[body.action] ?? "idle",
          sentence_index: 0,
        }),
      );
      return;
    }

    res.writeHead(404).end("Not Found");
  });

  const wss = new WebSocketServer({ server, path: "/v1/tts/stream" });
  wss.on("connection", (ws, req) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      ws.close(1008, "Unauthorized");
      return;
    }
    wsPaths.push(req.url ?? "");
    sockets.add(ws);
    ws.on("close", () => sockets.delete(ws));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  harness.baseUrl = `http://127.0.0.1:${port}`;
  writeFileSync(
    harness.discoveryPath,
    JSON.stringify({
      url: harness.baseUrl,
      token,
      pid: process.pid,
      started_at: new Date().toISOString(),
    }),
    "utf-8",
  );

  harness.close = async () => {
    for (const ws of sockets) {
      ws.close();
    }
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  };

  return harness;
}

async function createLinkedPair(speechPort: SpeechServicePort) {
  const server = createMcpBridgeServer(speechPort);
  const client = new Client({ name: "test-client", version: "0.1.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { server, client };
}

describe("@tranquility/mcp-bridge", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it("exposes speak, speak_streaming, control, and list_voices tools and validates inputs", async () => {
    const stub = await startStubWorker();
    cleanups.push(() => stub.close());

    const { client, server } = await createLinkedPair(
      new DiscoveringSpeechClient({ discoveryPath: stub.discoveryPath }),
    );
    cleanups.push(
      () => client.close(),
      () => server.close(),
    );

    const listed = await client.listTools();
    expect(listed.tools.map((t) => t.name).sort()).toEqual([
      "control",
      "list_voices",
      "speak",
      "speak_streaming",
    ]);

    const invalidSpeak = await client.callTool({
      name: "speak",
      arguments: { text: "   " },
    });
    expect(invalidSpeak.isError).toBe(true);
  });

  it("speak uses policy: interrupt, returns immediately by default, and waits over WS when wait: true", async () => {
    const stub = await startStubWorker();
    cleanups.push(() => stub.close());

    const { client, server } = await createLinkedPair(
      new DiscoveringSpeechClient({ discoveryPath: stub.discoveryPath }),
    );
    cleanups.push(
      () => client.close(),
      () => server.close(),
    );

    // Default wait: false -> returns immediately without opening WS
    const immediateRes = await client.callTool({
      name: "speak",
      arguments: {
        text: "Hello Tranquility",
        voice_id: "af_heart",
        speed: 1.15,
        language: "en",
        instruct: "calm",
      },
    });
    expect(immediateRes.isError).toBe(false);
    const immediatePayload = JSON.parse(
      (immediateRes.content[0] as { text: string }).text,
    ) as SpeechResult;
    expect(immediatePayload).toEqual({
      sessionId: "sess-1",
      status: "started",
      sentenceCount: 1,
    });
    expect(stub.wsPaths).toEqual([]);
    expect(stub.speakCalls[0]).toMatchObject({
      text: "Hello Tranquility",
      policy: "interrupt",
      voice_id: "af_heart",
      speed: 1.15,
      language: "en",
      instruct: "calm",
    });

    // wait: true -> waits for completion over /v1/tts/stream?audio=false
    stub.nextTerminalEvent = "completed";
    const waitRes = await client.callTool({
      name: "speak",
      arguments: { text: "Wait for me", wait: true },
    });
    expect(waitRes.isError).toBe(false);
    const waitPayload = JSON.parse((waitRes.content[0] as { text: string }).text) as SpeechResult;
    expect(waitPayload.status).toBe("completed");
    expect(stub.wsPaths).toEqual(["/v1/tts/stream?audio=false"]);

    // wait: true with cancellation
    stub.nextTerminalEvent = "cancelled";
    const cancelRes = await client.callTool({
      name: "speak",
      arguments: { text: "Cancel me", wait: true },
    });
    expect(cancelRes.isError).toBe(false);
    const cancelPayload = JSON.parse(
      (cancelRes.content[0] as { text: string }).text,
    ) as SpeechResult;
    expect(cancelPayload.status).toBe("cancelled");

    // wait: true with error
    stub.nextTerminalEvent = "error";
    const errRes = await client.callTool({
      name: "speak",
      arguments: { text: "Fail me", wait: true },
    });
    expect(errRes.isError).toBe(true);
  });

  it("speak_streaming starts with interrupt, appends with session_id, and stops immediately if cancelled", async () => {
    const stub = await startStubWorker();
    cleanups.push(() => stub.close());

    const { client, server } = await createLinkedPair(
      new DiscoveringSpeechClient({ discoveryPath: stub.discoveryPath }),
    );
    cleanups.push(
      () => client.close(),
      () => server.close(),
    );

    const firstRes = await client.callTool({
      name: "speak_streaming",
      arguments: { text: "Chunk one.", voice_id: "af_heart" },
    });
    expect(firstRes.isError).toBe(false);
    const firstPayload = JSON.parse((firstRes.content[0] as { text: string }).text) as SpeechResult;
    expect(firstPayload.sessionId).toBe("sess-1");
    expect(stub.speakCalls[0]).toMatchObject({
      text: "Chunk one.",
      policy: "interrupt",
    });
    expect(stub.speakCalls[0]?.session_id).toBeUndefined();

    const secondRes = await client.callTool({
      name: "speak_streaming",
      arguments: { text: "Chunk two.", session_id: firstPayload.sessionId },
    });
    expect(secondRes.isError).toBe(false);
    const secondPayload = JSON.parse(
      (secondRes.content[0] as { text: string }).text,
    ) as SpeechResult;
    expect(secondPayload.sessionId).toBe("sess-1");
    expect(secondPayload.sentenceCount).toBe(2);
    expect(stub.speakCalls[1]).toMatchObject({
      text: "Chunk two.",
      policy: "append",
      session_id: "sess-1",
    });

    // Cancel the active session via control, then attempt to append -> must fail immediately
    const cancelRes = await client.callTool({
      name: "control",
      arguments: { action: "cancel", session_id: firstPayload.sessionId },
    });
    expect(cancelRes.isError).toBe(false);
    const controlPayload = JSON.parse(
      (cancelRes.content[0] as { text: string }).text,
    ) as TTSControlResponse;
    expect(controlPayload.status).toBe("cancelled");

    const afterCancel = await client.callTool({
      name: "speak_streaming",
      arguments: { text: "Chunk three.", session_id: firstPayload.sessionId },
    });
    expect(afterCancel.isError).toBe(true);
    expect((afterCancel.content[0] as { text: string }).text).toMatch(/404|unknown/i);
  });

  it("control forwards pause, resume, cancel, and skip_next actions", async () => {
    const stub = await startStubWorker();
    cleanups.push(() => stub.close());

    const { client, server } = await createLinkedPair(
      new DiscoveringSpeechClient({ discoveryPath: stub.discoveryPath }),
    );
    cleanups.push(
      () => client.close(),
      () => server.close(),
    );

    for (const action of ["pause", "resume", "skip_next", "cancel"] as const) {
      const res = await client.callTool({
        name: "control",
        arguments: { action, session_id: "sess-99" },
      });
      expect(res.isError).toBe(false);
    }

    expect(stub.controlCalls).toEqual([
      { action: "pause", session_id: "sess-99" },
      { action: "resume", session_id: "sess-99" },
      { action: "skip_next", session_id: "sess-99" },
      { action: "cancel", session_id: "sess-99" },
    ]);
  });

  it("list_voices returns active Speech Engine, loaded Model, and available Voices with supported languages", async () => {
    const stub = await startStubWorker();
    cleanups.push(() => stub.close());

    const { client, server } = await createLinkedPair(
      new DiscoveringSpeechClient({ discoveryPath: stub.discoveryPath }),
    );
    cleanups.push(
      () => client.close(),
      () => server.close(),
    );

    const allRes = await client.callTool({
      name: "list_voices",
      arguments: {},
    });
    expect(allRes.isError).toBe(false);
    const allPayload = JSON.parse((allRes.content[0] as { text: string }).text) as ListVoicesResult;
    expect(allPayload.active_engine_id).toBe("kokoro");
    expect(allPayload.loaded_model_id).toBe("kokoro-82m");
    expect(allPayload.supported_languages).toEqual(["en", "ja"]);
    expect(allPayload.voices.map((v) => v.id)).toEqual(["af_heart", "am_adam"]);
    expect(allPayload.engines.map((e) => e.id)).toEqual(["kokoro", "apple-tts"]);

    const appleRes = await client.callTool({
      name: "list_voices",
      arguments: { engine_id: "apple-tts" },
    });
    expect(appleRes.isError).toBe(false);
    const applePayload = JSON.parse(
      (appleRes.content[0] as { text: string }).text,
    ) as ListVoicesResult;
    expect(applePayload.engines.map((e) => e.id)).toEqual(["apple-tts"]);
    expect(applePayload.supported_languages).toEqual(["en", "nl"]);
    expect(applePayload.voices.map((v) => v.id)).toEqual(["ellen-nl"]);

    const unknownRes = await client.callTool({
      name: "list_voices",
      arguments: { engine_id: "nonexistent" },
    });
    expect(unknownRes.isError).toBe(true);
  });

  it("returns an actionable MCP tool error telling the user to open Tranquility when discovery file is missing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-mcp-missing-tool-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

    const { client, server } = await createLinkedPair(
      new DiscoveringSpeechClient({ discoveryPath: join(dir, "inference-worker.json") }),
    );
    cleanups.push(
      () => client.close(),
      () => server.close(),
    );

    const res = await client.callTool({
      name: "list_voices",
      arguments: {},
    });
    expect(res.isError).toBe(true);
    expect((res.content[0] as { text: string }).text).toMatch(/open Tranquility/i);
  });
});
