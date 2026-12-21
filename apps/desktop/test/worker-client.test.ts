import type { ModelEvent, TTSAudioStreamFrame, TTSStreamEvent } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InferenceWorkerClient } from "../src/main/core/worker-client.js";

const { sockets } = vi.hoisted(() => ({
  sockets: [] as Array<{
    url: string;
    options: { headers: Record<string, string> };
    readyState: number;
    sent: string[];
    closed: boolean;
    emit: (event: string, ...args: unknown[]) => void;
  }>,
}));

vi.mock("ws", () => {
  class FakeSocket {
    static readonly OPEN = 1;
    public readyState = 1;
    public readonly sent: string[] = [];
    public closed = false;
    private readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>();

    constructor(
      public readonly url: string,
      public readonly options: { headers: Record<string, string> },
    ) {
      sockets.push(this);
    }

    on(event: string, listener: (...args: unknown[]) => void): this {
      const existing = this.listeners.get(event) ?? [];
      existing.push(listener);
      this.listeners.set(event, existing);
      return this;
    }

    emit(event: string, ...args: unknown[]): void {
      for (const listener of this.listeners.get(event) ?? []) {
        listener(...args);
      }
    }

    send(data: string): void {
      this.sent.push(data);
    }

    close(): void {
      if (this.closed) {
        return;
      }
      this.closed = true;
      this.readyState = 3;
      this.emit("close");
    }
  }

  return { default: FakeSocket };
});

