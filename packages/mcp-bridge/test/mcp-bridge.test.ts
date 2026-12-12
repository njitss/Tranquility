import { EventEmitter } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { TTSSpeakRequest } from "@tranquility/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  type SpeechResult,
  type SpeechServicePort,
  TranquilityWorkerSpeechClient,
  type WebSocketLike,
} from "../src/client.js";
import { createMcpBridgeServer } from "../src/server.js";

class FakeSpeechPort implements SpeechServicePort {
  public calls: TTSSpeakRequest[] = [];
  public nextStatus: SpeechResult["status"] = "completed";
  public nextErrorMessage: string | undefined;

  async speak(request: TTSSpeakRequest): Promise<SpeechResult> {
    this.calls.push(request);
    return {
      sessionId: `sess-${this.calls.length}`,
      status: this.nextStatus,
      sentenceCount: 1,
      errorMessage: this.nextErrorMessage,
    };
  }

  async speakStreaming(
    segments: string[],
    options?: Omit<TTSSpeakRequest, "text">,
  ): Promise<SpeechResult[]> {
    const results: SpeechResult[] = [];
    for (const seg of segments) {
      results.push(await this.speak({ ...options, text: seg }));
    }
    return results;
  }
}

class InMemoryWebSocket extends EventEmitter implements WebSocketLike {
  public readonly sent: string[] = [];

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.emit("close");
  }
}

