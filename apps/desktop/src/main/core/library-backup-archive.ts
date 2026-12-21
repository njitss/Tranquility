import { createHash, randomUUID } from "node:crypto";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { Readable, Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  BOOK_COVER_EXTENSIONS,
  LIBRARY_BACKUP_FORMAT,
  LIBRARY_BACKUP_FORMAT_VERSION,
  LIBRARY_BACKUP_MANIFEST_FILE_NAME,
  LIBRARY_BACKUP_RECORDS_FILE_NAME,
  type LibraryBackupBlobEntry,
  type LibraryBackupExportResult,
  type LibraryBackupManifest,
  LibraryBackupManifestSchema,
  type LibraryBackupPreview,
  type LibraryBackupRecords,
  LibraryBackupRecordsSchema,
  LibraryBackupRecordsV1Schema,
  LibraryBackupRecordsV2Schema,
  LibraryBackupRecordsV3Schema,
  LibraryBackupRecordsV4Schema,
  LibraryBackupRecordsV5Schema,
  type SyncRecords,
  createLegacyHighlightPaletteArchiveRecords,
} from "@tranquility/shared";
import yauzl, { type Entry, type ZipFile } from "yauzl";
import { ZipFile as YazlZipFile } from "yazl";
import { MAX_CUSTOM_VOICE_WAV_BYTES, validateCustomVoiceWav } from "./custom-voice-store.js";
import type {
  LibraryBackupBlobKind,
  LibraryBackupStoragePort,
} from "./library-backup-storage-port.js";

export interface LibraryBackupArchiveLimits {
  readonly maxEntries: number;
  readonly maxArchiveBytes: number;
  readonly maxManifestBytes: number;
  readonly maxRecordsBytes: number;
  readonly maxBlobBytes: number;
  readonly maxTotalBytes: number;
  readonly maxCompressionRatio: number;
}

export const DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS: LibraryBackupArchiveLimits = Object.freeze({
  maxEntries: 50_000,
  maxArchiveBytes: 8 * 1024 * 1024 * 1024,
  maxManifestBytes: 1024 * 1024,
  maxRecordsBytes: 64 * 1024 * 1024,
  maxBlobBytes: 2 * 1024 * 1024 * 1024,
  maxTotalBytes: 8 * 1024 * 1024 * 1024,
  maxCompressionRatio: 100,
});

function requireReadableZipStream(stream: NodeJS.ReadableStream): Readable {
  if (!(stream instanceof Readable)) {
    throw new Error("Zip output stream is not a readable stream.");
  }
  return stream;
}

export type LibraryBackupInvalidReason =
  | "corrupt-archive"
  | "unsafe-entry"
  | "directory-entry"
  | "encrypted-entry"
  | "unsupported-compression"
  | "duplicate-entry"
  | "unexpected-entry"
  | "missing-entry"
  | "invalid-json"
  | "invalid-format"
  | "invalid-manifest"
  | "invalid-records"
  | "duplicate-record"
  | "declared-size-mismatch"
  | "checksum-mismatch"
  | "limit-exceeded"
  | "compression-ratio"
  | "missing-blob"
  | "extra-blob"
  | "invalid-voice-audio";

export type LibraryBackupValidationFailure =
  | {
      readonly status: "newer-format";
      readonly formatVersion: number;
      readonly message: string;
    }
  | {
      readonly status: "invalid";
      readonly reason: LibraryBackupInvalidReason;
      readonly message: string;
    }
  | { readonly status: "unavailable"; readonly message: string };

export interface ValidLibraryBackupArchive {
  readonly status: "valid";
  readonly manifest: LibraryBackupManifest;
  readonly records: LibraryBackupRecords;
  readonly summary: LibraryBackupPreview;
}

export type LibraryBackupValidationResult =
  | ValidLibraryBackupArchive
  | LibraryBackupValidationFailure;

export interface StagedLibraryBackupBlob {
  readonly kind: LibraryBackupBlobKind;
  readonly sha256: string;
  readonly ext?: string;
  readonly bytes: number;
  readonly path: string;
}

export interface ValidStagedLibraryBackupArchive extends ValidLibraryBackupArchive {
  readonly stagedBlobs: readonly StagedLibraryBackupBlob[];
}

export type LibraryBackupStagingResult =
  | ValidStagedLibraryBackupArchive
  | LibraryBackupValidationFailure;

export interface LibraryBackupArchiveReadOptions {
  readonly limits?: Partial<LibraryBackupArchiveLimits>;
}

export interface StageLibraryBackupArchiveOptions extends LibraryBackupArchiveReadOptions {
  readonly stagingDir: string;
}

export interface LibraryBackupSaveFilter {
  readonly name: string;
  readonly extensions: readonly string[];
}

export interface LibraryBackupSavePickerOptions {
  readonly defaultPath: string;
  readonly title: string;
  readonly filters: readonly LibraryBackupSaveFilter[];
}

export type LibraryBackupSavePicker = (
  options: LibraryBackupSavePickerOptions,
) => Promise<string | null>;

export type LibraryBackupSyncHold = <T>(task: () => Promise<T>) => Promise<T>;

export interface ExportLibraryBackupOptions {
  readonly source: LibraryBackupStoragePort;
  readonly pickSavePath: LibraryBackupSavePicker;
  readonly documentsDir: string;
  readonly appVersion: string;
  readonly now?: () => Date;
  readonly withSyncHold?: LibraryBackupSyncHold;
}

type CoverExtension = (typeof BOOK_COVER_EXTENSIONS)[number];

