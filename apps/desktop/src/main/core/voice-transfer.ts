import { randomUUID } from "node:crypto";
import { createWriteStream, renameSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  CUSTOM_VOICE_ARCHIVE_AUDIO_FILE_NAME,
  CUSTOM_VOICE_ARCHIVE_FORMAT_VERSION,
  CUSTOM_VOICE_ARCHIVE_METADATA_FILE_NAME,
  CUSTOM_VOICE_EXPORT_FAILED_MESSAGE,
  CUSTOM_VOICE_IMPORT_FAILED_MESSAGE,
  type CustomVoice,
  CustomVoiceArchiveMetadataSchema,
  type CustomVoiceExportResult,
  CustomVoiceIdSchema,
  type CustomVoiceImportOutcome,
  type CustomVoiceImportResult,
  CustomVoiceSchema,
} from "@tranquility/shared";
import yauzl, { type Entry, type ZipFile } from "yauzl";
import { ZipFile as YazlZipFile } from "yazl";
import type { BookBlobStore } from "./book-blob-store.js";
import {
  type CustomVoiceStore,
  MAX_CUSTOM_VOICE_WAV_BYTES,
  validateCustomVoiceWav,
} from "./custom-voice-store.js";
import type { SqliteLibraryRepository } from "./sqlite-library-repository.js";

export type CustomVoiceArchiveAudioSource =
  | { readonly kind: "bytes"; readonly bytes: Uint8Array }
  | { readonly kind: "path"; readonly path: string };

export interface WriteCustomVoiceArchiveOptions {
  readonly targetPath: string;
  readonly voice: CustomVoice;
  readonly audio: CustomVoiceArchiveAudioSource;
}

function requireReadableZipStream(stream: NodeJS.ReadableStream): Readable {
  if (!(stream instanceof Readable)) {
    throw new Error("Zip output stream is not a readable stream.");
  }
  return stream;
}

/**
 * Writes one portable Custom Voice archive containing exactly voice.json and
 * reference.wav. The target is replaced atomically and no partial file is left
 * behind when writing fails.
 */
export async function writeCustomVoiceArchive(
  options: WriteCustomVoiceArchiveOptions,
): Promise<void> {
  const metadata = CustomVoiceArchiveMetadataSchema.parse({
    formatVersion: CUSTOM_VOICE_ARCHIVE_FORMAT_VERSION,
    ...options.voice,
  });
  const metadataBytes = Buffer.from(`${JSON.stringify(metadata, null, 2)}\n`, "utf8");
  const updatedDate = new Date(options.voice.updatedAt);
  const mtime = Number.isNaN(updatedDate.getTime()) ? new Date(0) : updatedDate;
  const tempPath = join(
    dirname(options.targetPath),
    `.${basename(options.targetPath)}.${process.pid}.${randomUUID()}.tmp`,
  );

  try {
    const zip = Object.assign(new YazlZipFile(), { errored: false });
    const zipOutputStream = requireReadableZipStream(zip.outputStream);
    const output = createWriteStream(tempPath, { flags: "wx", mode: 0o600 });
    const outputClosed = new Promise<void>((resolve) => {
      output.once("close", resolve);
    });
    const pipe = pipeline(zipOutputStream, output);
    zip.on("error", (error: unknown) => {
      zip.errored = true;
      zipOutputStream.destroy(error instanceof Error ? error : new Error(String(error)));
    });
    try {
      const entryOptions = { mtime, mode: 0o100644, compress: true };
      zip.addBuffer(metadataBytes, CUSTOM_VOICE_ARCHIVE_METADATA_FILE_NAME, entryOptions);
      if (options.audio.kind === "bytes") {
        zip.addBuffer(
          Buffer.from(options.audio.bytes),
          CUSTOM_VOICE_ARCHIVE_AUDIO_FILE_NAME,
          entryOptions,
        );
      } else {
        zip.addFile(options.audio.path, CUSTOM_VOICE_ARCHIVE_AUDIO_FILE_NAME, entryOptions);
      }
      zip.end();
    } catch (error) {
      zip.errored = true;
      zipOutputStream.destroy(error instanceof Error ? error : new Error(String(error)));
    }
    try {
      await pipe;
    } catch (error) {
      await outputClosed;
      throw error;
    }
    renameSync(tempPath, options.targetPath);
  } catch (error) {
    try {
      rmSync(tempPath, { force: true });
    } catch {
      // Best-effort cleanup of the hidden temp archive on failure.
    }
    throw error;
  }
}

