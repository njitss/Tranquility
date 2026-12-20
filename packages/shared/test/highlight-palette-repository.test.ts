import { describe, expect, it } from "vitest";
import {
  DEFAULT_HIGHLIGHT_PALETTE,
  HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
  type Highlight,
  type HighlightPaletteEntry,
  InMemoryLibraryRepository,
  LibraryChangeEventSchema,
  LibraryRpcRequestSchema,
  MAX_ACTIVE_HIGHLIGHT_PALETTE_ENTRIES,
} from "../src/index.js";
import { TEST_LIBRARY_SEED } from "./fixtures.js";

const makeEntry = (
  overrides: Partial<HighlightPaletteEntry> & Pick<HighlightPaletteEntry, "id" | "sortOrder">,
): HighlightPaletteEntry => ({
  name: "Custom Color",
  color: "#112233",
  createdAt: "2026-12-20T00:00:00.000Z",
  updatedAt: "2026-12-20T00:00:00.000Z",
  ...overrides,
});

const makeHighlight = (
  id: string,
  bookId: string,
  color: string,
  overrides: Partial<Highlight> = {},
): Highlight => ({
  id,
  type: "highlight",
  bookId,
  color,
  anchor: {
    cfi: "epubcfi(/6/4!/4/2,/1:0,/1:5)",
    chapterId: "sample-1-ch-02",
    pageNumber: 12,
    quote: "quiet",
  },
  createdAt: "2026-12-19T00:00:00.000Z",
  updatedAt: "2026-12-19T00:00:00.000Z",
  ...overrides,
});

