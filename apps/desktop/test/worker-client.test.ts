import type { TTSStreamEvent } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { InferenceWorkerClient } from "../src/main/core/worker-client.js";

const { sockets } = vi.hoisted(() => ({
  sockets: [] as Array<{
    url: string;
    options: { headers: Record<string, string> };
    sent: string[];
    emit: (event: string, ...args: unknown[]) => void;
  }>,
}));

vi.mock("ws", () => {
  class FakeSocket {
    public readonly sent: string[] = [];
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
      this.emit("close");
    }
  }

  return { default: FakeSocket };
});

describe("InferenceWorkerClient TTS stream", () => {
  it("subscribes without audio and acknowledges each sentence", () => {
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

    socket?.emit("message", Buffer.from(JSON.stringify(sentence)));
    expect(socket?.sent.map((payload) => JSON.parse(payload))).toEqual([
      { type: "ack", session_id: "sess-1", sentence_index: 1 },
    ]);
    expect(seen).toEqual([sentence]);

    socket?.emit("message", Buffer.from([1, 2, 3]));
    expect(seen).toHaveLength(1);

    unsubscribe();
    client.close();
  });
});