async function createLinkedPair(speechPort: SpeechServicePort) {
  const server = createMcpBridgeServer(speechPort);
  const client = new Client({ name: "test-client", version: "0.1.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { server, client };
}

describe("@tranquility/mcp-bridge", () => {
  let closeables: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of closeables) {
      await fn();
    }
    closeables = [];
  });

  it("exposes speak and speak_streaming tools and validates inputs", async () => {
    const port = new FakeSpeechPort();
    const { client, server } = await createLinkedPair(port);
    closeables.push(
      () => client.close(),
      () => server.close(),
    );

    const listed = await client.listTools();
    expect(listed.tools.map((t) => t.name).sort()).toEqual(["speak", "speak_streaming"]);

    const invalidResult = await client.callTool({
      name: "speak",
      arguments: { text: "   " },
    });
    expect(invalidResult.isError).toBe(true);
  });

  it("tracks real speak completion, cancellation, and error states", async () => {
    const port = new FakeSpeechPort();
    const { client, server } = await createLinkedPair(port);
    closeables.push(
      () => client.close(),
      () => server.close(),
    );

    const okRes = await client.callTool({
      name: "speak",
      arguments: { text: "Hello Tranquility", voice_id: "alba-en", speed: 1.1 },
    });
    expect(okRes.isError).toBe(false);
    const okPayload = JSON.parse((okRes.content[0] as { text: string }).text) as SpeechResult;
    expect(okPayload.status).toBe("completed");
    expect(port.calls[0]?.text).toBe("Hello Tranquility");

    port.nextStatus = "cancelled";
    const cancelRes = await client.callTool({
      name: "speak",
      arguments: { text: "Interruptible utterance" },
    });
    expect(cancelRes.isError).toBe(false);
    const cancelPayload = JSON.parse(
      (cancelRes.content[0] as { text: string }).text,
    ) as SpeechResult;
    expect(cancelPayload.status).toBe("cancelled");

    port.nextStatus = "error";
    port.nextErrorMessage = "Synthetic worker error";
    const errRes = await client.callTool({
      name: "speak",
      arguments: { text: "Failure path" },
    });
    expect(errRes.isError).toBe(true);
  });

  it("streams ordered segments via speak_streaming", async () => {
    const port = new FakeSpeechPort();
    const { client, server } = await createLinkedPair(port);
    closeables.push(
      () => client.close(),
      () => server.close(),
    );

    const res = await client.callTool({
      name: "speak_streaming",
      arguments: {
        segments: ["Segment one.", "Segment two."],
        speed: 1.25,
      },
    });
    expect(res.isError).toBe(false);
    const payload = JSON.parse((res.content[0] as { text: string }).text) as {
      total_segments: number;
      results: SpeechResult[];
    };
    expect(payload.total_segments).toBe(2);
    expect(port.calls.map((c) => c.text)).toEqual(["Segment one.", "Segment two."]);
  });

  it("TranquilityWorkerSpeechClient loads TTS model when unloaded and awaits WS completion", async () => {
    const token = "bridge-secret";
    let loadedModel: string | null = null;
    const activeSockets = new Set<InMemoryWebSocket>();

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers.Authorization !== `Bearer ${token}`) {
        return new Response("Unauthorized", { status: 401 });
      }

      if (url.endsWith("/health")) {
        return new Response(
          JSON.stringify({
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
              provider_id: loadedModel ? "mock-tts" : null,
              model_id: loadedModel,
              state: loadedModel ? "ready" : "unloaded",
              error_message: null,
            },
            playback_state: "idle",
          }),
          { status: 200 },
        );
      }

      if (url.endsWith("/v1/models/load")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { model_id: string };
        loadedModel = body.model_id;
        return new Response(
          JSON.stringify({
            kind: "tts",
            provider_id: "mock-tts",
            model_id: loadedModel,
            state: "ready",
            error_message: null,
          }),
          { status: 200 },
        );
      }

      if (url.endsWith("/v1/tts/speak")) {
        const sessionId = "ws-sess-1";
        queueMicrotask(() => {
          for (const ws of activeSockets) {
            ws.emit(
              "message",
              JSON.stringify({
                type: "completed",
                session_id: sessionId,
                total_sentences: 1,
                timestamp_ms: Date.now(),
              }),
            );
          }
        });
        return new Response(
          JSON.stringify({
            session_id: sessionId,
            sentence_count: 1,
            status: "started",
          }),
          { status: 200 },
        );
      }

      return new Response("Not Found", { status: 404 });
    };

    const speechClient = new TranquilityWorkerSpeechClient({
      baseUrl: "http://127.0.0.1:8765",
      token,
      fetchFn: fakeFetch,
      createWebSocket: (_url, options) => {
        expect(options.headers.Authorization).toBe(`Bearer ${token}`);
        const ws = new InMemoryWebSocket();
        activeSockets.add(ws);
        queueMicrotask(() => ws.emit("open"));
        return ws;
      },
    });

    const results = await speechClient.speakStreaming(["Hello bridge."]);
    expect(loadedModel).toBe("mock-tts-qwen-warm");
    expect(results).toEqual([
      {
        sessionId: "ws-sess-1",
        status: "completed",
        sentenceCount: 1,
      },
    ]);
  });

  it("acknowledges streamed sentences over a JSON-only subscription", async () => {
    const token = "bridge-secret";
    const sockets: InMemoryWebSocket[] = [];
    const requestedUrls: string[] = [];

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers.Authorization !== `Bearer ${token}`) {
        return new Response("Unauthorized", { status: 401 });
      }

      if (url.endsWith("/health")) {
        return new Response(
          JSON.stringify({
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
              provider_id: "mock-tts",
              model_id: "mock-tts-qwen-warm",
              state: "ready",
              error_message: null,
            },
            playback_state: "idle",
          }),
          { status: 200 },
        );
      }

      if (url.endsWith("/v1/tts/speak")) {
        const sessionId = "ack-sess-1";
        queueMicrotask(() => {
          for (const ws of sockets) {
            ws.emit(
              "message",
              JSON.stringify({
                type: "sentence",
                session_id: sessionId,
                sentence_index: 0,
                total_sentences: 1,
                text: "Acknowledged.",
                sample_rate: 24000,
                channels: 1,
                sample_format: "f32le",
                byte_length: 8,
                timestamp_ms: Date.now(),
              }),
            );
            ws.emit(
              "message",
              JSON.stringify({
                type: "completed",
                session_id: sessionId,
                total_sentences: 1,
                timestamp_ms: Date.now(),
              }),
            );
          }
        });
        return new Response(
          JSON.stringify({
            session_id: sessionId,
            sentence_count: 1,
            status: "started",
          }),
          { status: 200 },
        );
      }

      return new Response("Not Found", { status: 404 });
    };

    const speechClient = new TranquilityWorkerSpeechClient({
      baseUrl: "http://127.0.0.1:8765",
      token,
      fetchFn: fakeFetch,
      createWebSocket: (url) => {
        requestedUrls.push(url);
        const ws = new InMemoryWebSocket();
        sockets.push(ws);
        queueMicrotask(() => ws.emit("open"));
        return ws;
      },
    });

    const result = await speechClient.speak({ text: "Acknowledged." });

    expect(result.status).toBe("completed");
    expect(requestedUrls).toEqual(["ws://127.0.0.1:8765/v1/tts/stream?audio=false"]);
    expect(sockets[0]?.sent.map((payload) => JSON.parse(payload))).toEqual([
      { type: "ack", session_id: "ack-sess-1", sentence_index: 0 },
    ]);
  });
});