export interface CustomVoiceExportRecord {
  readonly voice: CustomVoice;
  readonly audio: CustomVoiceArchiveAudioSource;
}

export interface CustomVoiceExportSource {
  readCustomVoice(voiceId: string): CustomVoiceExportRecord | null;
}

export function createCustomVoiceExportSource(deps: {
  readonly repository: SqliteLibraryRepository;
  readonly blobStore: BookBlobStore;
}): CustomVoiceExportSource {
  return {
    readCustomVoice: (voiceId) => {
      const stored = deps.repository.getStoredCustomVoice(voiceId);
      if (!stored || stored.deletedAt !== null) {
        return null;
      }
      return {
        voice: stored.voice,
        audio: { kind: "path", path: deps.blobStore.getVoicePath(stored.audioSha256) },
      };
    },
  };
}

export interface CustomVoiceSavePickerOptions {
  readonly defaultPath: string;
  readonly title: string;
  readonly filters: readonly {
    readonly name: string;
    readonly extensions: readonly string[];
  }[];
}

export type CustomVoiceSavePicker = (
  options: CustomVoiceSavePickerOptions,
) => Promise<string | null>;

export interface ExportCustomVoiceArchiveOptions {
  readonly voiceId: string;
  readonly source: CustomVoiceExportSource;
  readonly documentsDir: string;
  readonly pickSavePath: CustomVoiceSavePicker;
}

const MAX_VOICE_FILENAME_STEM_BYTES = 120;
const UNSAFE_FILENAME_CHARACTER = /[<>:"/\\|?*]|\p{Cc}|\p{Cf}/u;

function replaceUnsafeFilenameCharacters(value: string): string {
  let result = "";
  for (const character of value.normalize("NFC")) {
    const code = character.codePointAt(0) ?? 0;
    const isLoneSurrogate = code >= 0xd800 && code <= 0xdfff;
    result += isLoneSurrogate || UNSAFE_FILENAME_CHARACTER.test(character) ? " " : character;
  }
  return result;
}

function truncateFilenameStem(value: string): string {
  let result = "";
  let bytes = 0;
  for (const character of value) {
    const characterBytes = Buffer.byteLength(character, "utf8");
    if (bytes + characterBytes > MAX_VOICE_FILENAME_STEM_BYTES) {
      break;
    }
    result += character;
    bytes += characterBytes;
  }
  return result.replace(/[.\s]+$/g, "");
}

function sanitizeVoiceFilenameStem(name: string): string {
  const cleaned = replaceUnsafeFilenameCharacters(name)
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "");
  const stem = truncateFilenameStem(cleaned);
  return stem.length > 0 ? stem : "custom-voice";
}

export function sanitizeCustomVoiceExportFilename(name: string): string {
  return `${sanitizeVoiceFilenameStem(name)}.zip`;
}

function normalizeZipTargetPath(targetPath: string): string {
  return targetPath.toLowerCase().endsWith(".zip") ? targetPath : `${targetPath}.zip`;
}

function exportFailedResult(): CustomVoiceExportResult {
  return { status: "error", message: CUSTOM_VOICE_EXPORT_FAILED_MESSAGE };
}

/**
 * Exports one Custom Voice from authoritative storage and its voice blob into
 * a portable archive through an injected native save picker.
 */
export async function exportCustomVoiceArchive(
  options: ExportCustomVoiceArchiveOptions,
): Promise<CustomVoiceExportResult> {
  let voiceId: string;
  try {
    voiceId = CustomVoiceIdSchema.parse(options.voiceId);
  } catch {
    return exportFailedResult();
  }

  let record: CustomVoiceExportRecord | null;
  try {
    record = options.source.readCustomVoice(voiceId);
  } catch {
    return exportFailedResult();
  }
  if (!record) {
    return exportFailedResult();
  }

  let selectedPath: string | null;
  try {
    selectedPath = await options.pickSavePath({
      defaultPath: join(options.documentsDir, sanitizeCustomVoiceExportFilename(record.voice.name)),
      title: "Export Custom Voice",
      filters: [{ name: "Tranquility Custom Voice", extensions: ["zip"] }],
    });
  } catch {
    return exportFailedResult();
  }
  if (!selectedPath) {
    return { status: "cancelled" };
  }

  try {
    await writeCustomVoiceArchive({
      targetPath: normalizeZipTargetPath(selectedPath),
      voice: record.voice,
      audio: record.audio,
    });
    return { status: "exported" };
  } catch {
    return exportFailedResult();
  }
}