const COVER_EXTENSION_SET = new Set<string>(BOOK_COVER_EXTENSIONS);
const SHA256_RE = /^[a-f0-9]{64}$/;
const EPUB_BLOB_PATH_RE = /^blobs\/epubs\/([a-f0-9]{64})\.epub$/;
const COVER_BLOB_PATH_RE = /^blobs\/covers\/([a-f0-9]{64})\.([a-z0-9]+)$/;
const VOICE_BLOB_PATH_RE = /^blobs\/voices\/([a-f0-9]{64})\.wav$/;
const NEWER_FORMAT_MESSAGE =
  "This backup was created by a newer version of Tranquility. Update Tranquility to restore it.";
const STAGING_UNAVAILABLE_MESSAGE = "The backup couldn't be staged on this Mac.";
const UNAVAILABLE_ARCHIVE_MESSAGE = "The backup file couldn't be opened.";
const GENERIC_CORRUPT_MESSAGE = "This backup is damaged or incomplete.";
const PENDING_BLOBS_MESSAGE =
  "Some book or voice files are still downloading. Finish downloading them before backing up.";
const EXPORT_FAILED_MESSAGE = "Couldn't save the Library backup. Try again.";

class BackupValidationFailure extends Error {
  constructor(
    readonly reason: LibraryBackupInvalidReason,
    message: string,
  ) {
    super(message);
    this.name = "BackupValidationFailure";
  }
}

class NewerFormatFailure extends Error {
  constructor(readonly formatVersion: number) {
    super(NEWER_FORMAT_MESSAGE);
    this.name = "NewerFormatFailure";
  }
}

class StagingIoFailure extends Error {
  constructor() {
    super(STAGING_UNAVAILABLE_MESSAGE);
    this.name = "StagingIoFailure";
  }
}

class PendingBackupBlobsError extends Error {
  constructor() {
    super(PENDING_BLOBS_MESSAGE);
    this.name = "PendingBackupBlobsError";
  }
}

interface ArchiveEntryFact {
  readonly bytes: number;
  readonly sha256: string;
  readonly buffer?: Buffer;
  readonly tempPath?: string;
}

interface BlobEntryFact extends ArchiveEntryFact {
  readonly kind: LibraryBackupBlobKind;
  readonly sha256FromPath: string;
  readonly ext?: string;
}

type EntryClassification =
  | { readonly type: "manifest" }
  | { readonly type: "records" }
  | {
      readonly type: "blob";
      readonly kind: LibraryBackupBlobKind;
      readonly sha256: string;
      readonly ext?: string;
    };

