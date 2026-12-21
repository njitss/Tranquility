import { DEFAULT_READER_FORMATTING, type ReaderFormatting } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import {
  buildLayoutSignature,
  buildPageIndex,
  formatWholeBookPageLabel,
  groupPaginationTargets,
  resolveLivePage,
  resolvePageCounter,
} from "../src/renderer/src/views/reading-room/page-index.js";

const baseFormatting: ReaderFormatting = { ...DEFAULT_READER_FORMATTING };
const baseBox = { width: 1024, height: 720 };
const baseAttributes = {
  gap: "5%",
  margin: "48px",
  maxInlineSize: "680px",
  maxColumnCount: "2",
};

describe("page-index layout signature", () => {
  it("changes for every layout-affecting formatting field, exact reader box, and paginator attribute", () => {
    const base = buildLayoutSignature(baseFormatting, baseBox, baseAttributes);

    const layoutChanges: Array<{
      formatting?: Partial<ReaderFormatting>;
      box?: { width: number; height: number };
      attributes?: Partial<typeof baseAttributes>;
    }> = [
      { formatting: { fontSizePx: baseFormatting.fontSizePx + 1 } },
      { formatting: { lineHeight: baseFormatting.lineHeight + 0.1 } },
      { formatting: { paragraphSpacingPx: baseFormatting.paragraphSpacingPx + 2 } },
      { formatting: { fontFamily: "commissioner" } },
      { formatting: { fontWeight: "medium" } },
      { formatting: { publisherFont: true } },
      { formatting: { margins: "wide" } },
      { formatting: { columnGapPx: baseFormatting.columnGapPx + 4 } },
      { formatting: { autoHyphenation: !baseFormatting.autoHyphenation } },
      { formatting: { alignment: "center" } },
      { box: { width: baseBox.width + 1, height: baseBox.height } },
      { box: { width: baseBox.width, height: baseBox.height + 1 } },
      { attributes: { gap: "7%" } },
      { attributes: { margin: "64px" } },
      { attributes: { maxInlineSize: "540px" } },
      { attributes: { maxColumnCount: "1" } },
    ];

    for (const change of layoutChanges) {
      const next = buildLayoutSignature(
        { ...baseFormatting, ...change.formatting },
        change.box ?? baseBox,
        { ...baseAttributes, ...change.attributes },
      );
      expect(next).not.toBe(base);
    }
  });

  it("ignores theme, brightness, showPageNumbers, legacy justifyText, and zenMode", () => {
    const base = buildLayoutSignature(baseFormatting, baseBox, baseAttributes);
    expect(
      buildLayoutSignature(
        {
          ...baseFormatting,
          surfaceTheme: "obsidian",
          brightness: 60,
          showPageNumbers: false,
          matchSystemTheme: true,
          justifyText: !baseFormatting.justifyText,
          zenMode: !baseFormatting.zenMode,
        },
        baseBox,
        baseAttributes,
      ),
    ).toBe(base);
  });
});

