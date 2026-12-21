import type { TTSAudioStreamFrame, TTSControlRequest, TTSStreamAck } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import {
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type MediaSessionLike,
  WebAudioPlaybackHost,
  decodeF32leMono,
  timeStretchMonoPcm,
} from "../src/renderer/src/lib/web-audio-host.js";

function encodeF32le(samples: number[]): Uint8Array {
  const buf = new ArrayBuffer(samples.length * 4);
  const view = new DataView(buf);
  for (let i = 0; i < samples.length; i += 1) {
    view.setFloat32(i * 4, samples[i] ?? 0, true);
  }
  return new Uint8Array(buf);
}

class FakeAudioBuffer implements AudioBufferLike {
  public readonly channels: Float32Array[];
  public readonly duration: number;

  constructor(
    numberOfChannels: number,
    public readonly length: number,
    public readonly sampleRate: number,
  ) {
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
    this.duration = length / sampleRate;
  }

  copyToChannel(source: Float32Array, channelNumber: number): void {
    this.channels[channelNumber]?.set(source.subarray(0, this.length));
  }
}

class FakeSourceNode implements AudioBufferSourceNodeLike {
  public buffer: AudioBufferLike | null = null;
  public playbackRate = { value: 1 };
  public onended: (() => void) | null = null;
  public startedAt: { when: number; offset: number } | null = null;
  public stopped = false;
  public disconnected = false;

  connect(): void {}

  disconnect(): void {
    this.disconnected = true;
  }

  start(when = 0, offset = 0): void {
    this.startedAt = { when, offset };
  }

  stop(): void {
    this.stopped = true;
  }

  finish(): void {
    this.onended?.();
  }
}

class FakeAudioContext implements AudioContextLike {
  public currentTime = 0;
  public state: "running" | "suspended" | "closed" | "interrupted" = "running";
  public onstatechange: (() => void) | null = null;
  public destination = {};
  public readonly gainNode = {
    gain: { value: 1 },
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  public readonly sources: FakeSourceNode[] = [];
  public readonly createdBuffers: FakeAudioBuffer[] = [];
  public resumeCalls = 0;
  public closeCalls = 0;

  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike {
    const buf = new FakeAudioBuffer(numberOfChannels, length, sampleRate);
    this.createdBuffers.push(buf);
    return buf;
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const src = new FakeSourceNode();
    this.sources.push(src);
    return src;
  }

  createGain() {
    return this.gainNode;
  }

  async resume(): Promise<void> {
    this.resumeCalls += 1;
    this.state = "running";
  }

  async close(): Promise<void> {
    this.closeCalls += 1;
    this.state = "closed";
  }

  triggerExternalInterruption(): void {
    this.state = "interrupted";
    this.onstatechange?.();
  }
}

class FakeMediaSession implements MediaSessionLike {
  public metadata: MediaMetadata | null = null;
  public playbackState: MediaSessionPlaybackState = "none";
  public readonly handlers = new Map<MediaSessionAction, MediaSessionActionHandler | null>();

  setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null): void {
    this.handlers.set(action, handler);
  }

  trigger(action: MediaSessionAction): void {
    const handler = this.handlers.get(action);
    if (handler) {
      handler({ action });
    }
  }
}

function makeSentenceFrame(overrides: {
  sessionId?: string;
  index: number;
  total: number;
  text: string;
  sampleRate?: number;
  samples: number[];
  chunkIndex?: number;
  isFinalChunk?: boolean;
}): TTSAudioStreamFrame {
  const pcmBytes = encodeF32le(overrides.samples);
  return {
    event: {
      type: "sentence",
      session_id: overrides.sessionId ?? "sess-1",
      sentence_index: overrides.index,
      total_sentences: overrides.total,
      text: overrides.text,
      sample_rate: overrides.sampleRate ?? 24000,
      channels: 1,
      sample_format: "f32le",
      byte_length: pcmBytes.byteLength,
      timestamp_ms: 1000 + overrides.index,
      ...(overrides.chunkIndex !== undefined ? { chunk_index: overrides.chunkIndex } : {}),
      ...(overrides.isFinalChunk !== undefined ? { is_final_chunk: overrides.isFinalChunk } : {}),
    },
    pcmBytes,
  };
}