function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function resolveLimits(limits?: Partial<LibraryBackupArchiveLimits>): LibraryBackupArchiveLimits {
  return {
    maxEntries: limits?.maxEntries ?? DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxEntries,
    maxArchiveBytes:
      limits?.maxArchiveBytes ?? DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxArchiveBytes,
    maxManifestBytes:
      limits?.maxManifestBytes ?? DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxManifestBytes,
    maxRecordsBytes:
      limits?.maxRecordsBytes ?? DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxRecordsBytes,
    maxBlobBytes: limits?.maxBlobBytes ?? DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxBlobBytes,
    maxTotalBytes: limits?.maxTotalBytes ?? DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxTotalBytes,
    maxCompressionRatio:
      limits?.maxCompressionRatio ?? DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxCompressionRatio,
  };
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function blobArchivePath(kind: LibraryBackupBlobKind, sha256: string, ext?: string): string {
  if (!SHA256_RE.test(sha256)) {
    throw new Error("Invalid backup blob digest.");
  }
  if (kind === "epub") {
    return `blobs/epubs/${sha256}.epub`;
  }
  if (kind === "voice") {
    return `blobs/voices/${sha256}.wav`;
  }
  if (!ext || !COVER_EXTENSION_SET.has(ext)) {
    throw new Error("Unsupported backup cover extension.");
  }
  return `blobs/covers/${sha256}.${ext}`;
}

function classifyEntryName(fileName: string): EntryClassification | null {
  if (fileName === LIBRARY_BACKUP_MANIFEST_FILE_NAME) {
    return { type: "manifest" };
  }
  if (fileName === LIBRARY_BACKUP_RECORDS_FILE_NAME) {
    return { type: "records" };
  }
  const epubMatch = EPUB_BLOB_PATH_RE.exec(fileName);
  if (epubMatch?.[1]) {
    return { type: "blob", kind: "epub", sha256: epubMatch[1] };
  }
  const coverMatch = COVER_BLOB_PATH_RE.exec(fileName);
  if (coverMatch?.[1] && coverMatch[2] && COVER_EXTENSION_SET.has(coverMatch[2])) {
    return { type: "blob", kind: "cover", sha256: coverMatch[1], ext: coverMatch[2] };
  }
  const voiceMatch = VOICE_BLOB_PATH_RE.exec(fileName);
  if (voiceMatch?.[1]) {
    return { type: "blob", kind: "voice", sha256: voiceMatch[1] };
  }
  return null;
}

function sortRecordsById<T extends { readonly id: string }>(records: readonly T[]): T[] {
  return [...records].sort((a, b) => compareCodePoints(a.id, b.id));
}

function sortAndValidateRecords(input: SyncRecords): LibraryBackupRecords {
  const parsed = LibraryBackupRecordsSchema.parse({
    books: input.books,
    collections: input.collections,
    bookCollections: input.bookCollections,
    highlights: input.highlights,
    notes: input.notes,
    bookmarks: input.bookmarks,
    highlightPalette: input.highlightPalette,
    narrationSettings: input.narrationSettings,
    pronunciationEntries: input.pronunciationEntries,
    spokenPlaces: input.spokenPlaces,
    voices: input.voices,
  });
  return {
    books: sortRecordsById(parsed.books),
    collections: sortRecordsById(parsed.collections),
    bookCollections: sortRecordsById(parsed.bookCollections),
    highlights: sortRecordsById(parsed.highlights),
    notes: sortRecordsById(parsed.notes),
    bookmarks: sortRecordsById(parsed.bookmarks),
    highlightPalette: sortRecordsById(parsed.highlightPalette),
    narrationSettings: sortRecordsById(parsed.narrationSettings),
    pronunciationEntries: sortRecordsById(parsed.pronunciationEntries),
    spokenPlaces: sortRecordsById(parsed.spokenPlaces),
    voices: sortRecordsById(parsed.voices),
  };
}

function buildRequiredBlobs(
  records: LibraryBackupRecords,
): Map<string, { kind: LibraryBackupBlobKind; sha256: string; ext?: string }> {
  const required = new Map<string, { kind: LibraryBackupBlobKind; sha256: string; ext?: string }>();
  for (const book of records.books) {
    if (book.deletedAt !== null) {
      continue;
    }
    const epubPath = blobArchivePath("epub", book.epubSha256);
    required.set(epubPath, { kind: "epub", sha256: book.epubSha256 });
    if (book.coverSha256 !== null && book.coverExt !== null) {
      const coverPath = blobArchivePath("cover", book.coverSha256, book.coverExt);
      required.set(coverPath, {
        kind: "cover",
        sha256: book.coverSha256,
        ext: book.coverExt,
      });
    }
  }
  for (const voice of records.voices) {
    if (voice.deletedAt !== null) {
      continue;
    }
    const voicePath = blobArchivePath("voice", voice.audioSha256);
    if (!required.has(voicePath)) {
      required.set(voicePath, { kind: "voice", sha256: voice.audioSha256 });
    }
  }
  return required;
}

const BLOB_KIND_ORDER: Record<LibraryBackupBlobKind, number> = { epub: 0, cover: 1, voice: 2 };

function compareBlobDescriptors(
  a: { kind: LibraryBackupBlobKind; sha256: string; ext?: string },
  b: { kind: LibraryBackupBlobKind; sha256: string; ext?: string },
): number {
  if (a.kind !== b.kind) {
    return BLOB_KIND_ORDER[a.kind] - BLOB_KIND_ORDER[b.kind];
  }
  return compareCodePoints(a.sha256, b.sha256) || compareCodePoints(a.ext ?? "", b.ext ?? "");
}

function toManifestBlobEntry(blob: {
  readonly kind: LibraryBackupBlobKind;
  readonly sha256: string;
  readonly ext?: string;
  readonly sourcePath: string;
  readonly bytes: number;
  readonly archivePath: string;
}): LibraryBackupBlobEntry {
  if (blob.kind === "epub") {
    return {
      kind: "epub",
      path: blob.archivePath,
      sha256: blob.sha256,
      bytes: blob.bytes,
    };
  }
  if (blob.kind === "voice") {
    return {
      kind: "voice",
      path: blob.archivePath,
      sha256: blob.sha256,
      bytes: blob.bytes,
    };
  }
  if (!blob.ext) {
    throw new Error("Cover backup blob is missing its extension.");
  }
  return {
    kind: "cover",
    path: blob.archivePath,
    sha256: blob.sha256,
    bytes: blob.bytes,
    ext: blob.ext as CoverExtension,
  };
}

async function writeLibraryBackupArchiveFile(options: {
  readonly targetPath: string;
  readonly records: LibraryBackupRecords;
  readonly blobs: readonly {
    readonly kind: LibraryBackupBlobKind;
    readonly sha256: string;
    readonly ext?: string;
    readonly sourcePath: string;
    readonly bytes: number;
    readonly archivePath: string;
  }[];
  readonly createdAt: string;
  readonly appVersion: string;
}): Promise<LibraryBackupManifest> {
  const recordsText = `${JSON.stringify(options.records, null, 2)}\n`;
  const recordsBytes = Buffer.from(recordsText, "utf8");
  const sortedBlobs = [...options.blobs].sort((a, b) =>
    compareBlobDescriptors(
      { kind: a.kind, sha256: a.sha256, ext: a.ext },
      { kind: b.kind, sha256: b.sha256, ext: b.ext },
    ),
  );
  const manifest = LibraryBackupManifestSchema.parse({
    format: LIBRARY_BACKUP_FORMAT,
    formatVersion: LIBRARY_BACKUP_FORMAT_VERSION,
    createdAt: options.createdAt,
    appVersion: options.appVersion,
    records: {
      path: LIBRARY_BACKUP_RECORDS_FILE_NAME,
      bytes: recordsBytes.length,
      sha256: sha256Hex(recordsBytes),
    },
    blobs: sortedBlobs.map((blob) => toManifestBlobEntry(blob)),
  });
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  const mtime = new Date(options.createdAt);
  if (Number.isNaN(mtime.getTime())) {
    throw new Error("Invalid backup creation time.");
  }

  const zip = Object.assign(new YazlZipFile(), { errored: false });
  const zipOutputStream = requireReadableZipStream(zip.outputStream);
  const output = createWriteStream(options.targetPath, { flags: "wx", mode: 0o600 });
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
    const pipePromise = pipeline(zipOutputStream, output);
    pipePromise.then(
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
      zip.addBuffer(manifestBytes, LIBRARY_BACKUP_MANIFEST_FILE_NAME, entryOptions);
      zip.addBuffer(recordsBytes, LIBRARY_BACKUP_RECORDS_FILE_NAME, entryOptions);
      for (const blob of sortedBlobs) {
        zip.addFile(blob.sourcePath, blob.archivePath, entryOptions);
      }
      zip.end();
    } catch (error) {
      fail(error);
    }
  });
  return manifest;
}

