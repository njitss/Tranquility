import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import yauzl, { type Entry } from "yauzl";
import {
  EpubParseError,
  type ParsedEpubDirectory,
  parseEpubDirectory,
  parseEpubFile,
} from "../src/main/core/epub-parser.js";
import { writeExplodedEpubDirectory } from "./helpers/exploded-epub-helper.js";
import { createZipBuffer } from "./helpers/zip-test-helper.js";

const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

interface ReadZipEntry {
  fileName: string;
  compressionMethod: number;
  extraFieldLength: number;
  data: Buffer;
}

function readZipEntries(buffer: Buffer): Promise<ReadZipEntry[]> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (error, zip) => {
      if (error || !zip) {
        reject(error ?? new Error("Unable to open zip buffer"));
        return;
      }
      const entries: ReadZipEntry[] = [];
      zip.on("entry", (entry: Entry) => {
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) {
            zip.close();
            reject(streamError ?? new Error("Unable to read zip entry"));
            return;
          }
          const chunks: Buffer[] = [];
          stream.on("data", (chunk: Buffer) => chunks.push(chunk));
          stream.on("end", () => {
            entries.push({
              fileName: entry.fileName,
              compressionMethod: entry.compressionMethod,
              extraFieldLength: entry.extraFieldLength,
              data: Buffer.concat(chunks),
            });
            zip.readEntry();
          });
          stream.on("error", (readError) => {
            zip.close();
            reject(readError);
          });
        });
      });
      zip.on("end", () => resolve(entries));
      zip.on("error", (zipError) => reject(zipError as Error));
      zip.readEntry();
    });
  });
}