describe("WebAudioPlaybackHost", () => {
  it("queues sentence audio chunks continuously and acks only after the final chunk finishes", () => {
    const ctx = new FakeAudioContext();
    const acks: TTSStreamAck[] = [];
    const progress: Array<{ sentenceIndex: number; text: string }> = [];
    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession: null,
      onAck: (ack) => {
        acks.push(ack);
      },
      onControl: () => {},
      onSentenceStart: (update) => {
        progress.push({ sentenceIndex: update.sentence_index, text: update.text });
      },
    });

    host.handleFrame({
      event: { type: "started", session_id: "sess-chunks", total_sentences: 1, timestamp_ms: 100 },
    });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-chunks",
        index: 0,
        total: 1,
        text: "One long sentence.",
        samples: [0.1, 0.2],
        chunkIndex: 0,
        isFinalChunk: false,
      }),
    );
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-chunks",
        index: 0,
        total: 1,
        text: "One long sentence.",
        samples: [0.3, 0.4],
        chunkIndex: 1,
        isFinalChunk: true,
      }),
    );

    expect(ctx.sources).toHaveLength(1);
    expect(Array.from(ctx.createdBuffers[0]?.channels[0] ?? [])[0]).toBeCloseTo(0.1);
    expect(Array.from(ctx.createdBuffers[0]?.channels[0] ?? [])[1]).toBeCloseTo(0.2);
    ctx.sources[0]?.finish();
    expect(acks).toEqual([]);
    expect(ctx.sources).toHaveLength(2);
    expect(Array.from(ctx.createdBuffers[1]?.channels[0] ?? [])[0]).toBeCloseTo(0.3);
    expect(Array.from(ctx.createdBuffers[1]?.channels[0] ?? [])[1]).toBeCloseTo(0.4);

    ctx.sources[1]?.finish();
    expect(acks).toEqual([{ type: "ack", session_id: "sess-chunks", sentence_index: 0 }]);
    expect(host.getPlaybackState()).toBe("idle");
    expect(progress).toEqual([{ sentenceIndex: 0, text: "One long sentence." }]);

    host.dispose();
  });

  it("drops stale sentence chunks arriving after a seek and only plays and acks the target", () => {
    const ctx = new FakeAudioContext();
    const mediaSession = new FakeMediaSession();
    const controls: TTSControlRequest[] = [];
    const acks: TTSStreamAck[] = [];
    const started: number[] = [];
    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession,
      createMediaMetadata: (init) => init as unknown as MediaMetadata,
      onAck: (ack) => acks.push(ack),
      onControl: (req) => controls.push(req),
      onSentenceStart: (progress) => started.push(progress.sentence_index),
    });

    host.handleFrame({
      event: { type: "started", session_id: "sess-seek", total_sentences: 2, timestamp_ms: 10 },
    });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-seek",
        index: 0,
        total: 2,
        text: "Old sentence.",
        samples: [0.1, 0.2],
        chunkIndex: 0,
        isFinalChunk: false,
      }),
    );
    expect(ctx.sources).toHaveLength(1);
    expect(started).toEqual([0]);

    mediaSession.trigger("nexttrack");
    expect(controls.at(-1)).toEqual({
      action: "seek_sentence",
      session_id: "sess-seek",
      sentence_index: 1,
    });
    expect(ctx.sources[0]?.stopped).toBe(true);

    // Stale continuation and stale chunk 0 of the flushed sentence are ignored.
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-seek",
        index: 0,
        total: 2,
        text: "Old sentence.",
        samples: [0.9, 0.9],
        chunkIndex: 1,
        isFinalChunk: true,
      }),
    );
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-seek",
        index: 0,
        total: 2,
        text: "Old sentence.",
        samples: [0.8, 0.8],
        chunkIndex: 0,
        isFinalChunk: true,
      }),
    );
    expect(ctx.sources).toHaveLength(1);
    expect(acks).toEqual([]);
    expect(started).toEqual([0]);

    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-seek",
        index: 1,
        total: 2,
        text: "Target sentence.",
        samples: [0.3, 0.4],
        chunkIndex: 0,
        isFinalChunk: true,
      }),
    );
    expect(ctx.sources).toHaveLength(2);
    expect(started).toEqual([0, 1]);
    ctx.sources[1]?.finish();
    expect(acks).toEqual([{ type: "ack", session_id: "sess-seek", sentence_index: 1 }]);

    host.dispose();
  });

  it("decodes mono f32le PCM at native sample rate, plays seamlessly, and sends acks as sentences finish", () => {
    const ctx = new FakeAudioContext();
    const mediaSession = new FakeMediaSession();
    const acks: TTSStreamAck[] = [];
    const controls: TTSControlRequest[] = [];

    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession,
      createMediaMetadata: (init) => init as unknown as MediaMetadata,
      onAck: (ack) => {
        acks.push(ack);
      },
      onControl: (req) => {
        controls.push(req);
      },
    });

    host.handleFrame({
      event: { type: "started", session_id: "sess-1", total_sentences: 2, timestamp_ms: 100 },
    });
    host.handleFrame(
      makeSentenceFrame({
        index: 0,
        total: 2,
        text: "First sentence.",
        sampleRate: 22050,
        samples: [0.25, -0.5, 0.75, 0.0],
      }),
    );
    host.handleFrame(
      makeSentenceFrame({
        index: 1,
        total: 2,
        text: "Second sentence.",
        sampleRate: 24000,
        samples: [0.1, 0.2, 0.3, 0.4],
      }),
    );

    expect(host.getPlaybackState()).toBe("playing");
    expect(mediaSession.playbackState).toBe("playing");
    expect(ctx.createdBuffers[0]?.sampleRate).toBe(22050);
    expect(Array.from(ctx.createdBuffers[0]?.channels[0] ?? [])).toEqual([0.25, -0.5, 0.75, 0]);
    expect(ctx.sources).toHaveLength(1);
    expect(acks).toEqual([]);

    // Finish first sentence -> acks index 0 and starts index 1 at 24000 Hz
    ctx.sources[0]?.finish();
    expect(acks).toEqual([{ type: "ack", session_id: "sess-1", sentence_index: 0 }]);
    expect(ctx.sources).toHaveLength(2);
    expect(ctx.createdBuffers[1]?.sampleRate).toBe(24000);

    // Finish second sentence -> acks index 1 and returns to idle
    ctx.sources[1]?.finish();
    expect(acks).toEqual([
      { type: "ack", session_id: "sess-1", sentence_index: 0 },
      { type: "ack", session_id: "sess-1", sentence_index: 1 },
    ]);
    expect(host.getPlaybackState()).toBe("idle");
    expect(mediaSession.playbackState).toBe("none");

    host.dispose();
  });

  it("pauses and resumes from exact offset within a sentence, and restarts from 0 after external interruption", () => {
    const ctx = new FakeAudioContext();
    const acks: TTSStreamAck[] = [];
    const controls: TTSControlRequest[] = [];
    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession: null,
      onAck: (ack) => acks.push(ack),
      onControl: (req) => controls.push(req),
    });

    // 1.0 second of audio at 1000 Hz
    const oneSecondSamples = Array.from({ length: 1000 }, (_, i) => Math.sin(i * 0.1));
    host.handleFrame({
      event: { type: "started", session_id: "sess-p", total_sentences: 1, timestamp_ms: 10 },
    });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-p",
        index: 0,
        total: 1,
        text: "Pausable sentence.",
        sampleRate: 1000,
        samples: oneSecondSamples,
      }),
    );

    expect(ctx.sources[0]?.startedAt).toEqual({ when: 0, offset: 0 });

    // Advance 0.35s then pause
    ctx.currentTime = 0.35;
    host.handleFrame({
      event: { type: "paused", session_id: "sess-p", sentence_index: 0, timestamp_ms: 20 },
    });
    expect(host.getPlaybackState()).toBe("paused");
    expect(ctx.sources[0]?.stopped).toBe(true);
    expect(acks).toEqual([]);

    // Resume -> starts from exact 0.35s offset
    ctx.currentTime = 1.0;
    host.handleFrame({
      event: { type: "resumed", session_id: "sess-p", sentence_index: 0, timestamp_ms: 30 },
    });
    expect(host.getPlaybackState()).toBe("playing");
    expect(ctx.sources[1]?.startedAt?.offset).toBeCloseTo(0.35, 3);

    // Simulate external interruption (e.g. Bluetooth / OS audio interrupt) -> notifies worker & resets offset to 0
    ctx.currentTime = 1.2;
    ctx.triggerExternalInterruption();
    expect(host.getPlaybackState()).toBe("paused");
    expect(controls).toEqual([{ action: "pause", session_id: "sess-p" }]);

    host.handleFrame({
      event: { type: "resumed", session_id: "sess-p", sentence_index: 0, timestamp_ms: 40 },
    });
    expect(ctx.sources[2]?.startedAt?.offset).toBe(0);
    expect(ctx.resumeCalls).toBe(1);

    host.dispose();
  });

  it("applies pitch-preserving client-side speed when native_speed is false or speed changes mid-sentence", () => {
    const ctx = new FakeAudioContext();
    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession: null,
      onAck: () => {},
      onControl: () => {},
    });

    // nativeSpeed = false, speed = 2.0 -> stretched buffer is ~half duration with playbackRate = 1
    host.setPlaybackConfig({ speed: 2.0, volume: 0.8, nativeSpeed: false });
    const samples = Array.from({ length: 4800 }, (_, i) =>
      Math.sin((2 * Math.PI * 220 * i) / 24000),
    );
    host.handleFrame({
      event: { type: "started", session_id: "sess-s", total_sentences: 1, timestamp_ms: 10 },
    });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-s",
        index: 0,
        total: 1,
        text: "Speed test.",
        sampleRate: 24000,
        samples,
      }),
    );

    expect(ctx.gainNode.gain.value).toBe(0.8);
    expect(ctx.sources[0]?.playbackRate.value).toBe(1);
    expect(ctx.createdBuffers[0]?.length).toBeCloseTo(2400, -1);

    // Mid-sentence speed update from 2.0x to 1.0x after 0.05s of stretched playback (= 0.10s source)
    ctx.currentTime = 0.05;
    host.setPlaybackConfig({ speed: 1.0, volume: 1.0, nativeSpeed: false });
    expect(ctx.sources[0]?.stopped).toBe(true);
    expect(ctx.sources).toHaveLength(2);
    expect(ctx.createdBuffers[1]?.length).toBe(4800);
    expect(ctx.sources[1]?.startedAt?.offset).toBeCloseTo(0.1, 2);

    host.dispose();
  });

  it("applies a mid-sentence native-speed change through existing time-stretch while preserving offset and not restarting the session", () => {
    const ctx = new FakeAudioContext();
    const controls: TTSControlRequest[] = [];
    const acks: TTSStreamAck[] = [];
    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession: null,
      onAck: (ack) => acks.push(ack),
      onControl: (req) => controls.push(req),
    });

    host.setPlaybackConfig({ speed: 1.0, volume: 1.0, nativeSpeed: true });
    const samples = Array.from({ length: 4800 }, (_, i) =>
      Math.sin((2 * Math.PI * 220 * i) / 24000),
    );
    host.handleFrame({
      event: {
        type: "started",
        session_id: "sess-native-mid",
        total_sentences: 1,
        timestamp_ms: 10,
      },
    });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-native-mid",
        index: 0,
        total: 1,
        text: "Native speed change.",
        sampleRate: 24000,
        samples,
      }),
    );
    expect(ctx.createdBuffers[0]?.length).toBe(4800);

    // Play 0.1s at 1.0x, then change effective speed to 2.0x mid-sentence.
    ctx.currentTime = 0.1;
    host.setPlaybackConfig({ speed: 2.0, volume: 1.0, nativeSpeed: true });

    expect(ctx.sources[0]?.stopped).toBe(true);
    expect(ctx.sources).toHaveLength(2);
    expect(ctx.createdBuffers[1]?.length).toBeCloseTo(2400, -1);
    expect(ctx.sources[1]?.startedAt?.offset).toBeCloseTo(0.05, 3);
    expect(controls).toEqual([]);
    expect(acks).toEqual([]);
    expect(host.getPlaybackState()).toBe("playing");

    // Once the re-rendered sentence finishes, it acks the same session without resynthesis.
    ctx.sources[1]?.finish();
    expect(acks).toEqual([{ type: "ack", session_id: "sess-native-mid", sentence_index: 0 }]);
    expect(controls).toEqual([]);
    host.dispose();
  });

  it("uses ratio-to-synthesized-speed for native engines and absolute speed for client-stretched engines", () => {
    const clientCtx = new FakeAudioContext();
    const clientHost = new WebAudioPlaybackHost({
      createAudioContext: () => clientCtx,
      mediaSession: null,
      onAck: () => {},
      onControl: () => {},
    });
    const samples = Array.from({ length: 4800 }, (_, i) =>
      Math.sin((2 * Math.PI * 220 * i) / 24000),
    );
    clientHost.setPlaybackConfig({ speed: 2.0, volume: 1.0, nativeSpeed: false });
    clientHost.handleFrame({
      event: { type: "started", session_id: "sess-client", total_sentences: 1, timestamp_ms: 10 },
    });
    clientHost.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-client",
        index: 0,
        total: 1,
        text: "Client stretched.",
        sampleRate: 24000,
        samples,
      }),
    );
    expect(clientCtx.createdBuffers[0]?.length).toBeCloseTo(2400, -1);
    clientHost.dispose();

    const nativeCtx = new FakeAudioContext();
    const nativeHost = new WebAudioPlaybackHost({
      createAudioContext: () => nativeCtx,
      mediaSession: null,
      onAck: () => {},
      onControl: () => {},
    });
    // Synthesis started at 2.0x; effective speed at 2.0x is ratio 1.0 (no further stretch).
    nativeHost.setPlaybackConfig({ speed: 2.0, volume: 1.0, nativeSpeed: true });
    nativeHost.handleFrame({
      event: {
        type: "started",
        session_id: "sess-native-ratio",
        total_sentences: 1,
        timestamp_ms: 10,
      },
    });
    nativeHost.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-native-ratio",
        index: 0,
        total: 1,
        text: "Native ratio.",
        sampleRate: 24000,
        samples,
      }),
    );
    expect(nativeCtx.createdBuffers[0]?.length).toBe(4800);
    nativeCtx.currentTime = 0.1;
    // Mid-session change to 1.0x means effective speed 1.0 / 2.0 synthesized = 0.5 (double duration).
    nativeHost.setPlaybackConfig({ speed: 1.0, volume: 1.0, nativeSpeed: true });
    expect(nativeCtx.sources[0]?.stopped).toBe(true);
    expect(nativeCtx.createdBuffers[1]?.length).toBeCloseTo(9600, -1);
    expect(nativeCtx.sources[1]?.startedAt?.offset).toBeCloseTo(0.2, 2);
    nativeHost.dispose();
  });

  it("seeds authoritative session speed and native capability from started-frame metadata even when host config is stale", () => {
    const ctx = new FakeAudioContext();
    const controls: TTSControlRequest[] = [];
    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession: null,
      onAck: () => {},
      onControl: (req) => controls.push(req),
    });
    const samples = Array.from({ length: 4800 }, (_, i) =>
      Math.sin((2 * Math.PI * 220 * i) / 24000),
    );

    // Stale global config: 1x, native-speed engine, ownerless.
    host.setPlaybackConfig({ speed: 1.0, volume: 1.0, nativeSpeed: true, ownerBookId: null });
    host.handleFrame({
      event: {
        type: "started",
        session_id: "sess-stale-config",
        total_sentences: 1,
        timestamp_ms: 10,
      },
      playbackConfig: {
        speed: 2.0,
        volume: 0.7,
        nativeSpeed: false,
        ownerBookId: "book-client-stretched",
      },
    });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-stale-config",
        index: 0,
        total: 1,
        text: "Client stretched session metadata.",
        sampleRate: 24000,
        samples,
      }),
    );

    expect(ctx.gainNode.gain.value).toBe(0.7);
    // Authoritative nativeSpeed=false + speed=2.0 => client stretch to half length.
    expect(ctx.createdBuffers[0]?.length).toBeCloseTo(2400, -1);

    // A live same-owner broadcast remains live for desired speed but keeps actual session capability.
    ctx.currentTime = 0.05;
    host.setPlaybackConfig({
      speed: 1.0,
      volume: 0.7,
      nativeSpeed: true,
      ownerBookId: "book-client-stretched",
    });
    expect(ctx.sources[0]?.stopped).toBe(true);
    expect(ctx.createdBuffers[1]?.length).toBe(4800);
    expect(controls).toEqual([]);
    host.dispose();

    // Native-speed session with stale client-stretched global config adopts native ratio 2.0/2.0 = 1.0.
    const nativeCtx = new FakeAudioContext();
    const nativeHost = new WebAudioPlaybackHost({
      createAudioContext: () => nativeCtx,
      mediaSession: null,
      onAck: () => {},
      onControl: () => {},
    });
    nativeHost.setPlaybackConfig({
      speed: 1.0,
      volume: 1.0,
      nativeSpeed: false,
      ownerBookId: null,
    });
    nativeHost.handleFrame({
      event: {
        type: "started",
        session_id: "sess-stale-native",
        total_sentences: 1,
        timestamp_ms: 10,
      },
      playbackConfig: {
        speed: 2.0,
        volume: 1.0,
        nativeSpeed: true,
        ownerBookId: "book-native",
      },
    });
    nativeHost.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-stale-native",
        index: 0,
        total: 1,
        text: "Native session metadata.",
        sampleRate: 24000,
        samples,
      }),
    );
    expect(nativeCtx.createdBuffers[0]?.length).toBe(4800);
    nativeHost.dispose();
  });

  it("registers navigator.mediaSession handlers and dispatches play, pause, stop, nexttrack, previoustrack", () => {
    const ctx = new FakeAudioContext();
    const mediaSession = new FakeMediaSession();
    const controls: TTSControlRequest[] = [];

    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession,
      createMediaMetadata: (init) => init as unknown as MediaMetadata,
      onAck: () => {},
      onControl: (req) => {
        controls.push(req);
      },
    });

    host.handleFrame({
      event: { type: "started", session_id: "sess-m", total_sentences: 4, timestamp_ms: 10 },
    });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-m",
        index: 2,
        total: 4,
        text: "Third sentence.",
        samples: [0.1, 0.2, 0.3, 0.4],
      }),
    );

    mediaSession.trigger("pause");
    mediaSession.trigger("play");
    mediaSession.trigger("nexttrack");
    mediaSession.trigger("previoustrack");
    mediaSession.trigger("stop");

    expect(controls).toEqual([
      { action: "pause", session_id: "sess-m" },
      { action: "resume", session_id: "sess-m" },
      { action: "seek_sentence", session_id: "sess-m", sentence_index: 3 },
      { action: "seek_sentence", session_id: "sess-m", sentence_index: 1 },
      { action: "cancel", session_id: "sess-m" },
    ]);

    host.dispose();
    expect(mediaSession.handlers.get("play")).toBeNull();
    expect(mediaSession.handlers.get("pause")).toBeNull();
    expect(mediaSession.handlers.get("stop")).toBeNull();
    expect(mediaSession.handlers.get("nexttrack")).toBeNull();
    expect(mediaSession.handlers.get("previoustrack")).toBeNull();
  });

  it("toggles the default navigator.mediaSession fallback when native Now Playing availability changes", () => {
    const ctx = new FakeAudioContext();
    const mediaSession = new FakeMediaSession();
    vi.stubGlobal("navigator", { mediaSession });
    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSessionFallbackEnabled: false,
      createMediaMetadata: (init) => init as unknown as MediaMetadata,
      onAck: () => {},
      onControl: () => {},
    });
    try {
      expect(mediaSession.handlers.size).toBe(0);

      host.setMediaSessionFallbackEnabled(true);
      expect(mediaSession.handlers.get("play")).toEqual(expect.any(Function));
      expect(mediaSession.handlers.get("stop")).toEqual(expect.any(Function));
      expect(mediaSession.playbackState).toBe("none");

      host.setMediaSessionFallbackEnabled(false);
      expect(mediaSession.handlers.get("play")).toBeNull();
      expect(mediaSession.handlers.get("pause")).toBeNull();
      expect(mediaSession.handlers.get("stop")).toBeNull();
      expect(mediaSession.handlers.get("nexttrack")).toBeNull();
      expect(mediaSession.handlers.get("previoustrack")).toBeNull();
      expect(mediaSession.playbackState).toBe("none");
      expect(mediaSession.metadata).toBeNull();
    } finally {
      host.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("preserves explicit media sessions and restores playback state and metadata when the fallback is re-enabled", () => {
    const explicitMediaSession = new FakeMediaSession();
    const explicitHost = new WebAudioPlaybackHost({
      createAudioContext: () => new FakeAudioContext(),
      mediaSession: explicitMediaSession,
      createMediaMetadata: (init) => init as unknown as MediaMetadata,
      onAck: () => {},
      onControl: () => {},
    });
    explicitHost.setMediaSessionFallbackEnabled(false);
    explicitHost.setMediaSessionFallbackEnabled(true);
    expect(explicitMediaSession.handlers.size).toBeGreaterThan(0);
    explicitHost.dispose();

    const ctx = new FakeAudioContext();
    const mediaSession = new FakeMediaSession();
    vi.stubGlobal("navigator", { mediaSession });
    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSessionFallbackEnabled: false,
      createMediaMetadata: (init) => init as unknown as MediaMetadata,
      onAck: () => {},
      onControl: () => {},
    });
    try {
      host.setMediaSessionFallbackEnabled(false);
      expect(mediaSession.handlers.size).toBe(0);

      host.handleFrame({
        event: {
          type: "started",
          session_id: "sess-fallback",
          total_sentences: 1,
          timestamp_ms: 10,
        },
      });
      host.handleFrame(
        makeSentenceFrame({
          sessionId: "sess-fallback",
          index: 0,
          total: 1,
          text: "Fallback sentence.",
          samples: [0.1, 0.2, 0.3, 0.4],
        }),
      );

      host.setMediaSessionFallbackEnabled(true);
      expect(mediaSession.playbackState).toBe("playing");
      expect(mediaSession.metadata?.title).toBe("Fallback sentence.");
      expect(mediaSession.handlers.get("play")).toEqual(expect.any(Function));

      host.handleFrame({
        event: {
          type: "paused",
          session_id: "sess-fallback",
          sentence_index: 0,
          timestamp_ms: 20,
        },
      });
      host.setMediaSessionFallbackEnabled(false);
      host.setMediaSessionFallbackEnabled(true);
      expect(mediaSession.playbackState).toBe("paused");
    } finally {
      host.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("routes mediaSession stop through the owner-aware onStop callback with the active session", () => {
    const ctx = new FakeAudioContext();
    const mediaSession = new FakeMediaSession();
    const controls: TTSControlRequest[] = [];
    const stops: Array<string | undefined> = [];

    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession,
      createMediaMetadata: (init) => init as unknown as MediaMetadata,
      onAck: () => {},
      onControl: (req) => controls.push(req),
      onStop: (expectedSessionId) => stops.push(expectedSessionId),
    });

    host.handleFrame({
      event: { type: "started", session_id: "sess-media", total_sentences: 1, timestamp_ms: 10 },
    });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-media",
        index: 0,
        total: 1,
        text: "Stop me.",
        samples: [0.1, 0.2],
      }),
    );

    mediaSession.trigger("stop");

    expect(stops).toEqual(["sess-media"]);
    expect(controls).toEqual([]);
    host.dispose();
  });

  it("reports zero-length PCM frames via onSentenceStart before acking so slot indices never gap, and cancels cleanly", () => {
    const ctx = new FakeAudioContext();
    const acks: TTSStreamAck[] = [];
    const started: Array<{
      session_id: string;
      sentence_index: number;
      text: string;
      total_sentences: number;
    }> = [];
    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession: null,
      onAck: (ack) => acks.push(ack),
      onControl: () => {},
      onSentenceStart: (progress) => started.push(progress),
    });

    host.handleFrame({
      event: { type: "started", session_id: "sess-z", total_sentences: 2, timestamp_ms: 10 },
    });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-z",
        index: 0,
        total: 2,
        text: "",
        samples: [],
      }),
    );
    expect(acks).toEqual([{ type: "ack", session_id: "sess-z", sentence_index: 0 }]);
    expect(started).toEqual([
      {
        session_id: "sess-z",
        sentence_index: 0,
        text: "",
        total_sentences: 2,
      },
    ]);

    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-z",
        index: 1,
        total: 2,
        text: "Cancel me.",
        samples: [0.2, 0.3, 0.4, 0.5],
      }),
    );
    expect(host.getPlaybackState()).toBe("playing");
    expect(started.at(-1)?.sentence_index).toBe(1);

    host.handleFrame({
      event: { type: "cancelled", session_id: "sess-z", sentence_index: 1, timestamp_ms: 20 },
    });
    expect(host.getPlaybackState()).toBe("idle");
    expect(ctx.sources[0]?.stopped).toBe(true);

    host.dispose();
  });

  it("decodes f32le bytes and time-stretches mono PCM while preserving length ratio", () => {
    const bytes = encodeF32le([0.5, -0.25, 1.0]);
    const decoded = decodeF32leMono(bytes);
    expect(Array.from(decoded)).toEqual([0.5, -0.25, 1.0]);

    const tone = new Float32Array(12000);
    for (let i = 0; i < tone.length; i += 1) {
      tone[i] = Math.sin((2 * Math.PI * 200 * i) / 24000);
    }
    const faster = timeStretchMonoPcm(tone, 24000, 1.5);
    expect(faster.length).toBe(8000);
    const slower = timeStretchMonoPcm(tone, 24000, 0.5);
    expect(slower.length).toBe(24000);
  });

  it("keeps stretching subsequent sentences after a mid-session speed change on native_speed engines", () => {
    const ctx = new FakeAudioContext();
    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession: null,
      onAck: () => {},
      onControl: () => {},
    });

    // Session starts at 1.0x on a native_speed=true engine
    host.setPlaybackConfig({ speed: 1.0, volume: 1.0, nativeSpeed: true });
    const samples = Array.from({ length: 4800 }, (_, i) =>
      Math.sin((2 * Math.PI * 220 * i) / 24000),
    );
    host.handleFrame({
      event: { type: "started", session_id: "sess-native", total_sentences: 2, timestamp_ms: 10 },
    });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-native",
        index: 0,
        total: 2,
        text: "First sentence.",
        sampleRate: 24000,
        samples,
      }),
    );
    expect(ctx.createdBuffers[0]?.length).toBe(4800);

    // User bumps speed to 2.0x mid-session -> sentence 0 re-stretches AND sentence 1 (synthesized at 1.0x) also stretches to ~2400
    host.setPlaybackConfig({ speed: 2.0, volume: 1.0, nativeSpeed: true });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-native",
        index: 1,
        total: 2,
        text: "Second sentence.",
        sampleRate: 24000,
        samples,
      }),
    );
    ctx.sources[1]?.finish();
    expect(ctx.createdBuffers[2]?.length).toBeCloseTo(2400, -1);

    host.dispose();
  });

  it("flushes active and queued sentences on forward seek or skip_next", () => {
    const ctx = new FakeAudioContext();
    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession: null,
      onAck: () => {},
      onControl: () => {},
    });

    host.handleFrame({
      event: { type: "started", session_id: "sess-seek", total_sentences: 5, timestamp_ms: 10 },
    });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-seek",
        index: 0,
        total: 5,
        text: "Sentence 0.",
        samples: [0.1, 0.2, 0.3, 0.4],
      }),
    );
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-seek",
        index: 1,
        total: 5,
        text: "Sentence 1.",
        samples: [0.5, 0.6, 0.7, 0.8],
      }),
    );
    expect(ctx.sources).toHaveLength(1);

    // Forward seek to sentence 3 interrupts sentence 0 and drops queued sentence 1
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-seek",
        index: 3,
        total: 5,
        text: "Sentence 3.",
        samples: [0.9, 0.8, 0.7, 0.6],
      }),
    );
    expect(ctx.sources[0]?.stopped).toBe(true);
    expect(ctx.sources).toHaveLength(2);
    expect(Array.from(ctx.createdBuffers[1]?.channels[0] ?? [])).toEqual([
      expect.closeTo(0.9, 5),
      expect.closeTo(0.8, 5),
      expect.closeTo(0.7, 5),
      expect.closeTo(0.6, 5),
    ]);

    host.dispose();
  });

  it("emits onSentenceStart only when each sentence actually begins playing audio, not when buffered", () => {
    const ctx = new FakeAudioContext();
    const started: Array<{
      session_id: string;
      sentence_index: number;
      text: string;
      total_sentences: number;
    }> = [];

    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession: null,
      onAck: () => {},
      onControl: () => {},
      onSentenceStart: (progress) => started.push(progress),
    });

    host.handleFrame({
      event: { type: "started", session_id: "sess-sync", total_sentences: 3, timestamp_ms: 10 },
    });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-sync",
        index: 0,
        total: 3,
        text: "First spoken.",
        samples: [0.1, 0.2, 0.3, 0.4],
      }),
    );
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-sync",
        index: 1,
        total: 3,
        text: "Second buffered.",
        samples: [0.5, 0.6, 0.7, 0.8],
      }),
    );

    expect(started).toEqual([
      {
        session_id: "sess-sync",
        sentence_index: 0,
        text: "First spoken.",
        total_sentences: 3,
      },
    ]);

    ctx.sources[0]?.finish();
    expect(started).toEqual([
      {
        session_id: "sess-sync",
        sentence_index: 0,
        text: "First spoken.",
        total_sentences: 3,
      },
      {
        session_id: "sess-sync",
        sentence_index: 1,
        text: "Second buffered.",
        total_sentences: 3,
      },
    ]);

    host.dispose();
  });

  it("handles previoustrack cleanly at sentenceIndex 0 (mid-section start) and flushes buffered audio on backward seek", () => {
    const ctx = new FakeAudioContext();
    const mediaSession = new FakeMediaSession();
    const controls: TTSControlRequest[] = [];
    const started: number[] = [];

    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession,
      createMediaMetadata: (init) => init as unknown as MediaMetadata,
      onAck: () => {},
      onControl: (req) => controls.push(req),
      onSentenceStart: (progress) => started.push(progress.sentence_index),
    });

    host.handleFrame({
      event: { type: "started", session_id: "sess-back", total_sentences: 3, timestamp_ms: 10 },
    });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-back",
        index: 0,
        total: 3,
        text: "Mid-section start.",
        samples: [0.1, 0.2, 0.3, 0.4],
      }),
    );
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-back",
        index: 1,
        total: 3,
        text: "Next buffered.",
        samples: [0.5, 0.6, 0.7, 0.8],
      }),
    );

    // At sentenceIndex 0, previoustrack clamps to sentence_index 0 and restarts cleanly when worker re-emits 0
    mediaSession.trigger("previoustrack");
    expect(controls.at(-1)).toEqual({
      action: "seek_sentence",
      session_id: "sess-back",
      sentence_index: 0,
    });

    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-back",
        index: 0,
        total: 3,
        text: "Mid-section start.",
        samples: [0.2, 0.3, 0.4, 0.5],
      }),
    );
    expect(ctx.sources[0]?.stopped).toBe(true);
    expect(started).toEqual([0, 0]);

    // Advance to sentence 1 (with 2 buffered) -> previoustrack seeks back to 0 and flushes buffered 2
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-back",
        index: 1,
        total: 3,
        text: "Next buffered.",
        samples: [0.5, 0.6, 0.7, 0.8],
      }),
    );
    ctx.sources[1]?.finish();
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-back",
        index: 2,
        total: 3,
        text: "Third buffered.",
        samples: [0.9, 0.8, 0.7, 0.6],
      }),
    );
    expect(started).toEqual([0, 0, 1]);

    mediaSession.trigger("previoustrack");
    expect(controls.at(-1)).toEqual({
      action: "seek_sentence",
      session_id: "sess-back",
      sentence_index: 0,
    });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-back",
        index: 0,
        total: 3,
        text: "Mid-section start.",
        samples: [0.3, 0.4, 0.5, 0.6],
      }),
    );
    expect(started).toEqual([0, 0, 1, 0]);

    host.dispose();
  });

  it("dispatches seek_sentence(currentIdx + 1) on nexttrack, flushes active/queued audio even when next equals lastIndex + 1, and dispatches skip_next on final sentence", () => {
    const ctx = new FakeAudioContext();
    const mediaSession = new FakeMediaSession();
    const controls: TTSControlRequest[] = [];
    const started: number[] = [];

    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession,
      createMediaMetadata: (init) => init as unknown as MediaMetadata,
      onAck: () => {},
      onControl: (req) => controls.push(req),
      onSentenceStart: (progress) => started.push(progress.sentence_index),
    });

    host.handleFrame({
      event: { type: "started", session_id: "sess-next", total_sentences: 1, timestamp_ms: 10 },
    });
    // Sentence 0 arrives with total_sentences=1, then sentence 1 arrives (appended) with total_sentences=3
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-next",
        index: 0,
        total: 1,
        text: "Zero.",
        samples: [0.1, 0.2, 0.3, 0.4],
      }),
    );
    // Case A: no queued sentence 1 yet -> lastIndex === 0; nexttrack seeks to 1 and flushes 0 immediately
    // First test unbuffered nexttrack while total_sentences already grew via started or single-sentence frame:
    // Simulate total_sentences updated on sentence 1 buffered, then seek from 0 -> 1, then unbuffered 1 -> 2.
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-next",
        index: 1,
        total: 3,
        text: "One (buffered).",
        samples: [0.5, 0.6, 0.7, 0.8],
      }),
    );

    mediaSession.trigger("nexttrack");
    expect(controls.at(-1)).toEqual({
      action: "seek_sentence",
      session_id: "sess-next",
      sentence_index: 1,
    });
    expect(ctx.sources[0]?.stopped).toBe(true);

    // Worker sends sought sentence 1 -> starts playing immediately (old buffered 1 was flushed)
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-next",
        index: 1,
        total: 3,
        text: "One (sought).",
        samples: [0.2, 0.3, 0.4, 0.5],
      }),
    );
    expect(started).toEqual([0, 1]);

    // Case B: sentence 2 is NOT buffered yet (lastIndex === 1) -> nexttrack seeks to 2 (== lastIndex + 1)
    // and must flush sentence 1 immediately so sought sentence 2 starts playing right away!
    mediaSession.trigger("nexttrack");
    expect(controls.at(-1)).toEqual({
      action: "seek_sentence",
      session_id: "sess-next",
      sentence_index: 2,
    });
    expect(ctx.sources[1]?.stopped).toBe(true);

    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-next",
        index: 2,
        total: 3,
        text: "Two.",
        samples: [0.6, 0.7, 0.8, 0.9],
      }),
    );
    expect(started).toEqual([0, 1, 2]);
    expect(ctx.sources).toHaveLength(3);

    // Case C: at final sentence (index 2 of 3), nexttrack dispatches skip_next so worker cancels cleanly
    mediaSession.trigger("nexttrack");
    expect(controls.at(-1)).toEqual({
      action: "skip_next",
      session_id: "sess-next",
    });
    expect(ctx.sources[2]?.stopped).toBe(true);

    host.dispose();
  });

  it("handles short-sample time stretching, idle completion, same-owner metadata, and cleanup failures", () => {
    const stretched = timeStretchMonoPcm(new Float32Array([0.25, -0.5, 0.75]), 8000, 2);
    expect(Array.from(stretched)).toEqual([0.25, 0.75]);
    expect(timeStretchMonoPcm(new Float32Array(0), 8000, 2)).toHaveLength(0);

    const ctx = new FakeAudioContext();
    const controls: TTSControlRequest[] = [];
    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession: null,
      onAck: () => {},
      onControl: (request) => controls.push(request),
    });
    host.setPlaybackConfig({ speed: 1.0, volume: 1.0, nativeSpeed: true, ownerBookId: "book-a" });

    host.handleFrame({
      event: {
        type: "completed",
        session_id: "idle-session",
        total_sentences: 1,
        timestamp_ms: 1,
      },
    });
    expect(host.getPlaybackState()).toBe("idle");

    // Same owner keeps the live desired config while updating session capability.
    host.handleFrame({
      event: { type: "started", session_id: "sess-a", total_sentences: 2, timestamp_ms: 2 },
      playbackConfig: {
        speed: 2.0,
        volume: 0.5,
        nativeSpeed: false,
        ownerBookId: "book-a",
      },
    });
    host.handleFrame({
      event: { type: "started", session_id: "sess-a", total_sentences: 2, timestamp_ms: 3 },
      playbackConfig: {
        speed: 2.0,
        volume: 0.5,
        nativeSpeed: false,
        ownerBookId: "book-a",
      },
    });
    expect(ctx.gainNode.gain.value).toBe(1);

    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-a",
        index: 0,
        total: 2,
        text: "Alpha.",
        samples: Array.from({ length: 4800 }, () => 0.1),
      }),
    );
    const active = ctx.sources.at(-1);
    expect(active).toBeDefined();
    if (active) {
      active.stop = () => {
        throw new Error("already stopped");
      };
      active.disconnect = () => {
        throw new Error("disconnect failed");
      };
    }
    host.dispose();
    expect(controls).toEqual([]);

    // Frames after disposal are ignored.
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-a",
        index: 0,
        total: 2,
        text: "Ignored.",
        samples: [0.1],
      }),
    );
  });

  it("updates live gain for session metadata owned by a different book", () => {
    const ctx = new FakeAudioContext();
    const host = new WebAudioPlaybackHost({
      createAudioContext: () => ctx,
      mediaSession: null,
      onAck: () => {},
      onControl: () => {},
    });
    host.setPlaybackConfig({ speed: 1, volume: 1, nativeSpeed: true, ownerBookId: "book-a" });
    host.handleFrame(
      makeSentenceFrame({
        sessionId: "sess-a",
        index: 0,
        total: 1,
        text: "Alpha.",
        samples: [0.1, 0.2],
      }),
    );
    expect(ctx.gainNode.gain.value).toBe(1);

    host.handleFrame({
      event: { type: "started", session_id: "sess-b", total_sentences: 1, timestamp_ms: 2 },
      playbackConfig: {
        speed: 1,
        volume: 0.25,
        nativeSpeed: true,
        ownerBookId: "book-b",
      },
    });
    expect(ctx.gainNode.gain.value).toBe(0.25);
    host.dispose();
  });

  it("unwraps adapted native audio nodes when connecting the default AudioContext", () => {
    class NativeAudioNode {
      connect(_destination: unknown): unknown {
        return _destination;
      }

      disconnect(): void {}
    }
    class NativeGainNode extends NativeAudioNode {
      public gain = { value: 1 };
    }
    class NativeSourceNode extends NativeAudioNode {
      public buffer: unknown = null;
      public playbackRate = { value: 24000 };
      public onended: (() => void) | null = null;
      start(_when?: number, _offset?: number): void {}
      stop(): void {}
    }

    const destination = new NativeAudioNode();
    const gain = new NativeGainNode();
    const source = new NativeSourceNode();
    const sourceConnections: unknown[] = [];
    const gainConnections: unknown[] = [];
    source.connect = (node: unknown) => {
      sourceConnections.push(node);
      return node;
    };
    gain.connect = (node: unknown) => {
      gainConnections.push(node);
      return node;
    };

    class NativeAudioContext {
      public currentTime = 0;
      public state = "running";
      public onstatechange: (() => void) | null = null;
      public destination = destination;
      createBuffer(numberOfChannels: number, length: number, sampleRate: number): FakeAudioBuffer {
        return new FakeAudioBuffer(numberOfChannels, length, sampleRate);
      }
      createBufferSource(): NativeSourceNode {
        return source;
      }
      createGain(): NativeGainNode {
        return gain;
      }
      async resume(): Promise<void> {}
      async close(): Promise<void> {}
    }

    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
    vi.stubGlobal("window", globalThis);
    Object.defineProperty(globalThis, "AudioContext", {
      configurable: true,
      writable: true,
      value: NativeAudioContext,
    });
    try {
      const host = new WebAudioPlaybackHost({
        mediaSession: null,
        onAck: () => {},
        onControl: () => {},
      });
      host.handleFrame({
        event: { type: "started", session_id: "sess-native", total_sentences: 1, timestamp_ms: 1 },
      });
      host.handleFrame(
        makeSentenceFrame({
          sessionId: "sess-native",
          index: 0,
          total: 1,
          text: "One.",
          samples: [0.1, 0.2],
        }),
      );

      expect(gainConnections).toEqual([destination]);
      expect(sourceConnections).toEqual([gain]);
      host.dispose();
    } finally {
      if (descriptor === undefined) {
        delete (globalThis as { AudioContext?: unknown }).AudioContext;
      } else {
        Object.defineProperty(globalThis, "AudioContext", descriptor);
      }
      vi.unstubAllGlobals();
    }
  });
});
