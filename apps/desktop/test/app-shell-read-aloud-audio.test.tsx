// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import type { DesktopAppState, TTSAudioStreamFrame, TTSPlaybackConfig } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/renderer/src/AppShell.js";
import { installBridgeMock, renderLibraryShell } from "./helpers/app-shell-fixtures.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

describe("AppShell — read aloud audio", () => {
  let canvasContextSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    canvasContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  });

  afterEach(() => {
    canvasContextSpy.mockRestore();
  });

  it("routes media-session Stop through the owner-aware stopReadAloud bridge contract", async () => {
    const repository = createTestLibraryRepository();
    let audioListener: ((frame: TTSAudioStreamFrame) => void) | null = null;
    const mediaHandlers = new Map<string, (() => void) | null>();

    const originalAudioContext = window.AudioContext;
    class MockAudioContext {
      currentTime = 0;
      state = "running";
      destination = {};
      onstatechange: (() => void) | null = null;
      createGain() {
        return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
      }
      createBuffer(_ch: number, len: number, sr: number) {
        return { length: len, sampleRate: sr, duration: len / sr, copyToChannel: vi.fn() };
      }
      createBufferSource() {
        return {
          buffer: null,
          playbackRate: { value: 1 },
          onended: null as (() => void) | null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    }
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: MockAudioContext,
    });
    const originalMediaSession = Object.getOwnPropertyDescriptor(navigator, "mediaSession");
    Object.defineProperty(navigator, "mediaSession", {
      configurable: true,
      value: {
        metadata: null,
        playbackState: "none",
        setActionHandler: (action: string, handler: (() => void) | null) => {
          mediaHandlers.set(action, handler);
        },
      },
    });

    const stopReadAloud = vi.fn().mockResolvedValue(undefined);
    const controlSpeech = vi.fn().mockResolvedValue({
      session_id: "sess-media",
      status: "paused",
      sentence_index: 0,
    });
    const { restore } = installBridgeMock({
      controlSpeech,
      stopReadAloud,
      onTtsAudioFrame: vi.fn().mockImplementation((listener) => {
        audioListener = listener;
        return () => {
          audioListener = null;
        };
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      const pcm = new Uint8Array(new Float32Array([0.1, 0.2, 0.3, 0.4]).buffer);
      act(() => {
        audioListener?.({
          event: {
            type: "sentence",
            session_id: "sess-media",
            sentence_index: 0,
            total_sentences: 1,
            text: "Media session sentence.",
            sample_rate: 24000,
            channels: 1,
            sample_format: "f32le",
            byte_length: pcm.byteLength,
            timestamp_ms: 100,
          },
          pcmBytes: pcm,
        });
      });

      act(() => {
        mediaHandlers.get("stop")?.();
      });

      expect(stopReadAloud).toHaveBeenCalledWith({ expectedSessionId: "sess-media" });
      expect(controlSpeech).not.toHaveBeenCalledWith(expect.objectContaining({ action: "cancel" }));
    } finally {
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        value: originalAudioContext,
      });
      if (originalMediaSession) {
        Object.defineProperty(navigator, "mediaSession", originalMediaSession);
      } else {
        Reflect.deleteProperty(navigator, "mediaSession");
      }
      restore();
    }
  });

  it("plays Read-Aloud test panel speech through the main-window Web Audio host and sends acks", async () => {
    const repository = createTestLibraryRepository();
    let audioListener: ((frame: TTSAudioStreamFrame) => void) | null = null;
    let lastSource: { onended: (() => void) | null } | null = null;

    const originalAudioContext = window.AudioContext;
    class MockAudioContext {
      currentTime = 0;
      state = "running";
      destination = {};
      onstatechange: (() => void) | null = null;
      createGain() {
        return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
      }
      createBuffer(_ch: number, len: number, sr: number) {
        return { length: len, sampleRate: sr, duration: len / sr, copyToChannel: vi.fn() };
      }
      createBufferSource() {
        const src = {
          buffer: null,
          playbackRate: { value: 1 },
          onended: null as (() => void) | null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
        lastSource = src;
        return src;
      }
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    }

    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: MockAudioContext,
    });

    const ackTtsSentence = vi.fn().mockResolvedValue(undefined);
    const speak = vi.fn().mockImplementation(async () => {
      const pcm = new Uint8Array(new Float32Array([0.1, 0.2, 0.3, 0.4]).buffer);
      audioListener?.({
        event: {
          type: "sentence",
          session_id: "sess-panel",
          sentence_index: 0,
          total_sentences: 1,
          text: "Tranquility reads aloud with calm local precision.",
          sample_rate: 24000,
          channels: 1,
          sample_format: "f32le",
          byte_length: pcm.byteLength,
          timestamp_ms: 100,
        },
        pcmBytes: pcm,
      });
      return { session_id: "sess-panel", sentence_count: 1, status: "started" };
    });

    const { restore } = installBridgeMock({
      speak,
      controlSpeech: vi.fn().mockResolvedValue({
        session_id: "sess-panel",
        status: "paused",
        sentence_index: 0,
      }),
      onTtsAudioFrame: vi.fn().mockImplementation((listener) => {
        audioListener = listener;
        return () => {
          audioListener = null;
        };
      }),
      ackTtsSentence,
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");

      fireEvent.click(screen.getByRole("button", { name: /Settings/i }));
      const settingsDialog = screen.getByRole("dialog", { name: "Settings" });
      fireEvent.click(within(settingsDialog).getByRole("button", { name: "Read-Aloud (TTS)" }));
      const tuneDisclosure = await screen.findByRole("button", { name: "Tune your model" });
      if (tuneDisclosure.getAttribute("aria-expanded") !== "true") {
        fireEvent.click(tuneDisclosure);
      }
      const speakButton = await screen.findByRole("button", { name: /^Play$/i });
      await act(async () => {
        fireEvent.click(speakButton);
      });

      expect(speak).toHaveBeenCalledTimes(1);
      expect(lastSource).not.toBeNull();
      act(() => {
        lastSource?.onended?.();
      });
      expect(ackTtsSentence).toHaveBeenCalledWith({
        type: "ack",
        session_id: "sess-panel",
        sentence_index: 0,
      });
    } finally {
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        value: originalAudioContext,
      });
      restore();
    }
  });

  it("applies retrieved and broadcast active-book playback config to the Web Audio host without restarting synthesis", async () => {
    const repository = createTestLibraryRepository();
    let audioListener: ((frame: TTSAudioStreamFrame) => void) | null = null;
    let configListener: ((config: TTSPlaybackConfig) => void) | null = null;
    const sources: Array<{
      buffer: { length: number } | null;
      playbackRate: { value: number };
      onended: (() => void) | null;
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
      start: ReturnType<typeof vi.fn>;
      stop: ReturnType<typeof vi.fn>;
    }> = [];
    const buffers: Array<{ length: number }> = [];
    let activeContext: MockAudioContext | null = null;

    const originalAudioContext = window.AudioContext;
    class MockAudioContext {
      currentTime = 0;
      state = "running";
      destination = {};
      onstatechange: (() => void) | null = null;
      gainNode = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };

      constructor() {
        activeContext = this;
      }
      createGain() {
        return this.gainNode;
      }
      createBuffer(_ch: number, len: number, sr: number) {
        const buffer = { length: len, sampleRate: sr, duration: len / sr, copyToChannel: vi.fn() };
        buffers.push(buffer);
        return buffer;
      }
      createBufferSource() {
        const src = {
          buffer: null as { length: number } | null,
          playbackRate: { value: 1 },
          onended: null as (() => void) | null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
        sources.push(src);
        return src;
      }
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    }
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: MockAudioContext,
    });

    const controlSpeech = vi.fn().mockResolvedValue({
      session_id: "sess-config",
      status: "cancelled",
      sentence_index: 0,
    });
    const getTtsPlaybackConfig = vi.fn().mockResolvedValue({
      speed: 1.5,
      volume: 0.9,
      nativeSpeed: false,
      ownerBookId: null,
    });
    const { restore } = installBridgeMock({
      controlSpeech,
      getTtsPlaybackConfig,
      onTtsPlaybackConfigChanged: vi.fn().mockImplementation((listener) => {
        configListener = listener;
        return () => {
          configListener = null;
        };
      }),
      onTtsAudioFrame: vi.fn().mockImplementation((listener) => {
        audioListener = listener;
        return () => {
          audioListener = null;
        };
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      await vi.waitFor(() => expect(getTtsPlaybackConfig).toHaveBeenCalledTimes(1));
      await act(async () => {
        await Promise.resolve();
      });

      const pcm = new Uint8Array(new Float32Array(4800).fill(0.25).buffer);
      act(() => {
        audioListener?.({
          event: {
            type: "sentence",
            session_id: "sess-config",
            sentence_index: 0,
            total_sentences: 1,
            text: "Configurable sentence.",
            sample_rate: 24000,
            channels: 1,
            sample_format: "f32le",
            byte_length: pcm.byteLength,
            timestamp_ms: 100,
          },
          pcmBytes: pcm,
        });
      });

      expect(sources).toHaveLength(1);
      expect(activeContext?.gainNode.gain.value).toBe(0.9);
      // Client-stretched at 1.5x: 4800 source samples -> 3200 output samples.
      expect(buffers[0]?.length).toBeCloseTo(3200, -1);

      if (!activeContext) {
        throw new Error("Expected audio context");
      }
      activeContext.currentTime = 0.05;
      act(() => {
        configListener?.({
          speed: 2.0,
          volume: 1.0,
          nativeSpeed: false,
          ownerBookId: "book-a",
        });
      });

      expect(sources[0]?.stop).toHaveBeenCalled();
      expect(sources).toHaveLength(2);
      expect(buffers[1]?.length).toBeCloseTo(2400, -1);
      // Offset preserved in source time: 0.05s * 1.5 = 0.075s source -> 0.0375s at 2.0x.
      expect(sources[1]?.start).toHaveBeenCalledWith(0, expect.closeTo(0.0375, 3));
      expect(controlSpeech).not.toHaveBeenCalled();

      activeContext.currentTime = 0.1;
      act(() => {
        configListener?.({
          speed: 1.0,
          volume: 0.9,
          nativeSpeed: false,
          ownerBookId: null,
        });
      });
      expect(sources[2]?.stop).not.toHaveBeenCalled();
      expect(sources).toHaveLength(3);
      expect(buffers[2]?.length).toBe(4800);
      // Elapsed 0.05s at 2.0x = 0.1s source; total source offset 0.175s at 1.0x.
      expect(sources[2]?.start).toHaveBeenCalledWith(0, expect.closeTo(0.175, 2));
      expect(controlSpeech).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        value: originalAudioContext,
      });
      restore();
    }
  });

  it("ignores an older initial playback-config retrieval after a newer broadcast has applied", async () => {
    const repository = createTestLibraryRepository();
    let audioListener: ((frame: TTSAudioStreamFrame) => void) | null = null;
    let configListener: ((config: TTSPlaybackConfig) => void) | null = null;
    const buffers: Array<{ length: number }> = [];
    let activeContext: { currentTime: number; gainNode: { gain: { value: number } } } | null = null;
    let resolveInitialConfig!: (config: TTSPlaybackConfig) => void;

    const originalAudioContext = window.AudioContext;
    class MockAudioContext {
      currentTime = 0;
      state = "running";
      destination = {};
      onstatechange: (() => void) | null = null;
      gainNode = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };

      constructor() {
        activeContext = this;
      }
      createGain() {
        return this.gainNode;
      }
      createBuffer(_ch: number, len: number, sr: number) {
        const buffer = { length: len, sampleRate: sr, duration: len / sr, copyToChannel: vi.fn() };
        buffers.push(buffer);
        return buffer;
      }
      createBufferSource() {
        return {
          buffer: null as { length: number } | null,
          playbackRate: { value: 1 },
          onended: null as (() => void) | null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    }
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: MockAudioContext,
    });

    const getTtsPlaybackConfig = vi.fn(
      () =>
        new Promise<TTSPlaybackConfig>((resolve) => {
          resolveInitialConfig = resolve;
        }),
    );
    const { restore } = installBridgeMock({
      getTtsPlaybackConfig,
      onTtsPlaybackConfigChanged: vi.fn().mockImplementation((listener) => {
        configListener = listener;
        return () => {
          configListener = null;
        };
      }),
      onTtsAudioFrame: vi.fn().mockImplementation((listener) => {
        audioListener = listener;
        return () => {
          audioListener = null;
        };
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      await vi.waitFor(() => expect(getTtsPlaybackConfig).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(configListener).not.toBeNull());

      act(() => {
        configListener?.({
          speed: 2.0,
          volume: 0.75,
          nativeSpeed: false,
          ownerBookId: "book-a",
        });
      });
      await act(async () => {
        resolveInitialConfig({
          speed: 0.5,
          volume: 1.0,
          nativeSpeed: false,
          ownerBookId: null,
        });
        await Promise.resolve();
        await Promise.resolve();
      });

      const pcm = new Uint8Array(new Float32Array(4800).fill(0.25).buffer);
      act(() => {
        audioListener?.({
          event: {
            type: "sentence",
            session_id: "sess-guard",
            sentence_index: 0,
            total_sentences: 1,
            text: "Guard sentence.",
            sample_rate: 24000,
            channels: 1,
            sample_format: "f32le",
            byte_length: pcm.byteLength,
            timestamp_ms: 100,
          },
          pcmBytes: pcm,
        });
      });

      expect(activeContext?.gainNode.gain.value).toBe(0.75);
      // Broadcast speed 2.0 -> 2400 output samples; stale initial 0.5 would produce 9600.
      expect(buffers[0]?.length).toBeCloseTo(2400, -1);
    } finally {
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        value: originalAudioContext,
      });
      restore();
    }
  });

  it("enables renderer mediaSession fallback while native Now Playing is unavailable and disables it once native is ready", async () => {
    const repository = createTestLibraryRepository();
    const originalMediaSession = Object.getOwnPropertyDescriptor(navigator, "mediaSession");
    const mediaSession = {
      metadata: null,
      playbackState: "none",
      setActionHandler: vi.fn(),
    };
    Object.defineProperty(navigator, "mediaSession", {
      configurable: true,
      value: mediaSession,
    });
    let stateListener: ((state: DesktopAppState) => void) | null = null;
    const getState = vi.fn(
      async () => ({ nativeNowPlayingAvailable: false }) as unknown as DesktopAppState,
    );
    const onStateChanged = vi.fn((listener: (state: DesktopAppState) => void) => {
      stateListener = listener;
      return () => {
        stateListener = null;
      };
    });
    const { restore } = installBridgeMock({
      usesNativeNowPlaying: true,
      getState,
      onStateChanged,
      onTtsAudioFrame: vi.fn(() => () => {}),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      await vi.waitFor(() => {
        expect(mediaSession.setActionHandler).toHaveBeenCalledWith("play", expect.any(Function));
      });
      expect(mediaSession.setActionHandler).toHaveBeenCalledWith("stop", expect.any(Function));
      expect(mediaSession.playbackState).toBe("none");
      mediaSession.setActionHandler.mockClear();

      act(() => {
        stateListener?.({
          nativeNowPlayingAvailable: true,
        } as unknown as DesktopAppState);
      });

      expect(mediaSession.setActionHandler).toHaveBeenCalledWith("play", null);
      expect(mediaSession.setActionHandler).toHaveBeenCalledWith("stop", null);
      expect(mediaSession.playbackState).toBe("none");
      expect(mediaSession.metadata).toBeNull();
    } finally {
      if (originalMediaSession) {
        Object.defineProperty(navigator, "mediaSession", originalMediaSession);
      } else {
        Reflect.deleteProperty(navigator, "mediaSession");
      }
      restore();
    }
  });

  it("keeps native macOS Now Playing authoritative by not registering renderer mediaSession handlers", async () => {
    const repository = createTestLibraryRepository();
    let audioListener: ((frame: TTSAudioStreamFrame) => void) | null = null;

    const originalAudioContext = window.AudioContext;
    class MockAudioContext {
      currentTime = 0;
      state = "running";
      destination = {};
      onstatechange: (() => void) | null = null;
      createGain() {
        return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
      }
      createBuffer(_ch: number, len: number, sr: number) {
        return { length: len, sampleRate: sr, duration: len / sr, copyToChannel: vi.fn() };
      }
      createBufferSource() {
        return {
          buffer: null,
          playbackRate: { value: 1 },
          onended: null as (() => void) | null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    }
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: MockAudioContext,
    });
    const originalMediaSession = Object.getOwnPropertyDescriptor(navigator, "mediaSession");
    const mediaSession = {
      metadata: null,
      playbackState: "none",
      setActionHandler: vi.fn(),
    };
    Object.defineProperty(navigator, "mediaSession", {
      configurable: true,
      value: mediaSession,
    });

    const controlSpeech = vi.fn().mockResolvedValue({
      session_id: "sess-native",
      status: "paused",
      sentence_index: 0,
    });
    const { restore } = installBridgeMock({
      usesNativeNowPlaying: true,
      controlSpeech,
      onTtsAudioFrame: vi.fn().mockImplementation((listener) => {
        audioListener = listener;
        return () => {
          audioListener = null;
        };
      }),
    });

    try {
      renderLibraryShell(<AppShell repository={repository} />);
      await screen.findByText("Lanterns at Dusk");
      const pcm = new Uint8Array(new Float32Array([0.1, 0.2, 0.3, 0.4]).buffer);
      act(() => {
        audioListener?.({
          event: {
            type: "sentence",
            session_id: "sess-native",
            sentence_index: 0,
            total_sentences: 1,
            text: "Native Now Playing sentence.",
            sample_rate: 24000,
            channels: 1,
            sample_format: "f32le",
            byte_length: pcm.byteLength,
            timestamp_ms: 100,
          },
          pcmBytes: pcm,
        });
      });

      expect(mediaSession.setActionHandler).not.toHaveBeenCalled();
      expect(mediaSession.playbackState).toBe("none");
      expect(mediaSession.metadata).toBeNull();
      expect(controlSpeech).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        value: originalAudioContext,
      });
      if (originalMediaSession) {
        Object.defineProperty(navigator, "mediaSession", originalMediaSession);
      } else {
        Reflect.deleteProperty(navigator, "mediaSession");
      }
      restore();
    }
  });
});