function isMissingFileError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

function isMissingSourceBlobError(error: unknown, sourcePaths: readonly string[]): boolean {
  if (!isMissingFileError(error)) {
    return false;
  }
  const failingPath = (error as NodeJS.ErrnoException | undefined)?.path;
  return typeof failingPath === "string" && sourcePaths.includes(failingPath);
}

function isUnavailableOpenError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "EACCES" || code === "EPERM" || code === "ENOTDIR";
}

function normalizeZipTargetPath(targetPath: string): string {
  return targetPath.toLowerCase().endsWith(".zip") ? targetPath : `${targetPath}.zip`;
}

function exportError(
  reason: "pending-blobs" | "failed",
  message: string,
): LibraryBackupExportResult {
  return { status: "error", reason, message };
}

/**
 * Produces a portable Library backup archive through the injected save picker
 * and sync hold hook. Never touches Electron dialogs or persisted sync settings.
 */
export async function exportLibraryBackup(
  options: ExportLibraryBackupOptions,
): Promise<LibraryBackupExportResult> {
  let nowDate: Date;
  try {
    nowDate = options.now ? options.now() : new Date();
    if (!(nowDate instanceof Date) || Number.isNaN(nowDate.getTime())) {
      return exportError("failed", EXPORT_FAILED_MESSAGE);
    }
  } catch {
    return exportError("failed", EXPORT_FAILED_MESSAGE);
  }
  const createdAt = nowDate.toISOString();
  const defaultPath = join(
    options.documentsDir,
    `tranquility-library-backup-${createdAt.slice(0, 10)}.zip`,
  );

  let selectedPath: string | null;
  try {
    selectedPath = await options.pickSavePath({
      defaultPath,
      title: "Export Library Backup",
      filters: [{ name: "Tranquility Library Backup", extensions: ["zip"] }],
    });
  } catch {
    return exportError("failed", EXPORT_FAILED_MESSAGE);
  }
  if (!selectedPath) {
    return { status: "cancelled" };
  }
  const targetPath = normalizeZipTargetPath(selectedPath);
  const hold: LibraryBackupSyncHold = options.withSyncHold ?? (async (task) => task());

  try {
    return await hold(async () => {
      let tempPath: string | null = null;
      try {
        const source = options.source.readLibraryBackupSource();
        const records = sortAndValidateRecords(source.records);
        const requiredBlobs = buildRequiredBlobs(records);

        const sourceByArchivePath = new Map<string, string>();
        for (const blob of source.blobs) {
          const archivePath = blobArchivePath(blob.kind, blob.sha256, blob.ext);
          if (!requiredBlobs.has(archivePath) || sourceByArchivePath.has(archivePath)) {
            continue;
          }
          sourceByArchivePath.set(archivePath, blob.path);
        }

        const blobsToArchive: Array<{
          kind: LibraryBackupBlobKind;
          sha256: string;
          ext?: string;
          sourcePath: string;
          bytes: number;
          archivePath: string;
        }> = [];
        const sortedRequired = [...requiredBlobs.entries()].sort(([, a], [, b]) =>
          compareBlobDescriptors(a, b),
        );
        for (const [archivePath, required] of sortedRequired) {
          const sourcePath = sourceByArchivePath.get(archivePath);
          if (!sourcePath) {
            throw new PendingBackupBlobsError();
          }
          let blobStat: ReturnType<typeof statSync>;
          try {
            blobStat = statSync(sourcePath);
          } catch (error) {
            if (isMissingFileError(error)) {
              throw new PendingBackupBlobsError();
            }
            throw error;
          }
          if (!blobStat.isFile()) {
            throw new PendingBackupBlobsError();
          }
          blobsToArchive.push({
            ...required,
            sourcePath,
            bytes: blobStat.size,
            archivePath,
          });
        }

        tempPath = join(
          dirname(targetPath),
          `.${basename(targetPath)}.${process.pid}.${randomUUID()}.tmp`,
        );
        try {
          await writeLibraryBackupArchiveFile({
            targetPath: tempPath,
            records,
            blobs: blobsToArchive,
            createdAt,
            appVersion: options.appVersion,
          });
        } catch (error) {
          if (
            isMissingSourceBlobError(
              error,
              blobsToArchive.map((blob) => blob.sourcePath),
            )
          ) {
            throw new PendingBackupBlobsError();
          }
          throw error;
        }
        renameSync(tempPath, targetPath);
        tempPath = null;
        return { status: "exported" };
      } catch (error) {
        if (tempPath) {
          try {
            rmSync(tempPath, { force: true });
          } catch {
            // Best-effort cleanup of the hidden temp archive on failure.
          }
        }
        if (error instanceof PendingBackupBlobsError) {
          return exportError("pending-blobs", PENDING_BLOBS_MESSAGE);
        }
        return exportError("failed", EXPORT_FAILED_MESSAGE);
      }
    });
  } catch {
    return exportError("failed", EXPORT_FAILED_MESSAGE);
  }
}

