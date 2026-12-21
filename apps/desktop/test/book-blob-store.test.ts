import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";

describe("BookBlobStore", () => {
  const tempDirs: string[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-blob-store-"));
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

  it("stores epub and cover blobs by SHA-256 and serves their resolved paths", () => {
    const userDataDir = createTempDir();
    const sourceDir = createTempDir();
    const store = new BookBlobStore(userDataDir);

    const epubBytes = Buffer.from("PK\x03\x04sample-epub-content");
    const epubFile = join(sourceDir, "sample.epub");
    writeFileSync(epubFile, epubBytes);
    const expectedEpubSha = createHash("sha256").update(epubBytes).digest("hex");

    const coverBytes = Buffer.from("fake-jpg-bytes");
    const expectedCoverSha = createHash("sha256").update(coverBytes).digest("hex");

    const epubRecord = store.putEpubFromFile(epubFile);
    expect(epubRecord.sha256).toBe(expectedEpubSha);
    expect(store.hasEpub(expectedEpubSha)).toBe(true);
    expect(readFileSync(store.getEpubPath(expectedEpubSha))).toEqual(epubBytes);

    const coverRecord = store.putCover(coverBytes, ".JPG");
    expect(coverRecord.sha256).toBe(expectedCoverSha);
    expect(coverRecord.ext).toBe("jpg");
    expect(store.hasCover(expectedCoverSha, "jpg")).toBe(true);
    expect(readFileSync(store.getCoverPath(expectedCoverSha, "jpg"))).toEqual(coverBytes);

    // Idempotent re-write succeeds without error
    expect(store.putEpubFromFile(epubFile).sha256).toBe(expectedEpubSha);
    expect(store.putCover(coverBytes, "jpg")).toEqual(coverRecord);
  });

  it("deletes unreferenced blobs and preserves referenced blobs", () => {
    const userDataDir = createTempDir();
    const store = new BookBlobStore(userDataDir);

    const epubBytes = Buffer.from("epub-for-delete-test");
    const sourceDir = createTempDir();
    const epubFile = join(sourceDir, "delete.epub");
    writeFileSync(epubFile, epubBytes);
    const { sha256: epubSha } = store.putEpubFromFile(epubFile);

    const coverBytes = Buffer.from("png-bytes");
    const { sha256: coverSha, ext } = store.putCover(coverBytes, "png");

    // Referenced -> kept
    expect(store.deleteIfUnreferenced("epub", epubSha, true)).toBe(false);
    expect(existsSync(store.getEpubPath(epubSha))).toBe(true);

    // Unreferenced -> deleted
    expect(store.deleteIfUnreferenced("epub", epubSha, false)).toBe(true);
    expect(store.hasEpub(epubSha)).toBe(false);

    expect(store.deleteIfUnreferenced("cover", coverSha, false, ext)).toBe(true);
    expect(store.hasCover(coverSha, ext)).toBe(false);
  });

  it("stores voice reference audio blobs by SHA-256 and deletes them only when unreferenced", () => {
    const userDataDir = createTempDir();
    const store = new BookBlobStore(userDataDir);

    const wavBytes = Buffer.from("RIFF-voice-reference-wav-bytes");
    const expectedSha = createHash("sha256").update(wavBytes).digest("hex");
    const voiceRecord = store.putVoiceBytes(wavBytes);

    expect(voiceRecord.sha256).toBe(expectedSha);
    expect(voiceRecord.path).toBe(store.getVoicePath(expectedSha));
    expect(store.getVoicePath(expectedSha)).toBe(
      join(userDataDir, "blobs", "voices", `${expectedSha}.wav`),
    );
    expect(store.hasVoice(expectedSha)).toBe(true);
    expect(readFileSync(voiceRecord.path)).toEqual(wavBytes);
    expect(store.putVoiceBytes(wavBytes)).toEqual(voiceRecord);

    expect(store.deleteIfUnreferenced("voice", expectedSha, true)).toBe(false);
    expect(store.hasVoice(expectedSha)).toBe(true);
    expect(store.deleteIfUnreferenced("voice", expectedSha, false)).toBe(true);
    expect(store.hasVoice(expectedSha)).toBe(false);
    expect(store.deleteIfUnreferenced("voice", expectedSha, false)).toBe(false);
  });

  it("rejects invalid SHA-256 hashes or unsafe cover extensions to prevent path traversal", () => {
    const store = new BookBlobStore(createTempDir());

    expect(() => store.getEpubPath("../secret")).toThrow(/invalid sha-256/i);
    expect(() => store.getCoverPath("not-a-hash", "jpg")).toThrow(/invalid sha-256/i);
    expect(() => store.getVoicePath("../secret")).toThrow(/invalid sha-256/i);
    expect(() => store.putCover(Buffer.from("x"), "../exe")).toThrow(
      /unsupported cover extension/i,
    );
  });
});