describe("Highlight Palette repository contracts and in-memory repository", () => {
  it("lists seeded legacy defaults in order with clean records only", async () => {
    const repo = new InMemoryLibraryRepository();
    const palette = await repo.listHighlightPalette();
    expect(palette).toEqual(
      DEFAULT_HIGHLIGHT_PALETTE.map((entry) => ({
        ...entry,
        createdAt: HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
        updatedAt: HIGHLIGHT_PALETTE_SEED_TIMESTAMP,
      })),
    );
    for (const entry of palette) {
      expect("deletedAt" in entry).toBe(false);
      expect("deviceId" in entry).toBe(false);
    }
  });

  it("creates, renames, and recolors palette entries while enforcing names, colors, caps, and ordering", async () => {
    const repo = new InMemoryLibraryRepository();
    const created = await repo
      .createHighlightPaletteEntry({
        name: "  Study Blue  ",
        color: "#3A7D44",
      })
      .catch((error: unknown) => error);
    expect(created).toBeInstanceOf(Error);
    await expect(
      repo.createHighlightPaletteEntry({ name: "Canonical Upper", color: "#597D58" }),
    ).rejects.toThrow();

    await expect(
      repo.createHighlightPaletteEntry({ name: "botanical sage", color: "#112233" }),
    ).rejects.toThrow(/already exists/i);
    await expect(
      repo.createHighlightPaletteEntry({ name: "Bad", color: "#ABCDEF" }),
    ).rejects.toThrow();

    const valid = await repo.createHighlightPaletteEntry({
      name: "  Study Blue  ",
      color: "#3a7d44",
    });
    expect(valid).toMatchObject({
      name: "Study Blue",
      color: "#3a7d44",
      sortOrder: 5,
    });
    expect(valid.id).toMatch(/^hlc-[0-9a-f-]{36}$/);
    expect((await repo.listHighlightPalette()).map((entry) => entry.id)).toContain(valid.id);

    const renamed = await repo.updateHighlightPaletteEntry(valid.id, {
      name: "  Ocean  ",
      color: "#224466",
    });
    expect(renamed).toMatchObject({
      id: valid.id,
      name: "Ocean",
      color: "#224466",
      sortOrder: 5,
      createdAt: valid.createdAt,
    });
    expect(Date.parse(renamed.updatedAt)).toBeGreaterThan(Date.parse(valid.updatedAt));
    await expect(
      repo.updateHighlightPaletteEntry(valid.id, { color: "#597D58" }),
    ).rejects.toThrow();
    await expect(
      repo.updateHighlightPaletteEntry(valid.id, { name: "Botanical Sage" }),
    ).rejects.toThrow(/already exists/i);

    const deleted = await repo.deleteHighlightPaletteEntry(valid.id);
    expect(deleted).toEqual({ status: "deleted" });
    const afterDelete = await repo.createHighlightPaletteEntry({
      name: "Study Blue",
      color: "#112233",
    });
    expect(afterDelete.sortOrder).toBe(6);
    expect(afterDelete.name).toBe("Study Blue");

    const max = MAX_ACTIVE_HIGHLIGHT_PALETTE_ENTRIES;
    let activeCount = (await repo.listHighlightPalette()).length;
    while (activeCount < max) {
      await repo.createHighlightPaletteEntry({
        name: `Color ${activeCount}`,
        color: "#112233",
      });
      activeCount += 1;
    }
    await expect(
      repo.createHighlightPaletteEntry({ name: "Over Cap", color: "#112233" }),
    ).rejects.toThrow(/maximum/i);
  });

  it("returns in-use, last-entry, and reassigned delete outcomes with atomic active references", async () => {
    const repo = new InMemoryLibraryRepository({
      ...TEST_LIBRARY_SEED,
      highlights: [
        makeHighlight("hl-1", "book-sample-1", "botanical-sage"),
        makeHighlight("hl-2", "book-sample-2", "botanical-sage"),
        makeHighlight("hl-3", "book-sample-3", "cerulean"),
      ],
    });
    const inUse = await repo.deleteHighlightPaletteEntry("botanical-sage");
    expect(inUse).toEqual({ status: "in-use", highlightCount: 2 });
    expect((await repo.listHighlightPalette()).some((entry) => entry.id === "botanical-sage")).toBe(
      true,
    );
    const original = (await repo.listAnnotations("book-sample-1")).find(
      (item) => item.id === "hl-1",
    );
    expect((original as Highlight).color).toBe("botanical-sage");

    await expect(
      repo.deleteHighlightPaletteEntry("botanical-sage", { reassignTo: "missing" }),
    ).rejects.toThrow(/not found/i);
    await expect(
      repo.deleteHighlightPaletteEntry("botanical-sage", { reassignTo: "botanical-sage" }),
    ).rejects.toThrow();
    const afterFailed = await repo.deleteHighlightPaletteEntry("botanical-sage");
    expect(afterFailed).toEqual({ status: "in-use", highlightCount: 2 });

    const reassigned = await repo.deleteHighlightPaletteEntry("botanical-sage", {
      reassignTo: "cerulean",
    });
    expect(reassigned).toEqual({ status: "reassigned", reassignedHighlightCount: 2 });
    const palette = await repo.listHighlightPalette();
    expect(palette.some((entry) => entry.id === "botanical-sage")).toBe(false);
    const reassignedHighlights = [
      ...(await repo.listAnnotations("book-sample-1")),
      ...(await repo.listAnnotations("book-sample-2")),
    ].filter((item): item is Highlight => item.type === "highlight");
    expect(reassignedHighlights).toHaveLength(2);
    for (const highlight of reassignedHighlights) {
      expect(highlight.color).toBe("cerulean");
      expect(highlight.updatedAt).toBe(reassignedHighlights[0]?.updatedAt);
      expect(Date.parse(highlight.updatedAt)).toBeGreaterThan(
        Date.parse("2026-12-19T00:00:00.000Z"),
      );
    }

    const unused = await repo.createHighlightPaletteEntry({ name: "Unused", color: "#112233" });
    expect(await repo.deleteHighlightPaletteEntry(unused.id)).toEqual({ status: "deleted" });
    const unusedWithReassign = await repo.createHighlightPaletteEntry({
      name: "Unused Reassign",
      color: "#112233",
    });
    expect(
      await repo.deleteHighlightPaletteEntry(unusedWithReassign.id, { reassignTo: "cerulean" }),
    ).toEqual({ status: "deleted" });

    const lastEntryRepo = new InMemoryLibraryRepository({
      ...TEST_LIBRARY_SEED,
      highlightPalette: [makeEntry({ id: "hlc-only", sortOrder: 0, name: "Only" })],
      highlights: [makeHighlight("hl-only", "book-sample-1", "hlc-only")],
    });
    const beforeLast = await lastEntryRepo.listHighlightPalette();
    expect(await lastEntryRepo.deleteHighlightPaletteEntry("hlc-only")).toEqual({
      status: "last-entry",
    });
    expect(await lastEntryRepo.listHighlightPalette()).toEqual(beforeLast);
    const preserved = (await lastEntryRepo.listAnnotations("book-sample-1")).find(
      (item) => item.id === "hl-only",
    ) as Highlight;
    expect(preserved.color).toBe("hlc-only");
    expect(preserved.updatedAt).toBe("2026-12-19T00:00:00.000Z");
  });

  it("rejects absent or tombstoned target colors on local Highlight writes while tolerating orphan reads", async () => {
    const orphan = makeHighlight("hl-orphan", "book-sample-1", "hlc-missing");
    const repo = new InMemoryLibraryRepository({
      ...TEST_LIBRARY_SEED,
      highlightPalette: [],
      highlights: [orphan],
    });
    expect(await repo.listHighlightPalette()).toEqual([]);
    expect(await repo.listAnnotations("book-sample-1")).toContainEqual(orphan);
    await expect(
      repo.createHighlight({
        bookId: "book-sample-1",
        color: "botanical-sage",
        anchor: orphan.anchor,
      }),
    ).rejects.toThrow(/color/i);
    await expect(repo.updateHighlight("hl-orphan", { color: "cerulean" })).rejects.toThrow(
      /color/i,
    );
    await expect(
      repo.updateHighlight("hl-orphan", { anchor: orphan.anchor }),
    ).resolves.toMatchObject({ id: "hl-orphan", color: "hlc-missing" });

    const seeded = new InMemoryLibraryRepository({
      ...TEST_LIBRARY_SEED,
      highlightPalette: [makeEntry({ id: "hlc-custom", sortOrder: 0, name: "Custom" })],
      highlights: [makeHighlight("hl-custom", "book-sample-1", "hlc-custom")],
    });
    const updated = await seeded.updateHighlight("hl-custom", { color: "hlc-custom" });
    expect(updated.color).toBe("hlc-custom");
    await seeded.updateHighlightPaletteEntry("hlc-custom", { color: "#445566" });
    const preserved = (await seeded.listAnnotations("book-sample-1")).find(
      (item) => item.id === "hl-custom",
    );
    expect((preserved as Highlight).color).toBe("hlc-custom");
    await seeded.createHighlight({
      bookId: "book-sample-1",
      color: "hlc-custom",
      anchor: orphan.anchor,
    });
  });

  it("tolerates duplicate active seed names and exposes palette RPC/change-event schemas", async () => {
    const repo = new InMemoryLibraryRepository({
      highlightPalette: [
        makeEntry({ id: "hlc-a", name: "Duplicate", sortOrder: 0 }),
        makeEntry({ id: "hlc-b", name: "duplicate", sortOrder: 1 }),
      ],
    });
    expect((await repo.listHighlightPalette()).map((entry) => entry.name)).toEqual([
      "Duplicate",
      "duplicate",
    ]);

    expect(LibraryChangeEventSchema.parse({ kind: "palette" })).toEqual({ kind: "palette" });
    expect(LibraryRpcRequestSchema.parse({ method: "listHighlightPalette" })).toEqual({
      method: "listHighlightPalette",
    });
    expect(
      LibraryRpcRequestSchema.parse({
        method: "createHighlightPaletteEntry",
        input: { name: "Study Blue", color: "#3a7d44" },
      }),
    ).toMatchObject({ method: "createHighlightPaletteEntry" });
    expect(
      LibraryRpcRequestSchema.parse({
        method: "updateHighlightPaletteEntry",
        id: "cerulean",
        patch: { name: "Sky" },
      }),
    ).toMatchObject({ method: "updateHighlightPaletteEntry" });
    expect(
      LibraryRpcRequestSchema.parse({
        method: "deleteHighlightPaletteEntry",
        id: "cerulean",
        options: { reassignTo: "iris-plum" },
      }),
    ).toMatchObject({ method: "deleteHighlightPaletteEntry" });
  });
});
