import { createWriteStream, mkdtempSync, rmSync } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { XMLParser } from "fast-xml-parser";
import yauzl, { type Entry, type ZipFile } from "yauzl";
import { ZipFile as YazlZipFile } from "yazl";

const MAX_XML_BYTES = 2 * 1024 * 1024;
const MAX_COVER_BYTES = 20 * 1024 * 1024;
const EPUB_MIMETYPE = "application/epub+zip";
const DETERMINISTIC_ZIP_MTIME = new Date(1980, 0, 1, 0, 0, 0);
const FONT_OBFUSCATION_ALGORITHMS = new Set([
  "http://www.idpf.org/2008/embedding",
  "http://ns.adobe.com/pdf/enc#RC",
]);

const MEDIA_TYPE_EXT: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  trimValues: true,
});

export class EpubParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EpubParseError";
  }
}

export interface ParsedEpubCover {
  bytes: Uint8Array;
  ext: string;
}

export interface ParsedEpub {
  title: string;
  author: string;
  category: string;
  language: string;
  cover: ParsedEpubCover | null;
}

interface ManifestItem {
  id: string;
  href: string;
  mediaType: string;
  properties: string[];
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

function readXmlText(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number") {
    return String(value);
  }
  if (value && typeof value === "object" && "#text" in value) {
    return readXmlText((value as { "#text": unknown })["#text"]);
  }
  return null;
}

function firstXmlText(value: unknown): string | null {
  for (const item of asArray(value)) {
    const text = readXmlText(item);
    if (text) {
      return text;
    }
  }
  return null;
}

function resolveZipRelativePath(baseDir: string, href: string): string {
  const rawHref = href.split("#")[0] ?? href;
  let cleanHref: string;
  try {
    cleanHref = decodeURIComponent(rawHref);
  } catch {
    throw new EpubParseError(`Invalid percent-encoded archive path: ${href}`);
  }
  const joined = baseDir === "." || baseDir === "" ? cleanHref : posix.join(baseDir, cleanHref);
  const normalized = posix.normalize(joined);
  if (normalized.startsWith("..") || posix.isAbsolute(normalized)) {
    throw new EpubParseError(`Invalid archive path: ${href}`);
  }
  return normalized;
}

function inferCoverExt(mediaType: string, href: string): string | null {
  const mapped = MEDIA_TYPE_EXT[mediaType.toLowerCase()];
  if (mapped) {
    return mapped;
  }
  const extMatch = /\.([a-z0-9]+)(?:$|\?)/i.exec(href);
  const ext = extMatch?.[1]?.toLowerCase();
  if (ext === "jpeg") {
    return "jpg";
  }
  if (ext === "jpg" || ext === "png" || ext === "webp" || ext === "gif") {
    return ext;
  }
  return null;
}

async function indexZipEntries(zip: ZipFile): Promise<Map<string, Entry>> {
  const entries = new Map<string, Entry>();
  await new Promise<void>((resolve, reject) => {
    zip.on("entry", (entry: Entry) => {
      entries.set(entry.fileName, entry);
      zip.readEntry();
    });
    zip.on("end", () => resolve());
    zip.on("error", (err: Error) => {
      reject(new EpubParseError(`Corrupt EPUB archive: ${err.message}`));
    });
    zip.readEntry();
  });
  return entries;
}

async function openZipIndex(filePath: string): Promise<{
  zip: ZipFile;
  entries: Map<string, Entry>;
}> {
  const zip = await new Promise<ZipFile>((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, autoClose: false }, (err, opened) => {
      if (err || !opened) {
        reject(new EpubParseError(`Invalid EPUB archive: ${err?.message ?? "unable to open"}`));
        return;
      }
      resolve(opened);
    });
  });

  try {
    return { zip, entries: await indexZipEntries(zip) };
  } catch (err) {
    zip.close();
    throw err;
  }
}

interface DirectoryFileEntry {
  archivePath: string;
  sourcePath: string;
}

type DeterministicZipEntry =
  | { archivePath: string; bytes: Buffer; compress: boolean }
  | { archivePath: string; sourcePath: string; compress: boolean };

function directoryReadError(err: unknown): EpubParseError {
  if (err instanceof EpubParseError) {
    return err;
  }
  const detail = err instanceof Error ? err.message : "unknown error";
  return new EpubParseError(`Unable to read EPUB directory: ${detail}`);
}

