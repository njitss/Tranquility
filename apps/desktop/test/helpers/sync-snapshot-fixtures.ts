import type {
  SyncBookRecord,
  SyncCollectionRecord,
  SyncCustomVoiceRecord,
  SyncRecords,
  SyncSnapshotRecords,
} from "@tranquility/shared";

import { createSyncSnapshot } from "../../src/main/core/sync-snapshot.js";
import type { SyncStoragePort } from "../../src/main/core/sync-storage-port.js";

export const REAL_SHA = "a".repeat(64);
export const DEVICE_A = "0a1b2c3d-4e5f-6789-abcd-ef0123456789";
export const DEVICE_B = "device-b";

export const emptySnapshotRecords = (): SyncSnapshotRecords => ({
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
  voices: [],
});

export const emptyRecords = (): SyncRecords => ({
  ...emptySnapshotRecords(),
});

export const legacyV3SnapshotRecords = () => {
  const {
    highlightPalette: _highlightPalette,
    voices: _voices,
    ...records
  } = emptySnapshotRecords();
  return records;
};

export const legacyV5SnapshotRecords = () => {
  const { voices: _voices, ...records } = emptySnapshotRecords();
  return records;
};

export const makeBook = (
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
  deviceId: DEVICE_A,
  ...overrides,
});

export const makeCollection = (
  overrides: Partial<SyncCollectionRecord> & Pick<SyncCollectionRecord, "id">,
): SyncCollectionRecord => ({
  name: "Field Notes",
  parentId: null,
  icon: null,
  createdAt: "2026-11-15T10:00:00.000Z",
  updatedAt: "2026-11-15T10:00:00.000Z",
  deletedAt: null,
  deviceId: DEVICE_A,
  ...overrides,
});

export const makeVoice = (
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
  audioSha256: "b".repeat(64),
  updatedAt: "2026-12-17T10:00:00.000Z",
  deletedAt: null,
  deviceId: DEVICE_A,
  ...overrides,
});

export const makeSnapshot = (
  overrides: Record<string, unknown> = {},
  records: Record<string, unknown> = {},
) => ({
  formatVersion: 6,
  writerDeviceId: DEVICE_A,
  appVersion: "0.1.0",
  exportedAt: "2026-12-20T05:00:00.000Z",
  records: {
    ...emptySnapshotRecords(),
    books: [makeBook({ id: "book-1" })],
    collections: [makeCollection({ id: "col-1" })],
    ...records,
  },
  ...overrides,
});

export interface SerializedSnapshotFixtureOptions {
  books?: SyncBookRecord[];
  voices?: SyncCustomVoiceRecord[];
  formatVersion?: number;
}

export function serializeSnapshotFixture(
  writerDeviceId: string,
  options: SerializedSnapshotFixtureOptions = {},
): string {
  const snapshot = createSyncSnapshot({
    writerDeviceId,
    appVersion: "0.1.0",
    exportedAt: "2026-12-20T04:00:00.000Z",
    records: {
      ...emptyRecords(),
      ...(options.books ? { books: options.books } : {}),
      ...(options.voices ? { voices: options.voices } : {}),
    },
  });
  return JSON.stringify(
    options.formatVersion === undefined
      ? snapshot
      : { ...snapshot, formatVersion: options.formatVersion },
  );
}

export const createFakeStorage = (overrides: Partial<SyncStoragePort> = {}) => {
  const writes: Array<{ records: SyncRecords; onCommitted?: () => void }> = [];
  const storage: SyncStoragePort = {
    deviceId: DEVICE_A,
    exportSyncRecords: () => emptyRecords(),
    writeSyncMerge: (records, options) => {
      writes.push({ records, onCommitted: options?.onCommitted });
      options?.onCommitted?.();
      return true;
    },
    ...overrides,
  };
  return { storage, writes };
};
