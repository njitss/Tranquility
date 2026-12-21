import { randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  CUSTOM_VOICE_PLAYBACK_ENGINE,
  type CreateCustomVoiceRequest,
  CreateCustomVoiceRequestSchema,
  type CustomVoice,
  CustomVoiceIdSchema,
  type CustomVoiceProvenance,
  CustomVoiceProvenanceSchema,
  CustomVoiceSchema,
  type UpdateCustomVoiceRequest,
  UpdateCustomVoiceRequestSchema,
  VOICE_DESIGN_PROVENANCE,
  pickOrbPaletteAndSeed,
} from "@tranquility/shared";

export const MAX_CUSTOM_VOICE_WAV_BYTES = 10 * 1024 * 1024;
export const CUSTOM_VOICE_SAMPLE_RATE = 24_000;
export const CUSTOM_VOICE_CHANNELS = 1;
export const CUSTOM_VOICE_BITS_PER_SAMPLE = 16;
export const MIN_CUSTOM_VOICE_DURATION_SEC = 3;
export const MAX_CUSTOM_VOICE_DURATION_SEC = 30;

const PCM_FORMAT_TAG = 1;
const MIN_FRAMES = CUSTOM_VOICE_SAMPLE_RATE * MIN_CUSTOM_VOICE_DURATION_SEC;
const MAX_FRAMES = CUSTOM_VOICE_SAMPLE_RATE * MAX_CUSTOM_VOICE_DURATION_SEC;

export interface CustomVoiceStoreOptions {
  voicesDir: string;
}

export interface CustomVoiceStoreCreateOptions {
  createdWith?: CustomVoiceProvenance | null;
}

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

/**
 * Validates that wavBytes is a 24 kHz mono 16-bit PCM RIFF WAV within 10 MB and 3-30 s.
 */
export function validateCustomVoiceWav(wavBytes: Uint8Array): { durationSec: number } {
  if (wavBytes.byteLength > MAX_CUSTOM_VOICE_WAV_BYTES) {
    throw new Error("Reference audio exceeds the 10 MB limit.");
  }
  if (wavBytes.byteLength < 44) {
    throw new Error("Invalid RIFF WAV file: header is too short.");
  }
  if (readFourCC(wavBytes, 0) !== "RIFF" || readFourCC(wavBytes, 8) !== "WAVE") {
    throw new Error("Invalid RIFF WAV file: missing RIFF/WAVE signature.");
  }

  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  const riffSize = view.getUint32(4, true);
  const riffEnd =
    riffSize === 0xffffffff ? wavBytes.byteLength : Math.min(wavBytes.byteLength, 8 + riffSize);
  let offset = 12;
  let fmtParsed = false;
  let dataSize: number | null = null;

  while (offset + 8 <= riffEnd) {
    const chunkId = readFourCC(wavBytes, offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkSize;

    if (dataEnd > riffEnd) {
      throw new Error(`Invalid WAV chunk '${chunkId}': truncated payload.`);
    }

    if (chunkId === "fmt ") {
      if (chunkSize < 16) {
        throw new Error("Invalid WAV 'fmt ' chunk.");
      }
      const audioFormat = view.getUint16(dataStart, true);
      const channels = view.getUint16(dataStart + 2, true);
      const sampleRate = view.getUint32(dataStart + 4, true);
      const byteRate = view.getUint32(dataStart + 8, true);
      const blockAlign = view.getUint16(dataStart + 12, true);
      const bitsPerSample = view.getUint16(dataStart + 14, true);

      if (audioFormat !== PCM_FORMAT_TAG || bitsPerSample !== CUSTOM_VOICE_BITS_PER_SAMPLE) {
        throw new Error("Reference audio must be 16-bit PCM WAV.");
      }
      if (channels !== CUSTOM_VOICE_CHANNELS) {
        throw new Error("Reference audio must be mono (1 channel).");
      }
      if (sampleRate !== CUSTOM_VOICE_SAMPLE_RATE) {
        throw new Error("Reference audio must be 24000 Hz (24 kHz).");
      }
      const expectedBlockAlign = CUSTOM_VOICE_CHANNELS * (CUSTOM_VOICE_BITS_PER_SAMPLE / 8);
      if (
        blockAlign !== expectedBlockAlign ||
        byteRate !== CUSTOM_VOICE_SAMPLE_RATE * expectedBlockAlign
      ) {
        throw new Error("Invalid WAV byte rate or block alignment.");
      }
      fmtParsed = true;
    } else if (chunkId === "data") {
      if (!fmtParsed || dataSize !== null) {
        throw new Error("Invalid WAV chunk ordering or duplicate 'data' chunk.");
      }
      dataSize = chunkSize;
    }

    offset = dataEnd + (chunkSize % 2);
  }

  if (!fmtParsed || dataSize === null) {
    throw new Error("Invalid WAV file: missing 'fmt ' or 'data' chunk.");
  }

  const blockAlign = CUSTOM_VOICE_CHANNELS * (CUSTOM_VOICE_BITS_PER_SAMPLE / 8);
  if (dataSize === 0 || dataSize % blockAlign !== 0) {
    throw new Error("Invalid WAV 'data' chunk size.");
  }

  const frameCount = dataSize / blockAlign;
  if (frameCount < MIN_FRAMES || frameCount > MAX_FRAMES) {
    throw new Error("Reference audio duration must be between 3 and 30 seconds.");
  }

  return {
    durationSec: Number((frameCount / CUSTOM_VOICE_SAMPLE_RATE).toFixed(4)),
  };
}

function writeAtomic(targetPath: string, data: Uint8Array | string): void {
  const tempPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    if (typeof data === "string") {
      writeFileSync(tempPath, data, "utf-8");
    } else {
      writeFileSync(tempPath, data);
    }
    renameSync(tempPath, targetPath);
  } catch (err) {
    try {
      if (existsSync(tempPath)) {
        unlinkSync(tempPath);
      }
    } catch {
      // Best-effort temp cleanup.
    }
    throw err;
  }
}