function archiveBuildError(err: unknown): EpubParseError {
  if (err instanceof EpubParseError) {
    return err;
  }
  const detail = err instanceof Error ? err.message : "unknown error";
  return new EpubParseError(`Unable to build EPUB archive: ${detail}`);
}

async function hasRegularContainerFile(directoryPath: string): Promise<boolean> {
  try {
    const metaInf = await lstat(join(directoryPath, "META-INF"));
    if (!metaInf.isDirectory()) {
      return false;
    }
    const container = await lstat(join(directoryPath, "META-INF", "container.xml"));
    return container.isFile();
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      return false;
    }
    throw directoryReadError(err);
  }
}

async function collectDirectoryFiles(
  currentDir: string,
  archivePrefix: string,
  files: DirectoryFileEntry[],
): Promise<void> {
  let names: string[];
  try {
    names = await readdir(currentDir);
  } catch (err) {
    throw directoryReadError(err);
  }

  for (const name of names) {
    const archivePath = archivePrefix === "" ? name : posix.join(archivePrefix, name);
    const normalized = posix.normalize(archivePath);
    if (
      normalized === "." ||
      normalized === ".." ||
      normalized.startsWith("../") ||
      posix.isAbsolute(normalized)
    ) {
      throw new EpubParseError(`Invalid EPUB directory entry path: ${archivePath}`);
    }
    const sourcePath = join(currentDir, name);
    let stats: Awaited<ReturnType<typeof lstat>>;
    try {
      stats = await lstat(sourcePath);
    } catch (err) {
      throw directoryReadError(err);
    }
    if (stats.isSymbolicLink()) {
      continue;
    }
    if (stats.isDirectory()) {
      await collectDirectoryFiles(sourcePath, normalized, files);
    } else if (stats.isFile()) {
      files.push({ archivePath: normalized, sourcePath });
    }
  }
}

function requireReadableZipStream(stream: NodeJS.ReadableStream): Readable {
  if (!(stream instanceof Readable)) {
    throw new Error("Zip output stream is not a readable stream.");
  }
  return stream;
}

async function writeDeterministicZipFile(
  targetPath: string,
  entries: readonly DeterministicZipEntry[],
): Promise<void> {
  const zip = Object.assign(new YazlZipFile(), { errored: false });
  const zipOutputStream = requireReadableZipStream(zip.outputStream);
  const output = createWriteStream(targetPath, { flags: "wx", mode: 0o600 });
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const fail = (error: unknown) => {
      zip.errored = true;
      zipOutputStream.destroy();
      output.destroy();
      if (settled) {
        return;
      }
      settled = true;
      reject(archiveBuildError(error));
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
    try {
      for (const entry of entries) {
        const options = {
          mtime: DETERMINISTIC_ZIP_MTIME,
          mode: 0o100644,
          compress: entry.compress,
          forceDosTimestamp: true,
        };
        if ("bytes" in entry) {
          zip.addBuffer(entry.bytes, entry.archivePath, options);
        } else {
          zip.addFile(entry.sourcePath, entry.archivePath, options);
        }
      }
      zip.end();
    } catch (error) {
      fail(error);
    }
  });
}

async function packEpubDirectory(directoryPath: string, archivePath: string): Promise<void> {
  if (!(await hasRegularContainerFile(directoryPath))) {
    throw new EpubParseError("EPUB is missing META-INF/container.xml.");
  }

  const files: DirectoryFileEntry[] = [];
  await collectDirectoryFiles(directoryPath, "", files);
  files.sort((left, right) => {
    if (left.archivePath < right.archivePath) {
      return -1;
    }
    if (left.archivePath > right.archivePath) {
      return 1;
    }
    return 0;
  });

  const payloads: DeterministicZipEntry[] = [];
  for (const file of files) {
    if (file.archivePath === "mimetype") {
      continue;
    }
    payloads.push({
      archivePath: file.archivePath,
      sourcePath: file.sourcePath,
      compress: true,
    });
  }

  await writeDeterministicZipFile(archivePath, [
    { archivePath: "mimetype", bytes: Buffer.from(EPUB_MIMETYPE, "utf8"), compress: false },
    ...payloads,
  ]);
}

