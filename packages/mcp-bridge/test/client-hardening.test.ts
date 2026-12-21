import { EventEmitter } from "node:events";
import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { TranquilityWorkerSpeechClient, type WebSocketLike } from "../src/client.js";

class InMemoryWebSocket extends EventEmitter implements WebSocketLike {
  public readonly sent: string[] = [];
  public closed = false;

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.emit("close");
  }
}

function healthBody(
  ttsState: "unloaded" | "downloading" | "loading" | "ready" | "error",
  errorMessage: string | null = null,
) {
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
      provider_id: ttsState === "unloaded" ? null : "kokoro",
      model_id: ttsState === "unloaded" ? null : "kokoro-82m",
      state: ttsState,
      error_message: errorMessage,
    },
    playback_state: "idle",
  };
}

describe("TranquilityWorkerSpeechClient hardening", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) {
      await cleanup();
    }
  });

  it("rejects non-loopback baseUrl and blank tokens, and normalizes uppercase schemes", () => {
    expect(
      () => new TranquilityWorkerSpeechClient({ baseUrl: "http://example.com:8765", token: "ok" }),
    ).toThrow(/loopback/i);
    expect(
      () => new TranquilityWorkerSpeechClient({ baseUrl: "http://127.0.0.1:8765", token: "   " }),
    ).toThrow(/token/i);

    const requestedUrls: string[] = [];
    const client = new TranquilityWorkerSpeechClient({
      baseUrl: "HTTPS://127.0.0.1:8765/",
      token: "secret",
      fetchFn: async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.endsWith("/health")) {
          return new Response(JSON.stringify(healthBody("ready")), { status: 200 });
        }
        return new Response(
          JSON.stringify({ session_id: "s1", sentence_count: 1, status: "started" }),
          { status: 200 },
        );
      },
      createWebSocket: (url) => {
        requestedUrls.push(url);
        const ws = new InMemoryWebSocket();
        queueMicrotask(() => {
          ws.emit("open");
          queueMicrotask(() => {
            ws.emit(
              "message",
              JSON.stringify({
                type: "completed",
                session_id: "s1",
                total_sentences: 1,
                timestamp_ms: 1,
              }),
            );
          });
        });
        return ws;
      },
    });

    return client.speak({ text: "Hi" }, { wait: true }).then(() => {
      expect(requestedUrls[0]).toBe("https://127.0.0.1:8765/health");
      expect(requestedUrls[1]).toBe("wss://127.0.0.1:8765/v1/tts/stream?audio=false");
    });
  });

  it("ensureTtsReady fails fast on loading, downloading, and error states without calling /v1/models/load", async () => {
    for (const state of ["loading", "downloading", "error"] as const) {
      let loadCalled = false;
      const client = new TranquilityWorkerSpeechClient({
        baseUrl: "http://127.0.0.1:8765",
        token: "secret",
        fetchFn: async (input) => {
          const url = String(input);
          if (url.endsWith("/health")) {
            return new Response(
              JSON.stringify(healthBody(state, state === "error" ? "OOM" : null)),
              { status: 200 },
            );
          }
          if (url.endsWith("/v1/models/load")) {
            loadCalled = true;
          }
          return new Response("Not Found", { status: 404 });
        },
      });

      await expect(client.speak({ text: "Hello" })).rejects.toThrow(new RegExp(state, "i"));
      expect(loadCalled).toBe(false);
    }
  });

  it("ensureTtsReady deduplicates concurrent auto-loads and validates ModelStateResponseSchema", async () => {
    let loadCalls = 0;
    let modelReady = false;
    let releaseLoad!: () => void;
    const loadGate = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });

    const client = new TranquilityWorkerSpeechClient({
      baseUrl: "http://127.0.0.1:8765",
      token: "secret",
      fetchFn: async (input) => {
        const url = String(input);
        if (url.endsWith("/health")) {
          return new Response(JSON.stringify(healthBody(modelReady ? "ready" : "unloaded")), {
            status: 200,
          });
        }
        if (url.endsWith("/v1/models/load")) {
          loadCalls += 1;
          await loadGate;
          modelReady = true;
          return new Response(
            JSON.stringify({
              kind: "tts",
              provider_id: "mock-tts",
              model_id: "mock-tts-qwen-warm",
              state: "ready",
              error_message: null,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith("/v1/tts/speak")) {
          return new Response(
            JSON.stringify({ session_id: "dedupe-1", sentence_count: 1, status: "started" }),
            { status: 200 },
          );
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    const first = client.speak({ text: "One" });
    const second = client.speak({ text: "Two" });
    releaseLoad();
    await Promise.all([first, second]);
    expect(loadCalls).toBe(1);

    // Invalid schema from /v1/models/load fails
    const badSchemaClient = new TranquilityWorkerSpeechClient({
      baseUrl: "http://127.0.0.1:8765",
      token: "secret",
      fetchFn: async (input) => {
        const url = String(input);
        if (url.endsWith("/health")) {
          return new Response(JSON.stringify(healthBody("unloaded")), { status: 200 });
        }
        return new Response(JSON.stringify({ invalid: true }), { status: 200 });
      },
    });
    await expect(badSchemaClient.speak({ text: "Bad" })).rejects.toThrow();
  });

  it("handles HTTP 401 and 500 responses, premature WS close, WS error, and malformed WS frames", async () => {
    const token = "stub-token";
    let mode: "401" | "500" | "ws-close" | "ws-malformed" | "ws-timeout" = "401";

    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (mode === "401" || req.headers.authorization !== `Bearer ${token}`) {
        res.writeHead(401).end("Unauthorized");
        return;
      }
      if (req.url === "/health") {
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(healthBody("ready")));
        return;
      }
      if (req.url === "/v1/tts/speak") {
        if (mode === "500") {
          res.writeHead(500).end("Internal Boom");
          return;
        }
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({ session_id: "stub-sess", sentence_count: 1, status: "started" }));
        return;
      }
      res.writeHead(404).end("Not Found");
    });

    const wss = new WebSocketServer({ server, path: "/v1/tts/stream" });
    wss.on("connection", (socket) => {
      if (mode === "ws-close") {
        setTimeout(() => socket.close(), 15);
      } else if (mode === "ws-malformed") {
        setTimeout(() => socket.send("{not-json"), 15);
      }
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(async () => {
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    const { port } = server.address() as AddressInfo;

    const client = new TranquilityWorkerSpeechClient({
      baseUrl: `http://127.0.0.1:${port}`,
      token,
      httpTimeoutMs: 500,
      wsTimeoutMs: 80,
    });

    mode = "401";
    await expect(client.speak({ text: "Auth fail" })).rejects.toThrow(/HTTP 401/);

    mode = "500";
    await expect(client.speak({ text: "Server fail" })).rejects.toThrow(/HTTP 500/);

    mode = "ws-close";
    await expect(client.speak({ text: "Close early" }, { wait: true })).rejects.toThrow(
      /closed before/i,
    );

    mode = "ws-malformed";
    await expect(client.speak({ text: "Bad frame" }, { wait: true })).rejects.toThrow();

    mode = "ws-timeout";
    await expect(client.speak({ text: "Timeout" }, { wait: true })).rejects.toThrow(/timed out/i);
  });

  it("enforces HTTP timeout on hung worker requests and handles WS error events", async () => {
    const server = createServer((_req, _res) => {
      // Intentionally never respond to trigger HTTP timeout
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const { port } = server.address() as AddressInfo;

    const hungClient = new TranquilityWorkerSpeechClient({
      baseUrl: `http://127.0.0.1:${port}`,
      token: "secret",
      httpTimeoutMs: 60,
    });
    await expect(hungClient.speak({ text: "Hung" })).rejects.toThrow();

    const wsErrClient = new TranquilityWorkerSpeechClient({
      baseUrl: "http://127.0.0.1:8765",
      token: "secret",
      fetchFn: async (input) => {
        if (String(input).endsWith("/health")) {
          return new Response(JSON.stringify(healthBody("ready")), { status: 200 });
        }
        return new Response(
          JSON.stringify({ session_id: "err-1", sentence_count: 1, status: "started" }),
          { status: 200 },
        );
      },
      createWebSocket: () => {
        const ws = new InMemoryWebSocket();
        queueMicrotask(() => ws.emit("error", new Error("ECONNRESET")));
        return ws;
      },
    });
    await expect(wsErrClient.speak({ text: "WS error" }, { wait: true })).rejects.toThrow(
      /ECONNRESET/,
    );
  });

  it("buffers only terminal cross-session events before session_id arrives and replays matching terminal event", async () => {
    let releaseSpeak!: () => void;
    const speakGate = new Promise<void>((resolve) => {
      releaseSpeak = resolve;
    });
    let markSpeakRequestStarted!: () => void;
    const speakRequestStarted = new Promise<void>((resolve) => {
      markSpeakRequestStarted = resolve;
    });
    const ws = new InMemoryWebSocket();

    const client = new TranquilityWorkerSpeechClient({
      baseUrl: "http://127.0.0.1:8765",
      token: "secret",
      fetchFn: async (input) => {
        if (String(input).endsWith("/health")) {
          return new Response(JSON.stringify(healthBody("ready")), { status: 200 });
        }
        markSpeakRequestStarted();
        await speakGate;
        return new Response(
          JSON.stringify({ session_id: "target-1", sentence_count: 2, status: "started" }),
          { status: 200 },
        );
      },
      createWebSocket: () => {
        queueMicrotask(() => ws.emit("open"));
        return ws;
      },
    });

    const pending = client.speak({ text: "Buffered." }, { wait: true });
    await speakRequestStarted;

    // Non-terminal events and other-session terminal events arrive before POST /v1/tts/speak returns
    ws.emit(
      "message",
      JSON.stringify({
        type: "sentence",
        session_id: "other-session",
        sentence_index: 0,
        total_sentences: 1,
        text: "Ignore me",
        sample_rate: 24000,
        channels: 1,
        sample_format: "f32le",
        byte_length: 8,
        timestamp_ms: 1,
      }),
    );
    ws.emit(
      "message",
      JSON.stringify({
        type: "completed",
        session_id: "other-session",
        total_sentences: 1,
        timestamp_ms: 1,
      }),
    );
    ws.emit(
      "message",
      JSON.stringify({
        type: "completed",
        session_id: "target-1",
        total_sentences: 2,
        timestamp_ms: 1,
      }),
    );

    releaseSpeak();
    const result = await pending;
    expect(result).toEqual({
      sessionId: "target-1",
      status: "completed",
      sentenceCount: 2,
    });
    expect(ws.closed).toBe(true);
  });
});
