import { randomUUID } from "node:crypto";
import { createWriteStream, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  CUSTOM_VOICE_ARCHIVE_AUDIO_FILE_NAME,
  CUSTOM_VOICE_ARCHIVE_FORMAT_VERSION,
  CUSTOM_VOICE_ARCHIVE_METADATA_FILE_NAME,
  CUSTOM_VOICE_EXPORT_FAILED_MESSAGE,
  type CustomVoice,
  CustomVoiceArchiveMetadataSchema,
  type CustomVoiceExportResult,
  CustomVoiceIdSchema,
} from "@tranquility/shared";
import { ZipFile as YazlZipFile } from "yazl";
import type { BookBlobStore } from "./book-blob-store.js";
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
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (error: unknown): void => {
        zip.errored = true;
        zipOutputStream.destroy();
        output.destroy();
        if (settled) {
          return;
        }
        settled = true;
        reject(error);
      };
      zip.on("error", fail);
      pipeline(zipOutputStream, output).then(
        () => {
          if (settled) {
            return;
          }
          settled = true;
          resolve();
        },
        (error: unknown) => {
          fail(error);
        },
      );
      const entryOptions = { mtime, mode: 0o100644, compress: true };
      try {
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
        fail(error);
      }
    });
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