export const MAX_CUSTOM_VOICE_ARCHIVE_BYTES = 16 * 1024 * 1024;
export const MAX_CUSTOM_VOICE_ARCHIVE_METADATA_BYTES = 64 * 1024;

const VOICE_ARCHIVE_UNREADABLE_MESSAGE = "This file couldn't be opened.";
const VOICE_ARCHIVE_CORRUPT_MESSAGE = "This file isn't a valid Custom Voice archive.";
const VOICE_ARCHIVE_TOO_LARGE_MESSAGE = "This archive is too large.";
const VOICE_ARCHIVE_UNSAFE_NAME_MESSAGE = "This archive contains an unsafe file name.";
const VOICE_ARCHIVE_UNSUPPORTED_ENTRY_MESSAGE = "This archive contains an unsupported file entry.";
const VOICE_ARCHIVE_ENCRYPTED_MESSAGE = "This archive contains an encrypted file.";
const VOICE_ARCHIVE_COMPRESSION_MESSAGE = "This archive uses unsupported compression.";
const VOICE_ARCHIVE_DUPLICATE_MESSAGE = "This archive contains duplicate files.";
const VOICE_ARCHIVE_UNEXPECTED_ENTRY_MESSAGE = "This archive contains an unexpected file.";
const VOICE_ARCHIVE_MISSING_METADATA_MESSAGE = "This archive is missing its Custom Voice metadata.";
const VOICE_ARCHIVE_MISSING_AUDIO_MESSAGE = "This archive is missing its reference audio.";
const VOICE_ARCHIVE_METADATA_TOO_LARGE_MESSAGE =
  "The Custom Voice metadata in this archive is too large.";
const VOICE_ARCHIVE_INVALID_METADATA_MESSAGE =
  "The Custom Voice metadata in this archive is invalid.";
const VOICE_ARCHIVE_NEWER_FORMAT_MESSAGE =
  "This Custom Voice archive was created by a newer version of Tranquility. Update Tranquility to import it.";
const VOICE_ARCHIVE_INVALID_ID_MESSAGE = "This archive has an invalid Custom Voice ID.";
const VOICE_ARCHIVE_FUTURE_TIMESTAMP_MESSAGE =
  "This archive has a timestamp too far in the future.";
const VOICE_ARCHIVE_SIZE_MISMATCH_MESSAGE = "This archive does not match its declared file sizes.";
const VOICE_IMPORT_FAILED_FILE_MESSAGE = "Couldn't import this Custom Voice.";
const MAX_CUSTOM_VOICE_IMPORT_FUTURE_SKEW_MS = 24 * 60 * 60 * 1000;

class VoiceImportRejection extends Error {}

function rejectVoiceImport(message: string): VoiceImportRejection {
  return new VoiceImportRejection(message);
}

type VoiceArchiveEntryName =
  | typeof CUSTOM_VOICE_ARCHIVE_METADATA_FILE_NAME
  | typeof CUSTOM_VOICE_ARCHIVE_AUDIO_FILE_NAME;

function inspectArchiveFile(archivePath: string): void {
  let stats: ReturnType<typeof statSync>;
  try {
    stats = statSync(archivePath);
  } catch {
    throw rejectVoiceImport(VOICE_ARCHIVE_UNREADABLE_MESSAGE);
  }
  if (!stats.isFile()) {
    throw rejectVoiceImport(VOICE_ARCHIVE_UNREADABLE_MESSAGE);
  }
  if (stats.size > MAX_CUSTOM_VOICE_ARCHIVE_BYTES) {
    throw rejectVoiceImport(VOICE_ARCHIVE_TOO_LARGE_MESSAGE);
  }
}

function openVoiceArchive(archivePath: string): Promise<ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(
      archivePath,
      {
        lazyEntries: true,
        autoClose: false,
        decodeStrings: true,
        strictFileNames: true,
        validateEntrySizes: true,
      },
      (error, zip) => {
        if (error || !zip) {
          reject(rejectVoiceImport(VOICE_ARCHIVE_CORRUPT_MESSAGE));
          return;
        }
        resolve(zip);
      },
    );
  });
}

