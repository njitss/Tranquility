import { describe, expect, it } from "vitest";
import {
  LibraryRpcRequestSchema,
  SPOKEN_PLACE_RESUME_CAPTION,
  SPOKEN_PLACE_UNRESOLVED_NOTICE,
  SaveSpokenPlaceInputSchema,
  SpokenPlaceSchema,
  SyncSpokenPlaceRecordSchema,
} from "../src/index.js";

const baseSpokenPlace = {
  id: "book-1",
  bookId: "book-1",
  cfi: "epubcfi(/6/4!/4/2/1:0)",
  quote: "Inhabited space transcends geometrical space.",
  sectionIndex: 2,
};

const baseSyncSpokenPlace = {
  ...baseSpokenPlace,
  createdAt: "2026-12-10T10:00:00.000Z",
  updatedAt: "2026-12-10T10:00:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
};

describe("Spoken Place contracts", () => {
  it("validates clean renderer-facing records with deterministic id = bookId and no raw sync metadata", () => {
    expect(SpokenPlaceSchema.parse(baseSpokenPlace)).toEqual(baseSpokenPlace);
    expect(Object.keys(baseSpokenPlace).sort()).toEqual([
      "bookId",
      "cfi",
      "id",
      "quote",
      "sectionIndex",
    ]);
    expect(() => SpokenPlaceSchema.parse({ ...baseSpokenPlace, id: "other" })).toThrow(/bookId/);
    expect(() => SpokenPlaceSchema.parse({ ...baseSpokenPlace, cfi: "not-a-cfi" })).toThrow();
    expect(() => SpokenPlaceSchema.parse({ ...baseSpokenPlace, quote: "" })).toThrow();
    expect(() => SpokenPlaceSchema.parse({ ...baseSpokenPlace, sectionIndex: -1 })).toThrow();
    expect(() => SpokenPlaceSchema.parse({ ...baseSpokenPlace, sectionIndex: 1.5 })).toThrow();
    expect(() =>
      SpokenPlaceSchema.parse({ ...baseSpokenPlace, updatedAt: "2026-12-10T10:00:00.000Z" }),
    ).toThrow();
    expect(() => SpokenPlaceSchema.parse({ ...baseSpokenPlace, deletedAt: null })).toThrow();
    expect(() =>
      SpokenPlaceSchema.parse({ ...baseSpokenPlace, deviceId: "device-local" }),
    ).toThrow();
  });

  it("validates save inputs and sync-ready projections with required metadata and tombstones", () => {
    const input = {
      cfi: baseSpokenPlace.cfi,
      quote: baseSpokenPlace.quote,
      sectionIndex: baseSpokenPlace.sectionIndex,
    };
    expect(SaveSpokenPlaceInputSchema.parse(input)).toEqual(input);
    expect(() => SaveSpokenPlaceInputSchema.parse({ ...input, cfi: "bad" })).toThrow();
    expect(() => SaveSpokenPlaceInputSchema.parse({ ...input, quote: "" })).toThrow();
    expect(() => SaveSpokenPlaceInputSchema.parse({ ...input, sectionIndex: -1 })).toThrow();
    expect(() => SaveSpokenPlaceInputSchema.parse({ ...input, id: "book-1" })).toThrow();

    expect(SyncSpokenPlaceRecordSchema.parse(baseSyncSpokenPlace)).toEqual(baseSyncSpokenPlace);
    expect(
      SyncSpokenPlaceRecordSchema.parse({
        ...baseSyncSpokenPlace,
        deletedAt: "2026-12-11T10:00:00.000Z",
        updatedAt: "2026-12-11T10:00:00.000Z",
      }),
    ).toMatchObject({ deletedAt: "2026-12-11T10:00:00.000Z" });
    expect(() =>
      SyncSpokenPlaceRecordSchema.parse({ ...baseSyncSpokenPlace, id: "other" }),
    ).toThrow(/bookId/);
    expect(() =>
      SyncSpokenPlaceRecordSchema.parse({ ...baseSyncSpokenPlace, createdAt: undefined }),
    ).toThrow();
    expect(() =>
      SyncSpokenPlaceRecordSchema.parse({ ...baseSyncSpokenPlace, deviceId: "bad device id" }),
    ).toThrow();
  });

  it("exposes spoken-place RPC methods and exact resume copy constants", () => {
    expect(LibraryRpcRequestSchema.parse({ method: "getSpokenPlace", bookId: "book-1" })).toEqual({
      method: "getSpokenPlace",
      bookId: "book-1",
    });
    expect(
      LibraryRpcRequestSchema.parse({
        method: "saveSpokenPlace",
        bookId: "book-1",
        input: {
          cfi: baseSpokenPlace.cfi,
          quote: baseSpokenPlace.quote,
          sectionIndex: baseSpokenPlace.sectionIndex,
        },
      }),
    ).toMatchObject({ method: "saveSpokenPlace", bookId: "book-1" });
    expect(LibraryRpcRequestSchema.parse({ method: "clearSpokenPlace", bookId: "book-1" })).toEqual(
      { method: "clearSpokenPlace", bookId: "book-1" },
    );
    expect(() =>
      LibraryRpcRequestSchema.parse({ method: "saveSpokenPlace", bookId: "book-1", input: {} }),
    ).toThrow();
    expect(SPOKEN_PLACE_RESUME_CAPTION).toBe("Play resumes from your last spoken sentence.");
    expect(SPOKEN_PLACE_UNRESOLVED_NOTICE).toBe(
      "Couldn’t find the last spoken sentence. Continuing from the current page.",
    );
  });
});
