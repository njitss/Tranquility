import type { ReaderFormatting } from "@tranquility/shared";
import { DEFAULT_READER_FORMATTING } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import {
  buildFoliatePaginatorAttributes,
  buildFoliateStyles,
  computeViewportPageMetrics,
  computeViewportProgressFraction,
  formatViewportPageLabel,
  getHighlightColorCss,
  mapFoliateTocToChapters,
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

  it("returns full-alpha hex colors from getHighlightColorCss so overlayer.js does not double-attenuate opacity", () => {
    expect(getHighlightColorCss("botanical-sage")).toBe("#597D58");
    expect(getHighlightColorCss("seafoam-teal")).toBe("#4A9592");
    expect(getHighlightColorCss("cerulean")).toBe("#4A86C4");
    expect(getHighlightColorCss("iris-plum")).toBe("#8A66A8");
    expect(getHighlightColorCss("coral-rose")).toBe("#D46A72");
    expect(getHighlightColorCss("unknown-token")).toBe("#597D58");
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
    expect(formatViewportPageLabel(page1)).toBe("Page 1 of 3 · 2 pages left");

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
    expect(formatViewportPageLabel(page2)).toBe("Page 2 of 3 · 1 page left");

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
    expect(formatViewportPageLabel(page3)).toBe("Page 3 of 3 · Last page in chapter");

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

  it("formats Apple Books-style viewport page labels for single-page, fixed-layout, mid-chapter, penultimate, and final chapter pages", () => {
    expect(
      formatViewportPageLabel({
        chapterCurrentPage: 1,
        chapterTotalPages: 1,
        pagesLeftInChapter: 0,
      }),
    ).toBe("Page 1 of 1");

    expect(
      formatViewportPageLabel({
        chapterCurrentPage: 1,
        chapterTotalPages: 1,
        pagesLeftInChapter: 0,
        currentPage: 5,
        totalPages: 12,
      }),
    ).toBe("Page 5 of 12");

    expect(
      formatViewportPageLabel({
        chapterCurrentPage: 1,
        chapterTotalPages: 5,
        pagesLeftInChapter: 4,
      }),
    ).toBe("Page 1 of 5 · 4 pages left");

    expect(
      formatViewportPageLabel({
        chapterCurrentPage: 4,
        chapterTotalPages: 5,
        pagesLeftInChapter: 1,
      }),
    ).toBe("Page 4 of 5 · 1 page left");

    expect(
      formatViewportPageLabel({
        chapterCurrentPage: 5,
        chapterTotalPages: 5,
        pagesLeftInChapter: 0,
      }),
    ).toBe("Page 5 of 5 · Last page in chapter");
  });
});