function classifyVoiceArchiveEntry(entry: Entry): VoiceArchiveEntryName {
  const fileName = entry.fileName;
  const unixType = (entry.externalFileAttributes >>> 16) & 0o170000;
  const isDirectory =
    fileName.endsWith("/") || unixType === 0o040000 || (entry.externalFileAttributes & 0x10) !== 0;
  if (isDirectory) {
    throw rejectVoiceImport(VOICE_ARCHIVE_UNSUPPORTED_ENTRY_MESSAGE);
  }
  if (
    fileName.length === 0 ||
    fileName.includes("\0") ||
    fileName.includes("\\") ||
    fileName.startsWith("/") ||
    /^[A-Za-z]:/.test(fileName)
  ) {
    throw rejectVoiceImport(VOICE_ARCHIVE_UNSAFE_NAME_MESSAGE);
  }
  const segments = fileName.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw rejectVoiceImport(VOICE_ARCHIVE_UNSAFE_NAME_MESSAGE);
  }
  if (unixType !== 0 && unixType !== 0o100000) {
    throw rejectVoiceImport(VOICE_ARCHIVE_UNSUPPORTED_ENTRY_MESSAGE);
  }
  if (entry.isEncrypted()) {
    throw rejectVoiceImport(VOICE_ARCHIVE_ENCRYPTED_MESSAGE);
  }
  if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) {
    throw rejectVoiceImport(VOICE_ARCHIVE_COMPRESSION_MESSAGE);
  }
  if (
    fileName !== CUSTOM_VOICE_ARCHIVE_METADATA_FILE_NAME &&
    fileName !== CUSTOM_VOICE_ARCHIVE_AUDIO_FILE_NAME
  ) {
    throw rejectVoiceImport(VOICE_ARCHIVE_UNEXPECTED_ENTRY_MESSAGE);
  }
  return fileName;
}

function readVoiceArchiveEntry(
  zip: ZipFile,
  entry: Entry,
  name: VoiceArchiveEntryName,
  maxBytes: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: unknown, buffer?: Buffer): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (error !== undefined) {
        reject(error);
      } else {
        resolve(buffer ?? Buffer.alloc(0));
      }
    };
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) {
        finish(rejectVoiceImport(VOICE_ARCHIVE_CORRUPT_MESSAGE));
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      stream.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) {
          stream.destroy();
          finish(
            rejectVoiceImport(
              name === CUSTOM_VOICE_ARCHIVE_AUDIO_FILE_NAME
                ? "Reference audio exceeds the 10 MB limit."
                : VOICE_ARCHIVE_METADATA_TOO_LARGE_MESSAGE,
            ),
          );
          return;
        }
        if (total > entry.uncompressedSize) {
          stream.destroy();
          finish(rejectVoiceImport(VOICE_ARCHIVE_SIZE_MISMATCH_MESSAGE));
          return;
        }
        chunks.push(Buffer.from(chunk));
      });
      stream.on("error", (error: Error) => {
        finish(
          rejectVoiceImport(
            /too many bytes in the stream|not enough bytes in the stream/i.test(error.message)
              ? VOICE_ARCHIVE_SIZE_MISMATCH_MESSAGE
              : VOICE_ARCHIVE_CORRUPT_MESSAGE,
          ),
        );
      });
      stream.on("end", () => {
        if (total !== entry.uncompressedSize) {
          finish(rejectVoiceImport(VOICE_ARCHIVE_SIZE_MISMATCH_MESSAGE));
          return;
        }
        finish(undefined, Buffer.concat(chunks));
      });
    });
  });
}

function iterateVoiceZipEntries(
  zip: ZipFile,
  onEntry: (entry: Entry) => Promise<void>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (error !== undefined) {
        reject(error);
      } else {
        resolve();
      }
    };
    zip.on("error", (error: Error) => finish(error));
    zip.on("entry", (entry: Entry) => {
      onEntry(entry).then(
        () => {
          if (!settled) {
            zip.readEntry();
          }
        },
        (error: unknown) => finish(error),
      );
    });
    zip.on("end", () => finish());
    try {
      zip.readEntry();
    } catch (error) {
      finish(error);
    }
  });
}

