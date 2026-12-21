import type {
  SyncBookRecord,
  SyncBookmarkRecord,
  SyncCollectionRecord,
  SyncCustomVoiceRecord,
  SyncHighlightPaletteRecord,
  SyncHighlightRecord,
  SyncNoteRecord,
  SyncRecords,
} from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import {
  type SyncRecordMergeMetadata,
  compareSyncRecordWinners,
  mergeSyncRecords,
} from "../src/main/core/sync-merge.js";

const REAL_SHA = "a".repeat(64);

const emptyRecords = (): SyncRecords => ({
  books: [],
  collections: [],
  bookCollections: [],
  highlights: [],
  notes: [],
  bookmarks: [],
  highlightPalette: [],
  pronunciationEntries: [],
  narrationSettings: [],
  spokenPlaces: [],
  voices: [],
});

const makeBook = (
  overrides: Partial<SyncBookRecord> & Pick<SyncBookRecord, "id">,
): SyncBookRecord => ({
  title: "Lanterns at Dusk",
  author: "Clara Vance",
  category: "Essays",
  coverTone: "sage",
  epubSha256: REAL_SHA,
  coverSha256: null,
  coverExt: null,
  totalPages: 60,
  currentPage: 12,
  progressPercent: 20,
  currentChapterId: "ch-1",
  currentCfi: "epubcfi(/6/4!/4/2/1:0)",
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
  deviceId: "device-a",
  ...overrides,
});

const makeCollection = (
  overrides: Partial<SyncCollectionRecord> & Pick<SyncCollectionRecord, "id">,
): SyncCollectionRecord => ({
  name: "Field Notes",
  parentId: null,
  icon: null,
  createdAt: "2026-11-15T10:00:00.000Z",
  updatedAt: "2026-11-15T10:00:00.000Z",
  deletedAt: null,
  deviceId: "device-a",
  ...overrides,
});

const makeBookCollection = (bookId: string, collectionId: string, overrides = {}) => ({
  id: `${bookId}::${collectionId}`,
  bookId,
  collectionId,
  createdAt: "2026-11-15T10:00:00.000Z",
  updatedAt: "2026-11-15T10:00:00.000Z",
  deletedAt: null,
  deviceId: "device-a",
  ...overrides,
});

const makePalette = (
  overrides: Partial<SyncHighlightPaletteRecord> & Pick<SyncHighlightPaletteRecord, "id">,
): SyncHighlightPaletteRecord => ({
  name: "Botanical Sage",
  color: "#597D58",
  sortOrder: 0,
  createdAt: "2000-01-01T00:00:00.000Z",
  updatedAt: "2000-01-01T00:00:00.000Z",
  deletedAt: null,
  deviceId: "00000000-0000-0000-0000-000000000000",
  ...overrides,
});

const makeVoice = (
  overrides: Partial<SyncCustomVoiceRecord> & Pick<SyncCustomVoiceRecord, "id">,
): SyncCustomVoiceRecord => ({
  name: "Calm Clara",
  language: "en",
  source: "designed",
  description: "Warm studio voice",
  refText: "Good evening.",
  orbPalette: "sage",
  orbSeed: 4.2,
  durationSec: 7,
  createdAt: "2026-12-17T10:00:00.000Z",
  createdWith: {
    providerId: "qwen3-tts-voice-design",
    modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
  },
  playbackEngine: "qwen3-tts-base",
  audioSha256: REAL_SHA,
  updatedAt: "2026-12-17T10:00:00.000Z",
  deletedAt: null,
  deviceId: "device-a",
  ...overrides,
});

const makeHighlight = (
  overrides: Partial<SyncHighlightRecord> & Pick<SyncHighlightRecord, "id">,
): SyncHighlightRecord => ({
  bookId: "book-1",
  color: "botanical-sage",
  anchor: {
    cfi: "epubcfi(/6/2!/4/2,/1:0,/1:12)",
    chapterId: "ch-1",
    pageNumber: 1,
    quote: "Early light",
  },
  createdAt: "2026-12-09T19:10:00.000Z",
  updatedAt: "2026-12-09T19:10:00.000Z",
  deletedAt: null,
  deviceId: "device-a",
  ...overrides,
});

