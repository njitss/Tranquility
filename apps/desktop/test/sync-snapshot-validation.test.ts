import { readFileSync } from "node:fs";

import { SyncSnapshotSchema } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SYNC_SNAPSHOT_LIMITS,
  applyRemoteSyncSnapshots,
  parseSyncSnapshotText,
  scanSyncSnapshots,
  serializeSyncSnapshot,
} from "../src/main/core/sync-snapshot.js";

import {
  DEVICE_A,
  DEVICE_B,
  createFakeStorage,
  emptyRecords,
  legacyV3SnapshotRecords,
  legacyV5SnapshotRecords,
  makeBook,
  makeCollection,
  makeSnapshot,
  makeVoice,
} from "./helpers/sync-snapshot-fixtures.js";

describe("sync snapshot validation", () => {
  it("skips invalid individual records while keeping valid records from the same file", () => {
    const snapshot = makeSnapshot(
      { writerDeviceId: DEVICE_B },
      {
        books: [
          makeBook({ id: "book-valid", deviceId: DEVICE_B }),
          { ...makeBook({ id: "book-seed", deviceId: DEVICE_B }), epubSha256: null },
          { ...makeBook({ id: "book-bad-sha", deviceId: DEVICE_B }), epubSha256: "nope" },
        ],
        collections: [
          makeCollection({ id: "col-valid", deviceId: DEVICE_B }),
          { ...makeCollection({ id: "col-bad", deviceId: DEVICE_B }), name: "" },
        ],
      },
    );
    const parsed = parseSyncSnapshotText(JSON.stringify(snapshot), {
      expectedWriterDeviceId: DEVICE_B,
    });
    expect(parsed.status).toBe("valid");
    if (parsed.status !== "valid") {
      throw new Error("Expected valid snapshot");
    }
    expect(parsed.snapshot.records.books.map((book) => book.id)).toEqual(["book-valid"]);
    expect(parsed.snapshot.records.collections.map((collection) => collection.id)).toEqual([
      "col-valid",
    ]);
    expect(parsed.skippedRecordCount).toBe(3);
    expect(parsed.skippedRecordsByEntity).toEqual({ books: 2, collections: 1 });
  });

  it("skips invalid v2 Read-Aloud records individually while retaining valid ones", () => {
    const createdAt = "2026-12-10T09:30:00.000Z";
    const snapshot = makeSnapshot(
      { writerDeviceId: DEVICE_B },
      {
        books: [],
        collections: [],
        narrationSettings: [
          {
            id: "book-valid",
            bookId: "book-valid",
            providerId: null,
            modelId: null,
            voiceId: null,
            speed: 1.25,
            expressiveness: null,
            createdAt,
            updatedAt: createdAt,
            deletedAt: null,
            deviceId: DEVICE_B,
          },
          {
            id: "mismatch",
            bookId: "book-invalid",
            providerId: "kokoro-tts",
            modelId: null,
            voiceId: null,
            speed: 1.25,
            expressiveness: null,
            createdAt,
            updatedAt: createdAt,
            deletedAt: null,
            deviceId: DEVICE_B,
          },
        ],
        pronunciationEntries: [
          {
            id: "pronunciation::global::siobhan",
            bookId: null,
            phrase: "Siobhan",
            respelling: "Shiv-awn",
            createdAt,
            updatedAt: createdAt,
            deletedAt: null,
            deviceId: DEVICE_B,
          },
          {
            id: "wrong-id",
            bookId: null,
            phrase: "Aoife",
            respelling: "Ee-fa",
            createdAt,
            updatedAt: createdAt,
            deletedAt: null,
            deviceId: DEVICE_B,
          },
        ],
        spokenPlaces: [
          {
            id: "book-valid",
            bookId: "book-valid",
            cfi: "epubcfi(/6/4!/4/2/1:0)",
            quote: "Valid sentence.",
            sectionIndex: 1,
            createdAt,
            updatedAt: createdAt,
            deletedAt: null,
            deviceId: DEVICE_B,
          },
          {
            id: "book-invalid",
            bookId: "book-invalid",
            cfi: "not-a-cfi",
            quote: "Invalid sentence.",
            sectionIndex: 1,
            createdAt,
            updatedAt: createdAt,
            deletedAt: null,
            deviceId: DEVICE_B,
          },
        ],
      },
    );
    const parsed = parseSyncSnapshotText(JSON.stringify(snapshot), {
      expectedWriterDeviceId: DEVICE_B,
    });
    expect(parsed.status).toBe("valid");
    if (parsed.status !== "valid") {
      throw new Error("Expected valid snapshot");
    }
    expect(parsed.snapshot.records.narrationSettings.map((record) => record.id)).toEqual([
      "book-valid",
    ]);
    expect(parsed.snapshot.records.pronunciationEntries.map((record) => record.id)).toEqual([
      "pronunciation::global::siobhan",
    ]);
    expect(parsed.snapshot.records.spokenPlaces.map((record) => record.id)).toEqual(["book-valid"]);
    expect(parsed.skippedRecordCount).toBe(3);
    expect(parsed.skippedRecordsByEntity).toEqual({
      narrationSettings: 1,
      pronunciationEntries: 1,
      spokenPlaces: 1,
    });
  });

  it("reads v1/v2/v3 snapshots with legacy shapes and round-trips v4 through SyncSnapshotSchema", () => {
    const { parentId: _parentId, ...legacyCollection } = makeCollection({ id: "col-1" });
    const v1Snapshot = {
      formatVersion: 1,
      writerDeviceId: DEVICE_A,
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: {
        books: [makeBook({ id: "book-1" })],
        collections: [legacyCollection],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
      },
    };
    const parsedV1 = parseSyncSnapshotText(JSON.stringify(v1Snapshot), {
      expectedWriterDeviceId: DEVICE_A,
    });
    expect(parsedV1.status).toBe("valid");
    if (parsedV1.status !== "valid") {
      throw new Error("Expected valid snapshot");
    }
    expect(Object.keys(parsedV1.snapshot.records).sort()).toEqual([
      "bookCollections",
      "bookmarks",
      "books",
      "collections",
      "highlights",
      "notes",
    ]);
    expect("pronunciationEntries" in parsedV1.snapshot.records).toBe(false);
    expect(parsedV1.snapshot.records.collections[0]?.parentId).toBeNull();
    const v1RoundTripped = SyncSnapshotSchema.parse(JSON.parse(JSON.stringify(parsedV1.snapshot)));
    expect(v1RoundTripped).toEqual(parsedV1.snapshot);
    expect(
      SyncSnapshotSchema.parse(JSON.parse(JSON.stringify(parsedV1.snapshot))),
    ).not.toHaveProperty("records.pronunciationEntries");

    const v2Snapshot = {
      formatVersion: 2,
      writerDeviceId: DEVICE_A,
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: {
        books: [makeBook({ id: "book-1" })],
        collections: [legacyCollection],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        narrationSettings: [],
        pronunciationEntries: [],
        spokenPlaces: [],
      },
    };
    const parsedV2 = parseSyncSnapshotText(JSON.stringify(v2Snapshot), {
      expectedWriterDeviceId: DEVICE_A,
    });
    expect(parsedV2.status).toBe("valid");
    if (parsedV2.status !== "valid") {
      throw new Error("Expected valid snapshot");
    }
    expect(parsedV2.snapshot.formatVersion).toBe(2);
    expect(parsedV2.snapshot.records.collections[0]?.parentId).toBeNull();
    expect(Object.keys(parsedV2.snapshot.records).sort()).toEqual([
      "bookCollections",
      "bookmarks",
      "books",
      "collections",
      "highlights",
      "narrationSettings",
      "notes",
      "pronunciationEntries",
      "spokenPlaces",
    ]);
    const roundTripped = SyncSnapshotSchema.parse(JSON.parse(JSON.stringify(parsedV2.snapshot)));
    expect(roundTripped).toEqual(parsedV2.snapshot);
    expect(SyncSnapshotSchema.parse(JSON.parse(JSON.stringify(parsedV2.snapshot)))).toHaveProperty(
      "records.narrationSettings",
    );

    const v3Snapshot = {
      formatVersion: 3,
      writerDeviceId: DEVICE_A,
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: {
        ...legacyV3SnapshotRecords(),
        collections: [makeCollection({ id: "col-1" })],
      },
    };
    const parsedV3 = parseSyncSnapshotText(JSON.stringify(v3Snapshot), {
      expectedWriterDeviceId: DEVICE_A,
    });
    expect(parsedV3.status).toBe("valid");
    if (parsedV3.status !== "valid") {
      throw new Error("Expected valid snapshot");
    }
    expect(parsedV3.snapshot.formatVersion).toBe(3);
    expect(parsedV3.snapshot.records.collections[0]?.parentId).toBeNull();
    expect("highlightPalette" in parsedV3.snapshot.records).toBe(false);
    expect(SyncSnapshotSchema.parse(JSON.parse(JSON.stringify(parsedV3.snapshot)))).toEqual(
      parsedV3.snapshot,
    );

    const parsedV4 = parseSyncSnapshotText(JSON.stringify(makeSnapshot()), {
      expectedWriterDeviceId: DEVICE_A,
    });
    expect(parsedV4.status).toBe("valid");
    if (parsedV4.status !== "valid") {
      throw new Error("Expected valid snapshot");
    }
    expect(parsedV4.snapshot.formatVersion).toBe(6);
    expect(parsedV4.snapshot.records.collections[0]?.parentId).toBeNull();
    expect(parsedV4.snapshot.records.highlightPalette).toEqual([]);
    expect(SyncSnapshotSchema.parse(JSON.parse(JSON.stringify(parsedV4.snapshot)))).toEqual(
      parsedV4.snapshot,
    );
  });

  it("skips malformed v6 Custom Voice records safely while preserving provenance, tombstones, and v5 compatibility", () => {
    const rawValidVoice = {
      ...makeVoice({
        id: "voice-valid",
        deviceId: DEVICE_B,
        updatedAt: "2026-12-18T10:00:00.000Z",
        deletedAt: "2026-12-18T10:00:00.000Z",
      }),
      name: "  Valid Voice  ",
      language: " en ",
      description: "  Warm studio voice  ",
      refText: "  Good evening.  ",
    };
    const expectedValidVoice = {
      ...rawValidVoice,
      name: "Valid Voice",
      language: "en",
      description: "Warm studio voice",
      refText: "Good evening.",
    };
    const snapshot = makeSnapshot(
      { writerDeviceId: DEVICE_B },
      {
        voices: [
          rawValidVoice,
          { ...makeVoice({ id: "../bad", deviceId: DEVICE_B }) },
          { ...makeVoice({ id: "voice-bad-audio", deviceId: DEVICE_B }), audioSha256: "nope" },
          { ...makeVoice({ id: "voice-bad-engine", deviceId: DEVICE_B }), playbackEngine: "x" },
          { ...makeVoice({ id: "voice-extra", deviceId: DEVICE_B }), extra: true },
          { ...makeVoice({ id: "voice-whitespace-name", deviceId: DEVICE_B }), name: "   " },
          {
            ...makeVoice({ id: "voice-whitespace-language", deviceId: DEVICE_B }),
            language: "\t ",
          },
        ],
      },
    );
    const parsed = parseSyncSnapshotText(JSON.stringify(snapshot), {
      expectedWriterDeviceId: DEVICE_B,
    });
    expect(parsed.status).toBe("valid");
    if (parsed.status !== "valid") {
      throw new Error("Expected valid snapshot");
    }
    expect(parsed.snapshot.formatVersion).toBe(6);
    expect(parsed.snapshot.records.books.map((book) => book.id)).toEqual(["book-1"]);
    expect(parsed.snapshot.records.collections.map((collection) => collection.id)).toEqual([
      "col-1",
    ]);
    expect(parsed.snapshot.records.voices).toEqual([expectedValidVoice]);
    expect(parsed.skippedRecordCount).toBe(6);
    expect(parsed.skippedRecordsByEntity).toEqual({ voices: 6 });

    const withoutVoices = { ...snapshot, records: legacyV5SnapshotRecords() };
    expect(parseSyncSnapshotText(JSON.stringify(withoutVoices))).toMatchObject({
      status: "invalid",
      reason: "invalid-schema",
    });
    const v5Snapshot = { ...withoutVoices, formatVersion: 5 };
    const parsedV5 = parseSyncSnapshotText(JSON.stringify(v5Snapshot), {
      expectedWriterDeviceId: DEVICE_B,
    });
    expect(parsedV5.status).toBe("valid");
    if (parsedV5.status !== "valid") {
      throw new Error("Expected valid v5 snapshot");
    }
    expect(parsedV5.snapshot.formatVersion).toBe(5);
    expect("voices" in parsedV5.snapshot.records).toBe(false);
  });

  it("round-trips Collection icons in v5 snapshots and leaves legacy fixture icons unset", () => {
    const parsed = parseSyncSnapshotText(
      JSON.stringify(
        makeSnapshot(
          {},
          {
            collections: [
              makeCollection({
                id: "col-lucide",
                icon: { kind: "lucide", name: "book-open", color: "#3A7D44" },
              }),
              makeCollection({
                id: "col-emoji",
                icon: { kind: "emoji", emoji: "📚" },
              }),
            ],
          },
        ),
      ),
      { expectedWriterDeviceId: DEVICE_A },
    );
    expect(parsed.status).toBe("valid");
    if (parsed.status !== "valid") {
      throw new Error("Expected valid snapshot");
    }
    expect(parsed.snapshot.formatVersion).toBe(6);
    expect(parsed.snapshot.records.collections.map((collection) => collection.icon)).toEqual([
      { kind: "lucide", name: "book-open", color: "#3a7d44" },
      { kind: "emoji", emoji: "📚" },
    ]);

    const legacy = parseSyncSnapshotText(
      readFileSync(new URL("./fixtures/sync-snapshot-v4.json", import.meta.url), "utf8"),
      {
        expectedWriterDeviceId: "device-fixture",
      },
    );
    expect(legacy.status).toBe("valid");
    if (legacy.status !== "valid") {
      throw new Error("Expected valid legacy snapshot");
    }
    expect(legacy.snapshot.records.collections[0]?.icon).toBeNull();
  });

  it("round-trips raw stored Collection parentId including tombstones in v5 and skips records with missing parentId", () => {
    const records = emptyRecords();
    const tombstoneAt = "2026-12-11T09:30:00.000Z";
    records.collections = [
      makeCollection({ id: "col-root", parentId: null }),
      makeCollection({ id: "col-child", parentId: "col-root" }),
      makeCollection({
        id: "col-deleted-child",
        parentId: "col-root",
        updatedAt: tombstoneAt,
        deletedAt: tombstoneAt,
        deviceId: DEVICE_B,
      }),
    ];
    const serialized = serializeSyncSnapshot({
      writerDeviceId: DEVICE_A,
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records,
    });
    const parsed = parseSyncSnapshotText(serialized, { expectedWriterDeviceId: DEVICE_A });
    expect(parsed.status).toBe("valid");
    if (parsed.status !== "valid") {
      throw new Error("Expected valid snapshot");
    }
    expect(parsed.snapshot.formatVersion).toBe(6);
    expect(
      parsed.snapshot.records.collections.map(({ id, parentId, deletedAt }) => ({
        id,
        parentId,
        deletedAt,
      })),
    ).toEqual([
      { id: "col-child", parentId: "col-root", deletedAt: null },
      { id: "col-deleted-child", parentId: "col-root", deletedAt: tombstoneAt },
      { id: "col-root", parentId: null, deletedAt: null },
    ]);

    const { parentId: _missing, ...missingParent } = makeCollection({ id: "col-missing" });
    const v4Missing = makeSnapshot({}, { collections: [missingParent] });
    const parsedMissing = parseSyncSnapshotText(JSON.stringify(v4Missing));
    expect(parsedMissing.status).toBe("valid");
    if (parsedMissing.status !== "valid") {
      throw new Error("Expected valid snapshot with skipped record");
    }
    expect(parsedMissing.snapshot.records.collections).toEqual([]);
    expect(parsedMissing.skippedRecordsByEntity).toEqual({ collections: 1 });
    expect(SyncSnapshotSchema.safeParse(v4Missing).success).toBe(false);

    const missingPalette = makeSnapshot();
    const { highlightPalette: _palette, ...recordsWithoutPalette } = missingPalette.records;
    expect(
      parseSyncSnapshotText(JSON.stringify({ ...missingPalette, records: recordsWithoutPalette })),
    ).toMatchObject({ status: "invalid", reason: "invalid-schema" });

    const malformedPalette = makeSnapshot(
      {},
      {
        highlightPalette: [
          {
            id: "hlc-valid",
            name: "Valid",
            color: "#112233",
            sortOrder: 6,
            createdAt: tombstoneAt,
            updatedAt: tombstoneAt,
            deletedAt: null,
            deviceId: DEVICE_B,
          },
          {
            id: "Bad Id",
            name: "",
            color: "#ABCDEF",
            sortOrder: -1,
            createdAt: tombstoneAt,
            updatedAt: tombstoneAt,
            deletedAt: null,
            deviceId: DEVICE_B,
          },
        ],
      },
    );
    const parsedMalformedPalette = parseSyncSnapshotText(JSON.stringify(malformedPalette), {
      expectedWriterDeviceId: DEVICE_A,
    });
    expect(parsedMalformedPalette.status).toBe("valid");
    if (parsedMalformedPalette.status !== "valid") {
      throw new Error("Expected valid snapshot with skipped palette record");
    }
    expect(parsedMalformedPalette.snapshot.records.highlightPalette.map(({ id }) => id)).toEqual([
      "hlc-valid",
    ]);
    expect(parsedMalformedPalette.skippedRecordsByEntity).toEqual({ highlightPalette: 1 });

    const overCapPalette = makeSnapshot(
      {},
      {
        highlightPalette: Array.from({ length: 257 }, (_, index) => ({
          id: `hlc-${String(index).padStart(3, "0")}`,
          name: "Duplicate Name",
          color: "#112233",
          sortOrder: index,
          createdAt: tombstoneAt,
          updatedAt: tombstoneAt,
          deletedAt: null,
          deviceId: DEVICE_B,
        })),
      },
    );
    expect(parseSyncSnapshotText(JSON.stringify(overCapPalette))).toMatchObject({
      status: "invalid",
      reason: "record-cap",
    });
  });

  it("reads frozen v1/v2/v3/v4 snapshot fixtures preserving legacy shapes and v4 palette records", () => {
    const readFixture = (name: string): string =>
      readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
    for (const version of [1, 2, 3] as const) {
      const parsed = parseSyncSnapshotText(readFixture(`sync-snapshot-v${version}.json`), {
        expectedWriterDeviceId: "device-fixture",
      });
      expect(parsed.status).toBe("valid");
      if (parsed.status !== "valid") {
        throw new Error(`Expected valid frozen v${version} snapshot`);
      }
      expect(parsed.snapshot.formatVersion).toBe(version);
      expect("highlightPalette" in parsed.snapshot.records).toBe(false);
      expect(parsed.snapshot.records.collections[0]?.icon).toBeNull();
      if (version < 3) {
        expect(parsed.snapshot.records.collections[0]?.parentId).toBeNull();
      }
    }
    const parsedV4 = parseSyncSnapshotText(readFixture("sync-snapshot-v4.json"), {
      expectedWriterDeviceId: "device-fixture",
    });
    expect(parsedV4.status).toBe("valid");
    if (parsedV4.status !== "valid") {
      throw new Error("Expected valid frozen v4 snapshot");
    }
    expect(parsedV4.snapshot.formatVersion).toBe(4);
    expect(parsedV4.snapshot.records.collections[0]?.icon).toBeNull();
    expect(
      parsedV4.snapshot.records.highlightPalette.map(
        ({ id, name, color, sortOrder, deletedAt }) => ({
          id,
          name,
          color,
          sortOrder,
          deletedAt,
        }),
      ),
    ).toEqual([
      {
        id: "botanical-sage",
        name: "Botanical Sage",
        color: "#597D58",
        sortOrder: 0,
        deletedAt: null,
      },
      {
        id: "hlc-retired-rose",
        name: "Retired Rose",
        color: "#aa3344",
        sortOrder: 5,
        deletedAt: "2026-12-02T10:00:00.000Z",
      },
    ]);
    const parsedV3 = parseSyncSnapshotText(readFixture("sync-snapshot-v3.json"), {
      expectedWriterDeviceId: "device-fixture",
    });
    expect(parsedV3.status).toBe("valid");
    if (parsedV3.status !== "valid") {
      throw new Error("Expected valid frozen v3 snapshot");
    }
    expect(parsedV3.snapshot.formatVersion).toBe(3);
    expect(
      parsedV3.snapshot.records.collections.map(({ id, parentId, deletedAt }) => ({
        id,
        parentId,
        deletedAt,
      })),
    ).toEqual([
      {
        id: "col-root",
        parentId: null,
        deletedAt: null,
      },
      {
        id: "col-child",
        parentId: "col-root",
        deletedAt: null,
      },
      {
        id: "col-deleted-child",
        parentId: "col-root",
        deletedAt: "2026-12-02T10:00:00.000Z",
      },
    ]);
  });

  it("detects newer format versions before full validation and ignores malformed or mismatched files", () => {
    const newer = JSON.stringify({
      formatVersion: 7,
      writerDeviceId: DEVICE_B,
      records: { books: "not-an-array" },
    });
    expect(parseSyncSnapshotText(newer, { expectedWriterDeviceId: DEVICE_B })).toEqual({
      status: "newer-format",
      formatVersion: 7,
    });

    for (const invalid of [
      "{not json",
      JSON.stringify({ ...makeSnapshot(), writerDeviceId: DEVICE_A }),
    ]) {
      expect(parseSyncSnapshotText(invalid, { expectedWriterDeviceId: DEVICE_B })).toMatchObject({
        status: "invalid",
      });
    }
    for (const invalidVersion of [
      { ...makeSnapshot(), formatVersion: 2.5 },
      { ...makeSnapshot(), formatVersion: "2" },
      { ...makeSnapshot(), formatVersion: 0 },
      { ...makeSnapshot(), formatVersion: -1 },
      { ...makeSnapshot(), formatVersion: undefined },
    ]) {
      const result = parseSyncSnapshotText(JSON.stringify(invalidVersion));
      expect(result).toMatchObject({ status: "invalid" });
    }
    expect(parseSyncSnapshotText(JSON.stringify({ ...makeSnapshot(), extra: true }))).toMatchObject(
      { status: "invalid" },
    );
    expect(
      parseSyncSnapshotText(
        JSON.stringify({
          ...makeSnapshot(),
          records: { ...makeSnapshot().records, readerFormatting: [] },
        }),
      ),
    ).toMatchObject({ status: "invalid" });
    expect(
      parseSyncSnapshotText(JSON.stringify({ ...makeSnapshot(), writerDeviceId: "bad device" })),
    ).toMatchObject({ status: "invalid" });
  });

  it("enforces explicit size, per-entity, and total record caps without truncating", () => {
    const valid = JSON.stringify(makeSnapshot({ writerDeviceId: DEVICE_B }));

    expect(
      parseSyncSnapshotText(valid, {
        expectedWriterDeviceId: DEVICE_B,
        limits: { maxFileBytes: Buffer.byteLength(valid, "utf8") - 1 },
      }),
    ).toMatchObject({ status: "invalid", reason: "too-large" });

    expect(
      parseSyncSnapshotText(valid, {
        expectedWriterDeviceId: DEVICE_B,
        limits: { maxFileBytes: Buffer.byteLength(valid, "utf8") },
      }).status,
    ).toBe("valid");

    const tooManyBooks = makeSnapshot(
      { writerDeviceId: DEVICE_B },
      {
        books: [
          makeBook({ id: "book-1", deviceId: DEVICE_B }),
          makeBook({ id: "book-2", deviceId: DEVICE_B }),
        ],
        collections: [],
      },
    );
    expect(
      parseSyncSnapshotText(JSON.stringify(tooManyBooks), {
        expectedWriterDeviceId: DEVICE_B,
        limits: { maxRecordsPerEntity: 1 },
      }),
    ).toMatchObject({ status: "invalid", reason: "record-cap" });

    const totalCap = makeSnapshot(
      { writerDeviceId: DEVICE_B },
      {
        books: [makeBook({ id: "book-1", deviceId: DEVICE_B })],
        collections: [makeCollection({ id: "col-1", deviceId: DEVICE_B })],
      },
    );
    expect(
      parseSyncSnapshotText(JSON.stringify(totalCap), {
        expectedWriterDeviceId: DEVICE_B,
        limits: { maxTotalRecords: 1 },
      }),
    ).toMatchObject({ status: "invalid", reason: "record-cap" });

    expect(DEFAULT_SYNC_SNAPSHOT_LIMITS.maxFileBytes).toBeGreaterThanOrEqual(16 * 1024 * 1024);
    expect(DEFAULT_SYNC_SNAPSHOT_LIMITS.maxRecordsPerEntity).toBeGreaterThanOrEqual(10_000);
    expect(DEFAULT_SYNC_SNAPSHOT_LIMITS.maxTotalRecords).toBeGreaterThanOrEqual(
      DEFAULT_SYNC_SNAPSHOT_LIMITS.maxRecordsPerEntity,
    );
    expect(DEFAULT_SYNC_SNAPSHOT_LIMITS.maxFiles).toBeGreaterThanOrEqual(128);
    expect(DEFAULT_SYNC_SNAPSHOT_LIMITS.maxMergedRecords).toBeGreaterThanOrEqual(
      DEFAULT_SYNC_SNAPSHOT_LIMITS.maxTotalRecords,
    );
  });

  it("enforces aggregate scan file-count and merged-record caps without truncation", () => {
    const fileA = JSON.stringify(
      makeSnapshot(
        { writerDeviceId: DEVICE_A },
        { books: [makeBook({ id: "book-1" })], collections: [] },
      ),
    );
    const fileB = JSON.stringify(
      makeSnapshot(
        { writerDeviceId: DEVICE_B },
        { books: [makeBook({ id: "book-2", deviceId: DEVICE_B })], collections: [] },
      ),
    );

    const tooManyFiles = scanSyncSnapshots(
      [
        { fileName: `${DEVICE_A}.json`, content: fileA },
        { fileName: `${DEVICE_B}.json`, content: fileB },
      ],
      { limits: { maxFiles: 1 } },
    );
    expect(tooManyFiles).toMatchObject({ status: "limit-exceeded", reason: "file-count" });
    expect("records" in tooManyFiles).toBe(false);

    const ignoredDoesNotCount = scanSyncSnapshots(
      [
        { fileName: `${DEVICE_A}.json`, content: fileA },
        { fileName: `${DEVICE_B} 2.json`, content: fileB },
        { fileName: ".hidden.json", content: fileB },
      ],
      { limits: { maxFiles: 1 } },
    );
    expect(ignoredDoesNotCount.status).toBe("ready");

    const aggregateCap = scanSyncSnapshots(
      [
        { fileName: `${DEVICE_A}.json`, content: fileA },
        { fileName: `${DEVICE_B}.json`, content: fileB },
      ],
      { limits: { maxMergedRecords: 1 } },
    );
    expect(aggregateCap).toMatchObject({ status: "limit-exceeded", reason: "record-count" });
    expect("records" in aggregateCap).toBe(false);

    const sameRecordConvergesUnderCap = scanSyncSnapshots(
      [
        {
          fileName: `${DEVICE_A}.json`,
          content: fileA,
        },
        {
          fileName: `${DEVICE_B}.json`,
          content: JSON.stringify(
            makeSnapshot(
              { writerDeviceId: DEVICE_B },
              {
                books: [
                  makeBook({
                    id: "book-1",
                    title: "Newer Remote",
                    deviceId: DEVICE_B,
                    updatedAt: "2026-12-12T00:00:00.000Z",
                  }),
                ],
                collections: [],
              },
            ),
          ),
        },
      ],
      { limits: { maxMergedRecords: 1 } },
    );
    expect(sameRecordConvergesUnderCap.status).toBe("ready");
    if (sameRecordConvergesUnderCap.status !== "ready") {
      throw new Error("Expected ready scan under deduplicated record cap");
    }
    expect(sameRecordConvergesUnderCap.records.books).toHaveLength(1);
    expect(sameRecordConvergesUnderCap.records.books[0]?.title).toBe("Newer Remote");

    const { storage, writes } = createFakeStorage();
    let committed = 0;
    const blockedApply = applyRemoteSyncSnapshots(
      storage,
      [
        { fileName: `${DEVICE_A}.json`, content: fileA },
        { fileName: `${DEVICE_B}.json`, content: fileB },
      ],
      {
        limits: { maxFiles: 1 },
        onCommitted: () => {
          committed += 1;
        },
      },
    );
    expect(blockedApply).toMatchObject({
      status: "blocked-limit-exceeded",
      reason: "file-count",
    });
    expect(writes).toHaveLength(0);
    expect(committed).toBe(0);
  });

  it("scans only exact device snapshot filenames, isolates bad files, and merges deterministically", () => {
    const fileA = JSON.stringify(
      makeSnapshot(
        { writerDeviceId: DEVICE_A },
        {
          books: [makeBook({ id: "book-1", title: "A title" })],
          collections: [makeCollection({ id: "col-1", name: "A col" })],
        },
      ),
    );
    const fileB = JSON.stringify(
      makeSnapshot(
        { writerDeviceId: DEVICE_B },
        {
          books: [
            makeBook({
              id: "book-1",
              title: "B title",
              updatedAt: "2026-12-11T09:30:00.000Z",
              deviceId: DEVICE_B,
            }),
          ],
          collections: [makeCollection({ id: "col-2", name: "B col", deviceId: DEVICE_B })],
        },
      ),
    );
    const partialFile = JSON.stringify(
      makeSnapshot(
        { writerDeviceId: "device-c" },
        {
          books: [
            makeBook({ id: "book-valid-from-partial", deviceId: "device-c" }),
            { ...makeBook({ id: "book-bad", deviceId: "device-c" }), title: "" },
          ],
          collections: [],
        },
      ),
    );
    const files = [
      { fileName: `${DEVICE_A}.json`, content: fileA },
      { fileName: `${DEVICE_B}.json`, content: fileB },
      { fileName: "device-c.json", content: partialFile },
      { fileName: ".device-c.json", content: fileB },
      { fileName: "device-c 2.json", content: fileB },
      { fileName: "device-c (1).json", content: fileB },
      { fileName: "device-d.json", content: "{bad json" },
      { fileName: "device-e.json", content: fileB },
      { fileName: "notes.txt", content: fileB },
    ];
    const scanned = scanSyncSnapshots(files);
    expect(scanned.status).toBe("ready");
    if (scanned.status !== "ready") {
      throw new Error("Expected ready scan");
    }
    expect(scanned.records.books.map((book) => book.id)).toEqual([
      "book-1",
      "book-valid-from-partial",
    ]);
    expect(scanned.records.books[0]).toMatchObject({ title: "B title", deviceId: DEVICE_B });
    expect(scanned.records.collections.map((collection) => collection.id)).toEqual([
      "col-1",
      "col-2",
    ]);
    expect(scanned.diagnostics).toMatchObject({
      validFileCount: 3,
      invalidFileCount: 2,
      ignoredFileCount: 4,
      skippedRecordCount: 1,
    });

    const reversed = scanSyncSnapshots([...files].reverse());
    expect(reversed).toEqual(scanned);

    const blocked = scanSyncSnapshots([
      { fileName: `${DEVICE_A}.json`, content: fileA },
      { fileName: `${DEVICE_B}.json`, content: JSON.stringify({ formatVersion: 7 }) },
    ]);
    expect(blocked.status).toBe("newer-format");
    if (blocked.status !== "newer-format") {
      throw new Error("Expected newer format block");
    }
    expect(blocked.formatVersion).toBe(7);

    const noValidFiles = scanSyncSnapshots([
      { fileName: ".hidden.json", content: fileA },
      { fileName: "device-d.json", content: "{broken" },
    ]);
    expect(noValidFiles.status).toBe("ready");
    if (noValidFiles.status !== "ready") {
      throw new Error("Expected ready scan");
    }
    expect(noValidFiles.records).toEqual(emptyRecords());
  });
});
