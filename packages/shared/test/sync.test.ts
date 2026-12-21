import { describe, expect, it } from "vitest";
import {
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
  GoogleDriveConnectErrorReasonSchema,
  GoogleDriveConnectPhaseSchema,
  GoogleDriveConnectResultSchema,
  MAX_HIGHLIGHT_PALETTE_SYNC_RECORDS,
  MAX_PRONUNCIATION_ENTRIES_PER_SCOPE,
  PRONUNCIATION_ERROR_COPY,
  PartialAppSettingsSchema,
  RemoteBooksResultSchema,
  SYNC_ENTITY_NAMES,
  SYNC_SNAPSHOT_FORMAT_VERSION,
  SyncBookCollectionRecordSchema,
  SyncBookRecordSchema,
  SyncBookmarkRecordSchema,
  SyncCollectionRecordSchema,
  SyncConnectResultSchema,
  SyncCustomVoiceRecordSchema,
  SyncDeviceIdSchema,
  SyncErrorReasonSchema,
  SyncFolderCandidateSchema,
  SyncFolderPickResultSchema,
  SyncHighlightPaletteRecordSchema,
  SyncHighlightRecordSchema,
  SyncNarrationSettingsRecordSchema,
  SyncNoteRecordSchema,
  SyncPronunciationEntryRecordSchema,
  SyncRecordsSchema,
  SyncSnapshotSchema,
  SyncSpokenPlaceRecordSchema,
  SyncStateSnapshotSchema,
  SyncStorageProviderSchema,
  isICloudDriveFolderPath,
  pronunciationEntryId,
} from "../src/index.js";
import { IPC_CHANNELS } from "../src/ipc-channels.js";

const REAL_SHA = "a".repeat(64);
const COVER_SHA = "b".repeat(64);

const baseBook = {
  id: "book-1",
  title: "Lanterns at Dusk",
  author: "Clara Vance",
  category: "Essays",
  coverTone: "sage" as const,
  epubSha256: REAL_SHA,
  coverSha256: null,
  coverExt: null,
  totalPages: 60,
  currentPage: 12,
  progressPercent: 20,
  currentChapterId: "ch-1",
  currentCfi: "epubcfi(/6/4!/4/2/1:0)",
  resumeQuote: "A quiet desk.",
  chapters: [
    {
      id: "ch-1",
      title: "I. Morning",
      order: 0,
      startPage: 1,
      endPage: 60,
      parentChapterId: null,
      pages: [
        {
          pageNumber: 1,
          cfi: "epubcfi(/6/2!/4/2/1:0)",
          paragraphs: ["Early light enters the room."],
        },
      ],
    },
  ],
  addedAt: "2026-11-16T08:00:00.000Z",
  lastOpenedAt: "2026-12-10T09:30:00.000Z",
  updatedAt: "2026-12-10T09:30:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
};

const baseCollection = {
  id: "col-1",
  name: "Field Notes",
  parentId: null,
  icon: null,
  createdAt: "2026-11-15T10:00:00.000Z",
  updatedAt: "2026-11-15T10:00:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
};

const baseBookCollection = {
  id: "book-1::col-1",
  bookId: "book-1",
  collectionId: "col-1",
  createdAt: "2026-11-15T10:00:00.000Z",
  updatedAt: "2026-11-15T10:00:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
};

const baseHighlight = {
  id: "hl-1",
  bookId: "book-1",
  color: "botanical-sage" as const,
  anchor: {
    cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
    chapterId: "ch-1",
    pageNumber: 1,
    quote: "Early light",
  },
  createdAt: "2026-12-09T19:10:00.000Z",
  updatedAt: "2026-12-09T19:10:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
};

const baseNote = {
  id: "note-1",
  bookId: "book-1",
  highlightId: "hl-1",
  body: "Opening image.",
  createdAt: "2026-12-09T19:12:00.000Z",
  updatedAt: "2026-12-09T19:12:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
};

const baseVoice = {
  id: "voice-1",
  name: "Calm Clara",
  language: "en",
  source: "designed" as const,
  description: "Warm studio voice",
  refText: "Good evening.",
  orbPalette: "sage" as const,
  orbSeed: 4.2,
  durationSec: 7,
  createdAt: "2026-12-17T10:00:00.000Z",
  createdWith: {
    providerId: "qwen3-tts-voice-design",
    modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
  },
  playbackEngine: "qwen3-tts-base" as const,
  audioSha256: COVER_SHA,
  updatedAt: "2026-12-17T10:00:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
};

const baseBookmark = {
  id: "bm-1",
  bookId: "book-1",
  anchor: {
    cfi: "epubcfi(/6/4!/4/2/1:0)",
    chapterId: "ch-1",
    pageNumber: 12,
  },
  label: "Chapter stop",
  createdAt: "2026-12-10T09:30:00.000Z",
  updatedAt: "2026-12-10T09:30:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
};