function openZipForValidation(archivePath: string): Promise<ZipFile> {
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
          reject(error ?? new Error("Could not open archive."));
          return;
        }
        resolve(zip);
      },
    );
  });
}

function validateEntryPolicy(entry: Entry): EntryClassification {
  const fileName = entry.fileName;
  const unixType = (entry.externalFileAttributes >>> 16) & 0o170000;
  const isDirectory =
    fileName.endsWith("/") || unixType === 0o040000 || (entry.externalFileAttributes & 0x10) !== 0;
  if (isDirectory) {
    throw new BackupValidationFailure("directory-entry", "The backup contains a directory entry.");
  }
  if (
    fileName.length === 0 ||
    fileName.includes("\0") ||
    fileName.includes("\\") ||
    fileName.startsWith("/") ||
    /^[A-Za-z]:/.test(fileName)
  ) {
    throw new BackupValidationFailure("unsafe-entry", "The backup contains an unsafe file name.");
  }
  const segments = fileName.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new BackupValidationFailure("unsafe-entry", "The backup contains an unsafe file name.");
  }
  if (unixType !== 0 && unixType !== 0o100000) {
    throw new BackupValidationFailure(
      "unsafe-entry",
      "The backup contains an unsupported file type.",
    );
  }
  if (entry.isEncrypted()) {
    throw new BackupValidationFailure("encrypted-entry", "The backup contains encrypted entries.");
  }
  if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) {
    throw new BackupValidationFailure(
      "unsupported-compression",
      "The backup uses unsupported compression.",
    );
  }
  const classification = classifyEntryName(fileName);
  if (!classification) {
    throw new BackupValidationFailure(
      "unexpected-entry",
      "The backup contains an unexpected file.",
    );
  }
  return classification;
}

function readEntryData(
  zip: ZipFile,
  entry: Entry,
  options: {
    readonly maxBytes: number;
    readonly collect: boolean;
    readonly tempPath?: string;
  },
): Promise<ArchiveEntryFact> {
  return new Promise<ArchiveEntryFact>((resolve, reject) => {
    let settled = false;
    const finish = (error: unknown, fact?: ArchiveEntryFact): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (error) {
        reject(error);
      } else if (fact) {
        resolve(fact);
      }
    };

    const hash = createHash("sha256");
    const chunks: Buffer[] = [];
    let total = 0;
    const transform = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        total += chunk.length;
        if (total > options.maxBytes) {
          callback(
            new BackupValidationFailure(
              "limit-exceeded",
              "The backup contains an oversized entry.",
            ),
          );
          return;
        }
        if (total > entry.uncompressedSize) {
          callback(
            new BackupValidationFailure(
              "declared-size-mismatch",
              "The backup does not match its declared size.",
            ),
          );
          return;
        }
        hash.update(chunk);
        if (options.collect) {
          chunks.push(Buffer.from(chunk));
        }
        callback(null, chunk);
      },
    });

    let destination: Writable;
    let stagingError = false;
    if (options.tempPath) {
      let fd: number;
      try {
        fd = openSync(options.tempPath, "wx", 0o600);
      } catch {
        finish(new StagingIoFailure());
        return;
      }
      const fileStream = createWriteStream(options.tempPath, { fd, autoClose: true });
      fileStream.on("error", () => {
        stagingError = true;
        finish(new StagingIoFailure());
      });
      destination = fileStream;
    } else {
      destination = new Writable({
        write(_chunk, _encoding, callback) {
          callback();
        },
      });
    }

    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) {
        destination.destroy();
        finish(error ?? new Error("Could not read archive entry."));
        return;
      }
      pipeline(stream, transform, destination).then(
        () => {
          if (total !== entry.uncompressedSize) {
            finish(
              new BackupValidationFailure(
                "declared-size-mismatch",
                "The backup does not match its declared size.",
              ),
            );
            return;
          }
          finish(undefined, {
            bytes: total,
            sha256: hash.digest("hex"),
            ...(options.collect ? { buffer: Buffer.concat(chunks) } : {}),
            ...(options.tempPath ? { tempPath: options.tempPath } : {}),
          });
        },
        (pipelineError: unknown) => {
          finish(stagingError ? new StagingIoFailure() : pipelineError);
        },
      );
    });
  });
}

function iterateZipEntries(zip: ZipFile, onEntry: (entry: Entry) => Promise<void>): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    };
    zip.on("error", (error: Error) => finish(error));
    zip.on("entry", (entry: Entry) => {
      onEntry(entry).then(() => {
        if (!settled) {
          zip.readEntry();
        }
      }, finish);
    });
    zip.on("end", () => finish());
    try {
      zip.readEntry();
    } catch (error) {
      finish(error);
    }
  });
}

function decodeUtf8(
  bytes: Buffer,
  failureReason: LibraryBackupInvalidReason,
  message: string,
): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new BackupValidationFailure(failureReason, message);
  }
}

function parseManifestBuffer(buffer: Buffer):
  | { readonly kind: "valid"; readonly manifest: LibraryBackupManifest }
  | {
      readonly kind: "newer-format";
      readonly formatVersion: number;
    } {
  const text = decodeUtf8(buffer, "invalid-json", "The backup manifest is not valid UTF-8.");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BackupValidationFailure("invalid-json", "The backup manifest is not valid JSON.");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new BackupValidationFailure("invalid-manifest", "The backup manifest is invalid.");
  }
  const record = raw as Record<string, unknown>;
  if (record.format !== LIBRARY_BACKUP_FORMAT) {
    throw new BackupValidationFailure(
      "invalid-format",
      "This file is not a Tranquility Library backup.",
    );
  }
  if (
    typeof record.formatVersion === "number" &&
    Number.isInteger(record.formatVersion) &&
    record.formatVersion > LIBRARY_BACKUP_FORMAT_VERSION
  ) {
    return { kind: "newer-format", formatVersion: record.formatVersion };
  }
  const parsed = LibraryBackupManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new BackupValidationFailure("invalid-manifest", "The backup manifest is invalid.");
  }
  return { kind: "valid", manifest: parsed.data };
}

