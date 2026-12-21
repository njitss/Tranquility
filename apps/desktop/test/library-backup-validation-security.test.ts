import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS,
  stageLibraryBackupArchive,
  validateLibraryBackupArchive,
} from "../src/main/core/library-backup-archive.js";
import {
  COVER_BYTES,
  EPUB_BYTES,
  EPUB_SHA,
  PLACEHOLDER_SHA,
  type RawZipEntry,
  SECRET_TEXT,
  buildRawZip,
  entriesWithManifest,
  makeBook,
  makeParts,
  makeRecords,
  sha256,
} from "./helpers/library-backup-validation-fixtures.js";

describe("library backup validation security", () => {
  const tempDirs: string[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-backup-validation-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const writeArchive = (dir: string, name: string, entries: readonly RawZipEntry[]): string => {
    const filePath = join(dir, name);
    writeFileSync(filePath, buildRawZip(entries));
    return filePath;
  };

  it("rejects traversal, absolute, backslash, directory, symlink, encrypted, unsupported, duplicate, extra, and missing entries", async () => {
    const dir = createTempDir();
    const parts = makeParts();
    const [manifestEntry, recordsEntry] = parts.entries;
    if (!manifestEntry || !recordsEntry) {
      throw new Error("Expected fixture manifest and records entries");
    }

    const unsafeEntryCases: Array<{ name: string; entries: RawZipEntry[] }> = [
      {
        name: "traversal",
        entries: [...parts.entries, { name: "../evil.txt", data: Buffer.from("evil") }],
      },
      {
        name: "absolute",
        entries: [...parts.entries, { name: "/abs.txt", data: Buffer.from("evil") }],
      },
      {
        name: "backslash",
        entries: [...parts.entries, { name: "blobs\\evil.epub", data: Buffer.from("evil") }],
      },
      {
        name: "directory-entry",
        entries: [...parts.entries, { name: "blobs/", data: Buffer.alloc(0) }],
      },
      {
        name: "symlink-entry",
        entries: [
          ...parts.entries,
          {
            name: `blobs/epubs/${PLACEHOLDER_SHA}.epub`,
            data: Buffer.from("link-target"),
            externalFileAttributes: (0o120777 << 16) >>> 0,
          },
        ],
      },
      {
        name: "encrypted-entry",
        entries: [manifestEntry, { ...recordsEntry, flags: 0x0801 }, ...parts.entries.slice(2)],
      },
      {
        name: "unsupported-compression",
        entries: [
          ...parts.entries,
          { name: "extra.bin", data: Buffer.from("x"), compressionMethod: 99 },
        ],
      },
      {
        name: "duplicate-entry",
        entries: [...parts.entries, { ...manifestEntry }],
      },
      {
        name: "unexpected-entry",
        entries: [...parts.entries, { name: "extra.txt", data: Buffer.from("extra") }],
      },
      {
        name: "missing-manifest",
        entries: parts.entries.slice(1),
      },
      {
        name: "missing-records",
        entries: parts.entries.filter((entry) => entry.name !== "records.json"),
      },
    ];

    for (const testCase of unsafeEntryCases) {
      const archivePath = writeArchive(dir, `${testCase.name}.zip`, testCase.entries);
      const result = await validateLibraryBackupArchive(archivePath);
      expect(result.status, testCase.name).toBe("invalid");
      if (result.status === "invalid") {
        expect(result.message, testCase.name).not.toContain("evil");
        expect(result.message, testCase.name).not.toContain("../");
        expect(result.message, testCase.name).not.toContain(SECRET_TEXT);
      }
    }
  });

  it("enforces entry, archive, manifest, records, blob, total, and compression-ratio caps", async () => {
    const dir = createTempDir();
    const parts = makeParts();
    const validPath = writeArchive(dir, "valid.zip", parts.entries);
    const validSize = buildRawZip(parts.entries).length;
    const totalUncompressed =
      parts.manifestBytes.length +
      parts.recordsBytes.length +
      EPUB_BYTES.length +
      COVER_BYTES.length;

    await expect(
      validateLibraryBackupArchive(validPath, {
        limits: { maxArchiveBytes: validSize - 1 },
      }),
    ).resolves.toMatchObject({ status: "invalid", reason: "limit-exceeded" });
    await expect(
      validateLibraryBackupArchive(validPath, { limits: { maxEntries: 3 } }),
    ).resolves.toMatchObject({ status: "invalid", reason: "limit-exceeded" });
    await expect(
      validateLibraryBackupArchive(validPath, { limits: { maxManifestBytes: 10 } }),
    ).resolves.toMatchObject({ status: "invalid", reason: "limit-exceeded" });
    await expect(
      validateLibraryBackupArchive(validPath, { limits: { maxRecordsBytes: 10 } }),
    ).resolves.toMatchObject({ status: "invalid", reason: "limit-exceeded" });
    await expect(
      validateLibraryBackupArchive(validPath, {
        limits: { maxBlobBytes: EPUB_BYTES.length - 1 },
      }),
    ).resolves.toMatchObject({ status: "invalid", reason: "limit-exceeded" });
    await expect(
      validateLibraryBackupArchive(validPath, {
        limits: { maxTotalBytes: totalUncompressed - 1 },
      }),
    ).resolves.toMatchObject({ status: "invalid", reason: "limit-exceeded" });

    const ratioRecords = makeRecords();
    const ratioParts = makeParts({ records: ratioRecords });
    const largeRepeated = Buffer.alloc(1_000, 0x41);
    const largeSha = sha256(largeRepeated);
    const ratioManifest = {
      ...ratioParts.manifest,
      blobs: [
        {
          kind: "epub",
          path: `blobs/epubs/${largeSha}.epub`,
          sha256: largeSha,
          bytes: largeRepeated.length,
        },
      ],
    };
    const ratioBook = makeBook({
      epubSha256: largeSha,
      coverSha256: null,
      coverExt: null,
    });
    const ratioRecordsBytes = Buffer.from(
      JSON.stringify(makeRecords({ books: [ratioBook] })),
      "utf8",
    );
    const ratioEntries: RawZipEntry[] = [
      {
        name: "manifest.json",
        data: Buffer.from(
          JSON.stringify({
            ...ratioManifest,
            records: {
              path: "records.json",
              bytes: ratioRecordsBytes.length,
              sha256: sha256(ratioRecordsBytes),
            },
          }),
        ),
      },
      { name: "records.json", data: ratioRecordsBytes },
      {
        name: `blobs/epubs/${largeSha}.epub`,
        data: largeRepeated,
        compressionMethod: 8,
      },
    ];
    const ratioPath = writeArchive(dir, "ratio.zip", ratioEntries);
    await expect(
      validateLibraryBackupArchive(ratioPath, { limits: { maxCompressionRatio: 10 } }),
    ).resolves.toMatchObject({ status: "invalid", reason: "compression-ratio" });
    await expect(validateLibraryBackupArchive(ratioPath)).resolves.toMatchObject({
      status: "valid",
    });

    // Declared compressed entry size that disagrees with actual decompressed bytes is rejected.
    const declaredMismatchParts = makeParts();
    const declaredMismatchEntries = declaredMismatchParts.entries.map((entry, index) =>
      index === 2
        ? { ...entry, compressionMethod: 8, declaredUncompressedSize: EPUB_BYTES.length + 5 }
        : entry,
    );
    const declaredMismatchPath = writeArchive(
      dir,
      "declared-mismatch.zip",
      declaredMismatchEntries,
    );
    await expect(validateLibraryBackupArchive(declaredMismatchPath)).resolves.toMatchObject({
      status: "invalid",
    });

    expect(DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxManifestBytes).toBeGreaterThanOrEqual(
      1024 * 1024,
    );
    expect(DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxRecordsBytes).toBeGreaterThanOrEqual(
      16 * 1024 * 1024,
    );
    expect(DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxTotalBytes).toBeGreaterThanOrEqual(
      DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxBlobBytes,
    );
    expect(DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxCompressionRatio).toBeGreaterThanOrEqual(50);
  });

  it("requires exact active blob references, rejects extra/undeclared blobs, and verifies hashes and sizes", async () => {
    const dir = createTempDir();
    const parts = makeParts();

    const missingBlobPath = writeArchive(
      dir,
      "missing-blob-entry.zip",
      parts.entries.filter((entry) => !entry.name.startsWith("blobs/")),
    );
    await expect(validateLibraryBackupArchive(missingBlobPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "missing-blob",
    });

    const extraEntryPath = writeArchive(dir, "extra-blob-entry.zip", [
      ...parts.entries,
      {
        name: `blobs/epubs/${PLACEHOLDER_SHA}.epub`,
        data: Buffer.from("undeclared-blob"),
      },
    ]);
    await expect(validateLibraryBackupArchive(extraEntryPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "extra-blob",
    });

    const unreferencedBytes = Buffer.from("unreferenced-blob-bytes");
    const unreferencedSha = sha256(unreferencedBytes);
    const unreferencedManifest = {
      ...parts.manifest,
      blobs: [
        ...(parts.manifest.blobs as unknown[]),
        {
          kind: "epub",
          path: `blobs/epubs/${unreferencedSha}.epub`,
          sha256: unreferencedSha,
          bytes: unreferencedBytes.length,
        },
      ],
    };
    const unreferencedPath = writeArchive(
      dir,
      "unreferenced-manifest-blob.zip",
      entriesWithManifest(parts, unreferencedManifest, [
        { name: `blobs/epubs/${unreferencedSha}.epub`, data: unreferencedBytes },
      ]),
    );
    await expect(validateLibraryBackupArchive(unreferencedPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "extra-blob",
    });

    const tamperedSameLength = Buffer.from(EPUB_BYTES.map((byte) => byte ^ 0x55));
    const tamperedBlobEntries = parts.entries.map((entry) =>
      entry.name === `blobs/epubs/${EPUB_SHA}.epub`
        ? { ...entry, data: tamperedSameLength }
        : entry,
    );
    const tamperedBlobPath = writeArchive(dir, "tampered-blob.zip", tamperedBlobEntries);
    await expect(validateLibraryBackupArchive(tamperedBlobPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "checksum-mismatch",
    });

    const wrongBlobBytesManifest = {
      ...parts.manifest,
      blobs: (parts.manifest.blobs as Array<Record<string, unknown>>).map((blob, index) =>
        index === 0 ? { ...blob, bytes: (blob.bytes as number) + 1 } : blob,
      ),
    };
    const wrongBlobBytesPath = writeArchive(
      dir,
      "wrong-blob-bytes.zip",
      entriesWithManifest(parts, wrongBlobBytesManifest),
    );
    await expect(validateLibraryBackupArchive(wrongBlobBytesPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "declared-size-mismatch",
    });

    const tombstoneBook = makeBook({
      id: "book-tombstone",
      epubSha256: PLACEHOLDER_SHA,
      coverSha256: null,
      coverExt: null,
      deletedAt: "2026-12-11T00:00:00.000Z",
      updatedAt: "2026-12-11T00:00:00.000Z",
    });
    const tombstoneParts = makeParts({
      records: makeRecords({ books: [makeBook(), tombstoneBook] }),
    });
    const tombstonePath = writeArchive(dir, "tombstone-without-blob.zip", tombstoneParts.entries);
    const tombstoneResult = await validateLibraryBackupArchive(tombstonePath);
    expect(tombstoneResult.status).toBe("valid");
    if (tombstoneResult.status === "valid") {
      expect(tombstoneResult.summary.books).toBe(1);
      expect(tombstoneResult.records.books).toHaveLength(2);
    }
  });

  it("staging rejects malicious or corrupt archives without writing outside staging and cleans temp files", async () => {
    const root = createTempDir();
    const stagingDir = join(root, "staging");
    mkdirSync(stagingDir);
    const parts = makeParts();
    const tamperedBytes = Buffer.from(EPUB_BYTES.map((byte) => byte ^ 0xff));
    const tamperedBlobEntries = parts.entries.map((entry) =>
      entry.name === `blobs/epubs/${EPUB_SHA}.epub` ? { ...entry, data: tamperedBytes } : entry,
    );
    const archivePath = writeArchive(root, "tampered.zip", tamperedBlobEntries);

    const beforeRootEntries = readdirSync(root).sort();
    const result = await stageLibraryBackupArchive(archivePath, { stagingDir });
    expect(result).toMatchObject({ status: "invalid", reason: "checksum-mismatch" });
    expect(readdirSync(stagingDir)).toEqual([]);
    expect(readdirSync(root).sort()).toEqual(beforeRootEntries);
    expect(existsSync(join(root, "evil.txt"))).toBe(false);
    expect(existsSync(join(root, "blobs"))).toBe(false);
    void beforeRootEntries;
  });

  it("has default limits that reject impossible sizes without truncation", () => {
    expect(DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxEntries).toBeGreaterThanOrEqual(1000);
    expect(DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxArchiveBytes).toBeGreaterThanOrEqual(
      1024 * 1024 * 1024,
    );
    expect(DEFAULT_LIBRARY_BACKUP_ARCHIVE_LIMITS.maxBlobBytes).toBeGreaterThanOrEqual(
      100 * 1024 * 1024,
    );
  });
});
