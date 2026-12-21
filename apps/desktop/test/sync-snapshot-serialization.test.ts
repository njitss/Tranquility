import type { SyncBookRecord } from "@tranquility/shared";
import { SyncSnapshotSchema } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import {
  deviceSnapshotFileName,
  parseDeviceSnapshotFileName,
  serializeSyncSnapshot,
} from "../src/main/core/sync-snapshot.js";

import {
  DEVICE_A,
  DEVICE_B,
  REAL_SHA,
  emptyRecords,
  makeBook,
  makeCollection,
  makeVoice,
} from "./helpers/sync-snapshot-fixtures.js";

describe("sync snapshot serialization", () => {
  it("serializes deterministic validated snapshots including tombstones", () => {
    const records = emptyRecords();
    const tombstoneAt = "2026-12-11T09:30:00.000Z";
    records.books = [
      makeBook({ id: "book-2" }),
      makeBook({
        id: "book-1",
        title: "Deleted Book",
        updatedAt: tombstoneAt,
        deletedAt: tombstoneAt,
        deviceId: DEVICE_B,
      }),
    ];
    records.collections = [
      makeCollection({ id: "col-2", parentId: "col-1" }),
      makeCollection({ id: "col-1", deletedAt: tombstoneAt, updatedAt: tombstoneAt }),
    ];

    const first = serializeSyncSnapshot({
      writerDeviceId: DEVICE_A,
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records,
    });
    const reordered = serializeSyncSnapshot({
      writerDeviceId: DEVICE_A,
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: {
        ...records,
        books: [...records.books].reverse(),
        collections: [...records.collections].reverse(),
      },
    });
    expect(reordered).toBe(first);

    const reversedBookKeys = Object.fromEntries(
      Object.entries(makeBook({ id: "book-2" })).reverse(),
    ) as SyncBookRecord;
    const reorderedFields = serializeSyncSnapshot({
      writerDeviceId: DEVICE_A,
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: {
        ...emptyRecords(),
        books: [
          makeBook({
            id: "book-1",
            title: "Deleted Book",
            updatedAt: tombstoneAt,
            deletedAt: tombstoneAt,
            deviceId: DEVICE_B,
          }),
          reversedBookKeys,
        ],
      },
    });
    const fieldsReorderedReference = serializeSyncSnapshot({
      writerDeviceId: DEVICE_A,
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: {
        ...emptyRecords(),
        books: [
          makeBook({
            id: "book-1",
            title: "Deleted Book",
            updatedAt: tombstoneAt,
            deletedAt: tombstoneAt,
            deviceId: DEVICE_B,
          }),
          makeBook({ id: "book-2" }),
        ],
      },
    });
    expect(reorderedFields).toBe(fieldsReorderedReference);

    const parsed = SyncSnapshotSchema.parse(JSON.parse(first));
    expect(parsed.formatVersion).toBe(6);
    expect(parsed.records.books.map((book) => book.id)).toEqual(["book-1", "book-2"]);
    expect(parsed.records.collections.map((collection) => collection.id)).toEqual([
      "col-1",
      "col-2",
    ]);
    expect(parsed.records.collections[1]?.parentId).toBe("col-1");
    expect(parsed.records.books[0]).toMatchObject({
      title: "Deleted Book",
      epubSha256: REAL_SHA,
      deletedAt: tombstoneAt,
      updatedAt: tombstoneAt,
      deviceId: DEVICE_B,
    });
    expect(JSON.stringify(parsed)).not.toContain("collectionIds");
    expect(JSON.stringify(parsed)).not.toContain("annotationCount");
    expect(JSON.stringify(parsed)).not.toContain("pendingBlobs");

    expect(() =>
      serializeSyncSnapshot({
        writerDeviceId: "bad device",
        appVersion: "0.1.0",
        exportedAt: "2026-12-20T05:00:00.000Z",
        records,
      }),
    ).toThrow();
    expect(() =>
      serializeSyncSnapshot({
        writerDeviceId: DEVICE_A,
        appVersion: "0.1.0",
        exportedAt: "not-a-date",
        records,
      }),
    ).toThrow();
    expect(() =>
      serializeSyncSnapshot({
        writerDeviceId: DEVICE_A,
        appVersion: "0.1.0",
        exportedAt: "2026-12-20T05:00:00.000Z",
        records: {
          ...records,
          books: [makeBook({ id: "seed", epubSha256: null as unknown as string })],
        },
      }),
    ).toThrow();
  });

  it("serializes Read-Aloud arrays, nested Collections, and Highlight palette deterministically with tombstones", () => {
    const createdAt = "2026-12-10T09:30:00.000Z";
    const records = emptyRecords();
    records.highlightPalette = [
      {
        id: "hlc-zulu",
        name: "Zulu Blue",
        color: "#224466",
        sortOrder: 6,
        createdAt,
        updatedAt: "2026-12-11T09:30:00.000Z",
        deletedAt: "2026-12-11T09:30:00.000Z",
        deviceId: DEVICE_B,
      },
      {
        id: "botanical-sage",
        name: "Botanical Sage",
        color: "#597D58",
        sortOrder: 0,
        createdAt: "2000-01-01T00:00:00.000Z",
        updatedAt: "2000-01-01T00:00:00.000Z",
        deletedAt: null,
        deviceId: "00000000-0000-0000-0000-000000000000",
      },
    ];
    records.narrationSettings = [
      {
        id: "book-b",
        bookId: "book-b",
        providerId: "kokoro-tts",
        modelId: "mlx-community/Kokoro-82M-bf16",
        voiceId: "af_heart",
        speed: 1.25,
        expressiveness: null,
        createdAt,
        updatedAt: "2026-12-11T09:30:00.000Z",
        deletedAt: "2026-12-11T09:30:00.000Z",
        deviceId: DEVICE_B,
      },
      {
        id: "book-a",
        bookId: "book-a",
        providerId: null,
        modelId: null,
        voiceId: null,
        speed: null,
        expressiveness: null,
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
        deviceId: DEVICE_A,
      },
    ];
    records.pronunciationEntries = [
      {
        id: "pronunciation::global::siobhan",
        bookId: null,
        phrase: "Siobhan",
        respelling: "Shiv-awn",
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
        deviceId: DEVICE_A,
      },
      {
        id: "pronunciation::book:book-a::siobhan",
        bookId: "book-a",
        phrase: "Siobhan",
        respelling: "Shiv-ahn",
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
        deviceId: DEVICE_A,
      },
    ];
    records.spokenPlaces = [
      {
        id: "book-b",
        bookId: "book-b",
        cfi: "epubcfi(/6/4!/4/2/1:0)",
        quote: "Second book.",
        sectionIndex: 2,
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
        deviceId: DEVICE_A,
      },
      {
        id: "book-a",
        bookId: "book-a",
        cfi: "epubcfi(/6/2!/4/2/1:0)",
        quote: "First book.",
        sectionIndex: 1,
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
        deviceId: DEVICE_A,
      },
    ];
    records.voices = [
      makeVoice({
        id: "voice-zulu",
        name: "Zulu Voice",
        updatedAt: "2026-12-11T09:30:00.000Z",
        deletedAt: "2026-12-11T09:30:00.000Z",
        deviceId: DEVICE_B,
      }),
      makeVoice({
        id: "voice-alpha",
        name: "Alpha Voice",
        source: "cloned",
        createdWith: null,
        description: undefined,
        refText: undefined,
        deviceId: DEVICE_A,
      }),
    ];
    const first = serializeSyncSnapshot({
      writerDeviceId: DEVICE_A,
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records,
    });
    const reordered = serializeSyncSnapshot({
      writerDeviceId: DEVICE_A,
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: {
        ...records,
        highlightPalette: [...records.highlightPalette].reverse(),
        narrationSettings: [...records.narrationSettings].reverse(),
        pronunciationEntries: [...records.pronunciationEntries].reverse(),
        spokenPlaces: [...records.spokenPlaces].reverse(),
        voices: [...records.voices].reverse(),
      },
    });
    expect(reordered).toBe(first);
    const parsed = SyncSnapshotSchema.parse(JSON.parse(first));
    expect(parsed.formatVersion).toBe(6);
    expect(parsed.records.books).toEqual([]);
    expect(parsed.records.highlightPalette.map((record) => record.id)).toEqual([
      "botanical-sage",
      "hlc-zulu",
    ]);
    expect(parsed.records.highlightPalette[1]).toMatchObject({
      name: "Zulu Blue",
      color: "#224466",
      sortOrder: 6,
      deletedAt: "2026-12-11T09:30:00.000Z",
      deviceId: DEVICE_B,
    });
    expect(parsed.records.narrationSettings.map((record) => record.id)).toEqual([
      "book-a",
      "book-b",
    ]);
    expect(parsed.records.narrationSettings[1]).toMatchObject({
      deletedAt: "2026-12-11T09:30:00.000Z",
      deviceId: DEVICE_B,
    });
    expect(parsed.records.pronunciationEntries.map((record) => record.id)).toEqual([
      "pronunciation::book:book-a::siobhan",
      "pronunciation::global::siobhan",
    ]);
    expect(parsed.records.spokenPlaces.map((record) => record.id)).toEqual(["book-a", "book-b"]);
    expect(parsed.records.voices.map((record) => record.id)).toEqual(["voice-alpha", "voice-zulu"]);
    expect(parsed.records.voices[1]).toMatchObject({
      name: "Zulu Voice",
      createdWith: {
        providerId: "qwen3-tts-voice-design",
        modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
      },
      playbackEngine: "qwen3-tts-base",
      audioSha256: "b".repeat(64),
      deletedAt: "2026-12-11T09:30:00.000Z",
      deviceId: DEVICE_B,
    });
    expect(parsed.records.voices[0]?.createdWith).toBeNull();
    expect(first).toContain('"highlightPalette"');
    expect(first).toContain('"voices"');
  });

  it("builds exact device snapshot filenames and rejects temp or conflict copies", () => {
    expect(deviceSnapshotFileName(DEVICE_A)).toBe(`${DEVICE_A}.json`);
    expect(parseDeviceSnapshotFileName(`${DEVICE_A}.json`)).toBe(DEVICE_A);
    expect(parseDeviceSnapshotFileName("device-local.json")).toBe("device-local");
    expect(() => deviceSnapshotFileName("device (1)")).toThrow();
    expect(() => deviceSnapshotFileName("../device")).toThrow();

    for (const ignoredName of [
      `.${DEVICE_A}.json`,
      `${DEVICE_A} 2.json`,
      `${DEVICE_A} (1).json`,
      `${DEVICE_A}.json.tmp`,
      `${DEVICE_A}.json.json`,
      `${DEVICE_A}.txt`,
      `${DEVICE_A}.JSON`,
      "devices",
      "../device.json",
      "device name.json",
    ]) {
      expect(parseDeviceSnapshotFileName(ignoredName)).toBeNull();
    }
  });
});
