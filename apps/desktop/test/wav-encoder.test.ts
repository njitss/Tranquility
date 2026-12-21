// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { validateCustomVoiceWav } from "../src/main/core/custom-voice-store.js";
import {
  base64ToUint8Array,
  decodeAudioBlobTo24kMonoWav,
  encodeFloat32To24kMonoWav,
  playWavBytes,
  resampleChannelsTo24kMono,
  startMicRecording,
} from "../src/renderer/src/lib/wav-encoder.js";

describe("renderer 24 kHz WAV encoder", () => {
  it("downmixes stereo 48 kHz samples to 24 kHz mono RIFF WAV passing store validation", () => {
    const sampleRate = 48_000;
    const duration = 4;
    const length = sampleRate * duration;
    const left = new Float32Array(length).fill(0.4);
    const right = new Float32Array(length).fill(-0.2);

    const mono = resampleChannelsTo24kMono([left, right], sampleRate);
    expect(mono.length).toBe(24_000 * duration);
    expect(mono[100]).toBeCloseTo(0.1, 4);

    const encoded = encodeFloat32To24kMonoWav([left, right], sampleRate);
    expect(encoded.durationSec).toBe(4);
    expect(validateCustomVoiceWav(encoded.wavBytes)).toEqual({ durationSec: 4 });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("enforces exact 24 kHz frame bounds and 10 MB file size bounds", async () => {
    const justUnderMinFrames = new Float32Array(24_000 * 3 - 1);
    expect(() => encodeFloat32To24kMonoWav(justUnderMinFrames, 24_000)).toThrow(/3 and 30/);

    const tooLong = new Float32Array(24_000 * 30 + 1);
    expect(() => encodeFloat32To24kMonoWav(tooLong, 24_000)).toThrow(/3 and 30/);

    const oversizedBlob = {
      size: 10 * 1024 * 1024 + 1,
      arrayBuffer: async () => new ArrayBuffer(0),
    };
    await expect(decodeAudioBlobTo24kMonoWav(oversizedBlob)).rejects.toThrow(/10 MB/);
  });

  it("revokes object URLs on playback end, stop, and play() rejection, and stops mic tracks on recording cancel", async () => {
    const createObjectURL = vi.fn(() => "blob:mock-wav");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });

    const fakeAudio = {
      pause: vi.fn(),
      onended: null as (() => void) | null,
      onerror: null as (() => void) | null,
      play: vi
        .fn()
        .mockRejectedValueOnce(new Error("autoplay blocked"))
        .mockResolvedValue(undefined),
    };
    vi.stubGlobal(
      "Audio",
      vi.fn(() => fakeAudio),
    );

    await expect(playWavBytes(new Uint8Array([1, 2]))).rejects.toThrow("autoplay blocked");
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);

    const stop = await playWavBytes(new Uint8Array([1, 2]));
    stop();
    expect(revokeObjectURL).toHaveBeenCalledTimes(2);

    const stopTrack = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] }),
      },
    });
    vi.stubGlobal(
      "AudioContext",
      vi.fn(() => ({
        sampleRate: 48_000,
        destination: {},
        createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
        createScriptProcessor: () => ({
          connect: vi.fn(),
          disconnect: vi.fn(),
          onaudioprocess: null,
        }),
        createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }),
        close: vi.fn().mockResolvedValue(undefined),
      })),
    );

    const session = await startMicRecording();
    session.cancel();
    expect(stopTrack).toHaveBeenCalledTimes(1);
  });

  it("decodes audio blobs via supplied decoder and round-trips base64 bytes", async () => {
    const blob = {
      size: 3,
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    };
    const result = await decodeAudioBlobTo24kMonoWav(blob, async () => ({
      sampleRate: 16_000,
      numberOfChannels: 1,
      length: 16_000 * 5,
      getChannelData: () => new Float32Array(16_000 * 5).fill(0.25),
    }));
    expect(result.durationSec).toBe(5);
    expect(validateCustomVoiceWav(result.wavBytes)).toEqual({ durationSec: 5 });

    const b64 = Buffer.from(result.wavBytes).toString("base64");
    expect(Buffer.from(base64ToUint8Array(b64))).toEqual(Buffer.from(result.wavBytes));
  });

  it("validates resampling inputs and handles empty or tiny channel buffers", () => {
    expect(() => resampleChannelsTo24kMono([], 0)).toThrow(/Invalid source sample rate/);
    expect(() => resampleChannelsTo24kMono([], Number.NaN)).toThrow(/Invalid source sample rate/);
    expect(resampleChannelsTo24kMono([], 48_000)).toHaveLength(0);
    expect(resampleChannelsTo24kMono([new Float32Array(0)], 48_000)).toHaveLength(0);
    const tiny = resampleChannelsTo24kMono([new Float32Array([0.5])], 48_000);
    expect(Array.from(tiny)).toEqual([0.5]);
    const already24k = resampleChannelsTo24kMono([new Float32Array([0.2, 0.4])], 24_000);
    expect(Array.from(already24k)).toEqual([expect.closeTo(0.2), expect.closeTo(0.4)]);
  });

  it("decodes via Web Audio when no decoder is supplied and rejects when Web Audio is unavailable", async () => {
    const blob = {
      size: 3,
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    };
    vi.stubGlobal("AudioContext", undefined);
    Object.defineProperty(window, "AudioContext", { configurable: true, value: undefined });
    Object.defineProperty(window, "webkitAudioContext", { configurable: true, value: undefined });
    await expect(decodeAudioBlobTo24kMonoWav(blob)).rejects.toThrow(/Web Audio API is unavailable/);

    const close = vi.fn().mockRejectedValue(new Error("close failed"));
    const decodeAudioData = vi.fn(async () => ({
      sampleRate: 16_000,
      numberOfChannels: 1,
      length: 16_000 * 5,
      getChannelData: () => new Float32Array(16_000 * 5).fill(0.25),
    }));
    const AudioContextMock = vi.fn(() => ({
      decodeAudioData,
      close,
    }));
    Object.defineProperty(window, "AudioContext", { configurable: true, value: AudioContextMock });
    const result = await decodeAudioBlobTo24kMonoWav(blob);
    expect(result.durationSec).toBe(5);
    expect(AudioContextMock).toHaveBeenCalledTimes(1);
    expect(decodeAudioData).toHaveBeenCalledTimes(1);
    expect(validateCustomVoiceWav(result.wavBytes)).toEqual({ durationSec: 5 });
  });

  it("routes playWavBytes ended/error callbacks through one cleanup and ignores duplicate stops", async () => {
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:mock-wav"),
      revokeObjectURL,
    });
    const fakeAudio = {
      pause: vi.fn(),
      onended: null as (() => void) | null,
      onerror: null as (() => void) | null,
      play: vi.fn().mockResolvedValue(undefined),
    };
    vi.stubGlobal(
      "Audio",
      vi.fn(() => fakeAudio),
    );

    const onEnded = vi.fn();
    const stop = await playWavBytes(new Uint8Array([1, 2]), onEnded);
    fakeAudio.onended?.();
    stop();
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);

    await playWavBytes(new Uint8Array([3, 4]));
    fakeAudio.onerror?.();
    expect(revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it("reports microphone and audio-context failures and stops tracks during recording teardown", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: undefined,
    });
    await expect(startMicRecording()).rejects.toThrow(/Microphone capture is unavailable/);

    const stopTrack = vi.fn();
    const stream = { getTracks: () => [{ stop: stopTrack }] };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(stream) },
    });
    Object.defineProperty(window, "AudioContext", { configurable: true, value: undefined });
    Object.defineProperty(window, "webkitAudioContext", { configurable: true, value: undefined });
    await expect(startMicRecording()).rejects.toThrow(/Web Audio API is unavailable/);
    expect(stopTrack).toHaveBeenCalledTimes(1);

    const close = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: vi.fn(() => ({
        state: "suspended",
        resume: vi.fn().mockRejectedValue(new Error("resume failed")),
        close,
      })),
    });
    await expect(startMicRecording()).rejects.toThrow(/resume failed/);
    expect(stopTrack).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("captures microphone chunks and encodes merged audio on stop, with idempotent teardown", async () => {
    const stopTrack = vi.fn();
    const stream = { getTracks: () => [{ stop: stopTrack }] };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(stream) },
    });
    let processor: {
      onaudioprocess:
        | ((event: { inputBuffer: { getChannelData: () => Float32Array } }) => void)
        | null;
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
    } | null = null;
    const close = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: vi.fn(() => ({
        state: "suspended",
        sampleRate: 24_000,
        destination: {},
        resume: vi.fn().mockResolvedValue(undefined),
        close,
        createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
        createScriptProcessor: () => {
          processor = { onaudioprocess: null, connect: vi.fn(), disconnect: vi.fn() };
          return processor;
        },
        createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }),
      })),
    });

    const session = await startMicRecording();
    if (!processor) {
      throw new Error("Expected processor");
    }
    const input = new Float32Array(24_000 * 3).fill(0.1);
    processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => input } });
    const result = await session.stop();
    expect(result.durationSec).toBe(3);
    expect(validateCustomVoiceWav(result.wavBytes)).toEqual({ durationSec: 3 });
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    session.cancel();
    await Promise.resolve();
    expect(stopTrack).toHaveBeenCalledTimes(1);
  });
});