function mapVoiceArchiveReadError(error: unknown): VoiceImportRejection {
  if (error instanceof VoiceImportRejection) {
    return error;
  }
  if (
    error instanceof Error &&
    /invalid characters in fileName|absolute path|invalid relative path/i.test(error.message)
  ) {
    return rejectVoiceImport(VOICE_ARCHIVE_UNSAFE_NAME_MESSAGE);
  }
  return rejectVoiceImport(VOICE_ARCHIVE_CORRUPT_MESSAGE);
}

function parseVoiceArchiveMetadata(metadataBytes: Buffer): CustomVoice {
  let raw: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(metadataBytes);
    raw = JSON.parse(text);
  } catch {
    throw rejectVoiceImport(VOICE_ARCHIVE_INVALID_METADATA_MESSAGE);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw rejectVoiceImport(VOICE_ARCHIVE_INVALID_METADATA_MESSAGE);
  }
  const record = raw as Record<string, unknown>;
  if (typeof record.id === "string" && !CustomVoiceIdSchema.safeParse(record.id).success) {
    throw rejectVoiceImport(VOICE_ARCHIVE_INVALID_ID_MESSAGE);
  }
  if (
    typeof record.formatVersion === "number" &&
    Number.isInteger(record.formatVersion) &&
    record.formatVersion > CUSTOM_VOICE_ARCHIVE_FORMAT_VERSION
  ) {
    throw rejectVoiceImport(VOICE_ARCHIVE_NEWER_FORMAT_MESSAGE);
  }
  const parsed = CustomVoiceArchiveMetadataSchema.safeParse(raw);
  if (!parsed.success) {
    throw rejectVoiceImport(VOICE_ARCHIVE_INVALID_METADATA_MESSAGE);
  }
  const { formatVersion: _formatVersion, ...voiceFields } = parsed.data;
  return CustomVoiceSchema.parse(voiceFields);
}

function validateArchiveTimestamps(voice: CustomVoice): void {
  const maxAllowedMs = Date.now() + MAX_CUSTOM_VOICE_IMPORT_FUTURE_SKEW_MS;
  for (const timestamp of [voice.createdAt, voice.updatedAt]) {
    const parsed = Date.parse(timestamp);
    if (!Number.isFinite(parsed)) {
      throw rejectVoiceImport(VOICE_ARCHIVE_INVALID_METADATA_MESSAGE);
    }
    if (parsed > maxAllowedMs) {
      throw rejectVoiceImport(VOICE_ARCHIVE_FUTURE_TIMESTAMP_MESSAGE);
    }
  }
}

async function readCustomVoiceArchive(
  archivePath: string,
): Promise<{ voice: CustomVoice; audioBytes: Uint8Array }> {
  inspectArchiveFile(archivePath);
  let zip: ZipFile | null = null;
  try {
    zip = await openVoiceArchive(archivePath);
    const entries = new Map<VoiceArchiveEntryName, Buffer>();
    await iterateVoiceZipEntries(zip, async (entry) => {
      const name = classifyVoiceArchiveEntry(entry);
      if (entries.has(name)) {
        throw rejectVoiceImport(VOICE_ARCHIVE_DUPLICATE_MESSAGE);
      }
      const maxBytes =
        name === CUSTOM_VOICE_ARCHIVE_AUDIO_FILE_NAME
          ? MAX_CUSTOM_VOICE_WAV_BYTES
          : MAX_CUSTOM_VOICE_ARCHIVE_METADATA_BYTES;
      if (entry.uncompressedSize > maxBytes) {
        throw rejectVoiceImport(
          name === CUSTOM_VOICE_ARCHIVE_AUDIO_FILE_NAME
            ? "Reference audio exceeds the 10 MB limit."
            : VOICE_ARCHIVE_METADATA_TOO_LARGE_MESSAGE,
        );
      }
      const data = await readVoiceArchiveEntry(zip as ZipFile, entry, name, maxBytes);
      entries.set(name, data);
    });
    const metadataBytes = entries.get(CUSTOM_VOICE_ARCHIVE_METADATA_FILE_NAME);
    if (!metadataBytes) {
      throw rejectVoiceImport(VOICE_ARCHIVE_MISSING_METADATA_MESSAGE);
    }
    const audioBuffer = entries.get(CUSTOM_VOICE_ARCHIVE_AUDIO_FILE_NAME);
    if (!audioBuffer) {
      throw rejectVoiceImport(VOICE_ARCHIVE_MISSING_AUDIO_MESSAGE);
    }
    const metadataVoice = parseVoiceArchiveMetadata(metadataBytes);
    validateArchiveTimestamps(metadataVoice);
    const audioBytes = new Uint8Array(
      audioBuffer.buffer,
      audioBuffer.byteOffset,
      audioBuffer.byteLength,
    );
    let durationSec: number;
    try {
      durationSec = validateCustomVoiceWav(audioBytes).durationSec;
    } catch (error) {
      throw rejectVoiceImport(
        error instanceof Error ? error.message : "The reference audio in this archive is invalid.",
      );
    }
    const voice = CustomVoiceSchema.parse({ ...metadataVoice, durationSec });
    return { voice, audioBytes };
  } catch (error) {
    throw mapVoiceArchiveReadError(error);
  } finally {
    if (zip) {
      try {
        zip.close();
      } catch {
        // Best-effort release of the archive handle.
      }
    }
  }
}

