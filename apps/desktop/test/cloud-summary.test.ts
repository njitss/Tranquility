import { describe, expect, it } from "vitest";
import { summarizeRemoteRecords } from "../src/main/core/cloud-summary.js";
import type { SyncMergeRecordSet } from "../src/main/core/sync-merge.js";
import { makeBook, makeVoice } from "./helpers/sync-snapshot-fixtures.js";

function recordSet(
  records: Partial<SyncMergeRecordSet> & Pick<SyncMergeRecordSet, "books" | "voices">,
): SyncMergeRecordSet {
  return {
    collections: [],
    bookCollections: [],
    highlights: [],
    notes: [],
    bookmarks: [],
    highlightPalette: [],
    pronunciationEntries: [],
    narrationSettings: [],
    spokenPlaces: [],
    ...records,
  };
}

describe("summarizeRemoteRecords", () => {
  it("returns zero totals for no snapshots", () => {
    expect(summarizeRemoteRecords([])).toEqual({ books: 0, voices: 0 });
  });

  it("counts merged active books and voices while excluding tombstones and superseded records", () => {
    const summary = summarizeRemoteRecords([
      recordSet({
        books: [
          makeBook({ id: "book-1", deviceId: "device-a", updatedAt: "2026-12-10T00:00:00.000Z" }),
          makeBook({ id: "book-2", deviceId: "device-a" }),
          makeBook({
            id: "book-3",
            deviceId: "device-a",
            updatedAt: "2026-12-09T00:00:00.000Z",
          }),
        ],
        voices: [
          makeVoice({ id: "voice-1", deviceId: "device-a", updatedAt: "2026-12-10T00:00:00.000Z" }),
          makeVoice({
            id: "voice-2",
            deviceId: "device-a",
            updatedAt: "2026-12-11T00:00:00.000Z",
            deletedAt: "2026-12-11T00:00:00.000Z",
          }),
        ],
      }),
      recordSet({
        books: [
          makeBook({
            id: "book-1",
            title: "Updated Title",
            deviceId: "device-b",
            updatedAt: "2026-12-15T00:00:00.000Z",
          }),
          makeBook({
            id: "book-3",
            deviceId: "device-b",
            updatedAt: "2026-12-11T00:00:00.000Z",
            deletedAt: "2026-12-11T00:00:00.000Z",
          }),
          makeBook({ id: "book-4", deviceId: "device-b" }),
        ],
        voices: [
          makeVoice({
            id: "voice-1",
            name: "Updated Voice",
            deviceId: "device-b",
            updatedAt: "2026-12-15T00:00:00.000Z",
          }),
          makeVoice({ id: "voice-3", deviceId: "device-b" }),
        ],
      }),
    ]);

    expect(summary).toEqual({ books: 3, voices: 2 });
  });

  it("counts distinct active records separately even when titles or authors match", () => {
    const summary = summarizeRemoteRecords([
      recordSet({
        books: [
          makeBook({ id: "book-1", title: "Emma", author: "Jane Austen" }),
          makeBook({ id: "book-2", title: "Emma", author: "Jane Austen" }),
        ],
        voices: [
          makeVoice({ id: "voice-1", name: "Shared Name" }),
          makeVoice({ id: "voice-2", name: "Shared Name" }),
        ],
      }),
    ]);

    expect(summary).toEqual({ books: 2, voices: 2 });
  });

  it("restores a record to the active total when a newer live record supersedes a tombstone", () => {
    const summary = summarizeRemoteRecords([
      recordSet({
        books: [makeBook({ id: "book-1" })],
        voices: [makeVoice({ id: "voice-1" })],
      }),
      recordSet({
        books: [
          makeBook({
            id: "book-1",
            deviceId: "device-b",
            updatedAt: "2026-12-21T00:00:00.000Z",
            deletedAt: "2026-12-21T00:00:00.000Z",
          }),
        ],
        voices: [
          makeVoice({
            id: "voice-1",
            deviceId: "device-b",
            updatedAt: "2026-12-21T00:00:00.000Z",
            deletedAt: "2026-12-21T00:00:00.000Z",
          }),
        ],
      }),
      recordSet({
        books: [
          makeBook({
            id: "book-1",
            deviceId: "device-a",
            updatedAt: "2026-12-22T00:00:00.000Z",
          }),
        ],
        voices: [
          makeVoice({
            id: "voice-1",
            deviceId: "device-a",
            updatedAt: "2026-12-22T00:00:00.000Z",
          }),
        ],
      }),
    ]);

    expect(summary).toEqual({ books: 1, voices: 1 });
  });
});