function parseRecordsBuffer(
  buffer: Buffer,
  formatVersion: 1 | 2 | 3 | 4 | 5 | 6,
): LibraryBackupRecords {
  const text = decodeUtf8(buffer, "invalid-records", "The backup records are not valid UTF-8.");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BackupValidationFailure("invalid-json", "The backup records are not valid JSON.");
  }
  let records: LibraryBackupRecords;
  if (formatVersion === 1) {
    const parsed = LibraryBackupRecordsV1Schema.safeParse(raw);
    if (!parsed.success) {
      throw new BackupValidationFailure("invalid-records", "The backup records are invalid.");
    }
    records = {
      ...parsed.data,
      highlightPalette: createLegacyHighlightPaletteArchiveRecords(),
      narrationSettings: [],
      pronunciationEntries: [],
      spokenPlaces: [],
      voices: [],
    };
  } else if (formatVersion === 2) {
    const parsed = LibraryBackupRecordsV2Schema.safeParse(raw);
    if (!parsed.success) {
      throw new BackupValidationFailure("invalid-records", "The backup records are invalid.");
    }
    records = {
      ...parsed.data,
      highlightPalette: createLegacyHighlightPaletteArchiveRecords(),
      voices: [],
    };
  } else if (formatVersion === 3) {
    const parsed = LibraryBackupRecordsV3Schema.safeParse(raw);
    if (!parsed.success) {
      throw new BackupValidationFailure("invalid-records", "The backup records are invalid.");
    }
    records = {
      ...parsed.data,
      highlightPalette: createLegacyHighlightPaletteArchiveRecords(),
      voices: [],
    };
  } else if (formatVersion === 4) {
    const parsed = LibraryBackupRecordsV4Schema.safeParse(raw);
    if (!parsed.success) {
      throw new BackupValidationFailure("invalid-records", "The backup records are invalid.");
    }
    records = {
      ...parsed.data,
      voices: [],
    };
  } else if (formatVersion === 5) {
    const parsed = LibraryBackupRecordsV5Schema.safeParse(raw);
    if (!parsed.success) {
      throw new BackupValidationFailure("invalid-records", "The backup records are invalid.");
    }
    records = {
      ...parsed.data,
      voices: [],
    };
  } else {
    const parsed = LibraryBackupRecordsSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BackupValidationFailure("invalid-records", "The backup records are invalid.");
    }
    records = parsed.data;
  }
  for (const entityRecords of Object.values(records)) {
    const seenIds = new Set<string>();
    for (const record of entityRecords) {
      if (seenIds.has(record.id)) {
        throw new BackupValidationFailure(
          "duplicate-record",
          "The backup contains duplicate records.",
        );
      }
      seenIds.add(record.id);
    }
  }
  return records;
}

function summarizeRecords(createdAt: string, records: LibraryBackupRecords): LibraryBackupPreview {
  return {
    createdAt,
    books: records.books.filter((book) => book.deletedAt === null).length,
    collections: records.collections.filter((collection) => collection.deletedAt === null).length,
    annotations:
      records.highlights.filter((highlight) => highlight.deletedAt === null).length +
      records.notes.filter((note) => note.deletedAt === null).length +
      records.bookmarks.filter((bookmark) => bookmark.deletedAt === null).length,
  };
}

function validateArchiveFacts(params: {
  readonly manifestFact: ArchiveEntryFact | undefined;
  readonly recordsFact: ArchiveEntryFact | undefined;
  readonly blobFacts: ReadonlyMap<string, BlobEntryFact>;
}): {
  readonly manifest: LibraryBackupManifest;
  readonly records: LibraryBackupRecords;
  readonly summary: LibraryBackupPreview;
  readonly blobFacts: ReadonlyMap<string, BlobEntryFact>;
} {
  if (!params.manifestFact) {
    throw new BackupValidationFailure("missing-entry", "The backup is missing its manifest.");
  }
  if (!params.recordsFact) {
    throw new BackupValidationFailure("missing-entry", "The backup is missing its records.");
  }
  if (!params.manifestFact.buffer || !params.recordsFact.buffer) {
    throw new BackupValidationFailure("corrupt-archive", GENERIC_CORRUPT_MESSAGE);
  }
  const parsedManifest = parseManifestBuffer(params.manifestFact.buffer);
  if (parsedManifest.kind === "newer-format") {
    throw new NewerFormatFailure(parsedManifest.formatVersion);
  }
  const manifest = parsedManifest.manifest;
  if (
    manifest.records.bytes !== params.recordsFact.bytes ||
    manifest.records.sha256 !== params.recordsFact.sha256
  ) {
    throw new BackupValidationFailure(
      manifest.records.bytes !== params.recordsFact.bytes
        ? "declared-size-mismatch"
        : "checksum-mismatch",
      "The backup does not match its manifest.",
    );
  }
  const records = parseRecordsBuffer(params.recordsFact.buffer, manifest.formatVersion);

  const manifestBlobs = new Map(manifest.blobs.map((blob) => [blob.path, blob]));
  for (const blobPath of params.blobFacts.keys()) {
    if (!manifestBlobs.has(blobPath)) {
      throw new BackupValidationFailure("extra-blob", "The backup contains an undeclared file.");
    }
  }
  for (const blob of manifest.blobs) {
    const fact = params.blobFacts.get(blob.path);
    if (!fact) {
      throw new BackupValidationFailure("missing-blob", "The backup is missing a declared file.");
    }
    if (fact.bytes !== blob.bytes) {
      throw new BackupValidationFailure(
        "declared-size-mismatch",
        "The backup does not match its declared size.",
      );
    }
    if (fact.sha256 !== blob.sha256 || fact.sha256FromPath !== fact.sha256) {
      throw new BackupValidationFailure(
        "checksum-mismatch",
        "The backup failed its integrity check.",
      );
    }
  }

  const requiredBlobs = buildRequiredBlobs(records);
  for (const requiredPath of requiredBlobs.keys()) {
    if (!manifestBlobs.has(requiredPath)) {
      throw new BackupValidationFailure("missing-blob", "The backup is missing a required file.");
    }
  }
  for (const manifestPath of manifestBlobs.keys()) {
    if (!requiredBlobs.has(manifestPath)) {
      throw new BackupValidationFailure("extra-blob", "The backup contains an unreferenced file.");
    }
  }
  return {
    manifest,
    records,
    summary: summarizeRecords(manifest.createdAt, records),
    blobFacts: params.blobFacts,
  };
}