/**
 * Persists Custom Voice bundles (<voicesDir>/<id>/{voice.json, reference.wav}) for the inference worker.
 */
export class CustomVoiceStore {
  readonly voicesDir: string;

  constructor(options: CustomVoiceStoreOptions) {
    this.voicesDir = options.voicesDir;
    mkdirSync(this.voicesDir, { recursive: true });
  }

  private resolveSafeBundleDir(voiceId: string): string | null {
    const id = CustomVoiceIdSchema.parse(voiceId);
    if (!existsSync(this.voicesDir)) {
      return null;
    }
    const rootReal = realpathSync(this.voicesDir);
    const candidate = join(rootReal, id);
    if (!existsSync(candidate)) {
      return null;
    }
    try {
      const stat = lstatSync(candidate);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        return null;
      }
      const resolved = realpathSync(candidate);
      if (resolved !== join(rootReal, id)) {
        return null;
      }
      return resolved;
    } catch {
      return null;
    }
  }

  private readBundle(bundleDir: string, expectedId: string): CustomVoice | null {
    const metaPath = join(bundleDir, "voice.json");
    const wavPath = join(bundleDir, "reference.wav");
    try {
      if (!existsSync(metaPath) || !existsSync(wavPath)) {
        return null;
      }
      const metaStat = lstatSync(metaPath);
      const wavStat = lstatSync(wavPath);
      if (!metaStat.isFile() || !wavStat.isFile() || wavStat.size <= 0) {
        return null;
      }
      const parsed = CustomVoiceSchema.parse(JSON.parse(readFileSync(metaPath, "utf-8")));
      return parsed.id === expectedId ? parsed : null;
    } catch {
      return null;
    }
  }

  list(): CustomVoice[] {
    if (!existsSync(this.voicesDir)) {
      return [];
    }
    const entries = readdirSync(this.voicesDir).sort();
    const voices: CustomVoice[] = [];
    for (const entry of entries) {
      if (!CustomVoiceIdSchema.safeParse(entry).success) {
        continue;
      }
      const bundleDir = this.resolveSafeBundleDir(entry);
      if (!bundleDir) {
        continue;
      }
      const voice = this.readBundle(bundleDir, entry);
      if (voice) {
        voices.push(voice);
      }
    }
    return voices.sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
  }

  get(voiceId: string): CustomVoice | null {
    const bundleDir = this.resolveSafeBundleDir(voiceId);
    if (!bundleDir) {
      return null;
    }
    return this.readBundle(bundleDir, voiceId);
  }

  getAudio(voiceId: string): Uint8Array {
    const bundleDir = this.resolveSafeBundleDir(voiceId);
    if (!bundleDir || !this.readBundle(bundleDir, voiceId)) {
      throw new Error(`Custom Voice '${voiceId}' was not found.`);
    }
    const buffer = readFileSync(join(bundleDir, "reference.wav"));
    return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }

  create(
    rawInput: CreateCustomVoiceRequest,
    options: CustomVoiceStoreCreateOptions = {},
  ): CustomVoice {
    const input = CreateCustomVoiceRequestSchema.parse(rawInput);
    const createdWith =
      input.source === "designed"
        ? VOICE_DESIGN_PROVENANCE
        : CustomVoiceProvenanceSchema.nullable().parse(options.createdWith ?? null);
    const { durationSec } = validateCustomVoiceWav(input.wavBytes);

    mkdirSync(this.voicesDir, { recursive: true });
    const id = randomUUID();
    const bundleDir = join(this.voicesDir, id);
    const now = new Date().toISOString();
    const defaults = pickOrbPaletteAndSeed(id);

    const voice = CustomVoiceSchema.parse({
      id,
      name: input.name,
      language: input.language,
      source: input.source,
      description: input.description,
      refText: input.refText,
      orbPalette: input.orbPalette ?? defaults.orbPalette,
      orbSeed: defaults.orbSeed,
      durationSec,
      createdAt: now,
      updatedAt: now,
      createdWith,
      playbackEngine: CUSTOM_VOICE_PLAYBACK_ENGINE,
    });

    mkdirSync(bundleDir, { recursive: true });
    try {
      // Write reference.wav before voice.json so Python VoiceStore never sees metadata without audio.
      writeAtomic(join(bundleDir, "reference.wav"), input.wavBytes);
      writeAtomic(join(bundleDir, "voice.json"), `${JSON.stringify(voice, null, 2)}\n`);
    } catch (err) {
      rmSync(bundleDir, { recursive: true, force: true });
      throw err;
    }

    return voice;
  }

  update(rawInput: UpdateCustomVoiceRequest): CustomVoice {
    const input = UpdateCustomVoiceRequestSchema.parse(rawInput);
    const bundleDir = this.resolveSafeBundleDir(input.id);
    const existing = bundleDir ? this.readBundle(bundleDir, input.id) : null;
    if (!bundleDir || !existing) {
      throw new Error(`Custom Voice '${input.id}' was not found.`);
    }

    const updated = CustomVoiceSchema.parse({
      ...existing,
      name: input.name ?? existing.name,
      language: input.language ?? existing.language,
      description:
        input.description === undefined ? existing.description : (input.description ?? undefined),
      refText: input.refText === undefined ? existing.refText : (input.refText ?? undefined),
      orbPalette: input.orbPalette ?? existing.orbPalette,
      orbSeed: input.orbSeed ?? existing.orbSeed,
      updatedAt: new Date().toISOString(),
    });

    writeAtomic(join(bundleDir, "voice.json"), `${JSON.stringify(updated, null, 2)}\n`);
    return updated;
  }

  delete(voiceId: string): boolean {
    const bundleDir = this.resolveSafeBundleDir(voiceId);
    if (!bundleDir) {
      return false;
    }
    rmSync(bundleDir, { recursive: true, force: true });
    return true;
  }
}
