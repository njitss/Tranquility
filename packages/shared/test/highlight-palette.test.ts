import { describe, expect, it } from "vitest";
import {
  CreateHighlightPaletteEntryInputSchema,
  DEFAULT_HIGHLIGHT_COLOR,
  DEFAULT_HIGHLIGHT_PALETTE,
  DeleteHighlightPaletteEntryOptionsSchema,
  HighlightPaletteDeleteResultSchema,
  HighlightPaletteEntrySchema,
  HighlightPaletteIdSchema,
  UpdateHighlightPaletteEntryInputSchema,
  evaluateHighlightPaletteContrast,
  resolveHighlightPaletteEntry,
  resolveLastHighlightColor,
  withAlpha,
} from "../src/index.js";

describe("Highlight Palette contracts", () => {
  it("defines the canonical legacy defaults and accepts open palette IDs", () => {
    expect(DEFAULT_HIGHLIGHT_COLOR).toBe("botanical-sage");
    expect(DEFAULT_HIGHLIGHT_PALETTE).toEqual([
      { id: "botanical-sage", name: "Botanical Sage", color: "#597D58", sortOrder: 0 },
      { id: "seafoam-teal", name: "Seafoam Teal", color: "#4A9592", sortOrder: 1 },
      { id: "cerulean", name: "Cerulean", color: "#4A86C4", sortOrder: 2 },
      { id: "iris-plum", name: "Iris Plum", color: "#8A66A8", sortOrder: 3 },
      { id: "coral-rose", name: "Coral Rose", color: "#D46A72", sortOrder: 4 },
    ]);
    expect(HighlightPaletteIdSchema.parse("botanical-sage")).toBe("botanical-sage");
    const generated = "hlc-123e4567-e89b-12d3-a456-426614174000";
    expect(HighlightPaletteIdSchema.parse(generated)).toBe(generated);
    for (const invalid of ["", "Botanical", "bad_id", "has space", "-leading", "a".repeat(65)]) {
      expect(HighlightPaletteIdSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("validates clean palette entries, inputs, options, and delete outcomes", () => {
    const entry = {
      id: "hlc-123e4567-e89b-12d3-a456-426614174000",
      name: "Study Blue",
      color: "#3a7d44",
      sortOrder: 5,
      createdAt: "2026-12-20T00:00:00.000Z",
      updatedAt: "2026-12-20T00:00:00.000Z",
    };
    expect(HighlightPaletteEntrySchema.parse(entry)).toEqual(entry);
    expect(
      HighlightPaletteEntrySchema.parse({ ...entry, color: DEFAULT_HIGHLIGHT_PALETTE[0]?.color }),
    ).toMatchObject({ color: "#597D58" });
    expect(
      HighlightPaletteEntrySchema.safeParse({ ...entry, deletedAt: "2026-12-20T00:00:00.000Z" })
        .success,
    ).toBe(false);
    expect(HighlightPaletteEntrySchema.safeParse({ ...entry, deviceId: "device" }).success).toBe(
      false,
    );

    expect(
      CreateHighlightPaletteEntryInputSchema.parse({ name: "  Study Blue  ", color: entry.color }),
    ).toEqual({
      name: "Study Blue",
      color: "#3a7d44",
    });
    expect(UpdateHighlightPaletteEntryInputSchema.parse({ name: "Renamed" })).toEqual({
      name: "Renamed",
    });
    for (const uppercaseColor of ["#ABCDEF", "#597D58"]) {
      expect(
        CreateHighlightPaletteEntryInputSchema.safeParse({
          name: "Custom",
          color: uppercaseColor,
        }).success,
      ).toBe(false);
      expect(
        UpdateHighlightPaletteEntryInputSchema.safeParse({ color: uppercaseColor }).success,
      ).toBe(false);
    }
    expect(DeleteHighlightPaletteEntryOptionsSchema.parse({})).toEqual({});
    expect(DeleteHighlightPaletteEntryOptionsSchema.parse({ reassignTo: "cerulean" })).toEqual({
      reassignTo: "cerulean",
    });

    for (const invalid of [
      { ...entry, name: "   " },
      { ...entry, name: "x".repeat(41) },
      { ...entry, name: "Line\nBreak" },
      { ...entry, name: "Tab\tName" },
      { ...entry, name: "Del\u007fName" },
      { ...entry, name: "C1\u0085Name" },
      { ...entry, name: "C1\u009fName" },
      { ...entry, name: "Line\u2028Separator" },
      { ...entry, name: "Paragraph\u2029Separator" },
      { ...entry, color: "#ABCDEF" },
      { ...entry, color: "#abc" },
      { ...entry, color: "#aabbccdd" },
      { ...entry, color: "rgb(1,2,3)" },
      { ...entry, sortOrder: -1 },
      { ...entry, sortOrder: 10_001 },
      { ...entry, sortOrder: 1.5 },
    ]) {
      expect(HighlightPaletteEntrySchema.safeParse(invalid).success).toBe(false);
    }

    expect(HighlightPaletteDeleteResultSchema.parse({ status: "deleted" })).toEqual({
      status: "deleted",
    });
    expect(
      HighlightPaletteDeleteResultSchema.parse({
        status: "reassigned",
        reassignedHighlightCount: 3,
      }),
    ).toEqual({ status: "reassigned", reassignedHighlightCount: 3 });
    expect(
      HighlightPaletteDeleteResultSchema.parse({ status: "in-use", highlightCount: 1 }),
    ).toEqual({ status: "in-use", highlightCount: 1 });
    expect(HighlightPaletteDeleteResultSchema.parse({ status: "last-entry" })).toEqual({
      status: "last-entry",
    });
  });

  it("derives canonical styles and neutral fallback metadata for unknown IDs", () => {
    const entries = DEFAULT_HIGHLIGHT_PALETTE.map((entry) => ({
      ...entry,
      createdAt: "2026-12-20T00:00:00.000Z",
      updatedAt: "2026-12-20T00:00:00.000Z",
    }));
    const known = resolveHighlightPaletteEntry(entries, "cerulean");
    expect(known).toMatchObject({
      id: "cerulean",
      label: "Cerulean",
      swatchColor: "#4A86C4",
      highlightBg: withAlpha("#4A86C4", 0.25),
      highlightBorder: withAlpha("#4A86C4", 0.65),
      foliateColor: "#4A86C4",
      isFallback: false,
    });
    expect(known.highlightBg).toBe("rgba(74, 134, 196, 0.25)");
    expect(known.highlightBorder).toBe("rgba(74, 134, 196, 0.65)");

    for (const missingId of ["hlc-missing", "not-a-default", "tombstoned-entry"]) {
      const fallback = resolveHighlightPaletteEntry(entries, missingId);
      expect(fallback).toMatchObject({
        id: missingId,
        entry: null,
        label: "Unavailable color",
        isFallback: true,
      });
      expect(fallback.swatchColor).toMatch(/^#[0-9A-F]{6}$/);
      expect(fallback.foliateColor).toBe(fallback.swatchColor);
      expect(fallback.highlightBg).toBe(withAlpha(fallback.swatchColor, 0.25));
      expect(fallback.highlightBorder).toBe(withAlpha(fallback.swatchColor, 0.65));
    }
  });

  it("disambiguates duplicate remote names deterministically by palette order", () => {
    const entries = [
      {
        id: "hlc-b",
        name: "Study Blue",
        color: "#112233",
        sortOrder: 2,
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      {
        id: "hlc-a",
        name: "study blue",
        color: "#445566",
        sortOrder: 1,
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      {
        id: "hlc-c",
        name: "Unique",
        color: "#778899",
        sortOrder: 3,
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
    ];
    const first = resolveHighlightPaletteEntry(entries, "hlc-a");
    const second = resolveHighlightPaletteEntry(entries, "hlc-b");
    expect(first.label).not.toBe(second.label);
    expect(first.label).toContain("study blue");
    expect(resolveHighlightPaletteEntry([...entries].reverse(), "hlc-a").label).toBe(first.label);
    expect(resolveHighlightPaletteEntry(entries, "hlc-c").label).toBe("Unique");
  });

  it("resolves stale lastHighlightColor to the first active entry in palette order", () => {
    const entries = [
      {
        id: "hlc-late",
        name: "Late",
        color: "#112233",
        sortOrder: 3,
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      {
        id: "hlc-first",
        name: "First",
        color: "#445566",
        sortOrder: 1,
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      {
        id: "hlc-tie",
        name: "Tie",
        color: "#778899",
        sortOrder: 1,
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
    ];
    expect(resolveLastHighlightColor("hlc-late", entries)).toEqual({
      colorId: "hlc-late",
      entry: entries[0],
      fallback: false,
      shouldUpdate: false,
    });
    expect(resolveLastHighlightColor("hlc-tombstoned", entries)).toEqual({
      colorId: "hlc-first",
      entry: entries[1],
      fallback: true,
      shouldUpdate: true,
    });
    expect(resolveLastHighlightColor("hlc-tombstoned", [])).toEqual({
      colorId: null,
      entry: null,
      fallback: true,
      shouldUpdate: false,
    });

    // Caller best-effort update after delete/reassign uses the destination, else first active.
    const remainingAfterReassign = entries.filter((entry) => entry.id !== "hlc-late");
    expect(resolveLastHighlightColor("hlc-late", remainingAfterReassign)).toEqual({
      colorId: "hlc-first",
      entry: remainingAfterReassign[0],
      fallback: true,
      shouldUpdate: true,
    });
  });

  it("composites a palette color at 0.38 over Paper/Warm/Obsidian and reports 4.5/1.5 contrast failures", () => {
    const assessment = evaluateHighlightPaletteContrast("#597D58");
    expect(assessment.color).toBe("#597D58");
    expect(assessment.surfaces.map((surface) => surface.surface)).toEqual([
      "paper",
      "warm",
      "obsidian",
    ]);
    expect(assessment.surfaces.map((surface) => surface.background)).toEqual([
      "#FEFEFC",
      "#EFEAD6",
      "#181918",
    ]);
    for (const surface of assessment.surfaces) {
      expect(surface.tintColor).toMatch(/^#[0-9a-f]{6}$/);
      expect(surface.textContrastRatio).toBeGreaterThan(0);
      expect(surface.tintContrastRatio).toBeGreaterThan(0);
      expect(surface.textPasses).toBe(surface.textContrastRatio >= 4.5);
      expect(surface.tintPasses).toBe(surface.tintContrastRatio >= 1.5);
      expect(surface.passes).toBe(surface.textPasses && surface.tintPasses);
    }
    expect(assessment.passes).toBe(assessment.failingSurfaces.length === 0);

    const nearPaperWhite = evaluateHighlightPaletteContrast("#FEFEFC");
    expect(nearPaperWhite.surfaces[0]?.tintPasses).toBe(false);
    expect(nearPaperWhite.failingSurfaces.map((surface) => surface.surface)).toContain("paper");
    expect(nearPaperWhite.passes).toBe(false);

    const white = evaluateHighlightPaletteContrast("#FFFFFF");
    expect(white.surfaces[2]).toMatchObject({ surface: "obsidian", textPasses: false });
    expect(white.failingSurfaces.some((surface) => surface.surface === "obsidian")).toBe(true);
  });
});
