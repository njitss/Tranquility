import type { Chapter } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import { resolveReadAloudChapterForSection } from "../src/renderer/src/views/reading-room/read-aloud-chapters.js";

function chapter(id: string, order: number): Chapter {
  return {
    id,
    title: id,
    order,
    startPage: order + 1,
    endPage: order + 1,
    parentChapterId: null,
    pages: [],
  };
}

describe("read-aloud chapter resolution", () => {
  it("returns null when there are no chapters or spine sections", () => {
    expect(
      resolveReadAloudChapterForSection(
        {
          chapters: [],
          hrefByChapterId: new Map(),
          getSectionHref: () => "ch1.xhtml",
          sectionCount: 1,
        },
        0,
      ),
    ).toBeNull();
    expect(
      resolveReadAloudChapterForSection(
        {
          chapters: [chapter("ch-1", 0)],
          hrefByChapterId: new Map([["ch-1", "ch1.xhtml"]]),
          getSectionHref: () => "ch1.xhtml",
          sectionCount: 0,
        },
        0,
      ),
    ).toBeNull();
  });

  it("maps ordered chapters to normalized spine hrefs and reports non-final versus final chapters", () => {
    const input = {
      chapters: [chapter("ch-2", 2), chapter("ch-1", 0), chapter("missing-href", 1)],
      hrefByChapterId: new Map([
        ["ch-2", "OEBPS/ch2.xhtml#start "],
        ["ch-1", " OEBPS/ch1.xhtml "],
      ]),
      getSectionHref: (index: number) =>
        [" OEBPS/ch1.xhtml#ignored ", "OEBPS/other.xhtml", "OEBPS/ch2.xhtml"][index] ?? null,
      sectionCount: 3,
    };

    expect(resolveReadAloudChapterForSection(input, 0)).toEqual({
      chapterKey: "ch-1",
      isFinalChapter: false,
    });
    expect(resolveReadAloudChapterForSection(input, 1)).toEqual({
      chapterKey: "ch-1",
      isFinalChapter: false,
    });
    expect(resolveReadAloudChapterForSection(input, 2)).toEqual({
      chapterKey: "ch-2",
      isFinalChapter: true,
    });
  });

  it("falls back to one chapter per spine section when TOC hrefs cannot map uniquely", () => {
    expect(
      resolveReadAloudChapterForSection(
        {
          chapters: [chapter("ch-1", 0), chapter("ch-2", 1)],
          hrefByChapterId: new Map([
            ["ch-1", "same.xhtml"],
            ["ch-2", "same.xhtml#fragment"],
          ]),
          getSectionHref: () => "same.xhtml",
          sectionCount: 1,
        },
        0,
      ),
    ).toBeNull();

    expect(
      resolveReadAloudChapterForSection(
        {
          chapters: [chapter("ch-1", 0)],
          hrefByChapterId: new Map([["ch-1", "unmatched.xhtml"]]),
          getSectionHref: () => null,
          sectionCount: 1,
        },
        0,
      ),
    ).toBeNull();

    expect(
      resolveReadAloudChapterForSection(
        {
          chapters: [chapter("ch-1", 0)],
          hrefByChapterId: new Map([["ch-1", "   "]]),
          getSectionHref: () => "  ",
          sectionCount: 1,
        },
        0,
      ),
    ).toBeNull();
  });

  it("returns null before the first mapped chapter starts", () => {
    expect(
      resolveReadAloudChapterForSection(
        {
          chapters: [chapter("ch-later", 0)],
          hrefByChapterId: new Map([["ch-later", "ch2.xhtml"]]),
          getSectionHref: (index) => (index === 0 ? "ch1.xhtml" : "ch2.xhtml"),
          sectionCount: 2,
        },
        0,
      ),
    ).toBeNull();
  });
});
