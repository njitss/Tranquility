import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  LIBRARY_BACKUP_FORMAT,
  createLegacyHighlightPaletteArchiveRecords,
} from "@tranquility/shared";
import { afterEach, describe, expect, it } from "vitest";
import { validateLibraryBackupArchive } from "../src/main/core/library-backup-archive.js";
import {
  PLACEHOLDER_SHA,
  type RawZipEntry,
  SECRET_TEXT,
  buildRawZip,
  entriesWithManifest,
  entriesWithRecords,
  makeBook,
  makeParts,
  makeRecords,
  sha256,
} from "./helpers/library-backup-validation-fixtures.js";

describe("library backup validation formats", () => {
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

  it("validates stored archives, reports newer/wrong formats, and marks unreadable paths unavailable", async () => {
    const dir = createTempDir();
    const parts = makeParts();
    const validPath = writeArchive(dir, "valid.zip", parts.entries);
    const result = await validateLibraryBackupArchive(validPath);
    expect(result.status).toBe("valid");
    if (result.status !== "valid") {
      throw new Error("Expected valid archive");
    }
    expect(result.manifest).toMatchObject({
      format: LIBRARY_BACKUP_FORMAT,
      formatVersion: 6,
      createdAt: "2026-12-20T10:00:00.000Z",
    });
    expect(result.records.books.map((book) => book.id)).toEqual(["book-real"]);
    expect(result.summary).toEqual({
      createdAt: "2026-12-20T10:00:00.000Z",
      books: 1,
      collections: 1,
      annotations: 2,
    });

    const newerPath = writeArchive(
      dir,
      "newer.zip",
      entriesWithManifest(parts, {
        ...parts.manifest,
        formatVersion: 7,
        futureField: true,
      }),
    );
    const newer = await validateLibraryBackupArchive(newerPath);
    expect(newer).toMatchObject({ status: "newer-format", formatVersion: 7 });
    if (newer.status === "newer-format") {
      expect(newer.message).toMatch(/newer version of Tranquility/i);
    }

    const wrongFormatPath = writeArchive(
      dir,
      "wrong-format.zip",
      entriesWithManifest(parts, { ...parts.manifest, format: "other-format" }),
    );
    await expect(validateLibraryBackupArchive(wrongFormatPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-format",
    });

    await expect(validateLibraryBackupArchive(join(dir, "missing.zip"))).resolves.toMatchObject({
      status: "unavailable",
    });
    await expect(validateLibraryBackupArchive(dir)).resolves.toMatchObject({
      status: "unavailable",
    });
  });

  it("reads v1/v2/v3 archives with legacy palette defaults, missing Collection parentId as null and missing Read-Aloud arrays as empty, requires v3 parentId, and rejects duplicate new records", async () => {
    const dir = createTempDir();
    const parts = makeParts();
    const legacyPalette = createLegacyHighlightPaletteArchiveRecords();
    const {
      highlightPalette: _highlightPalette,
      narrationSettings: _narrationSettings,
      pronunciationEntries: _pronunciationEntries,
      spokenPlaces: _spokenPlaces,
      voices: _voices,
      ...v1ExpectedRecords
    } = parts.records;
    const v1Records = {
      ...v1ExpectedRecords,
      collections: v1ExpectedRecords.collections.map(({ parentId: _parentId, ...collection }) => ({
        ...collection,
      })),
    };
    const v1RecordsBytes = Buffer.from(JSON.stringify(v1Records), "utf8");
    const v1Manifest = {
      ...parts.manifest,
      formatVersion: 1,
      records: {
        path: "records.json",
        bytes: v1RecordsBytes.length,
        sha256: sha256(v1RecordsBytes),
      },
    };
    const v1Path = writeArchive(dir, "valid-v1.zip", [
      { name: "manifest.json", data: Buffer.from(JSON.stringify(v1Manifest), "utf8") },
      { name: "records.json", data: v1RecordsBytes },
      ...parts.entries.slice(2),
    ]);
    const v1 = await validateLibraryBackupArchive(v1Path);
    expect(v1.status).toBe("valid");
    if (v1.status !== "valid") {
      throw new Error("Expected valid v1 archive");
    }
    expect(v1.manifest.formatVersion).toBe(1);
    expect(v1.records).toEqual({
      ...v1ExpectedRecords,
      collections: [{ ...v1ExpectedRecords.collections[0], parentId: null, icon: null }],
      highlightPalette: legacyPalette,
      narrationSettings: [],
      pronunciationEntries: [],
      spokenPlaces: [],
      voices: [],
    });
    expect(v1.records.collections[0]?.parentId).toBeNull();
    expect(v1.records.highlightPalette.map((record) => record.id)).toEqual([
      "botanical-sage",
      "seafoam-teal",
      "cerulean",
      "iris-plum",
      "coral-rose",
    ]);
    expect(v1.summary).toEqual({
      createdAt: "2026-12-20T10:00:00.000Z",
      books: 1,
      collections: 1,
      annotations: 2,
    });

    const v2MissingArraysManifest = {
      ...parts.manifest,
      formatVersion: 2,
      records: {
        path: "records.json",
        bytes: v1RecordsBytes.length,
        sha256: sha256(v1RecordsBytes),
      },
    };
    const v2MissingArraysPath = writeArchive(dir, "v2-missing-read-aloud.zip", [
      { name: "manifest.json", data: Buffer.from(JSON.stringify(v2MissingArraysManifest), "utf8") },
      { name: "records.json", data: v1RecordsBytes },
      ...parts.entries.slice(2),
    ]);
    const v2MissingArrays = await validateLibraryBackupArchive(v2MissingArraysPath);
    expect(v2MissingArrays.status).toBe("valid");
    if (v2MissingArrays.status === "valid") {
      expect(v2MissingArrays.manifest.formatVersion).toBe(2);
      expect(v2MissingArrays.records).toEqual({
        ...v1ExpectedRecords,
        collections: [{ ...v1ExpectedRecords.collections[0], parentId: null, icon: null }],
        highlightPalette: legacyPalette,
        narrationSettings: [],
        pronunciationEntries: [],
        spokenPlaces: [],
        voices: [],
      });
      expect(v2MissingArrays.records.collections[0]?.parentId).toBeNull();
    }

    const { highlightPalette: _v3HighlightPalette, ...v3BaseRecords } = parts.records;
    const v3MissingParentIdBytes = Buffer.from(
      JSON.stringify({
        ...v3BaseRecords,
        collections: v1Records.collections,
      }),
      "utf8",
    );
    const v3MissingParentIdPath = writeArchive(
      dir,
      "v3-missing-parent-id.zip",
      entriesWithRecords(parts, v3MissingParentIdBytes),
    );
    await expect(validateLibraryBackupArchive(v3MissingParentIdPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-records",
    });

    const v4MissingPaletteBytes = Buffer.from(JSON.stringify(v1Records), "utf8");
    const v4MissingPalettePath = writeArchive(
      dir,
      "v4-missing-palette.zip",
      entriesWithRecords(parts, v4MissingPaletteBytes),
    );
    await expect(validateLibraryBackupArchive(v4MissingPalettePath)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-records",
    });

    const duplicateNarration = makeParts({
      records: makeRecords({
        narrationSettings: [
          {
            id: "book-real",
            bookId: "book-real",
            providerId: null,
            modelId: null,
            voiceId: null,
            speed: 1.25,
            expressiveness: null,
            createdAt: "2026-12-20T10:00:22.000Z",
            updatedAt: "2026-12-20T10:00:22.000Z",
            deletedAt: null,
            deviceId: "device-local",
          },
          {
            id: "book-real",
            bookId: "book-real",
            providerId: null,
            modelId: null,
            voiceId: null,
            speed: 1.5,
            expressiveness: null,
            createdAt: "2026-12-20T10:00:22.000Z",
            updatedAt: "2026-12-20T10:00:22.000Z",
            deletedAt: null,
            deviceId: "device-local",
          },
        ],
      }),
    });
    const duplicatePath = writeArchive(dir, "duplicate-narration.zip", duplicateNarration.entries);
    await expect(validateLibraryBackupArchive(duplicatePath)).resolves.toMatchObject({
      status: "invalid",
      reason: "duplicate-record",
    });
  });

  it("validates frozen v1/v2/v3/v4 backup records fixtures with legacy null parentId, palette defaults, and v4 palette records", async () => {
    const dir = createTempDir();
    for (const version of [1, 2, 3, 4] as const) {
      const recordsBytes = readFileSync(
        new URL(`./fixtures/library-backup-v${version}-records.json`, import.meta.url),
      );
      const manifest = {
        format: LIBRARY_BACKUP_FORMAT,
        formatVersion: version,
        createdAt: "2026-12-20T10:00:00.000Z",
        appVersion: "0.1.0",
        records: {
          path: "records.json",
          bytes: recordsBytes.length,
          sha256: sha256(recordsBytes),
        },
        blobs: [],
      };
      const archivePath = writeArchive(dir, `frozen-v${version}.zip`, [
        { name: "manifest.json", data: Buffer.from(JSON.stringify(manifest), "utf8") },
        { name: "records.json", data: recordsBytes },
      ]);
      const result = await validateLibraryBackupArchive(archivePath);
      expect(result.status).toBe("valid");
      if (result.status !== "valid") {
        throw new Error(`Expected valid frozen v${version} archive`);
      }
      expect(result.manifest.formatVersion).toBe(version);
      expect(result.records.collections[0]?.icon).toBeNull();
      if (version < 3) {
        expect(result.records.collections[0]?.parentId).toBeNull();
        expect(result.records.highlightPalette).toEqual(
          createLegacyHighlightPaletteArchiveRecords(),
        );
      } else if (version === 3) {
        expect(
          result.records.collections.map(({ id, parentId, deletedAt }) => ({
            id,
            parentId,
            deletedAt,
          })),
        ).toEqual([
          { id: "col-root", parentId: null, deletedAt: null },
          { id: "col-child", parentId: "col-root", deletedAt: null },
          {
            id: "col-deleted-child",
            parentId: "col-root",
            deletedAt: "2026-12-02T10:00:00.000Z",
          },
        ]);
        expect(result.records.highlightPalette).toEqual(
          createLegacyHighlightPaletteArchiveRecords(),
        );
      } else {
        expect(result.records.collections).toEqual([
          expect.objectContaining({ id: "col-root", parentId: null, deletedAt: null }),
        ]);
        expect(result.records.highlightPalette).toEqual([
          expect.objectContaining({
            id: "botanical-sage",
            name: "Botanical Sage",
            deletedAt: null,
          }),
          expect.objectContaining({
            id: "hlc-retired-rose",
            name: "Retired Rose",
            deletedAt: "2026-12-02T10:00:00.000Z",
          }),
        ]);
      }
    }
  });

  it("rejects corrupt/truncated zips, invalid JSON or schemas, duplicate records, and manifest mismatches", async () => {
    const dir = createTempDir();
    const parts = makeParts();
    const validPath = writeArchive(dir, "valid.zip", parts.entries);
    const validBytes = buildRawZip(parts.entries);

    const truncatedPath = join(dir, "truncated.zip");
    writeFileSync(truncatedPath, validBytes.subarray(0, Math.floor(validBytes.length / 2)));
    await expect(validateLibraryBackupArchive(truncatedPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "corrupt-archive",
    });

    const garbagePath = join(dir, "garbage.zip");
    writeFileSync(garbagePath, Buffer.from("not a zip archive"));
    await expect(validateLibraryBackupArchive(garbagePath)).resolves.toMatchObject({
      status: "invalid",
      reason: "corrupt-archive",
    });

    const invalidManifestJson = writeArchive(dir, "bad-manifest-json.zip", [
      { name: "manifest.json", data: Buffer.from("{broken json") },
      ...parts.entries.slice(1),
    ]);
    await expect(validateLibraryBackupArchive(invalidManifestJson)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-json",
    });

    const invalidManifestSchema = writeArchive(
      dir,
      "bad-manifest-schema.zip",
      entriesWithManifest(parts, { ...parts.manifest, extra: true }),
    );
    await expect(validateLibraryBackupArchive(invalidManifestSchema)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-manifest",
    });

    const invalidRecordsJson = writeArchive(
      dir,
      "bad-records-json.zip",
      entriesWithRecords(parts, Buffer.from("{broken")),
    );
    await expect(validateLibraryBackupArchive(invalidRecordsJson)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-json",
    });

    const invalidRecordsSchema = writeArchive(
      dir,
      "bad-records-schema.zip",
      entriesWithRecords(parts, Buffer.from(JSON.stringify({ books: "wrong" }))),
    );
    await expect(validateLibraryBackupArchive(invalidRecordsSchema)).resolves.toMatchObject({
      status: "invalid",
      reason: "invalid-records",
    });

    const duplicateRecords = makeParts({
      records: makeRecords({
        books: [makeBook(), makeBook({ title: "Duplicate ID" })],
      }),
    });
    const duplicatePath = writeArchive(dir, "duplicate-records.zip", duplicateRecords.entries);
    await expect(validateLibraryBackupArchive(duplicatePath)).resolves.toMatchObject({
      status: "invalid",
      reason: "duplicate-record",
    });

    const sizeMismatchManifest = {
      ...parts.manifest,
      records: { ...(parts.manifest.records as Record<string, unknown>), bytes: 1 },
    };
    const sizeMismatchPath = writeArchive(
      dir,
      "manifest-size-mismatch.zip",
      entriesWithManifest(parts, sizeMismatchManifest),
    );
    await expect(validateLibraryBackupArchive(sizeMismatchPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "declared-size-mismatch",
    });

    const hashMismatchManifest = {
      ...parts.manifest,
      records: {
        ...(parts.manifest.records as Record<string, unknown>),
        sha256: PLACEHOLDER_SHA,
      },
    };
    const hashMismatchPath = writeArchive(
      dir,
      "manifest-hash-mismatch.zip",
      entriesWithManifest(parts, hashMismatchManifest),
    );
    await expect(validateLibraryBackupArchive(hashMismatchPath)).resolves.toMatchObject({
      status: "invalid",
      reason: "checksum-mismatch",
    });

    const invalid = await validateLibraryBackupArchive(invalidManifestSchema);
    if (invalid.status === "invalid") {
      expect(invalid.message).not.toContain(SECRET_TEXT);
    }
    expect(validPath).toBeTruthy();
  });
});