function stagingBlobPath(
  stagingDir: string,
  kind: LibraryBackupBlobKind,
  sha256: string,
  ext?: string,
): string {
  if (kind === "epub") {
    return join(stagingDir, "blobs", "epubs", `${sha256}.epub`);
  }
  if (kind === "voice") {
    return join(stagingDir, "blobs", "voices", `${sha256}.wav`);
  }
  if (!ext || !COVER_EXTENSION_SET.has(ext)) {
    throw new StagingIoFailure();
  }
  return join(stagingDir, "blobs", "covers", `${sha256}.${ext}`);
}

async function processLibraryBackupArchive(
  archivePath: string,
  options: LibraryBackupArchiveReadOptions,
  stagingDir?: string,
): Promise<LibraryBackupStagingResult> {
  const limits = resolveLimits(options.limits);

  let archiveStat: ReturnType<typeof statSync>;
  try {
    archiveStat = statSync(archivePath);
  } catch {
    return { status: "unavailable", message: UNAVAILABLE_ARCHIVE_MESSAGE };
  }
  if (!archiveStat.isFile()) {
    return { status: "unavailable", message: UNAVAILABLE_ARCHIVE_MESSAGE };
  }
  if (!Number.isSafeInteger(archiveStat.size) || archiveStat.size > limits.maxArchiveBytes) {
    return {
      status: "invalid",
      reason: "limit-exceeded",
      message: "The backup archive is too large.",
    };
  }

  let zip: ZipFile;
  try {
    zip = await openZipForValidation(archivePath);
  } catch (error) {
    if (isUnavailableOpenError(error)) {
      return { status: "unavailable", message: UNAVAILABLE_ARCHIVE_MESSAGE };
    }
    return {
      status: "invalid",
      reason: "corrupt-archive",
      message: GENERIC_CORRUPT_MESSAGE,
    };
  }

  const tempPaths: string[] = [];
  let createdStagingRoot = false;
  const cleanupTemps = (): void => {
    for (const tempPath of tempPaths) {
      try {
        rmSync(tempPath, { force: true });
      } catch {
        // Best-effort cleanup of staging temp files.
      }
    }
  };

  let entryCount = 0;
  let declaredTotal = 0;
  const seenNames = new Set<string>();
  let manifestFact: ArchiveEntryFact | undefined;
  let recordsFact: ArchiveEntryFact | undefined;
  const blobFacts = new Map<string, BlobEntryFact>();

  try {
    await iterateZipEntries(zip, async (entry) => {
      entryCount += 1;
      if (entryCount > limits.maxEntries) {
        throw new BackupValidationFailure(
          "limit-exceeded",
          "The backup contains too many entries.",
        );
      }
      const classification = validateEntryPolicy(entry);
      if (seenNames.has(entry.fileName)) {
        throw new BackupValidationFailure(
          "duplicate-entry",
          "The backup contains duplicate entries.",
        );
      }
      seenNames.add(entry.fileName);

      const { uncompressedSize, compressedSize } = entry;
      if (
        !Number.isSafeInteger(uncompressedSize) ||
        uncompressedSize < 0 ||
        !Number.isSafeInteger(compressedSize) ||
        compressedSize < 0
      ) {
        throw new BackupValidationFailure("limit-exceeded", "The backup entry size is invalid.");
      }
      const entryCap =
        classification.type === "manifest"
          ? limits.maxManifestBytes
          : classification.type === "records"
            ? limits.maxRecordsBytes
            : classification.kind === "voice"
              ? Math.min(limits.maxBlobBytes, MAX_CUSTOM_VOICE_WAV_BYTES)
              : limits.maxBlobBytes;
      if (uncompressedSize > entryCap) {
        throw new BackupValidationFailure(
          "limit-exceeded",
          "The backup contains an oversized entry.",
        );
      }
      declaredTotal += uncompressedSize;
      if (!Number.isSafeInteger(declaredTotal) || declaredTotal > limits.maxTotalBytes) {
        throw new BackupValidationFailure("limit-exceeded", "The backup is too large.");
      }
      if (
        uncompressedSize > 0 &&
        (compressedSize === 0 || uncompressedSize / compressedSize > limits.maxCompressionRatio)
      ) {
        throw new BackupValidationFailure(
          "compression-ratio",
          "The backup has an unsafe compression ratio.",
        );
      }

      let tempPath: string | undefined;
      if (classification.type === "blob" && stagingDir) {
        if (!existsSync(stagingDir)) {
          try {
            mkdirSync(stagingDir, { recursive: true });
            createdStagingRoot = true;
          } catch {
            throw new StagingIoFailure();
          }
        }
        tempPath = join(stagingDir, `.tranquility-backup-${randomUUID()}.tmp`);
        tempPaths.push(tempPath);
      }

      const fact = await readEntryData(zip, entry, {
        maxBytes: entryCap,
        collect: classification.type !== "blob" || classification.kind === "voice",
        ...(tempPath ? { tempPath } : {}),
      });

      if (classification.type === "manifest") {
        manifestFact = fact;
        if (fact.buffer) {
          const earlyManifest = parseManifestBuffer(fact.buffer);
          if (earlyManifest.kind === "newer-format") {
            throw new NewerFormatFailure(earlyManifest.formatVersion);
          }
        }
      } else if (classification.type === "records") {
        recordsFact = fact;
      } else {
        let blobFact: ArchiveEntryFact = fact;
        if (classification.kind === "voice") {
          try {
            if (!fact.buffer) {
              throw new Error("Missing voice audio bytes.");
            }
            validateCustomVoiceWav(fact.buffer);
          } catch {
            throw new BackupValidationFailure(
              "invalid-voice-audio",
              "The backup contains an invalid Custom Voice audio file.",
            );
          }
          // Validate one voice entry at a time without retaining audio bytes for the whole archive.
          blobFact = {
            bytes: fact.bytes,
            sha256: fact.sha256,
            ...(fact.tempPath ? { tempPath: fact.tempPath } : {}),
          };
        }
        blobFacts.set(entry.fileName, {
          ...blobFact,
          kind: classification.kind,
          sha256FromPath: classification.sha256,
          ...(classification.ext ? { ext: classification.ext } : {}),
        });
      }
    });

    const validated = validateArchiveFacts({ manifestFact, recordsFact, blobFacts });
    const stagedBlobs: StagedLibraryBackupBlob[] = [];
    if (stagingDir) {
      const finalizedPaths: string[] = [];
      try {
        const sortedFacts = [...blobFacts.entries()].sort(([, a], [, b]) =>
          compareBlobDescriptors(
            { kind: a.kind, sha256: a.sha256FromPath, ext: a.ext },
            { kind: b.kind, sha256: b.sha256FromPath, ext: b.ext },
          ),
        );
        for (const [, fact] of sortedFacts) {
          const finalPath = stagingBlobPath(stagingDir, fact.kind, fact.sha256FromPath, fact.ext);
          try {
            mkdirSync(dirname(finalPath), { recursive: true });
            if (!fact.tempPath) {
              throw new StagingIoFailure();
            }
            renameSync(fact.tempPath, finalPath);
          } catch (error) {
            if (error instanceof StagingIoFailure) {
              throw error;
            }
            throw new StagingIoFailure();
          }
          finalizedPaths.push(finalPath);
          stagedBlobs.push({
            kind: fact.kind,
            sha256: fact.sha256FromPath,
            ...(fact.ext ? { ext: fact.ext } : {}),
            bytes: fact.bytes,
            path: finalPath,
          });
        }
      } catch (error) {
        for (const path of finalizedPaths) {
          try {
            rmSync(path, { force: true });
          } catch {
            // Best-effort cleanup of staged blobs on failure.
          }
        }
        throw error;
      }
    }

    return {
      status: "valid",
      manifest: validated.manifest,
      records: validated.records,
      summary: validated.summary,
      stagedBlobs,
    };
  } catch (error) {
    cleanupTemps();
    if (createdStagingRoot && stagingDir) {
      try {
        rmSync(stagingDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup of a staging directory created for this attempt.
      }
    }
    if (error instanceof NewerFormatFailure) {
      return {
        status: "newer-format",
        formatVersion: error.formatVersion,
        message: error.message,
      };
    }
    if (error instanceof StagingIoFailure) {
      return { status: "unavailable", message: STAGING_UNAVAILABLE_MESSAGE };
    }
    if (error instanceof BackupValidationFailure) {
      return { status: "invalid", reason: error.reason, message: error.message };
    }
    return {
      status: "invalid",
      reason: "corrupt-archive",
      message: GENERIC_CORRUPT_MESSAGE,
    };
  } finally {
    try {
      zip.close();
    } catch {
      // Ignore close errors after a failed archive read.
    }
  }
}

export async function validateLibraryBackupArchive(
  archivePath: string,
  options: LibraryBackupArchiveReadOptions = {},
): Promise<LibraryBackupValidationResult> {
  const result = await processLibraryBackupArchive(archivePath, options);
  if (result.status !== "valid") {
    return result;
  }
  return {
    status: "valid",
    manifest: result.manifest,
    records: result.records,
    summary: result.summary,
  };
}

export async function stageLibraryBackupArchive(
  archivePath: string,
  options: StageLibraryBackupArchiveOptions,
): Promise<LibraryBackupStagingResult> {
  return processLibraryBackupArchive(archivePath, options, options.stagingDir);
}
