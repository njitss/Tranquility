import { describe, expect, it } from "vitest";
import { validateCustomVoiceWav } from "../src/main/core/custom-voice-store.js";
import {
  base64ToUint8Array,
  decodeAudioBlobTo24kMonoWav,
  encodeFloat32To24kMonoWav,
  resampleChannelsTo24kMono,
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

  it("enforces 3-30 s duration and 10 MB file size bounds", async () => {
    const tooShort = new Float32Array(24_000 * 2);
    expect(() => encodeFloat32To24kMonoWav(tooShort, 24_000)).toThrow(/3 and 30/);

    const tooLong = new Float32Array(24_000 * 31);
    expect(() => encodeFloat32To24kMonoWav(tooLong, 24_000)).toThrow(/3 and 30/);

    const oversizedBlob = {
      size: 10 * 1024 * 1024 + 1,
      arrayBuffer: async () => new ArrayBuffer(0),
    };
    await expect(decodeAudioBlobTo24kMonoWav(oversizedBlob)).rejects.toThrow(/10 MB/);
  });

  it("decodes audio blobs via supplied decoder and round-trips base64 bytes", async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/mpeg" });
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
});