describe("InferenceWorkerClient", () => {
  beforeEach(() => {
    sockets.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("sends Bearer auth headers on HTTP calls and maps non-OK responses to descriptive errors", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: "ok",
            version: "0.1.0",
            pid: 123,
            mock_mode: true,
            active_stt: {
              provider_id: null,
              model_id: null,
              state: "unloaded",
              error_message: null,
            },
            active_tts: {
              provider_id: null,
              model_id: null,
              state: "unloaded",
              error_message: null,
            },
            playback_state: "idle",
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response("No TTS model is currently loaded.", { status: 409 }));

    const client = new InferenceWorkerClient("http://127.0.0.1:8765/", "secret-token", {
      fetchFn: fetchMock,
    });

    const health = await client.health();
    expect(health.status).toBe("ok");
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8765/health",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer secret-token",
          "Content-Type": "application/json",
        }),
      }),
    );

    await expect(client.speak({ text: "Hello" })).rejects.toThrow(
      "Worker HTTP 409 on /v1/tts/speak: No TTS model is currently loaded.",
    );
    client.close();
  });

  it("subscribes without audio and does not send acks on metadata-only streams", () => {
    const client = new InferenceWorkerClient("http://127.0.0.1:8765", "secret");
    const seen: TTSStreamEvent[] = [];
    const unsubscribe = client.subscribeToTtsStream((event) => seen.push(event));

    const socket = sockets.at(-1);
    expect(socket?.url).toBe("ws://127.0.0.1:8765/v1/tts/stream?audio=false");
    expect(socket?.options.headers.Authorization).toBe("Bearer secret");

    const sentence = {
      type: "sentence",
      session_id: "sess-1",
      sentence_index: 1,
      total_sentences: 2,
      text: "Hello.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: Date.now(),
    } as const;

    socket?.emit("message", Buffer.from(JSON.stringify(sentence)), false);
    expect(socket?.sent).toEqual([]);
    expect(seen).toEqual([sentence]);

    socket?.emit("message", Buffer.from([1, 2, 3]), true);
    expect(seen).toHaveLength(1);

    unsubscribe();
    client.close();
  });

  it("reconnects metadata stream with exponential backoff after drops and stops after close or unsubscribe", () => {
    vi.useFakeTimers();
    const client = new InferenceWorkerClient("http://127.0.0.1:8765", "secret", {
      reconnectBaseDelayMs: 50,
      reconnectMaxDelayMs: 200,
    });
    const unsubscribe = client.subscribeToTtsStream(() => {});
    expect(sockets).toHaveLength(1);

    // First drop -> reconnect after 50ms
    sockets[0]?.emit("close");
    vi.advanceTimersByTime(49);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);

    // Second drop without open -> backoff doubles to 100ms
    sockets[1]?.emit("close");
    vi.advanceTimersByTime(99);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);

    // Open resets backoff to 50ms
    sockets[2]?.emit("open");
    sockets[2]?.emit("close");
    vi.advanceTimersByTime(50);
    expect(sockets).toHaveLength(4);

    // Unsubscribe cancels pending reconnect
    sockets[3]?.emit("close");
    unsubscribe();
    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(4);

    client.close();
  });

  it("pairs sentence metadata with binary f32le PCM frames on audio=true stream and sends acks", () => {
    const client = new InferenceWorkerClient("http://127.0.0.1:8765", "audio-secret");
    const frames: TTSAudioStreamFrame[] = [];
    const unsubscribe = client.subscribeToTtsAudioStream((frame) => frames.push(frame));

    const socket = sockets.at(-1);
    expect(socket?.url).toBe("ws://127.0.0.1:8765/v1/tts/stream?audio=true");
    expect(socket?.options.headers.Authorization).toBe("Bearer audio-secret");

    const started = {
      type: "started",
      session_id: "sess-a",
      total_sentences: 1,
      timestamp_ms: 100,
    } as const;
    socket?.emit("message", Buffer.from(JSON.stringify(started)), false);
    expect(frames).toEqual([{ event: started }]);

    const sentence = {
      type: "sentence",
      session_id: "sess-a",
      sentence_index: 0,
      total_sentences: 1,
      text: "Hello world.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 8,
      timestamp_ms: 101,
    } as const;
    socket?.emit("message", Buffer.from(JSON.stringify(sentence)), false);
    // Not emitted until paired binary PCM frame arrives
    expect(frames).toHaveLength(1);

    const pcm = new Uint8Array([0, 0, 128, 63, 0, 0, 0, 0]);
    socket?.emit("message", Buffer.from(pcm), true);
    expect(frames).toHaveLength(2);
    expect(frames[1]?.event).toEqual(sentence);
    expect(Array.from(frames[1]?.pcmBytes ?? [])).toEqual(Array.from(pcm));

    client.sendTtsAck({ type: "ack", session_id: "sess-a", sentence_index: 0 });
    expect(socket?.sent).toEqual([
      JSON.stringify({ type: "ack", session_id: "sess-a", sentence_index: 0 }),
    ]);

    unsubscribe();
    client.close();
  });

  it("calls cancelModelDownload and deleteModelCache with Bearer auth and parses SSE model events", async () => {
    const encoder = new TextEncoder();
    const ssePayload = [
      ": connected\n\n",
      `event: model_download_progress\ndata: ${JSON.stringify({
        type: "model_download_progress",
        provider_id: "kokoro-tts",
        model_id: "mlx-community/Kokoro-82M-bf16",
        downloaded_bytes: 500,
        total_bytes: 1000,
        percent: 50,
        state: "downloading",
      })}\n\n`,
      `event: model_state\ndata: ${JSON.stringify({
        type: "model_state",
        kind: "tts",
        provider_id: "kokoro-tts",
        model_id: "mlx-community/Kokoro-82M-bf16",
        state: "ready",
        error_message: null,
      })}\n\n`,
    ].join("");

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            provider_id: "kokoro-tts",
            model_id: "mlx-community/Kokoro-82M-bf16",
            cancelled: true,
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            provider_id: "kokoro-tts",
            model_id: "mlx-community/Kokoro-82M-bf16",
            deleted: true,
            freed_bytes: 4096,
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode(ssePayload));
              controller.close();
            },
          }),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        ),
      );

    const client = new InferenceWorkerClient("http://127.0.0.1:8765", "sse-secret", {
      fetchFn: fetchMock,
    });

    const cancelRes = await client.cancelModelDownload({
      provider_id: "kokoro-tts",
      model_id: "mlx-community/Kokoro-82M-bf16",
    });
    expect(cancelRes.cancelled).toBe(true);

    const deleteRes = await client.deleteModelCache({
      provider_id: "kokoro-tts",
      model_id: "mlx-community/Kokoro-82M-bf16",
    });
    expect(deleteRes).toEqual({
      provider_id: "kokoro-tts",
      model_id: "mlx-community/Kokoro-82M-bf16",
      deleted: true,
      freed_bytes: 4096,
    });

    const seen: ModelEvent[] = [];
    const unsubscribe = client.subscribeToModelEvents((event) => seen.push(event));

    await vi.waitFor(() => {
      expect(seen).toHaveLength(2);
    });
    expect(seen[0]?.type).toBe("model_download_progress");
    expect(seen[1]?.type).toBe("model_state");
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8765/v1/models/events",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer sse-secret",
          Accept: "text/event-stream",
        }),
      }),
    );

    unsubscribe();
    client.close();
  });

  it("calls previewVoiceDesign via POST /v1/tts/voice-design/preview with Bearer auth", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          audio_base64: "UklGRg==",
          sample_rate: 24000,
          channels: 1,
          duration_sec: 3.5,
        }),
        { status: 200 },
      ),
    );

    const client = new InferenceWorkerClient("http://127.0.0.1:8765", "preview-secret", {
      fetchFn: fetchMock,
    });

    const preview = await client.previewVoiceDesign({
      text: "Hello from Tranquility.",
      instruct: "Warm and calm narrator",
      language: "en",
      expressiveness: 0.35,
    });

    expect(preview).toEqual({
      audio_base64: "UklGRg==",
      sample_rate: 24000,
      channels: 1,
      duration_sec: 3.5,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8765/v1/tts/voice-design/preview",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer preview-secret",
          "Content-Type": "application/json",
        }),
      }),
    );

    client.close();
  });

  it("calls every worker HTTP endpoint and parses typed responses", async () => {
    const responses = [
      { stt: [], tts: [] },
      { kind: "tts", provider_id: "p", model_id: "m", state: "ready", error_message: null },
      { kind: "tts", provider_id: null, model_id: null, state: "unloaded", error_message: null },
      {
        text: "hello",
        language: "en",
        duration_ms: 5,
        provider_id: "mock-stt",
        model_id: "mock-stt-base",
      },
      { session_id: "sess-1", status: "paused", sentence_index: 0 },
      { audio_base64: "AA==", sample_rate: 24000, channels: 1, duration_sec: 1 },
    ];
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => {
      const response = responses.shift();
      return new Response(JSON.stringify(response), { status: 200 });
    });
    const client = new InferenceWorkerClient("http://127.0.0.1:8765", "token", {
      fetchFn: fetchMock,
    });

    await expect(client.listProviders()).resolves.toEqual({ stt: [], tts: [] });
    await expect(
      client.loadModel({ kind: "tts", provider_id: "p", model_id: "m" }),
    ).resolves.toMatchObject({ state: "ready" });
    await expect(
      client.unloadModel({ kind: "tts", provider_id: "p", model_id: "m" }),
    ).resolves.toMatchObject({ state: "unloaded" });
    await expect(client.transcribe(new Blob(["audio"]))).resolves.toMatchObject({ text: "hello" });
    await expect(
      client.controlSpeech({ action: "pause", session_id: "sess-1" }),
    ).resolves.toMatchObject({ status: "paused" });
    await expect(client.previewVoiceDesign({ text: "Hello" })).resolves.toMatchObject({
      sample_rate: 24000,
    });
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "http://127.0.0.1:8765/v1/providers",
      "http://127.0.0.1:8765/v1/models/load",
      "http://127.0.0.1:8765/v1/models/unload",
      "http://127.0.0.1:8765/v1/stt/transcribe",
      "http://127.0.0.1:8765/v1/tts/control",
      "http://127.0.0.1:8765/v1/tts/voice-design/preview",
    ]);
    client.close();
  });

  it("ignores malformed stream frames and handles empty/invalid binary audio pairs", () => {
    const client = new InferenceWorkerClient("http://127.0.0.1:8765", "stream-secret");
    const events: TTSStreamEvent[] = [];
    const frames: TTSAudioStreamFrame[] = [];
    const unsubscribeMetadata = client.subscribeToTtsStream((event) => events.push(event));
    const metadataSocket = sockets.at(-1);
    if (!metadataSocket) {
      throw new Error("Expected metadata socket");
    }
    metadataSocket.emit("message", "not-json", false);
    metadataSocket.emit("message", Buffer.from("{}"), true);
    expect(events).toEqual([]);
    const started = {
      type: "started",
      session_id: "sess-s",
      total_sentences: 1,
      timestamp_ms: 1,
    } as const;
    metadataSocket.emit("message", Buffer.from(JSON.stringify(started)), false);
    expect(events).toEqual([started]);

    const unsubscribeAudio = client.subscribeToTtsAudioStream((frame) => frames.push(frame));
    const audioSocket = sockets.at(-1);
    if (!audioSocket) {
      throw new Error("Expected audio socket");
    }
    audioSocket.emit("message", Buffer.alloc(4), true);
    audioSocket.emit("message", "not-json", false);
    expect(frames).toEqual([]);

    const sentence = {
      type: "sentence",
      session_id: "sess-s",
      sentence_index: 0,
      total_sentences: 1,
      text: "Hi.",
      sample_rate: 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: 4,
      timestamp_ms: 2,
    } as const;
    audioSocket.emit("message", Buffer.from(JSON.stringify(sentence)), false);
    audioSocket.emit("message", new Uint8Array([1, 2, 3, 4]), true);
    expect(frames).toHaveLength(1);
    expect(Array.from(frames[0]?.pcmBytes ?? [])).toEqual([1, 2, 3, 4]);

    audioSocket.emit("message", Buffer.from(JSON.stringify(sentence)), false);
    audioSocket.emit("message", [Buffer.from([5, 6]), Buffer.from([7, 8])], true);
    expect(frames).toHaveLength(2);
    expect(Array.from(frames[1]?.pcmBytes ?? [])).toEqual([5, 6, 7, 8]);

    audioSocket.emit("message", Buffer.from(JSON.stringify(sentence)), false);
    const completed = {
      type: "completed",
      session_id: "sess-s",
      total_sentences: 1,
      timestamp_ms: 3,
    } as const;
    audioSocket.emit("message", Buffer.from(JSON.stringify(completed)), false);
    expect(frames.at(-1)).toEqual({ event: completed });

    unsubscribeAudio();
    unsubscribeMetadata();
    client.close();
  });

  it("handles malformed SSE frames, SSE error responses, and reconnects until unsubscribed", async () => {
    vi.useFakeTimers();
    try {
      const encoder = new TextEncoder();
      const validEvent = {
        type: "model_state",
        kind: "tts",
        provider_id: "p",
        model_id: "m",
        state: "ready",
        error_message: null,
      };
      const ssePayload = [
        ": comment\n\n",
        "data: \n\n",
        "data: not-json\n\n",
        `data: ${JSON.stringify(validEvent)}\n\n`,
      ].join("");
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(encoder.encode(ssePayload));
                controller.close();
              },
            }),
            { status: 200, headers: { "Content-Type": "text/event-stream" } },
          ),
        )
        .mockResolvedValueOnce(new Response("upstream down", { status: 500 }))
        .mockImplementation(
          async () =>
            new Response(
              new ReadableStream({
                start(controller) {
                  controller.close();
                },
              }),
              { status: 200 },
            ),
        );
      const client = new InferenceWorkerClient("http://127.0.0.1:8765", "sse-edge", {
        fetchFn: fetchMock,
        reconnectBaseDelayMs: 1,
        reconnectMaxDelayMs: 5,
      });
      const seen: ModelEvent[] = [];
      const unsubscribe = client.subscribeToModelEvents((event) => seen.push(event));

      await vi.advanceTimersByTimeAsync(0);
      expect(seen).toHaveLength(1);
      expect(seen[0]?.type).toBe("model_state");
      await vi.advanceTimersByTimeAsync(5);
      expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(3);
      unsubscribe();
      client.close();
      const callsAfterClose = fetchMock.mock.calls.length;
      await vi.advanceTimersByTimeAsync(25);
      expect(fetchMock.mock.calls.length).toBe(callsAfterClose);
    } finally {
      vi.useRealTimers();
    }
  });
});
