import { createHash, randomUUID } from "node:crypto";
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
} from "@tranquility/shared";
import type { SqliteLibraryRepository, StoredCustomVoice } from "./sqlite-library-repository.js";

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
  repository: SqliteLibraryRepository;
}

export interface CustomVoiceStoreCreateOptions {
  createdWith?: CustomVoiceProvenance | null;
}

export interface CustomVoiceReconcileResult {
  readonly tombstonedVoiceIds: string[];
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

function toUint8Array(buffer: Buffer): Uint8Array {
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

function storedVoiceReconcileSignature(stored: StoredCustomVoice): string {
  return `${stored.voice.updatedAt}\u0000${stored.audioSha256}\u0000${stored.deletedAt ?? ""}\u0000${JSON.stringify(stored.voice)}`;
}

/**
 * Authoritative Custom Voice operations backed by SQLite and the voice blob
 * store, plus materialization of the derived worker bundle projection under
 * <voicesDir>/<id>/{voice.json, reference.wav}.
 */
export class CustomVoiceStore {
  readonly voicesDir: string;

  private readonly repository: SqliteLibraryRepository;
  private readonly reconciledActiveSignatures = new Map<string, string>();
  private readonly reconciledTombstoneSignatures = new Map<string, string>();

  constructor(options: CustomVoiceStoreOptions) {
    this.voicesDir = options.voicesDir;
    this.repository = options.repository;
    mkdirSync(this.voicesDir, { recursive: true });
    this.backfillLegacyBundles();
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

  private assertProjectionTargetSafe(voiceId: string): void {
    const id = CustomVoiceIdSchema.parse(voiceId);
    if (!existsSync(this.voicesDir)) {
      return;
    }
    const rootReal = realpathSync(this.voicesDir);
    const candidate = join(rootReal, id);
    if (!existsSync(candidate)) {
      return;
    }
    const stat = lstatSync(candidate);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`Custom Voice bundle path for '${id}' is not a safe directory.`);
    }
    const resolved = realpathSync(candidate);
    if (resolved !== candidate) {
      throw new Error(`Custom Voice bundle path for '${id}' is not a safe directory.`);
    }
  }

  private ensureProjectionDir(voiceId: string): string {
    this.assertProjectionTargetSafe(voiceId);
    const id = CustomVoiceIdSchema.parse(voiceId);
    mkdirSync(this.voicesDir, { recursive: true });
    const rootReal = realpathSync(this.voicesDir);
    const candidate = join(rootReal, id);
    if (!existsSync(candidate)) {
      mkdirSync(candidate);
    }
    return candidate;
  }

  private materializeProjection(voice: CustomVoice, audioBytes: Uint8Array): void {
    const bundleDir = this.ensureProjectionDir(voice.id);
    // Write reference.wav before voice.json so the worker never sees metadata without audio.
    writeAtomic(join(bundleDir, "reference.wav"), audioBytes);
    writeAtomic(join(bundleDir, "voice.json"), `${JSON.stringify(voice, null, 2)}\n`);
  }

  private removeProjection(voiceId: string): void {
    const bundleDir = this.resolveSafeBundleDir(voiceId);
    if (!bundleDir) {
      return;
    }
    rmSync(bundleDir, { recursive: true, force: true });
  }

  private projectionMatches(stored: StoredCustomVoice): boolean {
    const bundleDir = this.resolveSafeBundleDir(stored.voice.id);
    if (!bundleDir) {
      return false;
    }
    try {
      const metaPath = join(bundleDir, "voice.json");
      const wavPath = join(bundleDir, "reference.wav");
      if (!existsSync(metaPath) || !existsSync(wavPath)) {
        return false;
      }
      if (!lstatSync(metaPath).isFile() || !lstatSync(wavPath).isFile()) {
        return false;
      }
      const projected = CustomVoiceSchema.parse(JSON.parse(readFileSync(metaPath, "utf-8")));
      if (JSON.stringify(projected) !== JSON.stringify(stored.voice)) {
        return false;
      }
      const wavSha256 = createHash("sha256").update(readFileSync(wavPath)).digest("hex");
      return wavSha256 === stored.audioSha256;
    } catch {
      return false;
    }
  }

  private reconcileActiveProjection(stored: StoredCustomVoice): boolean {
    try {
      if (this.projectionMatches(stored)) {
        return true;
      }
      this.materializeProjection(
        stored.voice,
        this.repository.readCustomVoiceAudio(stored.voice.id),
      );
      return true;
    } catch {
      // Leave the projection absent when its persisted metadata or audio cannot be materialized.
      return false;
    }
  }

  private reconcileTombstonedVoice(stored: StoredCustomVoice): boolean {
    let cleaned = true;
    try {
      this.removeProjection(stored.voice.id);
    } catch {
      // Projection cleanup is best-effort; sync must keep the merged Library data.
      cleaned = false;
    }
    try {
      this.repository.deleteUnreferencedCustomVoiceAudio(stored.audioSha256);
    } catch {
      // Best-effort local blob cleanup; an unreferenced blob can be left for later GC.
      cleaned = false;
    }
    return cleaned;
  }

  private rememberMaterializedProjection(stored: StoredCustomVoice): void {
    this.reconciledActiveSignatures.set(stored.voice.id, storedVoiceReconcileSignature(stored));
    this.reconciledTombstoneSignatures.delete(stored.voice.id);
  }

  /**
   * Materializes or updates derived worker bundles for active Custom Voices
   * whose metadata or audio arrived through sync, and removes projections and
   * unreferenced local audio for synced tombstones. Missing audio stays pending.
   * Unchanged rows already reconciled by this store instance are skipped so
   * unrelated Library sync changes do not re-read voice projections or re-walk
   * cleaned tombstones; a new store startup reconciles every row from disk, and
   * failed projection recovery clears the cached signature for the next retry.
   */
  reconcileProjections(): CustomVoiceReconcileResult {
    const tombstonedVoiceIds: string[] = [];
    const seenVoiceIds = new Set<string>();
    for (const stored of this.repository.listStoredCustomVoices()) {
      const voiceId = stored.voice.id;
      seenVoiceIds.add(voiceId);
      const signature = storedVoiceReconcileSignature(stored);
      if (stored.deletedAt === null) {
        this.reconciledTombstoneSignatures.delete(voiceId);
        if (this.reconciledActiveSignatures.get(voiceId) === signature) {
          continue;
        }
        if (this.reconcileActiveProjection(stored)) {
          this.reconciledActiveSignatures.set(voiceId, signature);
        } else {
          this.reconciledActiveSignatures.delete(voiceId);
        }
        continue;
      }
      tombstonedVoiceIds.push(voiceId);
      this.reconciledActiveSignatures.delete(voiceId);
      if (this.reconciledTombstoneSignatures.get(voiceId) === signature) {
        continue;
      }
      if (this.reconcileTombstonedVoice(stored)) {
        this.reconciledTombstoneSignatures.set(voiceId, signature);
      } else {
        this.reconciledTombstoneSignatures.delete(voiceId);
      }
    }
    for (const voiceId of this.reconciledActiveSignatures.keys()) {
      if (!seenVoiceIds.has(voiceId)) {
        this.reconciledActiveSignatures.delete(voiceId);
      }
    }
    for (const voiceId of this.reconciledTombstoneSignatures.keys()) {
      if (!seenVoiceIds.has(voiceId)) {
        this.reconciledTombstoneSignatures.delete(voiceId);
      }
    }
    return { tombstonedVoiceIds };
  }

  private backfillLegacyBundles(): void {
    const entries = readdirSync(this.voicesDir).sort();
    for (const entry of entries) {
      if (!CustomVoiceIdSchema.safeParse(entry).success) {
        continue;
      }
      try {
        const bundleDir = this.resolveSafeBundleDir(entry);
        if (!bundleDir) {
          continue;
        }
        const existing = this.repository.getStoredCustomVoice(entry);
        if (existing) {
          if (existing.deletedAt !== null) {
            this.removeProjection(entry);
          }
          continue;
        }

        const metaPath = join(bundleDir, "voice.json");
        const wavPath = join(bundleDir, "reference.wav");
        if (!existsSync(metaPath) || !existsSync(wavPath)) {
          continue;
        }
        const metaStat = lstatSync(metaPath);
        const wavStat = lstatSync(wavPath);
        if (!metaStat.isFile() || !wavStat.isFile() || wavStat.size <= 0) {
          continue;
        }
        const wavBytes = toUint8Array(readFileSync(wavPath));
        const { durationSec } = validateCustomVoiceWav(wavBytes);
        const parsed = CustomVoiceSchema.parse(JSON.parse(readFileSync(metaPath, "utf-8")));
        if (parsed.id !== entry) {
          continue;
        }
        const voice = CustomVoiceSchema.parse({ ...parsed, durationSec });

        this.repository.insertCustomVoiceRecord(voice, wavBytes, (inserted) => {
          this.materializeProjection(inserted.voice, wavBytes);
        });
      } catch {
        // Skip malformed or unreadable legacy bundles, matching the legacy list() behavior.
      }
    }
    this.reconcileProjections();
  }

  list(): CustomVoice[] {
    return this.repository.listCustomVoices();
  }

  get(voiceId: string): CustomVoice | null {
    const stored = this.repository.getStoredCustomVoice(voiceId);
    return stored && stored.deletedAt === null ? stored.voice : null;
  }

  getAudio(voiceId: string): Uint8Array {
    return this.repository.readCustomVoiceAudio(voiceId);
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

    let attemptedId: string | null = null;
    try {
      const stored = this.repository.createCustomVoiceRecord(
        {
          name: input.name,
          language: input.language,
          source: input.source,
          description: input.description,
          refText: input.refText,
          orbPalette: input.orbPalette,
          createdWith,
          durationSec,
          wavBytes: input.wavBytes,
        },
        (inserted) => {
          attemptedId = inserted.voice.id;
          this.materializeProjection(inserted.voice, input.wavBytes);
        },
      );
      this.rememberMaterializedProjection(stored);
      return stored.voice;
    } catch (error) {
      if (attemptedId !== null) {
        try {
          this.removeProjection(attemptedId);
        } catch {
          // Best-effort cleanup of a partial projection after the row transaction rolled back.
        }
      }
      throw error;
    }
  }

  importVoice(
    voiceInput: CustomVoice,
    audioBytes: Uint8Array,
  ): {
    status: "imported" | "imported-copy" | "skipped-identical";
    voice: CustomVoice;
  } {
    const voice = CustomVoiceSchema.parse(voiceInput);
    validateCustomVoiceWav(audioBytes);
    let attemptedId: string | null = null;
    try {
      const result = this.repository.importCustomVoiceRecord(voice, audioBytes, (inserted) => {
        attemptedId = inserted.voice.id;
        this.materializeProjection(inserted.voice, audioBytes);
      });
      if (result.status !== "skipped-identical") {
        this.rememberMaterializedProjection(result.stored);
      }
      return { status: result.status, voice: result.stored.voice };
    } catch (error) {
      if (attemptedId !== null) {
        try {
          this.removeProjection(attemptedId);
        } catch {
          // Best-effort cleanup of a partial projection after the row transaction rolled back.
        }
      }
      throw error;
    }
  }

  private forgetReconciledVoice(voiceId: string): void {
    this.reconciledActiveSignatures.delete(voiceId);
    this.reconciledTombstoneSignatures.delete(voiceId);
  }

  private restorePersistedProjection(voiceId: string): void {
    try {
      const stored = this.repository.getStoredCustomVoice(voiceId);
      if (!stored || stored.deletedAt !== null) {
        this.forgetReconciledVoice(voiceId);
        return;
      }
      this.materializeProjection(
        stored.voice,
        this.repository.readCustomVoiceAudio(stored.voice.id),
      );
      this.rememberMaterializedProjection(stored);
    } catch {
      // Clear cached reconciliation state so the next reconciliation retries this row instead of
      // trusting a signature whose projection recovery failed after a rolled-back transaction.
      this.forgetReconciledVoice(voiceId);
    }
  }

  update(rawInput: UpdateCustomVoiceRequest): CustomVoice {
    const input = UpdateCustomVoiceRequestSchema.parse(rawInput);
    const existing = this.repository.getStoredCustomVoice(input.id);
    if (!existing || existing.deletedAt !== null) {
      throw new Error(`Custom Voice '${input.id}' was not found.`);
    }
    this.assertProjectionTargetSafe(input.id);
    const audioBytes = this.repository.readCustomVoiceAudio(input.id);
    try {
      const updated = this.repository.updateCustomVoiceRecord(
        input.id,
        {
          name: input.name,
          language: input.language,
          description: input.description,
          refText: input.refText,
          orbPalette: input.orbPalette,
          orbSeed: input.orbSeed,
        },
        (stored) => {
          this.materializeProjection(stored.voice, audioBytes);
        },
      );
      if (!updated) {
        throw new Error(`Custom Voice '${input.id}' was not found.`);
      }
      this.rememberMaterializedProjection(updated);
      return updated.voice;
    } catch (error) {
      // If commit fails after the callback wrote the projection, restore it from the persisted row.
      this.restorePersistedProjection(input.id);
      throw error;
    }
  }

  delete(voiceId: string): boolean {
    try {
      return this.repository.deleteCustomVoiceRecord(voiceId, (stored) => {
        this.removeProjection(stored.voice.id);
      });
    } catch (error) {
      // If commit fails after the callback removed the projection, restore it from the persisted row.
      this.restorePersistedProjection(voiceId);
      throw error;
    }
  }
}
