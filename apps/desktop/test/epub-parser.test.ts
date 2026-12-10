import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EpubParseError, parseEpubFile } from "../src/main/core/epub-parser.js";

function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZipBuffer(
  entries: ReadonlyArray<{ name: string; data: Uint8Array | string }>,
): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const dataBuf =
      typeof entry.data === "string" ? Buffer.from(entry.data, "utf8") : Buffer.from(entry.data);
    const crc = crc32(dataBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localChunks.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDir, eocd]);
}

const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

describe("parseEpubFile", () => {
  const tempDirs: string[] = [];

  function writeTempFile(name: string, content: Buffer | string): string {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-epub-"));
    tempDirs.push(dir);
    const filePath = join(dir, name);
    writeFileSync(filePath, content);
    return filePath;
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
});
