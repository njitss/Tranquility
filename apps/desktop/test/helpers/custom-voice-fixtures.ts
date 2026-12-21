import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface TestWavOptions {
  sampleRate?: number;
  channels?: number;
  bitsPerSample?: number;
  audioFormat?: number;
  durationSec?: number;
  junkPayloadSize?: number;
  noise?: boolean;
}

export function createTestVoiceWav(options: TestWavOptions = {}): Uint8Array {
  const sampleRate = options.sampleRate ?? 24000;
  const channels = options.channels ?? 1;
  const bitsPerSample = options.bitsPerSample ?? 16;
  const audioFormat = options.audioFormat ?? 1;
  const durationSec = options.durationSec ?? 3.5;

  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = channels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const frameCount = Math.round(sampleRate * durationSec);
  const dataSize = frameCount * blockAlign;

  const junkPayloadSize = options.junkPayloadSize ?? 0;
  const paddedJunkPayload = junkPayloadSize + (junkPayloadSize % 2);
  const junkChunkSize = junkPayloadSize > 0 ? 8 + paddedJunkPayload : 0;
  const totalSize = 12 + junkChunkSize + 24 + 8 + dataSize;
  const buffer = new ArrayBuffer(totalSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      bytes[offset + i] = text.charCodeAt(i);
    }
  };

  let offset = 0;
  writeAscii(offset, "RIFF");
  view.setUint32(offset + 4, totalSize - 8, true);
  writeAscii(offset + 8, "WAVE");
  offset += 12;

  if (junkPayloadSize > 0) {
    writeAscii(offset, "JUNK");
    view.setUint32(offset + 4, junkPayloadSize, true);
    offset += junkChunkSize;
  }

  writeAscii(offset, "fmt ");
  view.setUint32(offset + 4, 16, true);
  view.setUint16(offset + 8, audioFormat, true);
  view.setUint16(offset + 10, channels, true);
  view.setUint32(offset + 12, sampleRate, true);
  view.setUint32(offset + 16, byteRate, true);
  view.setUint16(offset + 20, blockAlign, true);
  view.setUint16(offset + 22, bitsPerSample, true);
  offset += 24;

  writeAscii(offset, "data");
  view.setUint32(offset + 4, dataSize, true);
  if (options.noise) {
    // Deterministic pseudo-noise keeps backup archives from compressing like silence.
    let state = 0x9e3779b9;
    for (let index = offset + 8; index < totalSize; index += 1) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      bytes[index] = state & 0xff;
    }
  }
  return bytes;
}

export interface WriteLegacyVoiceBundleOptions {
  id: string;
  wavBytes?: Uint8Array;
  overrides?: Partial<Record<string, unknown>>;
}

export function writeLegacyVoiceBundle(
  voicesDir: string,
  options: WriteLegacyVoiceBundleOptions,
): { bundleDir: string; voiceJsonPath: string; wavPath: string } {
  const bundleDir = join(voicesDir, options.id);
  mkdirSync(bundleDir, { recursive: true });
  const wavBytes = options.wavBytes ?? createTestVoiceWav({ durationSec: 4 });
  const payload: Record<string, unknown> = {
    id: options.id,
    name: "Legacy Voice",
    language: "en",
    source: "designed",
    description: "Legacy bundle",
    orbPalette: "sage",
    orbSeed: 4.2,
    durationSec: 4,
    createdAt: "2026-12-17T10:00:00.000Z",
    updatedAt: "2026-12-17T10:00:00.000Z",
    ...options.overrides,
  };
  const voiceJsonPath = join(bundleDir, "voice.json");
  const wavPath = join(bundleDir, "reference.wav");
  writeFileSync(voiceJsonPath, JSON.stringify(payload, null, 2), "utf-8");
  writeFileSync(wavPath, wavBytes);
  return { bundleDir, voiceJsonPath, wavPath };
}