function createExplodedEpubFixtureFiles(
  coverBytes: Uint8Array,
): Array<{ name: string; data: string | Uint8Array }> {
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>The Hobbit</dc:title>
    <dc:creator>J. R. R. Tolkien</dc:creator>
    <dc:subject>Fantasy</dc:subject>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>`;
  return [
    { name: "mimetype", data: "application/epub+zip" },
    { name: "META-INF/container.xml", data: CONTAINER_XML },
    { name: "OEBPS/content.opf", data: opf },
    { name: "OEBPS/nav.xhtml", data: "<html/>" },
    { name: "OEBPS/ch1.xhtml", data: "<html/>" },
    { name: "OEBPS/images/cover.png", data: coverBytes },
    { name: "OEBPS/iTunesMetadata.plist", data: "<plist/>" },
  ];
}

describe("epub-parser", () => {
  const tempDirs: string[] = [];

  function writeTempFile(name: string, content: Buffer | string): string {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-epub-"));
    tempDirs.push(dir);
    const filePath = join(dir, name);
    writeFileSync(filePath, content);
    return filePath;
  }

  function createExplodedDir(
    files: ReadonlyArray<{ name: string; data: Buffer | string }>,
    name = "exploded.epub",
  ): string {
    const parentDir = mkdtempSync(join(tmpdir(), "tranquility-epub-"));
    tempDirs.push(parentDir);
    return writeExplodedEpubDirectory(parentDir, name, files);
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("extracts EPUB 3 metadata and cover-image bytes", async () => {
    const coverBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Meditations</dc:title>
    <dc:creator>Marcus Aurelius</dc:creator>
    <dc:subject>Philosophy</dc:subject>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>`;
    const filePath = writeTempFile(
      "meditations.epub",
      createZipBuffer([
        { name: "mimetype", data: "application/epub+zip" },
        { name: "META-INF/container.xml", data: CONTAINER_XML },
        { name: "OEBPS/content.opf", data: opf },
        { name: "OEBPS/nav.xhtml", data: "<html/>" },
        { name: "OEBPS/ch1.xhtml", data: "<html/>" },
        { name: "OEBPS/images/cover.png", data: coverBytes },
      ]),
    );

    const parsed = await parseEpubFile(filePath);
    expect(parsed.title).toBe("Meditations");
    expect(parsed.author).toBe("Marcus Aurelius");
    expect(parsed.category).toBe("Philosophy");
    expect(parsed.language).toBe("en");
    expect(parsed.cover).toEqual({ bytes: coverBytes, ext: "png" });
  });

  it("extracts EPUB 2 metadata with meta cover and NCX TOC", async () => {
    const coverBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Letters from a Stoic</dc:title>
    <dc:creator>Seneca</dc:creator>
    <dc:subject>Essays</dc:subject>
    <dc:language>la</dc:language>
    <meta name="cover" content="my-cover"/>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="my-cover" href="cover.jpg" media-type="image/jpeg"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
  </spine>
</package>`;
    const filePath = writeTempFile(
      "seneca.epub",
      createZipBuffer([
        { name: "META-INF/container.xml", data: CONTAINER_XML },
        { name: "OEBPS/content.opf", data: opf },
        { name: "OEBPS/toc.ncx", data: "<ncx/>" },
        { name: "OEBPS/ch1.xhtml", data: "<html/>" },
        { name: "OEBPS/cover.jpg", data: coverBytes },
      ]),
    );

    const parsed = await parseEpubFile(filePath);
    expect(parsed.title).toBe("Letters from a Stoic");
    expect(parsed.author).toBe("Seneca");
    expect(parsed.category).toBe("Essays");
    expect(parsed.language).toBe("la");
    expect(parsed.cover).toEqual({ bytes: coverBytes, ext: "jpg" });
  });

  it("rejects corrupt non-zip files", async () => {
    const filePath = writeTempFile("corrupt.epub", "not a zip archive at all");
    await expect(parseEpubFile(filePath)).rejects.toThrow(EpubParseError);
  });

  it("rejects EPUBs missing spine or TOC entries", async () => {
    const opfNoSpine = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Empty</dc:title>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
  </manifest>
  <spine/>
</package>`;
    const filePath = writeTempFile(
      "no-spine.epub",
      createZipBuffer([
        { name: "META-INF/container.xml", data: CONTAINER_XML },
        { name: "OEBPS/content.opf", data: opfNoSpine },
        { name: "OEBPS/nav.xhtml", data: "<html/>" },
      ]),
    );

    await expect(parseEpubFile(filePath)).rejects.toThrow(EpubParseError);
  });

  it("rejects DRM-encrypted EPUBs", async () => {
    const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Locked</dc:title>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
    const encryptionXml = `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#">
    <EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
  </EncryptedData>
</encryption>`;
    const filePath = writeTempFile(
      "drm.epub",
      createZipBuffer([
        { name: "META-INF/container.xml", data: CONTAINER_XML },
        { name: "META-INF/encryption.xml", data: encryptionXml },
        { name: "OEBPS/content.opf", data: opf },
        { name: "OEBPS/nav.xhtml", data: "<html/>" },
        { name: "OEBPS/ch1.xhtml", data: "<html/>" },
      ]),
    );

    await expect(parseEpubFile(filePath)).rejects.toThrow(/DRM|encrypted/i);
  });

  it("parses an exploded EPUB directory into a deterministic valid EPUB zip archive", async () => {
    const coverBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const dir = createExplodedDir(createExplodedEpubFixtureFiles(coverBytes), "The Hobbit.epub");

    const first = await parseEpubDirectory(dir);
    let second: ParsedEpubDirectory | null = null;
    try {
      second = await parseEpubDirectory(dir);

      expect(first.parsed.title).toBe("The Hobbit");
      expect(first.parsed.author).toBe("J. R. R. Tolkien");
      expect(first.parsed.category).toBe("Fantasy");
      expect(first.parsed.language).toBe("en");
      expect(first.parsed.cover).toEqual({ bytes: coverBytes, ext: "png" });

      const firstBytes = readFileSync(first.archivePath);
      const secondBytes = readFileSync(second.archivePath);
      expect(secondBytes.equals(firstBytes)).toBe(true);

      const entries = await readZipEntries(firstBytes);
      expect(entries.map((entry) => entry.fileName)).toEqual([
        "mimetype",
        "META-INF/container.xml",
        "OEBPS/ch1.xhtml",
        "OEBPS/content.opf",
        "OEBPS/iTunesMetadata.plist",
        "OEBPS/images/cover.png",
        "OEBPS/nav.xhtml",
      ]);
      expect(entries[0]).toMatchObject({
        fileName: "mimetype",
        compressionMethod: 0,
        data: Buffer.from("application/epub+zip"),
      });
      expect(entries.every((entry) => entry.extraFieldLength === 0)).toBe(true);
    } finally {
      first.cleanup();
      second?.cleanup();
    }
  });

  it("rejects an exploded EPUB directory missing META-INF/container.xml without raw filesystem errors", async () => {
    const dir = createExplodedDir([
      { name: "mimetype", data: "application/epub+zip" },
      { name: "notes.txt", data: "not an EPUB package" },
    ]);

    const error = await parseEpubDirectory(dir).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(EpubParseError);
    expect((error as Error).message).toMatch(/missing META-INF\/container\.xml/i);
    expect((error as Error).message).not.toMatch(/EISDIR/);
  });

  it("applies DRM refusal to exploded EPUB directories", async () => {
    const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Locked</dc:title>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
    const encryptionXml = `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#">
    <EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
  </EncryptedData>
</encryption>`;
    const dir = createExplodedDir([
      { name: "mimetype", data: "application/epub+zip" },
      { name: "META-INF/container.xml", data: CONTAINER_XML },
      { name: "META-INF/encryption.xml", data: encryptionXml },
      { name: "OEBPS/content.opf", data: opf },
      { name: "OEBPS/nav.xhtml", data: "<html/>" },
      { name: "OEBPS/ch1.xhtml", data: "<html/>" },
    ]);

    await expect(parseEpubDirectory(dir)).rejects.toThrow(EpubParseError);
    await expect(parseEpubDirectory(dir)).rejects.toThrow(/DRM|encrypted/i);
  });

  it("skips symlinks inside an exploded EPUB directory and never reads outside the package", async () => {
    const coverBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const outsideDir = mkdtempSync(join(tmpdir(), "tranquility-epub-outside-"));
    tempDirs.push(outsideDir);
    const outsideCoverPath = join(outsideDir, "cover.png");
    writeFileSync(outsideCoverPath, coverBytes);
    const outsideChapterPath = join(outsideDir, "ch1.xhtml");
    writeFileSync(outsideChapterPath, "<html>outside</html>");

    const dir = createExplodedDir(
      createExplodedEpubFixtureFiles(coverBytes).filter(
        (file) => file.name !== "OEBPS/images/cover.png",
      ),
    );
    mkdirSync(join(dir, "OEBPS", "images"), { recursive: true });
    symlinkSync(outsideCoverPath, join(dir, "OEBPS", "images", "cover.png"));
    symlinkSync(outsideDir, join(dir, "OEBPS", "linked-outside"));
    symlinkSync(outsideChapterPath, join(dir, "OEBPS", "linked-ch1.xhtml"));

    const result = await parseEpubDirectory(dir);
    try {
      expect(result.parsed.title).toBe("The Hobbit");
      expect(result.parsed.cover).toBeNull();
      const entryNames = (await readZipEntries(readFileSync(result.archivePath))).map(
        (entry) => entry.fileName,
      );
      expect(entryNames).not.toContain("OEBPS/images/cover.png");
      expect(entryNames).not.toContain("OEBPS/linked-ch1.xhtml");
      expect(entryNames.some((name) => name.startsWith("OEBPS/linked-outside/"))).toBe(false);
    } finally {
      result.cleanup();
    }
  });

  it("falls back metadata, skips incomplete manifest entries, infers cover extensions, and accepts font-obfuscation encryption", async () => {
    const coverBytes = Buffer.from("jpeg-cover-bytes");
    const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>42</dc:title>
    <dc:creator><b/></dc:creator>
    <dc:subject/>
    <dc:language><![CDATA[ fr ]]></dc:language>
  </metadata>
  <manifest>
    <item href="orphan.xhtml" media-type="application/xhtml+xml"/>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover-image" href="images/cover.jpeg" media-type="application/octet-stream" properties="cover-image"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
    const encryptionXml = `<?xml version="1.0"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <EncryptedData>
    <EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/>
  </EncryptedData>
</encryption>`;
    const filePath = writeTempFile(
      "fallbacks.epub",
      createZipBuffer([
        { name: "META-INF/container.xml", data: CONTAINER_XML },
        { name: "META-INF/encryption.xml", data: encryptionXml },
        { name: "OEBPS/content.opf", data: opf },
        { name: "OEBPS/nav.xhtml", data: "<html/>" },
        { name: "OEBPS/ch1.xhtml", data: "<html/>" },
        { name: "OEBPS/images/cover.jpeg", data: coverBytes },
      ]),
    );

    const parsed = await parseEpubFile(filePath);
    expect(parsed).toEqual({
      title: "42",
      author: "Unknown Author",
      category: "General",
      language: "fr",
      cover: { bytes: new Uint8Array(coverBytes), ext: "jpg" },
    });

    const missingCoverOpf = opf.replace('href="images/cover.jpeg"', 'href="images/missing.jpeg"');
    const missingCoverPath = writeTempFile(
      "missing-cover.epub",
      createZipBuffer([
        { name: "META-INF/container.xml", data: CONTAINER_XML },
        { name: "OEBPS/content.opf", data: missingCoverOpf },
        { name: "OEBPS/nav.xhtml", data: "<html/>" },
        { name: "OEBPS/ch1.xhtml", data: "<html/>" },
      ]),
    );
    expect((await parseEpubFile(missingCoverPath)).cover).toBeNull();
  });

  it("rejects invalid encoded paths, traversal hrefs, and missing package artifacts with EpubParseError", async () => {
    const opfFor = (href: string) => `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>T</dc:title></metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="${href}" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
    const rejectEpub = async (
      name: string,
      entries: ReadonlyArray<{ name: string; data: string | Uint8Array }>,
      message: RegExp,
    ) => {
      const path = writeTempFile(name, createZipBuffer(entries));
      const error = await parseEpubFile(path).catch((err: unknown) => err);
      expect(error).toBeInstanceOf(EpubParseError);
      expect((error as Error).message).toMatch(message);
    };

    await rejectEpub(
      "bad-percent.epub",
      [
        { name: "META-INF/container.xml", data: CONTAINER_XML },
        { name: "OEBPS/content.opf", data: opfFor("%E0%A4%A.xhtml") },
        { name: "OEBPS/nav.xhtml", data: "<html/>" },
      ],
      /Invalid percent-encoded archive path/,
    );
    await rejectEpub(
      "traversal.epub",
      [
        { name: "META-INF/container.xml", data: CONTAINER_XML },
        { name: "OEBPS/content.opf", data: opfFor("../../escape.xhtml") },
        { name: "OEBPS/nav.xhtml", data: "<html/>" },
      ],
      /Invalid archive path/,
    );
    await rejectEpub(
      "missing-container.epub",
      [{ name: "mimetype", data: "application/epub+zip" }],
      /missing META-INF\/container\.xml/,
    );
    await rejectEpub(
      "missing-opf.epub",
      [{ name: "META-INF/container.xml", data: CONTAINER_XML }],
      /package document not found/,
    );
    const emptyContainer = "<container><rootfiles/></container>";
    await rejectEpub(
      "missing-rootfile.epub",
      [{ name: "META-INF/container.xml", data: emptyContainer }],
      /missing a package rootfile/,
    );
    const missingTocOpf = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>T</dc:title></metadata>
  <manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
    await rejectEpub(
      "missing-toc.epub",
      [
        { name: "META-INF/container.xml", data: CONTAINER_XML },
        { name: "OEBPS/content.opf", data: missingTocOpf },
        { name: "OEBPS/ch1.xhtml", data: "<html/>" },
      ],
      /missing a valid TOC/,
    );
    const unresolvedSpineOpf = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>T</dc:title></metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
    await rejectEpub(
      "unresolved-spine.epub",
      [
        { name: "META-INF/container.xml", data: CONTAINER_XML },
        { name: "OEBPS/content.opf", data: unresolvedSpineOpf },
        { name: "OEBPS/nav.xhtml", data: "<html/>" },
      ],
      /spine items do not resolve/,
    );
    const noMetadataOpf = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest>
  <spine><itemref/></spine>
</package>`;
    await rejectEpub(
      "missing-metadata.epub",
      [
        { name: "META-INF/container.xml", data: CONTAINER_XML },
        { name: "OEBPS/content.opf", data: noMetadataOpf },
        { name: "OEBPS/nav.xhtml", data: "<html/>" },
      ],
      /missing metadata, manifest, or spine/,
    );
  });

  it("rejects malformed exploded container layouts and supports idempotent cleanup", async () => {
    const metaFileDir = createExplodedDir([
      { name: "META-INF", data: "this is a file, not a directory" },
    ]);
    await expect(parseEpubDirectory(metaFileDir)).rejects.toThrow(EpubParseError);

    const coverBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const explodedDir = createExplodedDir(createExplodedEpubFixtureFiles(coverBytes));
    const parsed = await parseEpubDirectory(explodedDir);
    expect(parsed.parsed.title).toBe("The Hobbit");
    parsed.cleanup();
    expect(() => parsed.cleanup()).not.toThrow();
  });

  it("supports attribute-bearing metadata text, alternate cover extensions, empty spines, and oversized archive entries", async () => {
    const opf = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title id="title">Annotated Title</dc:title>
    <dc:creator id="author">Annotated Author</dc:creator>
    <dc:subject>Essays</dc:subject>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover" href="cover.webp" media-type="application/octet-stream" properties="cover-image"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
    const coverBytes = new Uint8Array([1, 2, 3, 4]);
    const filePath = writeTempFile(
      "attribute-metadata.epub",
      createZipBuffer([
        { name: "META-INF/container.xml", data: CONTAINER_XML },
        { name: "OEBPS/content.opf", data: opf },
        { name: "OEBPS/nav.xhtml", data: "<html/>" },
        { name: "OEBPS/ch1.xhtml", data: "<html/>" },
        { name: "OEBPS/cover.webp", data: coverBytes },
      ]),
    );
    const parsed = await parseEpubFile(filePath);
    expect(parsed.title).toBe("Annotated Title");
    expect(parsed.author).toBe("Annotated Author");
    expect(parsed.cover).toEqual({ bytes: coverBytes, ext: "webp" });

    const unknownCoverPath = writeTempFile(
      "unknown-cover.epub",
      createZipBuffer([
        { name: "META-INF/container.xml", data: CONTAINER_XML },
        {
          name: "OEBPS/content.opf",
          data: opf.replace("cover.webp", "cover.xyz"),
        },
        { name: "OEBPS/nav.xhtml", data: "<html/>" },
        { name: "OEBPS/ch1.xhtml", data: "<html/>" },
        { name: "OEBPS/cover.xyz", data: coverBytes },
      ]),
    );
    expect((await parseEpubFile(unknownCoverPath)).cover).toBeNull();

    const emptySpinePath = writeTempFile(
      "empty-spine.epub",
      createZipBuffer([
        { name: "META-INF/container.xml", data: CONTAINER_XML },
        {
          name: "OEBPS/content.opf",
          data: `<?xml version="1.0"?>
<package><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>T</dc:title></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest>
<spine><itemref/></spine></package>`,
        },
        { name: "OEBPS/nav.xhtml", data: "<html/>" },
      ]),
    );
    await expect(parseEpubFile(emptySpinePath)).rejects.toThrow(
      /spine contains no readable chapters/,
    );

    const oversizedPath = writeTempFile(
      "oversized.epub",
      createZipBuffer([
        { name: "META-INF/container.xml", data: CONTAINER_XML },
        { name: "OEBPS/content.opf", data: "x".repeat(2 * 1024 * 1024 + 1) },
      ]),
    );
    await expect(parseEpubFile(oversizedPath)).rejects.toThrow(/exceeds size limit/);
  });
});
