import { resolveReaderTheme } from "@tranquility/design-system";
import type { HighlightPaletteEntry, ReaderFormatting } from "@tranquility/shared";
import {
  DEFAULT_READER_FORMATTING,
  HIGHLIGHT_PALETTE_FALLBACK_COLOR,
  createDefaultHighlightPaletteEntries,
} from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import {
  buildFoliatePaginatorAttributes,
  buildFoliateStyles,
  computeViewportPageMetrics,
  computeViewportProgressFraction,
  getHighlightColorCss,
  getHighlightShapeOptions,
  mapFoliateTocToChapters,
  resolveChapterIdFromHref,
} from "../src/renderer/src/views/reading-room/foliate-helpers.js";

describe("foliate-helpers", () => {
  it("maps ReaderFormatting into foliate-js CSS styles and paginator attributes", () => {
    const formatting: ReaderFormatting = {
      ...DEFAULT_READER_FORMATTING,
      fontSizePx: 20,
      lineHeight: 1.8,
      fontFamily: "commissioner",
      fontWeight: "medium",
      justifyText: false,
      autoHyphenation: false,
      publisherFont: false,
      surfaceTheme: "obsidian",
      margins: "wide",
      columnGapPx: 64,
    };

    const css = buildFoliateStyles(formatting, "dark");
    expect(css).toContain("font-size: 20px");
    expect(css).toContain("line-height: 1.8");
    expect(css).toContain("font-weight: 500");
    expect(css).toContain("text-align: start");
    expect(css).toContain("hyphens: none");
    expect(css).toContain("color-scheme: dark");

    const centeredCss = buildFoliateStyles(
      { ...formatting, justifyText: true, alignment: "center" },
      "light",
    );
    expect(centeredCss).toContain("text-align: center");

    const pubCss = buildFoliateStyles({ ...formatting, publisherFont: true }, "light");
    expect(pubCss).not.toContain("font-family:");

    const attrs = buildFoliatePaginatorAttributes(formatting, 1100);
    expect(attrs.gap).toBe("6%");
    expect(attrs.margin).toBe("64px");
    expect(attrs.maxColumnCount).toBe("2");

    const narrowAttrs = buildFoliatePaginatorAttributes(formatting, 680);
    expect(narrowAttrs.maxColumnCount).toBe("1");

    const tightAttrs = buildFoliatePaginatorAttributes({ ...formatting, margins: "tight" }, 1100);
    expect(tightAttrs.margin).toMatch(/px$/);
    expect(tightAttrs.maxInlineSize).toMatch(/px$/);

    const standardAttrs = buildFoliatePaginatorAttributes(
      { ...formatting, margins: "standard" },
      1100,
    );
    expect(standardAttrs.margin).toMatch(/px$/);
    expect(standardAttrs.maxInlineSize).toMatch(/px$/);
  });

  it("dims EPUB content images only in dark mode by the persisted percentage", () => {
    const defaultDimming = DEFAULT_READER_FORMATTING;
    const halfDimming = { ...DEFAULT_READER_FORMATTING, dimImagesInDarkMode: 50 };
    const fullDimming = { ...DEFAULT_READER_FORMATTING, dimImagesInDarkMode: 100 };
    const undimmed = { ...DEFAULT_READER_FORMATTING, dimImagesInDarkMode: 0 };

    expect(defaultDimming.dimImagesInDarkMode).toBe(30);
    const darkCss = buildFoliateStyles(defaultDimming, "dark");
    expect(darkCss).toContain("img, svg image {");
    expect(darkCss).toContain("filter: brightness(0.7) !important;");

    expect(buildFoliateStyles(halfDimming, "dark")).toContain(
      "filter: brightness(0.5) !important;",
    );
    expect(buildFoliateStyles(fullDimming, "dark")).toContain("filter: brightness(0) !important;");
    expect(buildFoliateStyles(undimmed, "dark")).not.toContain("img, svg image {");
    expect(buildFoliateStyles(defaultDimming, "light")).not.toContain("filter: brightness");

    const warmFormatting = {
      ...halfDimming,
      surfaceTheme: "warm" as const,
      matchSystemTheme: false,
    };
    const warmTheme = resolveReaderTheme({ formatting: warmFormatting });
    expect(warmTheme.scheme).toBe("light");
    expect(buildFoliateStyles(warmFormatting, warmTheme.scheme)).not.toContain(
      "filter: brightness",
    );
  });

  it("injects resolved reader colors into iframe styles for current and future chapters", () => {
    const css = buildFoliateStyles(DEFAULT_READER_FORMATTING, "light", {
      pageBackground: "#f6efe0",
      pageText: "#2a2620",
      mutedText: "#827a6e",
      selection: "#e2d9c5",
    });
    expect(css).toContain("--tq-reader-page-background: #f6efe0;");
    expect(css).toContain("--tq-reader-page-text: #2a2620;");
    expect(css).toContain("--tq-reader-muted-text: #827a6e;");
    expect(css).toContain("--tq-reader-selection: #e2d9c5;");
    expect(css).toContain("color: #2a2620 !important;");
    expect(css).toContain("background: #f6efe0 !important;");
    expect(css).toContain("::selection");
    expect(css).toContain("background-color: #e2d9c5 !important;");
  });

  it("maps nested foliate-js TOC items into 2-level TocPopover chapters", () => {
    const mapped = mapFoliateTocToChapters([
      {
        label: "Part I",
        href: "part1.xhtml",
        subitems: [
          { label: "Chapter 1", href: "ch1.xhtml" },
          { label: "Chapter 2", href: "ch2.xhtml#sec2" },
        ],
      },
      {
        label: "Part II",
        href: "part2.xhtml",
      },
    ]);

    expect(mapped.chapters).toHaveLength(4);
    expect(mapped.chapters[0]?.title).toBe("Part I");
    expect(mapped.chapters[0]?.parentChapterId).toBeNull();
    expect(mapped.chapters[1]?.title).toBe("Chapter 1");
    expect(mapped.chapters[1]?.parentChapterId).toBe(mapped.chapters[0]?.id);
    expect(mapped.hrefByChapterId.get(mapped.chapters[2]?.id ?? "")).toBe("ch2.xhtml#sec2");
  });

  it("resolves distinct active chapters for TOC entries sharing one XHTML file", () => {
    const mapped = mapFoliateTocToChapters([
      { label: "Title Page", href: "index_split_000.html#p2" },
      { label: "Copyright", href: "index_split_000.html#p4" },
      { label: "Chapter 2", href: "index_split_000.html#p40" },
      { label: "Chapter 3", href: "index_split_001.html#p70" },
    ]);
    const [, copyrightId, chapter2Id, chapter3Id] = mapped.chapters.map((c) => c.id);
    expect(resolveChapterIdFromHref("index_split_000.html#p40", mapped.hrefByChapterId)).toBe(
      chapter2Id,
    );
    expect(resolveChapterIdFromHref("index_split_000.html#p4", mapped.hrefByChapterId)).toBe(
      copyrightId,
    );
    expect(resolveChapterIdFromHref("index_split_001.html#p70", mapped.hrefByChapterId)).toBe(
      chapter3Id,
    );
    expect(
      resolveChapterIdFromHref("index_split_000.html#missing", mapped.hrefByChapterId),
    ).toBeNull();
    expect(resolveChapterIdFromHref("index_split_000.html", mapped.hrefByChapterId)).toBeNull();
  });

  it("resolves full-alpha palette hex colors dynamically and falls back neutrally for unavailable IDs", () => {
    const palette: HighlightPaletteEntry[] = [
      ...createDefaultHighlightPaletteEntries(),
      {
        id: "hlc-study-blue",
        name: "Study Blue",
        color: "#3a7d44",
        sortOrder: 5,
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
    ];
    expect(getHighlightColorCss("botanical-sage")).toBe("#597D58");
    expect(getHighlightColorCss("seafoam-teal")).toBe("#4A9592");
    expect(getHighlightColorCss("cerulean")).toBe("#4A86C4");
    expect(getHighlightColorCss("iris-plum")).toBe("#8A66A8");
    expect(getHighlightColorCss("coral-rose")).toBe("#D46A72");
    expect(getHighlightColorCss("hlc-study-blue", palette)).toBe("#3a7d44");
    expect(getHighlightColorCss("unknown-token", palette)).toBe(HIGHLIGHT_PALETTE_FALLBACK_COLOR);

    const recolored = palette.map((entry) =>
      entry.id === "hlc-study-blue" ? { ...entry, color: "#112233" } : entry,
    );
    expect(getHighlightColorCss("hlc-study-blue", recolored)).toBe("#112233");
    expect(
      getHighlightColorCss(
        "botanical-sage",
        palette.filter((entry) => entry.id !== "botanical-sage"),
      ),
    ).toBe(HIGHLIGHT_PALETTE_FALLBACK_COLOR);
  });

  it("shares token-driven rounded, padded, gap-filled shape options for transient and saved Highlights", () => {
    expect(getHighlightShapeOptions()).toEqual({
      radius: 4,
      paddingX: 4,
      paddingY: 3,
      fillLineGaps: true,
    });
  });

  it("computes viewport-adaptive chapter and book-wide page metrics from foliate-paginator state", () => {
    expect(
      computeViewportPageMetrics({
        rendererPage: 1,
        rendererPages: 5,
        sectionSize: 4500,
        totalBookBytes: 90_000,
        fraction: 0.25,
      }),
    ).toEqual({
      chapterCurrentPage: 1,
      chapterTotalPages: 3,
      pagesLeftInChapter: 2,
      currentPage: 16,
      totalPages: 60,
    });

    // Clamps sentinel pages (0 and pages - 1) and applies 1500-byte density floor for tiny sections
    expect(
      computeViewportPageMetrics({
        rendererPage: 0,
        rendererPages: 4,
        sectionSize: 100,
        totalBookBytes: 2000,
        fraction: 0,
      }),
    ).toEqual({
      chapterCurrentPage: 1,
      chapterTotalPages: 2,
      pagesLeftInChapter: 1,
      currentPage: 1,
      totalPages: 2,
    });

    expect(
      computeViewportPageMetrics({
        rendererPage: 3,
        rendererPages: 4,
        sectionSize: 100,
        totalBookBytes: 2000,
        fraction: 1,
      }),
    ).toEqual({
      chapterCurrentPage: 2,
      chapterTotalPages: 2,
      pagesLeftInChapter: 0,
      currentPage: 2,
      totalPages: 2,
    });

    // Prevents a 400-byte frontmatter/title page from inflating totalPages 5x; uses locationTotal if provided or 1500B/page fallback
    expect(
      computeViewportPageMetrics({
        rendererPage: 1,
        rendererPages: 3,
        sectionSize: 400,
        totalBookBytes: 150_000,
        fraction: 0,
      }),
    ).toEqual({
      chapterCurrentPage: 1,
      chapterTotalPages: 1,
      pagesLeftInChapter: 0,
      currentPage: 1,
      totalPages: 100,
    });

    expect(
      computeViewportPageMetrics({
        rendererPage: 1,
        rendererPages: 3,
        sectionSize: 400,
        totalBookBytes: 150_000,
        fraction: 0.5,
        locationTotal: 120,
      }),
    ).toEqual({
      chapterCurrentPage: 1,
      chapterTotalPages: 1,
      pagesLeftInChapter: 0,
      currentPage: 61,
      totalPages: 120,
    });

    // Falls back to chapter pages when byte sizes are unavailable
    expect(
      computeViewportPageMetrics({
        rendererPage: 2,
        rendererPages: 6,
      }),
    ).toEqual({
      chapterCurrentPage: 2,
      chapterTotalPages: 4,
      pagesLeftInChapter: 2,
      currentPage: 2,
      totalPages: 4,
    });

    // Falls back to locationCurrent/locationTotal when renderer is non-paginated
    expect(
      computeViewportPageMetrics({
        sectionSize: 4000,
        totalBookBytes: 20_000,
        locationCurrent: 4,
        locationTotal: 12,
      }),
    ).toEqual({
      chapterCurrentPage: 1,
      chapterTotalPages: 1,
      pagesLeftInChapter: 0,
      currentPage: 5,
      totalPages: 12,
    });
  });

  it("treats each visible 2-column spread as one screen and steps progress linearly from start-of-screen fraction", () => {
    const common = {
      sectionIndex: 0,
      sectionSizes: [4000],
      sectionSize: 4000,
      totalBookBytes: 4000,
      rendererPages: 5,
      rendererPage: 1,
    };

    const page1 = computeViewportPageMetrics({
      ...common,
      screenPage: 1,
      screenTotal: 3,
      fraction: 1 / 3,
    });
    expect(page1).toEqual({
      chapterCurrentPage: 1,
      chapterTotalPages: 3,
      pagesLeftInChapter: 2,
      currentPage: 1,
      totalPages: 3,
    });

    const page2 = computeViewportPageMetrics({
      ...common,
      rendererPage: 2,
      screenPage: 2,
      screenTotal: 3,
      fraction: 2 / 3,
    });
    expect(page2).toEqual({
      chapterCurrentPage: 2,
      chapterTotalPages: 3,
      pagesLeftInChapter: 1,
      currentPage: 2,
      totalPages: 3,
    });

    const page3 = computeViewportPageMetrics({
      ...common,
      rendererPage: 3,
      screenPage: 3,
      screenTotal: 3,
      fraction: 1,
    });
    expect(page3).toEqual({
      chapterCurrentPage: 3,
      chapterTotalPages: 3,
      pagesLeftInChapter: 0,
      currentPage: 3,
      totalPages: 3,
    });

    // Canonical screen metrics avoid the end-of-page fraction even when byte sizes are unavailable.
    expect(
      computeViewportProgressFraction({
        screenPage: 2,
        screenTotal: 4,
        fraction: 0.75,
        startFraction: 0.25,
      }),
    ).toBe(0.25);
    expect(
      computeViewportProgressFraction({
        screenPage: 2,
        screenTotal: 4,
        fraction: 0.75,
      }),
    ).toBe(0.25);
  });

  it("handles missing hrefs and progress fallbacks across canonical and legacy screen metrics", () => {
    const hrefMap = new Map([["ch-1", "ch1.xhtml"]]);
    expect(resolveChapterIdFromHref(undefined, hrefMap)).toBeNull();
    expect(resolveChapterIdFromHref("missing.xhtml", new Map())).toBeNull();

    expect(
      computeViewportProgressFraction({
        screenPage: 2,
        screenTotal: 4,
        sectionIndex: 1,
        sectionSizes: [1000, 3000],
        sectionSize: 3000,
        totalBookBytes: 4000,
      }),
    ).toBe(0.4375);

    expect(
      computeViewportProgressFraction({
        screenPage: 2,
        screenTotal: 4,
        startFraction: Number.NaN,
      }),
    ).toBe(0.25);
    expect(
      computeViewportProgressFraction({
        rendererPage: 2,
        rendererPages: 4,
        fraction: Number.NaN,
      }),
    ).toBe(0);
    expect(computeViewportPageMetrics({ locationCurrent: Number.NaN, locationTotal: 5 })).toEqual({
      chapterCurrentPage: 1,
      chapterTotalPages: 1,
      pagesLeftInChapter: 0,
      currentPage: 1,
      totalPages: 5,
    });
  });
});