describe("page-index page counts and live resolution", () => {
  it("builds prefix sums over linear sections, excludes non-linear sections, and falls back missing counts to 1", () => {
    const index = buildPageIndex({
      sections: [{ linear: "yes" }, { linear: "no" }, { linear: "yes" }, { linear: "yes" }],
      sectionCounts: [3, 5, undefined, 0],
    });

    expect(index.sectionCounts).toEqual([3, 5, 1, 1]);
    expect(index.sectionLinear).toEqual([true, false, true, true]);
    expect(index.sectionPrefix).toEqual([0, 3, 3, 4]);
    expect(index.totalPages).toBe(5);
  });

  it("resolves live whole-book pages and falls back safely for invalid or non-linear sections", () => {
    const index = buildPageIndex({
      sections: [{ linear: "yes" }, { linear: "no" }, { linear: "yes" }],
      sectionCounts: [4, 2, 3],
    });

    expect(resolveLivePage(index, 0, 2)).toEqual({ currentPage: 2, totalPages: 7 });
    expect(resolveLivePage(index, 2, 3)).toEqual({ currentPage: 7, totalPages: 7 });
    expect(resolveLivePage(index, 1, 1)).toBeNull();
    expect(resolveLivePage(index, 9, 1)).toBeNull();
    expect(resolveLivePage(null, 0, 1)).toBeNull();

    expect(resolvePageCounter(index, 2, 99)).toEqual({ currentPage: 7, totalPages: 7 });
    expect(resolvePageCounter(null, 0, 1, { currentPage: Number.NaN, totalPages: 12 })).toEqual({
      currentPage: 1,
      totalPages: 12,
    });
    expect(resolvePageCounter(null, 0, 1, { currentPage: 4, totalPages: undefined })).toBeNull();
  });

  it("formats a sanitized X of Y whole-book label", () => {
    expect(formatWholeBookPageLabel(2, 14)).toBe("2 of 14");
    expect(formatWholeBookPageLabel(99, 14)).toBe("14 of 14");
    expect(formatWholeBookPageLabel(Number.NaN, Number.NaN)).toBe("1 of 1");
  });

  it("maps targets to absolute pages, dedupes keys, clamps screens, and omits non-linear/invalid targets", () => {
    const index = buildPageIndex({
      sections: [{ linear: "yes" }, { linear: "no" }, { linear: "yes" }],
      sectionCounts: [4, 2, 3],
      targets: [
        { key: "toc-a", sectionIndex: 0, screen: 2 },
        { key: "toc-a", sectionIndex: 2, screen: 1 },
        { key: "toc-b", sectionIndex: 2, screen: 99 },
        { key: "non-linear", sectionIndex: 1, screen: 1 },
        { key: "out-of-range", sectionIndex: 7, screen: 1 },
        { key: "nan-screen", sectionIndex: 0, screen: Number.NaN },
      ],
    });

    expect(index.targetPages).toEqual({
      "toc-a": 2,
      "toc-b": 7,
      "nan-screen": 1,
    });
  });
});

