import { mkdtempSync, rmSync } from "node:fs";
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

  it("resolves existing cover blobs and rejects invalid, missing, or non-cover URLs", () => {
    const store = new BookBlobStore(createTempDir());
    const cover = store.putCover(Buffer.from("png-data"), "png");

    const valid = resolveBlobProtocolRequest(
      `tranquility-blob://covers/${cover.sha256}.${cover.ext}`,
      store,
    );
    expect(valid).toEqual({ ok: true, filePath: cover.path });

    const missing = resolveBlobProtocolRequest(
      `tranquility-blob://covers/${"0".repeat(64)}.png`,
      store,
    );
    expect(missing).toEqual({ ok: false, status: 404 });

    const wrongHost = resolveBlobProtocolRequest(
      `tranquility-blob://epubs/${cover.sha256}.epub`,
      store,
    );
    expect(wrongHost).toEqual({ ok: false, status: 403 });

    const traversal = resolveBlobProtocolRequest("tranquility-blob://covers/../secret.png", store);
    expect(traversal).toEqual({ ok: false, status: 400 });
  });
});
