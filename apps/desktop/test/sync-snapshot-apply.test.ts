import { describe, expect, it } from "vitest";
import { applyRemoteSyncSnapshots } from "../src/main/core/sync-snapshot.js";

import {
  DEVICE_A,
  DEVICE_B,
  createFakeStorage,
  makeBook,
  makeSnapshot,
} from "./helpers/sync-snapshot-fixtures.js";

describe("sync snapshot apply", () => {
  it("commits merged remote records and forwards the post-commit callback seam", () => {
    const { storage, writes } = createFakeStorage();
    const fileA = JSON.stringify(
      makeSnapshot({ writerDeviceId: DEVICE_A }, { books: [makeBook({ id: "book-1" })] }),
    );
    const fileB = JSON.stringify(
      makeSnapshot(
        { writerDeviceId: DEVICE_B },
        {
          books: [
            makeBook({
              id: "book-1",
              title: "B winner",
              updatedAt: "2026-12-12T00:00:00.000Z",
              deviceId: DEVICE_B,
            }),
          ],
        },
      ),
    );
    let committed = 0;
    const result = applyRemoteSyncSnapshots(
      storage,
      [
        { fileName: `${DEVICE_A}.json`, content: fileA },
        { fileName: `${DEVICE_B}.json`, content: fileB },
      ],
      {
        onCommitted: () => {
          committed += 1;
        },
      },
    );
    expect(result.status).toBe("merged");
    expect(writes).toHaveLength(1);
    expect(writes[0]?.records.books[0]).toMatchObject({
      id: "book-1",
      title: "B winner",
      updatedAt: "2026-12-12T00:00:00.000Z",
      deviceId: DEVICE_B,
    });
    expect(committed).toBe(1);
  });

  it("does not write, merge, or broadcast when a newer format blocks the scan", () => {
    const { storage, writes } = createFakeStorage();
    let committed = 0;
    const result = applyRemoteSyncSnapshots(
      storage,
      [
        {
          fileName: `${DEVICE_A}.json`,
          content: JSON.stringify(makeSnapshot()),
        },
        {
          fileName: `${DEVICE_B}.json`,
          content: JSON.stringify({
            formatVersion: 7,
            writerDeviceId: DEVICE_B,
            records: { books: "newer-layout" },
          }),
        },
      ],
      {
        onCommitted: () => {
          committed += 1;
        },
      },
    );
    expect(result).toMatchObject({ status: "blocked-newer-format", formatVersion: 7 });
    expect(writes).toHaveLength(0);
    expect(committed).toBe(0);
  });

  it("ignores malformed, temp, conflict, and mismatched files without writing or blocking valid data", () => {
    const { storage, writes } = createFakeStorage();
    let committed = 0;
    const invalidOnly = applyRemoteSyncSnapshots(
      storage,
      [
        { fileName: `${DEVICE_A} 2.json`, content: "{}" },
        { fileName: `${DEVICE_B}.json`, content: "{broken" },
        {
          fileName: "device-c.json",
          content: JSON.stringify(makeSnapshot({ writerDeviceId: DEVICE_A })),
        },
      ],
      {
        onCommitted: () => {
          committed += 1;
        },
      },
    );
    expect(invalidOnly.status).toBe("unchanged");
    expect(writes).toHaveLength(0);
    expect(committed).toBe(0);

    const result = applyRemoteSyncSnapshots(
      storage,
      [
        { fileName: "device-d.json", content: "{broken" },
        {
          fileName: "device-e.json",
          content: JSON.stringify(
            makeSnapshot(
              { writerDeviceId: "device-e" },
              {
                books: [
                  makeBook({ id: "book-valid", deviceId: "device-e" }),
                  { ...makeBook({ id: "book-invalid", deviceId: "device-e" }), title: "" },
                ],
              },
            ),
          ),
        },
      ],
      {
        onCommitted: () => {
          committed += 1;
        },
      },
    );
    expect(result.status).toBe("merged");
    if (result.status !== "merged") {
      throw new Error("Expected merged result");
    }
    expect(result.diagnostics).toMatchObject({
      validFileCount: 1,
      invalidFileCount: 1,
      skippedRecordCount: 1,
    });
    expect(writes).toHaveLength(1);
    expect(writes[0]?.records.books.map((book) => book.id)).toEqual(["book-valid"]);
    expect(committed).toBe(1);
  });

  it("reports unchanged without broadcasting when storage applies no changes", () => {
    const { storage } = createFakeStorage({
      writeSyncMerge: () => false,
    });
    let committed = 0;
    const result = applyRemoteSyncSnapshots(
      storage,
      [
        {
          fileName: `${DEVICE_A}.json`,
          content: JSON.stringify(makeSnapshot()),
        },
      ],
      {
        onCommitted: () => {
          committed += 1;
        },
      },
    );
    expect(result.status).toBe("unchanged");
    expect(committed).toBe(0);
  });

  it("propagates storage commit failures without invoking onCommitted", () => {
    let committed = 0;
    const { storage } = createFakeStorage({
      writeSyncMerge: () => {
        throw new Error("simulated write failure");
      },
    });
    expect(() =>
      applyRemoteSyncSnapshots(
        storage,
        [
          {
            fileName: `${DEVICE_A}.json`,
            content: JSON.stringify(makeSnapshot()),
          },
        ],
        {
          onCommitted: () => {
            committed += 1;
          },
        },
      ),
    ).toThrow(/simulated write failure/);
    expect(committed).toBe(0);
  });
});