describe("page-index target grouping", () => {
  it("resolves TOC hrefs and collapsed annotation CFIs, groups by section, dedupes keys, and records unresolved targets", () => {
    const resolvedCfis: string[] = [];
    const book = {
      resolveHref(href: string) {
        if (href === "ch1.xhtml") {
          return { index: 0, anchor: () => "chapter-1-anchor" };
        }
        if (href === "ch2.xhtml#sec2") {
          return { index: 2, anchor: () => "chapter-2-anchor" };
        }
        return null;
      },
      resolveCFI(cfi: string) {
        resolvedCfis.push(cfi);
        if (cfi === "epubcfi(/6/2!/4/2/1:0)") {
          return { index: 0, anchor: () => "point-anchor" };
        }
        if (cfi === "epubcfi(/6/4!/4/2/1:0)") {
          return { index: 2, anchor: () => "range-anchor" };
        }
        if (cfi === "epubcfi(/6/8!/4/2/1:0)") {
          return { index: -1, anchor: () => "invalid-anchor" };
        }
        throw new Error("malformed CFI");
      },
    };

    const grouped = groupPaginationTargets(
      [
        { key: "toc-a", kind: "toc", href: "ch1.xhtml" },
        { key: "toc-a", kind: "toc", href: "ch1.xhtml" },
        { key: "toc-b", kind: "toc", href: "ch2.xhtml#sec2" },
        { key: "toc-missing", kind: "toc", href: "missing.xhtml" },
        { key: "hl-point", kind: "annotation", cfi: "epubcfi(/6/2!/4/2/1:0)" },
        { key: "hl-range", kind: "annotation", cfi: "epubcfi(/6/4!/4/2,/1:0,/1:5)" },
        { key: "hl-malformed", kind: "annotation", cfi: "not-a-cfi" },
        { key: "hl-invalid", kind: "annotation", cfi: "epubcfi(/6/8!/4/2/1:0)" },
        { key: "hl-throws", kind: "annotation", cfi: "epubcfi(/6/10!/4/2/1:0)" },
      ],
      book,
    );

    const section0 = grouped.bySection.get(0) ?? [];
    const section2 = grouped.bySection.get(2) ?? [];
    const fakeDoc = {} as Document;
    expect(
      section0.map((target) => [target.key, target.sectionIndex, target.anchor(fakeDoc)]),
    ).toEqual([
      ["toc-a", 0, "chapter-1-anchor"],
      ["hl-point", 0, "point-anchor"],
    ]);
    expect(
      section2.map((target) => [target.key, target.sectionIndex, target.anchor(fakeDoc)]),
    ).toEqual([
      ["toc-b", 2, "chapter-2-anchor"],
      ["hl-range", 2, "range-anchor"],
    ]);
    expect(resolvedCfis).toContain("epubcfi(/6/4!/4/2/1:0)");
    expect(grouped.unresolvedKeys).toEqual([
      "toc-missing",
      "hl-malformed",
      "hl-invalid",
      "hl-throws",
    ]);
  });

  it("handles malformed target records, throwing resolvers, fallback anchors, and invalid index fields", () => {
    const doc = {} as Document;
    const grouped = groupPaginationTargets(
      [
        { key: "no-resolvers-toc", kind: "toc", href: "ch1.xhtml" },
        { key: "no-resolvers-hl", kind: "annotation", cfi: "epubcfi(/6/2!/4/2/1:0)" },
      ],
      {},
    );
    expect(grouped.unresolvedKeys).toEqual(["no-resolvers-toc", "no-resolvers-hl"]);

    const throwing = groupPaginationTargets(
      [
        { key: "toc-throws", kind: "toc", href: "boom.xhtml" },
        { key: "bad-cfi", kind: "annotation", cfi: "epubcfi(/broken)" },
        { key: "hl-throws", kind: "annotation", cfi: "epubcfi(/6/2!/4/2/1:0)" },
      ],
      {
        resolveHref: () => {
          throw new Error("href resolver failed");
        },
        resolveCFI: () => {
          throw new Error("cfi resolver failed");
        },
      },
    );
    expect(throwing.unresolvedKeys).toEqual(["toc-throws", "bad-cfi", "hl-throws"]);

    const fallback = groupPaginationTargets(
      [
        { key: "null-anchor", kind: "toc", href: "null.xhtml" },
        { key: "undef-anchor", kind: "toc", href: "undef.xhtml" },
      ],
      {
        resolveHref: (href) => ({
          index: 0,
          anchor: href === "null.xhtml" ? null : undefined,
        }),
      },
    );
    expect(fallback.bySection.get(0)?.map((target) => target.anchor(doc))).toEqual([0, 0]);

    expect(
      groupPaginationTargets(
        [null as unknown as { key: string }, { key: 7 as unknown as string }],
        {},
      ).unresolvedKeys,
    ).toEqual([]);

    const minimalIndex = {
      sectionCounts: [0],
      sectionPrefix: [Number.NaN],
      sectionLinear: [true],
      totalPages: 0,
      targetPages: {},
    };
    expect(resolveLivePage(minimalIndex, 0, Number.NaN)).toBeNull();
    expect(resolveLivePage(minimalIndex, 0.5, 1)).toBeNull();
    expect(resolveLivePage(minimalIndex, null, 1)).toBeNull();
    expect(
      resolveLivePage(
        {
          ...minimalIndex,
          totalPages: 1,
          sectionCounts: [2],
          sectionPrefix: [undefined as unknown as number],
        },
        0,
        Number.NaN,
      ),
    ).toEqual({ currentPage: 1, totalPages: 1 });
    expect(resolvePageCounter(null, 0, 1, null)).toBeNull();
    expect(resolvePageCounter(null, 0, 1, { totalPages: 0 })).toBeNull();
  });
});