function readEntryBytes(zip: ZipFile, entry: Entry, maxBytes: number): Promise<Buffer> {
  if (entry.uncompressedSize > maxBytes) {
    return Promise.reject(
      new EpubParseError(`Archive entry exceeds size limit: ${entry.fileName}`),
    );
  }
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err || !stream) {
        reject(new EpubParseError(`Unable to read ${entry.fileName}: ${err?.message ?? "error"}`));
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      stream.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) {
          stream.destroy(new EpubParseError(`Archive entry exceeds size limit: ${entry.fileName}`));
          return;
        }
        chunks.push(chunk);
      });
      stream.on("end", () => resolve(Buffer.concat(chunks)));
      stream.on("error", (streamErr: Error) => {
        reject(
          streamErr instanceof EpubParseError
            ? streamErr
            : new EpubParseError(`Failed reading ${entry.fileName}: ${streamErr.message}`),
        );
      });
    });
  });
}

function assertNotDrmEncrypted(encryptionXml: string): void {
  const parsed = xmlParser.parse(encryptionXml) as {
    encryption?: {
      EncryptedData?:
        | { EncryptionMethod?: { "@_Algorithm"?: string } }
        | Array<{ EncryptionMethod?: { "@_Algorithm"?: string } }>;
    };
  };
  for (const item of asArray(parsed.encryption?.EncryptedData)) {
    const algorithm = item?.EncryptionMethod?.["@_Algorithm"];
    if (!algorithm || !FONT_OBFUSCATION_ALGORITHMS.has(algorithm)) {
      throw new EpubParseError("DRM-encrypted EPUBs are not supported.");
    }
  }
}

function extractRootfilePath(containerXml: string): string {
  const parsed = xmlParser.parse(containerXml) as {
    container?: {
      rootfiles?: {
        rootfile?: { "@_full-path"?: string } | Array<{ "@_full-path"?: string }>;
      };
    };
  };
  const rootfiles = asArray(parsed.container?.rootfiles?.rootfile);
  const fullPath = rootfiles[0]?.["@_full-path"]?.trim();
  if (!fullPath) {
    throw new EpubParseError("EPUB container.xml is missing a package rootfile.");
  }
  return posix.normalize(fullPath);
}