describe("Sync record contracts", () => {
  it("declares the explicit syncable entity allowlist", () => {
    expect(SYNC_ENTITY_NAMES).toEqual([
      "books",
      "collections",
      "bookCollections",
      "highlights",
      "notes",
      "bookmarks",
      "highlightPalette",
      "pronunciationEntries",
      "narrationSettings",
      "spokenPlaces",
      "voices",
    ]);
  });

  it("validates strict Custom Voice sync records with provenance, playback engine, audio hash, and tombstones", () => {
    expect(SyncCustomVoiceRecordSchema.parse(baseVoice)).toEqual(baseVoice);
    const { description: _description, ...voiceWithoutDescription } = baseVoice;
    expect(SyncCustomVoiceRecordSchema.parse(voiceWithoutDescription)).toEqual(
      voiceWithoutDescription,
    );
    expect(
      SyncCustomVoiceRecordSchema.parse({
        ...baseVoice,
        createdWith: null,
        source: "cloned",
        updatedAt: "2026-12-18T10:00:00.000Z",
        deletedAt: "2026-12-18T10:00:00.000Z",
        deviceId: "device-remote",
      }),
    ).toMatchObject({
      createdWith: null,
      source: "cloned",
      playbackEngine: "qwen3-tts-base",
      deletedAt: "2026-12-18T10:00:00.000Z",
    });
    for (const invalid of [
      { ...baseVoice, id: "../bad" },
      { ...baseVoice, name: "" },
      { ...baseVoice, name: "   " },
      { ...baseVoice, language: " \t " },
      { ...baseVoice, audioSha256: "not-a-sha" },
      { ...baseVoice, createdWith: { providerId: "qwen3-tts-base" } },
      { ...baseVoice, createdWith: undefined },
      { ...baseVoice, playbackEngine: "kokoro-tts" },
      { ...baseVoice, playbackEngine: undefined },
      { ...baseVoice, createdAt: "not-a-timestamp" },
      { ...baseVoice, deletedAt: undefined },
      { ...baseVoice, extra: true },
    ]) {
      expect(SyncCustomVoiceRecordSchema.safeParse(invalid).success).toBe(false);
    }

    expect(
      SyncCustomVoiceRecordSchema.parse({
        ...baseVoice,
        name: "  Calm Clara  ",
        language: " en ",
        description: "  Warm studio voice  ",
        refText: "  Good evening.  ",
      }),
    ).toEqual(baseVoice);
    const blankOptionals = SyncCustomVoiceRecordSchema.parse({
      ...baseVoice,
      name: " Calm Clara ",
      language: " en ",
      description: "   ",
      refText: "\t ",
    });
    expect(blankOptionals).toMatchObject({ name: "Calm Clara", language: "en" });
    expect(blankOptionals.description).toBeUndefined();
    expect(blankOptionals.refText).toBeUndefined();
    expect(JSON.stringify(blankOptionals)).not.toContain("description");
    expect(JSON.stringify(blankOptionals)).not.toContain("refText");

    const records = SyncRecordsSchema.parse({
      books: [],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
      voices: [baseVoice],
    });
    expect(records.voices).toEqual([baseVoice]);
    expect(
      SyncRecordsSchema.parse({
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
      }).voices,
    ).toEqual([]);
  });

  it("requires voices in format v6 snapshots while keeping v5 snapshots readable", () => {
    const legacyRecords = {
      books: [],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
      highlightPalette: [],
      narrationSettings: [],
      pronunciationEntries: [],
      spokenPlaces: [],
    };
    const v5Snapshot = {
      formatVersion: 5,
      writerDeviceId: "device-local",
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: legacyRecords,
    };
    expect(SyncSnapshotSchema.parse(v5Snapshot)).toEqual(v5Snapshot);
    expect(SYNC_SNAPSHOT_FORMAT_VERSION).toBe(6);
    expect(
      SyncSnapshotSchema.safeParse({
        ...v5Snapshot,
        formatVersion: 6,
      }).success,
    ).toBe(false);
    const v6Snapshot = {
      formatVersion: 6,
      writerDeviceId: "device-local",
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: { ...legacyRecords, voices: [baseVoice] },
    };
    expect(SyncSnapshotSchema.parse(v6Snapshot)).toEqual(v6Snapshot);
    expect(
      SyncSnapshotSchema.safeParse({
        ...v5Snapshot,
        records: { ...legacyRecords, voices: [baseVoice] },
      }).success,
    ).toBe(false);
  });

  it("projects raw Highlight palette records with tombstones and caps without changing snapshot v1", () => {
    const paletteRecord = {
      id: "botanical-sage",
      name: "Botanical Sage",
      color: "#597D58",
      sortOrder: 0,
      createdAt: "2000-01-01T00:00:00.000Z",
      updatedAt: "2000-01-01T00:00:00.000Z",
      deletedAt: null,
      deviceId: "00000000-0000-0000-0000-000000000000",
    };
    expect(SyncHighlightPaletteRecordSchema.parse(paletteRecord)).toEqual(paletteRecord);
    expect(
      SyncHighlightPaletteRecordSchema.parse({
        ...paletteRecord,
        id: "hlc-123e4567-e89b-12d3-a456-426614174000",
        name: "Duplicate",
        color: "#3a7d44",
        sortOrder: 12,
        updatedAt: "2026-12-20T00:00:00.000Z",
        deletedAt: "2026-12-20T00:00:00.000Z",
        deviceId: "device-remote",
      }),
    ).toMatchObject({ deletedAt: "2026-12-20T00:00:00.000Z" });
    for (const invalid of [
      { ...paletteRecord, id: "Bad Id" },
      { ...paletteRecord, name: "" },
      { ...paletteRecord, name: "Line\nBreak" },
      { ...paletteRecord, color: "#ABCDEF" },
      { ...paletteRecord, sortOrder: 10_001 },
      { ...paletteRecord, extra: true },
    ]) {
      expect(SyncHighlightPaletteRecordSchema.safeParse(invalid).success).toBe(false);
    }

    const records = SyncRecordsSchema.parse({
      books: [],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
      highlightPalette: [paletteRecord],
    });
    expect(records.highlightPalette).toEqual([paletteRecord]);
    const maxed = Array.from({ length: MAX_HIGHLIGHT_PALETTE_SYNC_RECORDS }, (_, index) => ({
      ...paletteRecord,
      id: `hlc-${String(index).padStart(4, "0")}-duplicate`,
      name: "Duplicate",
    }));
    expect(
      SyncRecordsSchema.safeParse({
        ...records,
        highlightPalette: maxed,
      }).success,
    ).toBe(true);
    expect(
      SyncRecordsSchema.safeParse({
        ...records,
        highlightPalette: [...maxed, { ...paletteRecord, id: "hlc-extra-over-cap" }],
      }).success,
    ).toBe(false);

    const snapshot = {
      formatVersion: 1,
      writerDeviceId: "device-local",
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: {
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
      },
    };
    expect(SyncSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(
      SyncSnapshotSchema.safeParse({
        ...snapshot,
        formatVersion: 2,
        records: {
          ...snapshot.records,
          narrationSettings: [],
          pronunciationEntries: [],
          spokenPlaces: [],
        },
      }).success,
    ).toBe(true);
    expect(
      SyncSnapshotSchema.safeParse({
        ...snapshot,
        records: { ...snapshot.records, highlightPalette: [paletteRecord] },
      }).success,
    ).toBe(false);
  });

  it("validates stored-field projections with sync metadata and tombstones", () => {
    expect(SyncBookRecordSchema.parse(baseBook)).toEqual(baseBook);
    expect(SyncBookRecordSchema.safeParse({ ...baseBook, pendingBlobs: ["epub"] }).success).toBe(
      false,
    );
    expect(
      SyncBookRecordSchema.parse({
        ...baseBook,
        coverSha256: COVER_SHA,
        coverExt: "png",
        deletedAt: "2026-12-11T09:30:00.000Z",
        updatedAt: "2026-12-11T09:30:00.000Z",
      }),
    ).toMatchObject({
      coverSha256: COVER_SHA,
      coverExt: "png",
      deletedAt: "2026-12-11T09:30:00.000Z",
      deviceId: "device-local",
    });
    expect(SyncCollectionRecordSchema.parse(baseCollection)).toEqual(baseCollection);
    expect(
      SyncCollectionRecordSchema.parse({
        ...baseCollection,
        icon: { kind: "lucide", name: "book-open", color: "#3A7D44" },
      }).icon,
    ).toEqual({ kind: "lucide", name: "book-open", color: "#3a7d44" });
    expect(
      SyncCollectionRecordSchema.parse({
        ...baseCollection,
        icon: { kind: "emoji", emoji: "a" },
      }).icon,
    ).toBeNull();
    expect(SyncBookCollectionRecordSchema.parse(baseBookCollection)).toEqual(baseBookCollection);
    expect(SyncHighlightRecordSchema.parse(baseHighlight)).toEqual(baseHighlight);
    expect(SyncNoteRecordSchema.parse(baseNote)).toEqual(baseNote);
    expect(SyncBookmarkRecordSchema.parse(baseBookmark)).toEqual(baseBookmark);
    expect(
      SyncBookmarkRecordSchema.parse({
        ...baseBookmark,
        label: null,
        deletedAt: "2026-12-11T09:30:00.000Z",
      }),
    ).toMatchObject({ label: null, deletedAt: "2026-12-11T09:30:00.000Z" });

    const basePronunciationEntry = {
      id: "pronunciation::global::siobhan",
      bookId: null,
      phrase: "Siobhan",
      respelling: "Shiv-awn",
      createdAt: "2026-12-10T09:30:00.000Z",
      updatedAt: "2026-12-10T09:30:00.000Z",
      deletedAt: null,
      deviceId: "device-local",
    };
    expect(SyncPronunciationEntryRecordSchema.parse(basePronunciationEntry)).toEqual(
      basePronunciationEntry,
    );

    const records = SyncRecordsSchema.parse({
      books: [baseBook],
      collections: [baseCollection],
      bookCollections: [baseBookCollection],
      highlights: [baseHighlight],
      notes: [baseNote],
      bookmarks: [baseBookmark],
      pronunciationEntries: [basePronunciationEntry],
    });
    expect(records.books).toHaveLength(1);
    expect(records.bookmarks).toHaveLength(1);
    expect(records.pronunciationEntries).toHaveLength(1);

    const pronunciationRecord = (bookId: string | null, index: number) => {
      const phrase = `Term ${index}`;
      return {
        id: pronunciationEntryId(bookId, phrase),
        bookId,
        phrase,
        respelling: "Resp-a",
        createdAt: "2026-12-10T09:30:00.000Z",
        updatedAt: "2026-12-10T09:30:00.000Z",
        deletedAt: null,
        deviceId: "device-local",
      };
    };
    const maxedGlobal = Array.from({ length: MAX_PRONUNCIATION_ENTRIES_PER_SCOPE }, (_, index) =>
      pronunciationRecord(null, index),
    );
    const emptyRecordSets = {
      books: [],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    };
    expect(
      SyncRecordsSchema.safeParse({
        ...emptyRecordSets,
        pronunciationEntries: maxedGlobal,
      }).success,
    ).toBe(true);
    expect(
      SyncRecordsSchema.safeParse({
        ...emptyRecordSets,
        pronunciationEntries: [...maxedGlobal, pronunciationRecord("book-1", 0)],
      }).success,
    ).toBe(true);
    expect(
      SyncRecordsSchema.safeParse({
        ...emptyRecordSets,
        pronunciationEntries: [
          ...maxedGlobal,
          {
            ...pronunciationRecord(null, MAX_PRONUNCIATION_ENTRIES_PER_SCOPE),
            deletedAt: "2026-12-11T09:30:00.000Z",
          },
        ],
      }).success,
    ).toBe(true);
    const overCap = SyncRecordsSchema.safeParse({
      ...emptyRecordSets,
      pronunciationEntries: [
        ...maxedGlobal,
        pronunciationRecord(null, MAX_PRONUNCIATION_ENTRIES_PER_SCOPE),
      ],
    });
    expect(overCap.success).toBe(false);
    if (!overCap.success) {
      expect(overCap.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message: PRONUNCIATION_ERROR_COPY.limit,
            path: ["pronunciationEntries"],
          }),
        ]),
      );
    }
  });

  it("validates Read-Aloud Maturity sync records and snapshot format v2 arrays", () => {
    const base = {
      createdAt: "2026-12-10T09:30:00.000Z",
      updatedAt: "2026-12-10T09:30:00.000Z",
      deletedAt: null,
      deviceId: "device-local",
    };
    const narration = {
      id: "book-1",
      bookId: "book-1",
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
      speed: 1.25,
      expressiveness: null,
      ...base,
    };
    const pronunciation = {
      id: "pronunciation::global::siobhan",
      bookId: null,
      phrase: "Siobhan",
      respelling: "Shiv-awn",
      ...base,
    };
    const spokenPlace = {
      id: "book-1",
      bookId: "book-1",
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      quote: "A quiet desk.",
      sectionIndex: 3,
      ...base,
    };
    const parsedRecords = SyncRecordsSchema.parse({
      books: [],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
      narrationSettings: [narration],
      pronunciationEntries: [pronunciation],
      spokenPlaces: [spokenPlace],
    });
    expect(parsedRecords.narrationSettings).toEqual([narration]);
    expect(parsedRecords.pronunciationEntries).toEqual([pronunciation]);
    expect(parsedRecords.spokenPlaces).toEqual([spokenPlace]);

    for (const invalid of [
      { ...narration, id: "other-book" },
      { ...narration, modelId: null },
      { ...narration, providerId: null },
      { ...narration, speed: 4.01 },
      { ...narration, expressiveness: 1.1 },
      { ...narration, extra: true },
    ]) {
      expect(SyncNarrationSettingsRecordSchema.safeParse(invalid).success).toBe(false);
    }
    for (const invalid of [
      { ...spokenPlace, id: "other-book" },
      { ...spokenPlace, cfi: "not-a-cfi" },
      { ...spokenPlace, sectionIndex: -1 },
      { ...spokenPlace, deletedAt: undefined },
    ]) {
      expect(SyncSpokenPlaceRecordSchema.safeParse(invalid).success).toBe(false);
    }

    const v2Snapshot = {
      formatVersion: 2,
      writerDeviceId: "device-local",
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: {
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        narrationSettings: [narration],
        pronunciationEntries: [pronunciation],
        spokenPlaces: [
          {
            ...spokenPlace,
            deletedAt: base.updatedAt,
          },
        ],
      },
    };
    expect(
      SyncSnapshotSchema.parse({
        ...v2Snapshot,
        records: {
          books: [],
          collections: [],
          bookCollections: [],
          highlights: [],
          notes: [],
          bookmarks: [],
        },
      }),
    ).toMatchObject({
      formatVersion: 2,
      records: {
        narrationSettings: [],
        pronunciationEntries: [],
        spokenPlaces: [],
      },
    });
    expect(SyncSnapshotSchema.parse(v2Snapshot)).toEqual(v2Snapshot);
    expect(SyncSnapshotSchema.parse({ ...v2Snapshot, formatVersion: 3 })).toMatchObject({
      formatVersion: 3,
      records: {
        narrationSettings: [narration],
        pronunciationEntries: [pronunciation],
        spokenPlaces: [{ ...spokenPlace, deletedAt: base.updatedAt }],
      },
    });
    expect(
      SyncSnapshotSchema.parse({
        ...v2Snapshot,
        formatVersion: 4,
        records: { ...v2Snapshot.records, highlightPalette: [] },
      }),
    ).toMatchObject({ formatVersion: 4 });
    expect(
      SyncSnapshotSchema.safeParse({
        ...v2Snapshot,
        formatVersion: 4,
      }).success,
    ).toBe(false);
    expect(
      SyncSnapshotSchema.safeParse({
        ...v2Snapshot,
        records: { ...v2Snapshot.records, highlightPalette: [] },
      }).success,
    ).toBe(false);
  });

  it("defaults missing Collection parentId to null for v1/v2 snapshots while requiring it in v3", () => {
    const { icon: _baseIcon, ...baseCollectionWithoutIcon } = baseCollection;
    const legacyCollection = {
      ...baseCollectionWithoutIcon,
      parentId: undefined,
    };
    const legacyRecords = {
      books: [],
      collections: [legacyCollection],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    };
    const v1 = SyncSnapshotSchema.parse({
      formatVersion: 1,
      writerDeviceId: "device-local",
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: legacyRecords,
    });
    expect(v1.formatVersion).toBe(1);
    expect(v1.records.collections[0]?.parentId).toBeNull();
    expect(v1.records.collections[0]?.icon).toBeNull();

    const v2 = SyncSnapshotSchema.parse({
      formatVersion: 2,
      writerDeviceId: "device-local",
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: {
        ...legacyRecords,
        narrationSettings: [],
        pronunciationEntries: [],
        spokenPlaces: [],
      },
    });
    expect(v2.formatVersion).toBe(2);
    expect(v2.records.collections[0]?.parentId).toBeNull();
    expect(v2.records.collections[0]?.icon).toBeNull();

    const v3 = {
      formatVersion: 3,
      writerDeviceId: "device-local",
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: {
        ...legacyRecords,
        collections: [{ ...baseCollectionWithoutIcon, parentId: "col-parent" }],
        narrationSettings: [],
        pronunciationEntries: [],
        spokenPlaces: [],
      },
    };
    expect(SyncSnapshotSchema.parse(v3)).toMatchObject({
      formatVersion: 3,
      records: { collections: [{ parentId: "col-parent" }] },
    });
    expect(
      SyncSnapshotSchema.safeParse({
        ...v3,
        records: { ...v3.records, collections: [legacyCollection] },
      }).success,
    ).toBe(false);
  });

  it("rejects seed/local-only books, malformed hashes, inconsistent covers, and raw fields", () => {
    expect(() => SyncBookRecordSchema.parse({ ...baseBook, epubSha256: null })).toThrow();
    expect(() => SyncBookRecordSchema.parse({ ...baseBook, epubSha256: "not-a-sha" })).toThrow();
    expect(() =>
      SyncBookRecordSchema.parse({
        ...baseBook,
        coverSha256: COVER_SHA,
        coverExt: null,
      }),
    ).toThrow();
    expect(() =>
      SyncBookRecordSchema.parse({ ...baseBook, coverSha256: null, coverExt: "png" }),
    ).toThrow();
    expect(() =>
      SyncBookRecordSchema.parse({ ...baseBook, coverSha256: COVER_SHA, coverExt: "exe" }),
    ).toThrow();
    expect(() => SyncBookRecordSchema.parse({ ...baseBook, updatedAt: undefined })).toThrow();
    expect(() => SyncBookRecordSchema.parse({ ...baseBook, deviceId: "" })).toThrow();
    expect(() => SyncBookRecordSchema.parse({ ...baseBook, collectionIds: ["col-1"] })).toThrow();
    expect(() =>
      SyncRecordsSchema.parse({
        books: [baseBook],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        readerFormatting: [baseCollection],
      }),
    ).toThrow();
    expect(() =>
      SyncBookCollectionRecordSchema.parse({
        ...baseBookCollection,
        id: "not-deterministic",
      }),
    ).toThrow();
    expect(() =>
      SyncCollectionRecordSchema.parse({
        id: baseCollection.id,
        name: baseCollection.name,
        createdAt: baseCollection.createdAt,
        updatedAt: baseCollection.updatedAt,
        deletedAt: baseCollection.deletedAt,
        deviceId: baseCollection.deviceId,
      }),
    ).toThrow();
  });

  it("rejects unknown keys in nested anchor, chapter, and chapter page objects", () => {
    expect(() =>
      SyncHighlightRecordSchema.parse({
        ...baseHighlight,
        anchor: { ...baseHighlight.anchor, extra: "nope" },
      }),
    ).toThrow();
    expect(() =>
      SyncBookmarkRecordSchema.parse({
        ...baseBookmark,
        anchor: { ...baseBookmark.anchor, extra: "nope" },
      }),
    ).toThrow();
    expect(() =>
      SyncBookRecordSchema.parse({
        ...baseBook,
        chapters: [{ ...baseBook.chapters[0], extra: "nope" }],
      }),
    ).toThrow();
    expect(() =>
      SyncBookRecordSchema.parse({
        ...baseBook,
        chapters: [
          {
            ...baseBook.chapters[0],
            pages: [{ ...baseBook.chapters[0]?.pages[0], extra: "nope" }],
          },
        ],
      }),
    ).toThrow();
    expect(
      SyncCollectionRecordSchema.parse({
        ...baseCollection,
        parentId: "col-parent",
      }),
    ).toEqual({
      ...baseCollection,
      parentId: "col-parent",
    });
  });

  it("validates the strict versioned device snapshot contract", () => {
    const { icon: _baseIcon, ...legacyCollection } = baseCollection;
    const snapshot = {
      formatVersion: 1,
      writerDeviceId: "device-local",
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T05:00:00.000Z",
      records: {
        books: [
          {
            ...baseBook,
            updatedAt: "2026-12-11T09:30:00.000Z",
            deletedAt: "2026-12-11T09:30:00.000Z",
          },
        ],
        collections: [legacyCollection],
        bookCollections: [baseBookCollection],
        highlights: [baseHighlight],
        notes: [baseNote],
        bookmarks: [baseBookmark],
      },
    };

    expect(SyncSnapshotSchema.parse(snapshot)).toEqual({
      ...snapshot,
      records: {
        ...snapshot.records,
        collections: [{ ...legacyCollection, icon: null }],
      },
    });
    expect(
      SyncSnapshotSchema.safeParse({
        ...snapshot,
        records: {
          ...snapshot.records,
          collections: [{ ...baseCollection, icon: { kind: "lucide", name: "star", color: null } }],
        },
      }).success,
    ).toBe(false);
    expect(SyncDeviceIdSchema.parse("0a1b2c3d-4e5f-6789-abcd-ef0123456789")).toBe(
      "0a1b2c3d-4e5f-6789-abcd-ef0123456789",
    );

    for (const invalidDeviceId of [
      "",
      "device local",
      "device.json",
      ".device",
      "device (1)",
      "../device",
      "device/child",
      "a".repeat(129),
    ]) {
      expect(SyncDeviceIdSchema.safeParse(invalidDeviceId).success).toBe(false);
      expect(
        SyncSnapshotSchema.safeParse({ ...snapshot, writerDeviceId: invalidDeviceId }).success,
      ).toBe(false);
    }

    expect(SyncSnapshotSchema.safeParse({ ...snapshot, formatVersion: 7 }).success).toBe(false);
    expect(SyncSnapshotSchema.safeParse({ ...snapshot, formatVersion: "1" }).success).toBe(false);
    expect(SyncSnapshotSchema.safeParse({ ...snapshot, appVersion: "" }).success).toBe(false);
    expect(SyncSnapshotSchema.safeParse({ ...snapshot, exportedAt: "not-a-date" }).success).toBe(
      false,
    );
    expect(SyncSnapshotSchema.safeParse({ ...snapshot, extra: true }).success).toBe(false);
    expect(
      SyncSnapshotSchema.safeParse({
        ...snapshot,
        records: { ...snapshot.records, readerFormatting: [] },
      }).success,
    ).toBe(false);
    expect(
      SyncSnapshotSchema.safeParse({
        ...snapshot,
        records: { ...snapshot.records, books: [{ ...baseBook, epubSha256: null }] },
      }).success,
    ).toBe(false);
  });
});

