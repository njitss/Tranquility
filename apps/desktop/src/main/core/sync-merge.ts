import type {
  SyncRecords,
  SyncSnapshotRecords,
  SyncSnapshotRecordsV1,
  SyncSnapshotRecordsV2,
  SyncSnapshotRecordsV3,
  SyncSnapshotRecordsV4,
  SyncSnapshotRecordsV5,
} from "@tranquility/shared";

export interface SyncRecordMergeMetadata {
  readonly id: string;
  readonly updatedAt: string;
  readonly deletedAt: string | null;
  readonly deviceId: string;
}

function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort(compareCodePoints)) {
      const entry = source[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

function canonicalRecordJson(record: unknown): string {
  return JSON.stringify(canonicalizeValue(record));
}

/**
 * Total order for deterministic whole-record LWW merging:
 * newer updatedAt wins; at equal timestamps a live record beats a tombstone,
 * otherwise the lexicographically larger deviceId wins. A canonical record
 * tie-breaker keeps duplicate same-device/same-time input convergent.
 * Returns a positive number when `a` wins, negative when `b` wins.
 */
export function compareSyncRecordWinners(
  a: SyncRecordMergeMetadata,
  b: SyncRecordMergeMetadata,
): number {
  const aMs = Date.parse(a.updatedAt);
  const bMs = Date.parse(b.updatedAt);
  const aValidTimestamp = Number.isFinite(aMs);
  const bValidTimestamp = Number.isFinite(bMs);
  if (aValidTimestamp && bValidTimestamp && aMs !== bMs) {
    return aMs > bMs ? 1 : -1;
  }
  if (aValidTimestamp !== bValidTimestamp) {
    return aValidTimestamp ? 1 : -1;
  }
  if (!aValidTimestamp && a.updatedAt !== b.updatedAt) {
    return compareCodePoints(a.updatedAt, b.updatedAt);
  }

  const aLive = a.deletedAt === null;
  const bLive = b.deletedAt === null;
  if (aLive !== bLive) {
    return aLive ? 1 : -1;
  }

  const deviceComparison = compareCodePoints(a.deviceId, b.deviceId);
  if (deviceComparison !== 0) {
    return deviceComparison;
  }

  return compareCodePoints(canonicalRecordJson(a), canonicalRecordJson(b));
}

function mergeEntityRecords<T extends SyncRecordMergeMetadata>(
  recordSets: ReadonlyArray<readonly T[]>,
): T[] {
  const byId = new Map<string, T>();
  for (const records of recordSets) {
    for (const record of records) {
      const existing = byId.get(record.id);
      if (!existing || compareSyncRecordWinners(record, existing) > 0) {
        byId.set(record.id, record);
      }
    }
  }
  return [...byId.values()].sort((a, b) => compareCodePoints(a.id, b.id));
}

/**
 * Pure, deterministic, idempotent, convergent merge of sync record sets by id.
 * Records are stored independently; merges never synthesize cascading tombstones.
 */
export type SyncMergeRecordSet =
  | SyncRecords
  | SyncSnapshotRecords
  | SyncSnapshotRecordsV5
  | SyncSnapshotRecordsV4
  | SyncSnapshotRecordsV3
  | SyncSnapshotRecordsV2
  | SyncSnapshotRecordsV1;

export function mergeSyncRecords(recordSets: ReadonlyArray<SyncMergeRecordSet>): SyncRecords {
  const highlightPaletteRecordSets: Array<SyncRecords["highlightPalette"]> = [];
  const pronunciationRecordSets: Array<SyncRecords["pronunciationEntries"]> = [];
  const narrationSettingsRecordSets: Array<SyncRecords["narrationSettings"]> = [];
  const spokenPlacesRecordSets: Array<SyncRecords["spokenPlaces"]> = [];
  const voiceRecordSets: Array<SyncRecords["voices"]> = [];
  for (const records of recordSets) {
    if ("highlightPalette" in records) {
      highlightPaletteRecordSets.push(records.highlightPalette);
    }
    if ("pronunciationEntries" in records) {
      pronunciationRecordSets.push(records.pronunciationEntries);
    }
    if ("narrationSettings" in records) {
      narrationSettingsRecordSets.push(records.narrationSettings);
    }
    if ("spokenPlaces" in records) {
      spokenPlacesRecordSets.push(records.spokenPlaces);
    }
    if ("voices" in records) {
      voiceRecordSets.push(records.voices);
    }
  }
  return {
    books: mergeEntityRecords(recordSets.map((records) => records.books)),
    collections: mergeEntityRecords(recordSets.map((records) => records.collections)).map(
      (collection) => ({
        ...collection,
        parentId: collection.parentId ?? null,
        icon: collection.icon ?? null,
      }),
    ),
    bookCollections: mergeEntityRecords(recordSets.map((records) => records.bookCollections)),
    highlights: mergeEntityRecords(recordSets.map((records) => records.highlights)),
    notes: mergeEntityRecords(recordSets.map((records) => records.notes)),
    bookmarks: mergeEntityRecords(recordSets.map((records) => records.bookmarks)),
    highlightPalette: mergeEntityRecords(highlightPaletteRecordSets),
    pronunciationEntries: mergeEntityRecords(pronunciationRecordSets),
    narrationSettings: mergeEntityRecords(narrationSettingsRecordSets),
    spokenPlaces: mergeEntityRecords(spokenPlacesRecordSets),
    voices: mergeEntityRecords(voiceRecordSets),
  };
}