const makeNote = (
  overrides: Partial<SyncNoteRecord> & Pick<SyncNoteRecord, "id">,
): SyncNoteRecord => ({
  bookId: "book-1",
  highlightId: "hl-1",
  body: "Opening image.",
  createdAt: "2026-12-09T19:12:00.000Z",
  updatedAt: "2026-12-09T19:12:00.000Z",
  deletedAt: null,
  deviceId: "device-a",
  ...overrides,
});

const makeBookmark = (
  overrides: Partial<SyncBookmarkRecord> & Pick<SyncBookmarkRecord, "id">,
): SyncBookmarkRecord => ({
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
  deviceId: "device-a",
  ...overrides,
});

describe("pure sync record merge", () => {
  it("merges by record id with newer updatedAt winning and preserving winning metadata", () => {
    const local = emptyRecords();
    local.books = [makeBook({ id: "book-1", title: "Local Title" })];
    local.notes = [makeNote({ id: "note-1", body: "Local note", highlightId: "missing" })];

    const remote = emptyRecords();
    remote.books = [
      makeBook({
        id: "book-1",
        title: "Remote Tombstone",
        updatedAt: "2026-12-11T09:30:00.000Z",
        deletedAt: "2026-12-11T09:30:00.000Z",
        deviceId: "device-b",
      }),
      makeBook({
        id: "book-2",
        title: "Older Remote",
        updatedAt: "2026-12-08T09:30:00.000Z",
        deviceId: "device-b",
      }),
    ];

    const merged = mergeSyncRecords([local, remote]);
    expect(merged.books).toEqual([
      {
        ...remote.books[0],
      },
      {
        ...remote.books[1],
      },
    ]);
    expect(merged.books[0]).toMatchObject({
      title: "Remote Tombstone",
      deletedAt: "2026-12-11T09:30:00.000Z",
      updatedAt: "2026-12-11T09:30:00.000Z",
      deviceId: "device-b",
    });
    // Orphans are stored independently; merge never synthesizes cascading tombstones.
    expect(merged.notes).toEqual(local.notes);

    const downgradeAttempt = mergeSyncRecords([
      merged,
      {
        ...emptyRecords(),
        books: [
          makeBook({
            id: "book-1",
            title: "Stale Live Record",
            updatedAt: "2026-12-10T09:30:00.000Z",
            deviceId: "device-c",
          }),
        ],
      },
    ]);
    expect(downgradeAttempt.books.find((book) => book.id === "book-1")).toEqual(merged.books[0]);
  });

  it("merges Collection icon updates with the winning Collection record", () => {
    const local = emptyRecords();
    local.collections = [
      makeCollection({
        id: "col-icon",
        icon: { kind: "lucide", name: "book-open", color: "#3a7d44" },
      }),
    ];
    const remote = emptyRecords();
    remote.collections = [
      makeCollection({
        id: "col-icon",
        icon: { kind: "emoji", emoji: "📚" },
        updatedAt: "2026-12-11T09:30:00.000Z",
        deviceId: "device-b",
      }),
    ];

    const merged = mergeSyncRecords([local, remote]);
    expect(merged.collections.find((collection) => collection.id === "col-icon")?.icon).toEqual({
      kind: "emoji",
      emoji: "📚",
    });
  });

  it("applies equal-time device tie-breaking and the conservative tombstone rule", () => {
    const equalTime = "2026-12-10T09:30:00.000Z";
    const liveFromA = makeBook({ id: "book-1", title: "A", deviceId: "device-a" });
    const liveFromB = makeBook({
      id: "book-1",
      title: "B",
      updatedAt: equalTime,
      deviceId: "device-b",
    });
    expect(
      mergeSyncRecords([
        { ...emptyRecords(), books: [liveFromA] },
        { ...emptyRecords(), books: [liveFromB] },
      ]).books[0],
    ).toEqual(liveFromB);

    const tombstoneFromB = makeBook({
      id: "book-1",
      title: "Tombstone B",
      updatedAt: equalTime,
      deletedAt: equalTime,
      deviceId: "device-b",
    });
    // Equal-time live wins over tombstone even when the tombstone's device ID sorts later.
    expect(
      mergeSyncRecords([
        { ...emptyRecords(), books: [tombstoneFromB] },
        { ...emptyRecords(), books: [liveFromA] },
      ]).books[0],
    ).toEqual(liveFromA);
    expect(
      mergeSyncRecords([
        { ...emptyRecords(), books: [liveFromB] },
        { ...emptyRecords(), books: [tombstoneFromB] },
      ]).books[0],
    ).toEqual(liveFromB);

    // Tombstones still tie-break by device ID among themselves.
    const tombstoneFromA = makeBook({
      id: "book-1",
      title: "Tombstone A",
      updatedAt: equalTime,
      deletedAt: equalTime,
      deviceId: "device-a",
    });
    expect(
      mergeSyncRecords([
        { ...emptyRecords(), books: [tombstoneFromA] },
        { ...emptyRecords(), books: [tombstoneFromB] },
      ]).books[0],
    ).toEqual(tombstoneFromB);

    // A strictly newer tombstone beats a live record and a strictly newer live resurrects.
    const newerTombstone = makeBook({
      id: "book-1",
      title: "Newer Tombstone",
      updatedAt: "2026-12-11T09:30:00.000Z",
      deletedAt: "2026-12-11T09:30:00.000Z",
      deviceId: "device-a",
    });
    expect(
      mergeSyncRecords([
        { ...emptyRecords(), books: [liveFromB] },
        { ...emptyRecords(), books: [newerTombstone] },
      ]).books[0],
    ).toEqual(newerTombstone);
    const newestLive = makeBook({
      id: "book-1",
      title: "Newest Live",
      updatedAt: "2026-12-12T09:30:00.000Z",
      deviceId: "device-a",
    });
    expect(
      mergeSyncRecords([
        { ...emptyRecords(), books: [newerTombstone] },
        { ...emptyRecords(), books: [newestLive] },
      ]).books[0],
    ).toEqual(newestLive);
  });

  it("is deterministic, idempotent, associative, and convergent across scan orders", () => {
    const devices = ["device-a", "device-b", "device-c"];
    const timestamps = [
      "2026-12-10T09:30:00.000Z",
      "2026-12-10T09:30:00.000Z",
      "2026-12-11T09:30:00.000Z",
      "2026-12-12T09:30:00.000Z",
    ];
    const sets: SyncRecords[] = [];
    for (let setIndex = 0; setIndex < 8; setIndex += 1) {
      const records = emptyRecords();
      for (let recordIndex = 0; recordIndex < 12; recordIndex += 1) {
        const id = `book-${recordIndex % 5}`;
        const timestamp = timestamps[(recordIndex + setIndex) % timestamps.length] as string;
        const isDeleted = (recordIndex + setIndex) % 3 === 0;
        records.books.push(
          makeBook({
            id,
            title: `Title ${setIndex}-${recordIndex}`,
            updatedAt: timestamp,
            deletedAt: isDeleted ? timestamp : null,
            deviceId: devices[(recordIndex + setIndex) % devices.length] as string,
          }),
        );
      }
      for (let recordIndex = 0; recordIndex < 4; recordIndex += 1) {
        records.collections.push(
          makeCollection({
            id: `col-${recordIndex}`,
            name: `Collection ${setIndex}-${recordIndex}`,
            updatedAt: timestamps[(recordIndex + setIndex) % timestamps.length] as string,
            deletedAt: (recordIndex + setIndex) % 2 === 0 ? timestamps[0] : null,
            deviceId: devices[(recordIndex + setIndex) % devices.length] as string,
          }),
        );
        records.bookCollections.push(
          makeBookCollection(`book-${recordIndex}`, `col-${recordIndex}`, {
            updatedAt: timestamps[(recordIndex + setIndex) % timestamps.length] as string,
            deviceId: devices[(recordIndex + setIndex) % devices.length] as string,
          }),
        );
        records.highlights.push(
          makeHighlight({
            id: `hl-${recordIndex}`,
            updatedAt: timestamps[(recordIndex + setIndex) % timestamps.length] as string,
            deviceId: devices[(recordIndex + setIndex) % devices.length] as string,
          }),
        );
        records.notes.push(
          makeNote({
            id: `note-${recordIndex}`,
            updatedAt: timestamps[(recordIndex + setIndex) % timestamps.length] as string,
            deviceId: devices[(recordIndex + setIndex) % devices.length] as string,
          }),
        );
        records.bookmarks.push(
          makeBookmark({
            id: `bm-${recordIndex}`,
            updatedAt: timestamps[(recordIndex + setIndex) % timestamps.length] as string,
            deviceId: devices[(recordIndex + setIndex) % devices.length] as string,
          }),
        );
      }
      sets.push(records);
    }

    const merged = mergeSyncRecords(sets);
    for (const key of [
      "books",
      "collections",
      "bookCollections",
      "highlights",
      "notes",
      "bookmarks",
    ] as const) {
      const ids = merged[key].map((record) => record.id);
      expect(ids).toEqual([...ids].sort());
      expect(new Set(ids).size).toBe(ids.length);
    }

    const reversed = mergeSyncRecords([...sets].reverse());
    expect(reversed).toEqual(merged);
    const rotated = mergeSyncRecords([...sets.slice(3), ...sets.slice(0, 3)]);
    expect(rotated).toEqual(merged);
    expect(mergeSyncRecords([merged])).toEqual(merged);

    const [first, second, third, ...rest] = sets;
    if (!first || !second || !third) {
      throw new Error("Expected fixture sets");
    }
    expect(mergeSyncRecords([mergeSyncRecords([first, second]), third])).toEqual(
      mergeSyncRecords([first, mergeSyncRecords([second, third])]),
    );
    expect(mergeSyncRecords([mergeSyncRecords(sets), ...rest])).toEqual(merged);
  });

  it("merges Read-Aloud Maturity entities with whole-record LWW and treats absent v1 arrays as empty", () => {
    const createdAt = "2026-12-10T09:30:00.000Z";
    const local = emptyRecords();
    local.narrationSettings = [
      {
        id: "book-1",
        bookId: "book-1",
        providerId: "kokoro-tts",
        modelId: "mlx-community/Kokoro-82M-bf16",
        voiceId: "af_heart",
        speed: 1.25,
        expressiveness: null,
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
        deviceId: "device-a",
      },
    ];
    local.pronunciationEntries = [
      {
        id: "pronunciation::global::siobhan",
        bookId: null,
        phrase: "Siobhan",
        respelling: "Shiv-awn",
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
        deviceId: "device-a",
      },
    ];
    local.spokenPlaces = [
      {
        id: "book-1",
        bookId: "book-1",
        cfi: "epubcfi(/6/4!/4/2/1:0)",
        quote: "A quiet desk.",
        sectionIndex: 2,
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
        deviceId: "device-a",
      },
    ];

    const remote = emptyRecords();
    remote.narrationSettings = [
      {
        ...(local.narrationSettings[0] as NonNullable<(typeof local.narrationSettings)[0]>),
        speed: 1.75,
        updatedAt: "2026-12-11T09:30:00.000Z",
        deletedAt: "2026-12-11T09:30:00.000Z",
        deviceId: "device-b",
      },
    ];
    remote.pronunciationEntries = [
      {
        ...(local.pronunciationEntries[0] as NonNullable<(typeof local.pronunciationEntries)[0]>),
        respelling: "SHIV-awn",
        updatedAt: createdAt,
        deviceId: "zzzzzz",
      },
    ];
    remote.spokenPlaces = [
      {
        ...(local.spokenPlaces[0] as NonNullable<(typeof local.spokenPlaces)[0]>),
        updatedAt: "2026-12-09T09:30:00.000Z",
        deviceId: "device-b",
      },
    ];

    const merged = mergeSyncRecords([remote, local]);
    expect(merged.narrationSettings[0]).toMatchObject({
      speed: 1.75,
      deletedAt: "2026-12-11T09:30:00.000Z",
      deviceId: "device-b",
    });
    expect(merged.pronunciationEntries[0]).toMatchObject({
      respelling: "SHIV-awn",
      deviceId: "zzzzzz",
    });
    expect(merged.spokenPlaces[0]).toEqual(local.spokenPlaces[0]);

    const v1Records = {
      books: [],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    };
    expect(mergeSyncRecords([v1Records])).toEqual({
      ...v1Records,
      highlightPalette: [],
      pronunciationEntries: [],
      narrationSettings: [],
      spokenPlaces: [],
      voices: [],
    });
  });

  it("merges Custom Voice metadata with whole-record LWW, tombstones, and preserved provenance", () => {
    const local = emptyRecords();
    local.voices = [
      makeVoice({ id: "voice-1", name: "Local Name", updatedAt: "2026-12-17T10:00:00.000Z" }),
    ];
    const remote = emptyRecords();
    remote.voices = [
      makeVoice({
        id: "voice-1",
        name: "Remote Tombstone",
        updatedAt: "2026-12-18T10:00:00.000Z",
        deletedAt: "2026-12-18T10:00:00.000Z",
        deviceId: "device-b",
      }),
      makeVoice({
        id: "voice-2",
        name: "Cloned Remote",
        source: "cloned",
        createdWith: null,
        description: undefined,
        refText: undefined,
        orbPalette: "plum",
        orbSeed: 9.5,
        audioSha256: "c".repeat(64),
        deviceId: "device-b",
      }),
    ];
    const merged = mergeSyncRecords([local, remote]);
    expect(merged.voices).toHaveLength(2);
    expect(merged.voices[0]).toMatchObject({
      id: "voice-1",
      name: "Remote Tombstone",
      deletedAt: "2026-12-18T10:00:00.000Z",
      createdWith: {
        providerId: "qwen3-tts-voice-design",
        modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
      },
      playbackEngine: "qwen3-tts-base",
      audioSha256: REAL_SHA,
      deviceId: "device-b",
    });
    expect(merged.voices[1]).toMatchObject({
      id: "voice-2",
      source: "cloned",
      createdWith: null,
      playbackEngine: "qwen3-tts-base",
      audioSha256: "c".repeat(64),
    });

    const equalTimeTombstone = makeVoice({
      id: "voice-1",
      name: "Equal Time Tombstone",
      updatedAt: "2026-12-18T10:00:00.000Z",
      deletedAt: "2026-12-18T10:00:00.000Z",
      deviceId: "device-z",
    });
    const equalTimeLive = makeVoice({
      id: "voice-1",
      name: "Equal Time Live",
      updatedAt: "2026-12-18T10:00:00.000Z",
      deviceId: "device-a",
    });
    expect(
      mergeSyncRecords([
        { ...emptyRecords(), voices: [equalTimeTombstone] },
        { ...emptyRecords(), voices: [equalTimeLive] },
      ]).voices[0],
    ).toEqual(equalTimeLive);
  });

  it("treats missing legacy v1/v2 Collection parentId as null during merge", () => {
    const legacy = {
      books: [],
      collections: [
        {
          id: "col-legacy",
          name: "Legacy Collection",
          createdAt: "2026-11-15T10:00:00.000Z",
          updatedAt: "2026-11-15T10:00:00.000Z",
          deletedAt: null,
          deviceId: "device-a",
        },
      ],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    };
    const merged = mergeSyncRecords([legacy as unknown as SyncRecords]);
    expect(merged.collections[0]?.parentId).toBeNull();
  });

  it("merges nested Collection parentId as whole-record LWW without rewriting orphans, cycles, or cascading tombstones", () => {
    const local = emptyRecords();
    local.collections = [
      makeCollection({
        id: "col-parent",
        name: "Parent",
        parentId: null,
        updatedAt: "2026-12-10T00:00:00.000Z",
        deviceId: "device-a",
      }),
      makeCollection({
        id: "col-child",
        name: "Child",
        parentId: "col-parent",
        updatedAt: "2026-12-10T00:00:00.000Z",
        deviceId: "device-a",
      }),
      makeCollection({
        id: "col-cycle-a",
        name: "Cycle A",
        parentId: "col-cycle-b",
        updatedAt: "2026-12-10T00:00:00.000Z",
        deviceId: "device-a",
      }),
      makeCollection({
        id: "col-cycle-b",
        name: "Cycle B",
        parentId: "col-cycle-a",
        updatedAt: "2026-12-10T00:00:00.000Z",
        deviceId: "device-a",
      }),
    ];

    const remote = emptyRecords();
    remote.collections = [
      makeCollection({
        id: "col-parent",
        name: "Parent Moved",
        parentId: "col-missing",
        updatedAt: "2026-12-11T00:00:00.000Z",
        deviceId: "device-b",
      }),
      makeCollection({
        id: "col-child",
        name: "Child Stale Move",
        parentId: "col-elsewhere",
        updatedAt: "2026-12-09T00:00:00.000Z",
        deviceId: "device-b",
      }),
      makeCollection({
        id: "col-parent-tombstone",
        name: "Tombstoned Parent",
        parentId: "col-root",
        updatedAt: "2026-12-11T00:00:00.000Z",
        deletedAt: "2026-12-11T00:00:00.000Z",
        deviceId: "device-b",
      }),
    ];

    const merged = mergeSyncRecords([local, remote]);
    expect(
      merged.collections.map(({ id, parentId, updatedAt, deletedAt, deviceId }) => ({
        id,
        parentId,
        updatedAt,
        deletedAt,
        deviceId,
      })),
    ).toEqual([
      {
        id: "col-child",
        parentId: "col-parent",
        updatedAt: "2026-12-10T00:00:00.000Z",
        deletedAt: null,
        deviceId: "device-a",
      },
      {
        id: "col-cycle-a",
        parentId: "col-cycle-b",
        updatedAt: "2026-12-10T00:00:00.000Z",
        deletedAt: null,
        deviceId: "device-a",
      },
      {
        id: "col-cycle-b",
        parentId: "col-cycle-a",
        updatedAt: "2026-12-10T00:00:00.000Z",
        deletedAt: null,
        deviceId: "device-a",
      },
      {
        id: "col-parent",
        parentId: "col-missing",
        updatedAt: "2026-12-11T00:00:00.000Z",
        deletedAt: null,
        deviceId: "device-b",
      },
      {
        id: "col-parent-tombstone",
        parentId: "col-root",
        updatedAt: "2026-12-11T00:00:00.000Z",
        deletedAt: "2026-12-11T00:00:00.000Z",
        deviceId: "device-b",
      },
    ]);
    expect(merged.collections.find((item) => item.id === "col-child")?.deletedAt).toBeNull();
  });

  it("merges Highlight palette records with LWW, equal-time live-wins, strict-newer tombstones, and device tie-breaking", () => {
    const equalTime = "2026-12-10T09:30:00.000Z";
    const local = emptyRecords();
    local.highlightPalette = [
      makePalette({
        id: "hlc-id",
        name: "Local Name",
        color: "#112233",
        sortOrder: 5,
        updatedAt: equalTime,
        deviceId: "device-a",
      }),
      makePalette({
        id: "hlc-typo",
        name: "Tie A",
        updatedAt: equalTime,
        deviceId: "device-a",
      }),
      makePalette({
        id: "hlc-deleted",
        name: "Deleted Default",
        updatedAt: "2026-12-05T00:00:00.000Z",
        deletedAt: "2026-12-05T00:00:00.000Z",
        deviceId: "device-a",
      }),
    ];
    const remote = emptyRecords();
    remote.highlightPalette = [
      makePalette({
        id: "hlc-id",
        name: "Remote Rename",
        color: "#445566",
        sortOrder: 5,
        updatedAt: "2026-12-11T09:30:00.000Z",
        deviceId: "device-b",
      }),
      makePalette({
        id: "hlc-typo",
        name: "Tie B",
        updatedAt: equalTime,
        deviceId: "device-b",
      }),
      // Strictly newer tombstone beats the older live seed default.
      makePalette({
        id: "hlc-deleted",
        name: "Deleted Default",
        updatedAt: "2026-12-11T09:30:00.000Z",
        deletedAt: "2026-12-11T09:30:00.000Z",
        deviceId: "device-b",
      }),
      makePalette({
        id: "hlc-live-tie",
        name: "Live Wins",
        updatedAt: equalTime,
        deviceId: "device-a",
      }),
    ];
    const tombstoneTie = emptyRecords();
    tombstoneTie.highlightPalette = [
      makePalette({
        id: "hlc-live-tie",
        name: "Tombstone Loses",
        updatedAt: equalTime,
        deletedAt: equalTime,
        deviceId: "zzzzzzzz",
      }),
      makePalette({
        id: "hlc-tombstone-tie",
        name: "Tombstone Tie Z",
        updatedAt: equalTime,
        deletedAt: equalTime,
        deviceId: "zzzzzzzz",
      }),
      makePalette({
        id: "hlc-typo",
        name: "Tie Tombstone Loses",
        updatedAt: equalTime,
        deletedAt: equalTime,
        deviceId: "zzzzzzzz",
      }),
    ];

    const merged = mergeSyncRecords([local, remote, tombstoneTie]);
    expect(merged.highlightPalette.map((record) => record.id)).toEqual([
      "hlc-deleted",
      "hlc-id",
      "hlc-live-tie",
      "hlc-tombstone-tie",
      "hlc-typo",
    ]);
    expect(merged.highlightPalette.find((record) => record.id === "hlc-id")).toMatchObject({
      name: "Remote Rename",
      color: "#445566",
      sortOrder: 5,
      updatedAt: "2026-12-11T09:30:00.000Z",
      deviceId: "device-b",
    });
    expect(merged.highlightPalette.find((record) => record.id === "hlc-deleted")).toMatchObject({
      updatedAt: "2026-12-11T09:30:00.000Z",
      deletedAt: "2026-12-11T09:30:00.000Z",
      deviceId: "device-b",
    });
    expect(merged.highlightPalette.find((record) => record.id === "hlc-live-tie")).toMatchObject({
      name: "Live Wins",
      deletedAt: null,
      deviceId: "device-a",
    });
    expect(
      merged.highlightPalette.find((record) => record.id === "hlc-tombstone-tie"),
    ).toMatchObject({
      name: "Tombstone Tie Z",
      deletedAt: equalTime,
      deviceId: "zzzzzzzz",
    });
    expect(merged.highlightPalette.find((record) => record.id === "hlc-typo")).toMatchObject({
      name: "Tie B",
      deviceId: "device-b",
      deletedAt: null,
    });

    const legacy = {
      books: [],
      collections: [],
      bookCollections: [],
      highlights: [],
      notes: [],
      bookmarks: [],
    };
    expect(mergeSyncRecords([legacy]).highlightPalette).toEqual([]);
    expect(
      mergeSyncRecords([
        legacy,
        {
          ...emptyRecords(),
          highlightPalette: [remote.highlightPalette[0] as SyncHighlightPaletteRecord],
        },
      ]).highlightPalette,
    ).toHaveLength(1);
  });

  it("stores orphaned records independently while sorting each entity by id", () => {
    const orphanSet = emptyRecords();
    orphanSet.bookCollections = [
      makeBookCollection("missing-book", "missing-collection"),
      makeBookCollection("book-1", "deleted-collection", {
        deletedAt: "2026-12-11T00:00:00.000Z",
        updatedAt: "2026-12-11T00:00:00.000Z",
      }),
    ];
    orphanSet.highlights = [makeHighlight({ id: "hl-orphan", bookId: "missing-book" })];
    orphanSet.notes = [makeNote({ id: "note-orphan", highlightId: "missing-highlight" })];
    orphanSet.bookmarks = [makeBookmark({ id: "bm-orphan", bookId: "missing-book" })];

    const merged = mergeSyncRecords([orphanSet]);
    expect(merged).toEqual({
      ...orphanSet,
      voices: [],
      bookCollections: [...orphanSet.bookCollections].sort((a, b) => (a.id < b.id ? -1 : 1)),
    });
    expect(merged.books).toEqual([]);
    expect(merged.collections).toEqual([]);
    expect(merged.bookCollections.map((record) => record.id)).toEqual([
      "book-1::deleted-collection",
      "missing-book::missing-collection",
    ]);
  });

  it("orders invalid and equivalent timestamps deterministically and breaks ties by device before canonical content", () => {
    const baseMetadata = (overrides: Partial<SyncRecordMergeMetadata> = {}) => ({
      id: "record-1",
      updatedAt: "2026-12-10T09:30:00.000Z",
      deletedAt: null,
      deviceId: "device-a",
      ...overrides,
    });

    const invalid = baseMetadata({ updatedAt: "not-a-date" });
    const valid = baseMetadata({ updatedAt: "2026-12-10T09:30:00.000Z" });
    expect(compareSyncRecordWinners(valid, invalid)).toBeGreaterThan(0);
    expect(compareSyncRecordWinners(invalid, valid)).toBeLessThan(0);

    const invalidLater = baseMetadata({
      updatedAt: "not-a-date-z",
      deviceId: "device-a",
    });
    const invalidEarlier = baseMetadata({
      updatedAt: "not-a-date-a",
      deviceId: "device-b",
    });
    expect(compareSyncRecordWinners(invalidLater, invalidEarlier)).toBeGreaterThan(0);
    expect(compareSyncRecordWinners(invalidEarlier, invalidLater)).toBeLessThan(0);
    expect(
      compareSyncRecordWinners(
        baseMetadata({ updatedAt: "not-a-date", deviceId: "device-a" }),
        baseMetadata({ updatedAt: "not-a-date", deviceId: "device-b" }),
      ),
    ).toBeLessThan(0);

    const utcTimestamp = baseMetadata({
      updatedAt: "2026-12-10T09:30:00.000Z",
      deviceId: "device-z",
    });
    const offsetTimestamp = baseMetadata({
      updatedAt: "2026-12-10T10:30:00+01:00",
      deviceId: "device-a",
    });
    expect(compareSyncRecordWinners(utcTimestamp, offsetTimestamp)).toBeGreaterThan(0);
    expect(compareSyncRecordWinners(offsetTimestamp, utcTimestamp)).toBeLessThan(0);

    const laterDeviceWithSmallerCanonicalContent = {
      ...baseMetadata({ deviceId: "device-b" }),
      alpha: "a",
    };
    const earlierDeviceWithLargerCanonicalContent = {
      ...baseMetadata({ deviceId: "device-a" }),
      alpha: "z",
    };
    expect(
      compareSyncRecordWinners(
        laterDeviceWithSmallerCanonicalContent,
        earlierDeviceWithLargerCanonicalContent,
      ),
    ).toBeGreaterThan(0);
    expect(
      compareSyncRecordWinners(
        earlierDeviceWithLargerCanonicalContent,
        laterDeviceWithSmallerCanonicalContent,
      ),
    ).toBeLessThan(0);

    const canonicalA = {
      id: "record-1",
      updatedAt: "2026-12-10T09:30:00.000Z",
      deletedAt: null,
      deviceId: "device-a",
      payload: {
        alpha: 1,
        omega: { nestedB: 2, nestedA: 1 },
        skipped: undefined,
        list: [{ second: 2, first: 1 }],
      },
    };
    const canonicalB = {
      deviceId: "device-a",
      deletedAt: null,
      updatedAt: "2026-12-10T09:30:00.000Z",
      id: "record-1",
      payload: {
        list: [{ first: 1, second: 2 }],
        skipped: undefined,
        omega: { nestedA: 1, nestedB: 2 },
        alpha: 1,
      },
    };
    expect(compareSyncRecordWinners(canonicalA, canonicalB)).toBe(0);

    const arrayPayload = { ...baseMetadata(), payload: [1, 2] };
    const objectPayload = { ...baseMetadata(), payload: { 0: 1, 1: 2 } };
    expect(compareSyncRecordWinners(arrayPayload, objectPayload)).not.toBe(0);

    const firstBook = makeBook({ id: "duplicate-book" });
    const duplicateBook = makeBook({ id: "duplicate-book" });
    const merged = mergeSyncRecords([
      { ...emptyRecords(), books: [firstBook] },
      { ...emptyRecords(), books: [duplicateBook] },
    ]);
    expect(merged.books[0]).toBe(firstBook);
  });
});