describe("Sync state, folder, and storage settings contracts", () => {
  it("parses every sync phase and structured error reason in strict state snapshots", () => {
    const phases = ["not-connected", "syncing", "synced", "paused", "error"] as const;
    for (const phase of phases) {
      const snapshot = {
        phase,
        connectedFolderPath: phase === "not-connected" ? null : "/Users/tester/Drive",
        lastSyncedAt: "2026-12-20T05:00:00.000Z",
        pendingCount: 2,
        errorReason: phase === "error" ? "newer-format" : null,
      };
      expect(SyncStateSnapshotSchema.parse(snapshot)).toEqual(snapshot);
    }

    for (const reason of [
      "folder-unavailable",
      "permission-denied",
      "provider-timeout",
      "newer-format",
      "corrupt-remote",
      "write-failed",
    ]) {
      expect(SyncErrorReasonSchema.parse(reason)).toBe(reason);
    }

    const base = {
      phase: "synced",
      connectedFolderPath: "/Users/tester/Drive",
      lastSyncedAt: null,
      pendingCount: 0,
      errorReason: null,
    };
    expect(SyncStateSnapshotSchema.safeParse({ ...base, phase: "connecting" }).success).toBe(false);
    expect(SyncStateSnapshotSchema.safeParse({ ...base, errorReason: "unknown" }).success).toBe(
      false,
    );
    expect(SyncStateSnapshotSchema.safeParse({ ...base, pendingCount: -1 }).success).toBe(false);
    expect(SyncStateSnapshotSchema.safeParse({ ...base, pendingCount: 1.5 }).success).toBe(false);
    expect(SyncStateSnapshotSchema.safeParse({ ...base, extra: true }).success).toBe(false);
    expect(SyncStateSnapshotSchema.safeParse({ ...base, connectedFolderPath: "" }).success).toBe(
      false,
    );

    expect(SyncStorageProviderSchema.parse("google-drive")).toBe("google-drive");
    expect(SyncStorageProviderSchema.parse("local-folder")).toBe("local-folder");
    expect(SyncStorageProviderSchema.safeParse("dropbox").success).toBe(false);
    const googleState = {
      ...base,
      connectedFolderPath: null,
      connectedProvider: "google-drive",
    };
    expect(SyncStateSnapshotSchema.parse(googleState)).toEqual(googleState);
    expect(
      SyncStateSnapshotSchema.safeParse({ ...googleState, connectedProvider: "other" }).success,
    ).toBe(false);
  });

  it("validates Google Drive connect phases and result states", () => {
    expect(GoogleDriveConnectPhaseSchema.parse("connecting")).toBe("connecting");
    expect(GoogleDriveConnectPhaseSchema.parse("waiting")).toBe("waiting");
    expect(GoogleDriveConnectPhaseSchema.safeParse("cancelled").success).toBe(false);

    for (const result of [
      { status: "connected" },
      { status: "cancelled" },
      { status: "denied" },
      { status: "timeout" },
      { status: "error", reason: "browser-open-failed" },
      { status: "error", reason: "state-mismatch" },
      { status: "error", reason: "authorization-failed" },
      { status: "error", reason: "offline" },
      { status: "error", reason: "token-storage-failed" },
      { status: "error", reason: "folder-unavailable" },
      { status: "error", reason: "permission-denied" },
      { status: "error", reason: "newer-format" },
      { status: "error", reason: "corrupt-remote" },
      { status: "error", reason: "write-failed" },
      { status: "error", reason: "sync-failed" },
    ] as const) {
      expect(GoogleDriveConnectResultSchema.parse(result)).toEqual(result);
    }
    expect(
      GoogleDriveConnectResultSchema.safeParse({ status: "error", reason: "unknown" }).success,
    ).toBe(false);
    expect(
      GoogleDriveConnectResultSchema.safeParse({ status: "connected", extra: true }).success,
    ).toBe(false);
    expect(GoogleDriveConnectErrorReasonSchema.options).toContain("token-storage-failed");
  });

  it("persists optional Google Drive provider metadata independently of syncFolderPath", () => {
    const legacy = AppSettingsSchema.parse({});
    expect(legacy.storage).not.toHaveProperty("syncProvider");
    expect(legacy.storage).not.toHaveProperty("googleDriveConnection");

    const google = AppSettingsSchema.parse({
      storage: {
        syncFolderPath: null,
        syncProvider: "google-drive",
        googleDriveConnection: { connectedAt: "2026-12-20T05:00:00.000Z" },
      },
    });
    expect(google.storage).toMatchObject({
      syncFolderPath: null,
      syncProvider: "google-drive",
      googleDriveConnection: { connectedAt: "2026-12-20T05:00:00.000Z" },
    });
    expect(
      AppSettingsSchema.safeParse({
        storage: {
          syncProvider: "google-drive",
          googleDriveConnection: { connectedAt: "not-a-date" },
        },
      }).success,
    ).toBe(false);
    expect(
      PartialAppSettingsSchema.safeParse({
        storage: { syncProvider: "google-drive" },
      }).success,
    ).toBe(true);
  });

  it("validates folder candidates, folder pick results, and connect results", () => {
    expect(
      SyncFolderCandidateSchema.parse({ label: "iCloud Drive", path: "/Users/tester/iCloud" }),
    ).toEqual({ label: "iCloud Drive", path: "/Users/tester/iCloud" });
    expect(SyncFolderCandidateSchema.safeParse({ label: "", path: "/x" }).success).toBe(false);
    expect(SyncFolderCandidateSchema.safeParse({ label: "x", path: "/x", extra: 1 }).success).toBe(
      false,
    );

    expect(SyncFolderPickResultSchema.parse({ status: "picked", path: "/x" })).toEqual({
      status: "picked",
      path: "/x",
    });
    expect(SyncFolderPickResultSchema.parse({ status: "cancelled" })).toEqual({
      status: "cancelled",
    });
    expect(SyncFolderPickResultSchema.safeParse({ status: "picked", path: "" }).success).toBe(
      false,
    );

    expect(SyncConnectResultSchema.parse({ status: "connected" })).toEqual({
      status: "connected",
    });
    expect(SyncConnectResultSchema.parse({ status: "error", reason: "newer-format" })).toEqual({
      status: "error",
      reason: "newer-format",
    });
    expect(SyncConnectResultSchema.parse({ status: "error", reason: "invalid-folder" })).toEqual({
      status: "error",
      reason: "invalid-folder",
    });
    expect(SyncConnectResultSchema.safeParse({ status: "error", reason: "nope" }).success).toBe(
      false,
    );
    expect(SyncConnectResultSchema.safeParse({ status: "connected", reason: null }).success).toBe(
      false,
    );
  });

  it("adds local storage settings defaults without migrating legacy settings", () => {
    expect(DEFAULT_APP_SETTINGS.storage).toEqual({
      syncFolderPath: null,
      syncPaused: false,
      lastSyncedAt: null,
    });
    expect(AppSettingsSchema.parse({ general: { theme: "dark" } }).storage).toEqual({
      syncFolderPath: null,
      syncPaused: false,
      lastSyncedAt: null,
    });
    expect(
      PartialAppSettingsSchema.parse({
        storage: { syncFolderPath: "/Users/tester/Drive", syncPaused: true },
      }),
    ).toEqual({
      storage: { syncFolderPath: "/Users/tester/Drive", syncPaused: true },
    });
    expect(AppSettingsSchema.safeParse({ storage: { lastSyncedAt: "not-a-date" } }).success).toBe(
      false,
    );
  });

  it("validates read-only Remote Books results and error reasons", () => {
    expect(
      RemoteBooksResultSchema.parse({
        status: "listed",
        books: [{ title: "Middlemarch", author: "George Eliot" }],
      }),
    ).toEqual({
      status: "listed",
      books: [{ title: "Middlemarch", author: "George Eliot" }],
    });
    for (const reason of [
      "disconnected",
      "cancelled",
      "auth",
      "permission",
      "offline",
      "timeout",
      "corrupt",
      "error",
    ] as const) {
      expect(RemoteBooksResultSchema.parse({ status: "error", reason })).toEqual({
        status: "error",
        reason,
      });
    }
    expect(
      RemoteBooksResultSchema.safeParse({
        status: "listed",
        books: [{ title: "", author: "George Eliot" }],
      }).success,
    ).toBe(false);
    expect(
      RemoteBooksResultSchema.safeParse({
        status: "listed",
        books: [
          {
            title: "Middlemarch",
            author: "George Eliot",
            path: "Tranquility/devices/device-a.json",
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("recognizes connected iCloud Drive folder paths by the CloudDocs container", () => {
    expect(
      isICloudDriveFolderPath("/Users/reader/Library/Mobile Documents/com~apple~CloudDocs"),
    ).toBe(true);
    expect(
      isICloudDriveFolderPath(
        "/Users/reader/Library/Mobile Documents/com~apple~CloudDocs/Tranquility",
      ),
    ).toBe(true);
    expect(isICloudDriveFolderPath("/Users/reader/Dropbox/Tranquility")).toBe(false);
    expect(isICloudDriveFolderPath("/Users/reader/com~apple~CloudDocs-backup")).toBe(false);
    expect(isICloudDriveFolderPath(null)).toBe(false);
    expect(isICloudDriveFolderPath("")).toBe(false);
  });

  it("declares dedicated sync IPC channels", () => {
    expect(IPC_CHANNELS.SYNC_STATE_GET).toBe("tranquility:sync:state-get");
    expect(IPC_CHANNELS.SYNC_STATE_CHANGED).toBe("tranquility:sync:state-changed");
    expect(IPC_CHANNELS.SYNC_DETECT_FOLDERS).toBe("tranquility:sync:detect-folders");
    expect(IPC_CHANNELS.SYNC_PICK_FOLDER).toBe("tranquility:sync:pick-folder");
    expect(IPC_CHANNELS.SYNC_CONNECT).toBe("tranquility:sync:connect");
    expect(IPC_CHANNELS.SYNC_DISCONNECT).toBe("tranquility:sync:disconnect");
    expect(IPC_CHANNELS.SYNC_SET_PAUSED).toBe("tranquility:sync:set-paused");
    expect(IPC_CHANNELS.SYNC_NOW).toBe("tranquility:sync:now");
    expect(IPC_CHANNELS.SYNC_LIST_REMOTE_BOOKS).toBe("tranquility:sync:list-remote-books");
    expect(IPC_CHANNELS.SYNC_OPEN_ICLOUD_SETTINGS).toBe("tranquility:sync:open-icloud-settings");
  });
});