async function importOneCustomVoiceArchive(
  archivePath: string,
  customVoiceStore: CustomVoiceStore,
): Promise<CustomVoiceImportOutcome> {
  const fileName = basename(archivePath) || archivePath;
  try {
    const { voice, audioBytes } = await readCustomVoiceArchive(archivePath);
    let applied: ReturnType<CustomVoiceStore["importVoice"]>;
    try {
      applied = customVoiceStore.importVoice(voice, audioBytes);
    } catch {
      return {
        status: "rejected",
        fileName,
        message: VOICE_IMPORT_FAILED_FILE_MESSAGE,
      };
    }
    if (applied.status === "skipped-identical") {
      return {
        status: "skipped-identical",
        fileName,
        voiceName: applied.voice.name,
      };
    }
    return {
      status: applied.status,
      fileName,
      voiceId: applied.voice.id,
      voiceName: applied.voice.name,
    };
  } catch (error) {
    return {
      status: "rejected",
      fileName,
      message:
        error instanceof VoiceImportRejection ? error.message : VOICE_ARCHIVE_CORRUPT_MESSAGE,
    };
  }
}

export interface ImportCustomVoiceArchivePathsOptions {
  readonly archivePaths: readonly string[];
  readonly customVoiceStore: CustomVoiceStore;
}

export async function importCustomVoiceArchivePaths(
  options: ImportCustomVoiceArchivePathsOptions,
): Promise<CustomVoiceImportOutcome[]> {
  const outcomes: CustomVoiceImportOutcome[] = [];
  for (const archivePath of options.archivePaths) {
    outcomes.push(await importOneCustomVoiceArchive(archivePath, options.customVoiceStore));
  }
  return outcomes;
}

export interface CustomVoiceOpenPickerOptions {
  readonly title: string;
  readonly filters: readonly {
    readonly name: string;
    readonly extensions: readonly string[];
  }[];
  readonly properties: readonly ("openFile" | "multiSelections")[];
}

export type CustomVoiceOpenPicker = (
  options: CustomVoiceOpenPickerOptions,
) => Promise<readonly string[] | null>;

export interface ImportCustomVoiceArchivesOptions {
  readonly customVoiceStore: CustomVoiceStore;
  readonly pickArchivePaths: CustomVoiceOpenPicker;
}

export async function importCustomVoiceArchives(
  options: ImportCustomVoiceArchivesOptions,
): Promise<CustomVoiceImportResult> {
  let archivePaths: readonly string[] | null;
  try {
    archivePaths = await options.pickArchivePaths({
      title: "Import Custom Voices",
      filters: [{ name: "Tranquility Custom Voice", extensions: ["zip"] }],
      properties: ["openFile", "multiSelections"],
    });
  } catch {
    return { status: "error", message: CUSTOM_VOICE_IMPORT_FAILED_MESSAGE };
  }
  if (!archivePaths || archivePaths.length === 0) {
    return { status: "cancelled" };
  }
  const outcomes = await importCustomVoiceArchivePaths({
    archivePaths,
    customVoiceStore: options.customVoiceStore,
  });
  return { status: "completed", outcomes };
}
