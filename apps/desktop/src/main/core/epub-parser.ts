import { posix } from "node:path";
import { XMLParser } from "fast-xml-parser";
import yauzl, { type Entry, type ZipFile } from "yauzl";

const MAX_XML_BYTES = 2 * 1024 * 1024;
const MAX_COVER_BYTES = 20 * 1024 * 1024;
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

  const entries = new Map<string, Entry>();
  try {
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
  } catch (err) {
    zip.close();
    throw err;
  }

  return { zip, entries };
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

/**
 * Streams and validates an `.epub` archive in the main process, returning normalized metadata and optional cover bytes.
 */
export async function parseEpubFile(filePath: string): Promise<ParsedEpub> {
  const { zip, entries } = await openZipIndex(filePath);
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
