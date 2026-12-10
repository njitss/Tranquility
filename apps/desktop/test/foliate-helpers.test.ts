import type { ReaderFormatting } from "@tranquility/shared";
import { DEFAULT_READER_FORMATTING } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import {
  buildFoliatePaginatorAttributes,
  buildFoliateStyles,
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

    const pubCss = buildFoliateStyles({ ...formatting, publisherFont: true }, "light");
    expect(pubCss).not.toContain("font-family:");

    const attrs = buildFoliatePaginatorAttributes(formatting, 1100);
    expect(attrs.gap).toBe("64px");
    expect(attrs.margin).toBe("72px");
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
});