async function parseOpenedEpubZip(zip: ZipFile, entries: Map<string, Entry>): Promise<ParsedEpub> {
  try {
    const encryptionEntry = entries.get("META-INF/encryption.xml");
    if (encryptionEntry) {
      const encryptionXml = (await readEntryBytes(zip, encryptionEntry, MAX_XML_BYTES)).toString(
        "utf8",
      );
      assertNotDrmEncrypted(encryptionXml);
    }

    const containerEntry = entries.get("META-INF/container.xml");
    if (!containerEntry) {
      throw new EpubParseError("EPUB is missing META-INF/container.xml.");
    }
    const containerXml = (await readEntryBytes(zip, containerEntry, MAX_XML_BYTES)).toString(
      "utf8",
    );
    const opfPath = extractRootfilePath(containerXml);
    const opfEntry = entries.get(opfPath);
    if (!opfEntry) {
      throw new EpubParseError(`EPUB package document not found: ${opfPath}`);
    }

    const opfXml = (await readEntryBytes(zip, opfEntry, MAX_XML_BYTES)).toString("utf8");
    const opfDoc = xmlParser.parse(opfXml) as {
      package?: {
        metadata?: {
          title?: unknown;
          creator?: unknown;
          subject?: unknown;
          language?: unknown;
          meta?:
            | { "@_name"?: string; "@_content"?: string }
            | Array<{ "@_name"?: string; "@_content"?: string }>;
        };
        manifest?: {
          item?:
            | {
                "@_id"?: string;
                "@_href"?: string;
                "@_media-type"?: string;
                "@_properties"?: string;
              }
            | Array<{
                "@_id"?: string;
                "@_href"?: string;
                "@_media-type"?: string;
                "@_properties"?: string;
              }>;
        };
        spine?: {
          "@_toc"?: string;
          itemref?: { "@_idref"?: string } | Array<{ "@_idref"?: string }>;
        };
      };
    };

    const pkg = opfDoc.package;
    if (!pkg?.metadata || !pkg.manifest || !pkg.spine) {
      throw new EpubParseError("EPUB package is missing metadata, manifest, or spine.");
    }

    const opfDir = posix.dirname(opfPath);
    const manifestById = new Map<string, ManifestItem>();
    for (const rawItem of asArray(pkg.manifest.item)) {
      const id = rawItem["@_id"]?.trim();
      const href = rawItem["@_href"]?.trim();
      if (!id || !href) {
        continue;
      }
      manifestById.set(id, {
        id,
        href: resolveZipRelativePath(opfDir, href),
        mediaType: rawItem["@_media-type"]?.trim() ?? "",
        properties: (rawItem["@_properties"] ?? "")
          .split(/\s+/)
          .map((token) => token.trim())
          .filter(Boolean),
      });
    }

    const spineRefs = asArray(pkg.spine.itemref)
      .map((ref) => ref["@_idref"]?.trim())
      .filter((id): id is string => Boolean(id));
    if (spineRefs.length === 0) {
      throw new EpubParseError("EPUB spine contains no readable chapters.");
    }
    const hasReadableSpineItem = spineRefs.some((id) => {
      const item = manifestById.get(id);
      return Boolean(item && entries.has(item.href));
    });
    if (!hasReadableSpineItem) {
      throw new EpubParseError("EPUB spine items do not resolve to archive entries.");
    }

    const tocAttrId = pkg.spine["@_toc"]?.trim();
    const hasNavOrNcx = Array.from(manifestById.values()).some((item) => {
      const isNav = item.properties.includes("nav");
      const isNcx =
        item.id === tocAttrId || item.mediaType.toLowerCase() === "application/x-dtbncx+xml";
      return (isNav || isNcx) && entries.has(item.href);
    });
    if (!hasNavOrNcx) {
      throw new EpubParseError("EPUB is missing a valid TOC (nav or NCX).");
    }

    const title = firstXmlText(pkg.metadata.title) ?? "Untitled Book";
    const author = firstXmlText(pkg.metadata.creator) ?? "Unknown Author";
    const category = firstXmlText(pkg.metadata.subject) ?? "General";
    const language = firstXmlText(pkg.metadata.language) ?? "en";

    const metaCoverId = asArray(pkg.metadata.meta)
      .find((meta) => meta["@_name"] === "cover")
      ?.["@_content"]?.trim();

    const manifestItems = Array.from(manifestById.values());
    const coverItem =
      manifestItems.find((item) => item.properties.includes("cover-image")) ??
      (metaCoverId ? manifestById.get(metaCoverId) : undefined) ??
      manifestItems.find(
        (item) =>
          (item.id === "cover" || item.id === "cover-image") &&
          item.mediaType.toLowerCase().startsWith("image/"),
      );

    let cover: ParsedEpubCover | null = null;
    if (coverItem) {
      const coverEntry = entries.get(coverItem.href);
      const ext = inferCoverExt(coverItem.mediaType, coverItem.href);
      if (coverEntry && ext) {
        const bytes = await readEntryBytes(zip, coverEntry, MAX_COVER_BYTES);
        cover = { bytes: new Uint8Array(bytes), ext };
      }
    }

    return { title, author, category, language, cover };
  } finally {
    zip.close();
  }
}

/**
 * Streams and validates an `.epub` archive in the main process, returning normalized metadata and optional cover bytes.
 */
export async function parseEpubFile(filePath: string): Promise<ParsedEpub> {
  const { zip, entries } = await openZipIndex(filePath);
  return parseOpenedEpubZip(zip, entries);
}

export interface ParsedEpubDirectory {
  parsed: ParsedEpub;
  archivePath: string;
  cleanup: () => void;
}

/**
 * Streams an exploded/unpacked EPUB directory into a deterministic standards-valid `.epub` zip
 * file, then validates it with the same parser rules as `parseEpubFile`. Call `cleanup()` when
 * finished with the temporary archive path.
 */
export async function parseEpubDirectory(directoryPath: string): Promise<ParsedEpubDirectory> {
  const tempDir = mkdtempSync(join(tmpdir(), "tranquility-epub-directory-"));
  let cleaned = false;
  const cleanup = (): void => {
    if (cleaned) {
      return;
    }
    cleaned = true;
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup of the temporary archive directory.
    }
  };
  const archivePath = join(tempDir, "package.epub");
  try {
    await packEpubDirectory(directoryPath, archivePath);
    const parsed = await parseEpubFile(archivePath);
    return { parsed, archivePath, cleanup };
  } catch (err) {
    cleanup();
    throw err;
  }
}
