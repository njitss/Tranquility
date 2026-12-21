import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveBlobProtocolRequest } from "../src/main/core/blob-protocol.js";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";

describe("resolveBlobProtocolRequest", () => {
  const tempDirs: string[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-blob-proto-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("resolves existing cover and epub blobs and rejects invalid, missing, or unknown-host URLs", () => {
    const dir = createTempDir();
    const store = new BookBlobStore(dir);
    const cover = store.putCover(Buffer.from("png-data"), "png");
    const epubSource = join(dir, "book.epub");
    writeFileSync(epubSource, Buffer.from("PK\x03\x04epub-data"));
    const epub = store.putEpubFromFile(epubSource);

    const validCover = resolveBlobProtocolRequest(
      `tranquility-blob://covers/${cover.sha256}.${cover.ext}`,
      store,
    );
    expect(validCover).toEqual({ ok: true, filePath: cover.path });

    const validEpub = resolveBlobProtocolRequest(
      `tranquility-blob://epubs/${epub.sha256}.epub`,
      store,
    );
    expect(validEpub).toEqual({ ok: true, filePath: epub.path });

    const missing = resolveBlobProtocolRequest(
      `tranquility-blob://covers/${"0".repeat(64)}.png`,
      store,
    );
    expect(missing).toEqual({ ok: false, status: 404 });

    const wrongHost = resolveBlobProtocolRequest(
      `tranquility-blob://secrets/${cover.sha256}.png`,
      store,
    );
    expect(wrongHost).toEqual({ ok: false, status: 403 });

    const invalidEpubExt = resolveBlobProtocolRequest(
      `tranquility-blob://epubs/${epub.sha256}.zip`,
      store,
    );
    expect(invalidEpubExt).toEqual({ ok: false, status: 400 });

    const traversal = resolveBlobProtocolRequest("tranquility-blob://covers/../secret.png", store);
    expect(traversal).toEqual({ ok: false, status: 400 });
  });
});
