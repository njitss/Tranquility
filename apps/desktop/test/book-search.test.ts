// @vitest-environment jsdom
import type { EpubCfi } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import {
  type BookSearchMatch,
  type BookSearchReaderPort,
  type BookSearchState,
  SEARCH_MATCH_CAP,
  normalizeSearchQuery,
  runBookSearch,
} from "../src/renderer/src/views/reading-room/book-search.js";

function makeDoc(html: string, lang = "en"): Document {
  const doc = document.implementation.createHTMLDocument("Section");
  doc.documentElement.lang = lang;
  doc.body.innerHTML = html;
  return doc;
}

interface FakeSection {
  html: string;
  lang?: string;
  href?: string;
  chapterId?: string | null;
  chapterTitle?: string | null;
  fail?: "reject" | "null";
}

function createFakeReaderPort(sections: FakeSection[], bookLanguage = "en") {
  const docs = sections.map((section) => makeDoc(section.html, section.lang ?? bookLanguage));
  const loadCalls: number[] = [];
  const port: BookSearchReaderPort = {
    getSectionCount: () => sections.length,
    getSectionInfo: (sectionIndex) => {
      const section = sections[sectionIndex];
      return {
        href: section?.href ?? `section-${sectionIndex}.xhtml`,
        chapterId: section?.chapterId ?? null,
        chapterTitle: section?.chapterTitle ?? null,
      };
    },
    loadSectionDocument: async (sectionIndex) => {
      loadCalls.push(sectionIndex);
      const section = sections[sectionIndex];
      if (section?.fail === "reject") {
        throw new Error(`section ${sectionIndex} failed`);
      }
      if (section?.fail === "null") {
        return null;
      }
      const doc = docs[sectionIndex];
      if (!doc) {
        return null;
      }
      return { doc, language: section?.lang ?? bookLanguage };
    },
    getCfiForRange: (sectionIndex, range) => {
      const textLength = range.toString().length;
      return `epubcfi(/6/${(sectionIndex + 1) * 2}!/4/2,/1:${range.startOffset},/1:${
        range.startOffset + textLength
      })` as EpubCfi;
    },
  };
  return { port, docs, loadCalls };
}

async function search(
  port: BookSearchReaderPort,
  query: string,
  options: { signal?: AbortSignal; updates?: BookSearchState[] } = {},
) {
  const final = await runBookSearch(port, query, {
    ...(options.signal ? { signal: options.signal } : {}),
    onUpdate: (state) => {
      options.updates?.push(state);
    },
  });
  return final;
}

describe("book-search", () => {
  it("matches case- and diacritic-insensitively, collapses whitespace, and preserves exact punctuation and literal query text", async () => {
    const { port } = createFakeReaderPort([
      {
        html: `<p>Café au\u00a0lait is served.</p>
          <p>“Don’t” and don't differ.</p>
          <p>Well—known versus well-known.</p>
          <p>fine and ﬁne differ.</p>
          <p>Literal a.*b regex text and aXYZb.</p>`,
      },
    ]);

    const cafe = await search(port, "  CAFE   au lait ");
    expect(cafe?.matches.map((m) => m.text)).toEqual(["Café au\u00a0lait"]);

    expect((await search(port, "cafe au"))?.matches).toHaveLength(1);
    expect((await search(port, "Don’t"))?.matches.map((m) => m.text)).toEqual(["Don’t"]);
    expect((await search(port, "Don't"))?.matches.map((m) => m.text)).toEqual(["don't"]);
    expect((await search(port, "Well—known"))?.matches).toHaveLength(1);
    expect((await search(port, "Well-known"))?.matches).toHaveLength(1);
    expect((await search(port, "fine"))?.matches.map((m) => m.text)).toEqual(["fine"]);
    expect((await search(port, "ﬁne"))?.matches.map((m) => m.text)).toEqual(["ﬁne"]);
    expect((await search(port, "a.*b"))?.matches.map((m) => m.text)).toEqual(["a.*b"]);
    expect((await search(port, "aXYZb"))?.matches.map((m) => m.text)).toEqual(["aXYZb"]);
  });

  it("matches inline markup inside one block but never crosses block boundaries", async () => {
    const { port } = createFakeReaderPort([
      {
        html: `<p>alpha <em>beta</em> gamma</p>
          <p>delta</p>
          <div>foo<p>bar</p>baz</div>`,
      },
    ]);

    const inline = await search(port, "alpha beta gamma");
    expect(inline?.matches).toHaveLength(1);
    expect(inline?.matches[0]?.text).toBe("alpha beta gamma");

    expect((await search(port, "gammadelta"))?.matches).toEqual([]);
    expect((await search(port, "deltacharlie"))?.matches).toEqual([]);
    expect((await search(port, "foobaz"))?.matches).toEqual([]);

    const foo = await search(port, "foo");
    expect(foo?.matches).toHaveLength(1);
    const baz = await search(port, "baz");
    expect(baz?.matches).toHaveLength(1);
  });

  it("handles CJK, combining marks, and emoji without splitting graphemes in snippets", async () => {
    const before = "😀".repeat(60);
    const after = "🎉".repeat(60);
    const { port } = createFakeReaderPort([
      {
        html: `<p>東京の静かな部屋</p>
          <p>${before}target${after}</p>
          <p>Cafe\u0301 grapheme</p>`,
      },
    ]);

    const cjk = await search(port, "静かな");
    expect(cjk?.matches).toHaveLength(1);
    expect(cjk?.matches[0]?.text).toBe("静かな");

    const emoji = await search(port, "target");
    expect(emoji?.matches).toHaveLength(1);
    const match = emoji?.matches[0];
    expect(match?.context.clippedBefore).toBe(true);
    expect(match?.context.clippedAfter).toBe(true);
    for (const fragment of [
      match?.context.before ?? "",
      match?.context.after ?? "",
      match?.context.match ?? "",
    ]) {
      expect(fragment).not.toMatch(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/,
      );
    }

    expect((await search(port, "café"))?.matches).toHaveLength(1);
  });

  it("returns deterministic IDs, section and chapter metadata, exact source text, snippet flags, and CFIs", async () => {
    const { port, loadCalls } = createFakeReaderPort([
      {
        html: "<p>First quiet room in a long paragraph about stillness.</p>",
        href: "OEBPS/ch1.xhtml",
        chapterId: "ch-1",
        chapterTitle: "Quiet Corners",
      },
      {
        html: "<p>Another quiet room appears later.</p>",
        href: "OEBPS/ch2.xhtml",
        chapterId: "ch-2",
        chapterTitle: "Later Light",
      },
    ]);

    const updates: BookSearchState[] = [];
    const first = await search(port, "quiet room", { updates });
    const second = await search(port, "quiet room");

    expect(first?.status).toBe("complete");
    expect(first?.searchedSections).toBe(2);
    expect(first?.totalSections).toBe(2);
    expect(first?.failedSections).toEqual([]);
    expect(first?.truncated).toBe(false);
    expect(first?.matches).toHaveLength(2);
    expect(first?.matches.map((m) => m.id)).toEqual(second?.matches.map((m) => m.id));
    expect(new Set(first?.matches.map((m) => m.id)).size).toBe(2);

    const [m1, m2] = first?.matches as BookSearchMatch[];
    expect(m1).toMatchObject({
      sectionIndex: 0,
      sectionHref: "OEBPS/ch1.xhtml",
      chapterId: "ch-1",
      chapterTitle: "Quiet Corners",
      text: "quiet room",
      context: {
        match: "quiet room",
        clippedBefore: false,
        clippedAfter: false,
      },
    });
    expect(m1?.context.before).toBe("First ");
    expect(m1?.context.after).toBe(" in a long paragraph about stillness.");
    expect(m1?.cfi).toMatch(/^epubcfi\(.+\)$/);
    expect(m1?.offsets.start).toBe("First ".length);
    expect(m1?.offsets.end).toBe("First quiet room".length);
    expect(m2?.offsets.start).toBe("Another ".length);
    expect(m2?.offsets.end).toBe("Another quiet room".length);
    expect(m2).toMatchObject({
      sectionIndex: 1,
      sectionHref: "OEBPS/ch2.xhtml",
      chapterId: "ch-2",
      chapterTitle: "Later Light",
    });
    expect(Object.keys(m1 ?? {})).not.toEqual(expect.arrayContaining(["range", "doc", "document"]));
    expect(JSON.parse(JSON.stringify(m1))).toEqual(m1);

    // Each query scans fresh documents and emits start, progress, and completion updates.
    expect(loadCalls).toEqual([0, 1, 0, 1]);
    expect(updates[0]?.status).toBe("searching");
    expect(updates[0]?.searchedSections).toBe(0);
    expect(updates.at(-1)?.status).toBe("complete");
    expect(updates.some((u) => u.status === "searching" && u.searchedSections === 1)).toBe(true);
  });

  it("returns idle without loading sections for empty or whitespace-only queries", async () => {
    const { port, loadCalls } = createFakeReaderPort([{ html: "<p>Text</p>" }]);
    const updates: BookSearchState[] = [];

    const result = await search(port, "   \n\t ", { updates });
    expect(result?.status).toBe("idle");
    expect(result?.matches).toEqual([]);
    expect(loadCalls).toEqual([]);
    expect(updates).toEqual([]);
  });

  it("cancels stale sessions latest-wins and stops loading further sections", async () => {
    let resolveSection0!: (value: { doc: Document; language: string } | null) => void;
    const loadCalls: number[] = [];
    const doc0 = makeDoc("<p>alphabetic first</p>");
    const doc1 = makeDoc("<p>alphabetic second</p>");
    const port: BookSearchReaderPort = {
      getSectionCount: () => 3,
      getSectionInfo: (index) => ({
        href: `s${index}.xhtml`,
        chapterId: null,
        chapterTitle: null,
      }),
      loadSectionDocument: (index) => {
        loadCalls.push(index);
        if (index === 0) {
          return new Promise((resolve) => {
            resolveSection0 = resolve;
          });
        }
        return Promise.resolve({ doc: index === 1 ? doc1 : doc0, language: "en" });
      },
      getCfiForRange: (_index, range) =>
        `epubcfi(/6/2!/4/2,/1:${range.startOffset},/1:${range.endOffset})` as EpubCfi,
    };

    const controller = new AbortController();
    const updates: BookSearchState[] = [];
    const pending = runBookSearch(port, "alphabetic", {
      signal: controller.signal,
      onUpdate: (state) => updates.push(state),
    });
    expect(loadCalls).toEqual([0]);
    expect(updates[0]?.status).toBe("searching");

    controller.abort();
    resolveSection0({ doc: doc0, language: "en" });
    const result = await pending;

    expect(result).toBeNull();
    expect(
      updates.every((state) => state.status === "searching" && state.matches.length === 0),
    ).toBe(true);
    expect(loadCalls).toEqual([0]);
  });

  it("records failed sections honestly and continues scanning remaining sections", async () => {
    const { port } = createFakeReaderPort([
      { html: "<p>alpha one</p>" },
      { html: "<p>never seen</p>", fail: "reject" },
      { html: "<p>never seen</p>", fail: "null" },
      { html: "<p>alpha four</p>" },
    ]);

    const result = await search(port, "alpha");
    expect(result?.status).toBe("complete");
    expect(result?.totalSections).toBe(4);
    expect(result?.searchedSections).toBe(4);
    expect(result?.matches.map((m) => m.sectionIndex)).toEqual([0, 3]);
    expect(result?.failedSections.map((f) => f.sectionIndex)).toEqual([1, 2]);
    expect(result?.failedSections[0]?.reason).toContain("failed");
    expect(result?.truncated).toBe(false);

    const allFailed = createFakeReaderPort([
      { html: "", fail: "reject" },
      { html: "", fail: "null" },
    ]);
    const failedResult = await search(allFailed.port, "alpha");
    expect(failedResult?.status).toBe("complete");
    expect(failedResult?.matches).toEqual([]);
    expect(failedResult?.failedSections).toHaveLength(2);
    expect(failedResult?.searchedSections).toBe(2);
  });

  it("stops at the 200-match cap, marks results truncated, and skips remaining sections", async () => {
    const paragraphs = Array.from({ length: 260 }, () => "<p>needle in text</p>").join("");
    const { port, loadCalls } = createFakeReaderPort([
      { html: paragraphs },
      { html: "<p>needle later</p>" },
      { html: "<p>needle last</p>" },
    ]);

    const result = await search(port, "needle");
    expect(SEARCH_MATCH_CAP).toBe(200);
    expect(result?.status).toBe("complete");
    expect(result?.matches).toHaveLength(200);
    expect(result?.truncated).toBe(true);
    expect(loadCalls).toEqual([0]);
  });

  it("normalizes malformed locales, format controls, and invalid-locale section languages safely", async () => {
    expect(normalizeSearchQuery("  Well\u200b-known   terms  ", "not_a_locale")).toBe(
      "well-known terms",
    );
    const { port } = createFakeReaderPort([
      { html: "<p>Well-known terms</p>", lang: "invalid_locale" },
    ]);
    const result = await search(port, "  Well\u200b-known terms ");
    expect(result?.status).toBe("complete");
    expect(result?.matches).toHaveLength(1);
    expect(result?.matches[0]?.text).toBe("Well-known terms");
  });

  it("records metadata, CFI conversion, and unloaded-document failures while honoring pre-aborted searches", async () => {
    const reasons: string[] = [];
    let loadCount = 0;
    const port: BookSearchReaderPort = {
      getSectionCount: () => 3,
      getSectionInfo: () => {
        throw new Error("metadata failed");
      },
      loadSectionDocument: async (sectionIndex) => {
        loadCount += 1;
        if (sectionIndex === 2) {
          return { doc: makeDoc("<p>alpha</p>"), language: "en" };
        }
        return { doc: makeDoc("<p>alpha</p>"), language: "en" };
      },
      getCfiForRange: (sectionIndex, range) => {
        if (sectionIndex === 0) {
          throw "raw failure";
        }
        if (sectionIndex === 1) {
          return "not-a-cfi";
        }
        return `epubcfi(/6/${(sectionIndex + 1) * 2}!/4/2,/1:${range.startOffset},/1:${range.endOffset})` as EpubCfi;
      },
    };

    const result = await search(port, "alpha");
    expect(result?.status).toBe("complete");
    expect(result?.matches).toHaveLength(1);
    expect(result?.matches[0]?.sectionIndex).toBe(2);
    expect(result?.matches[0]?.sectionHref).toBeNull();
    expect(result?.matches[0]?.chapterId).toBeNull();
    expect(result?.matches[0]?.chapterTitle).toBeNull();
    expect(result?.failedSections).toEqual([
      { sectionIndex: 0, reason: "raw failure" },
      { sectionIndex: 1, reason: "Unable to resolve search match location." },
    ]);
    expect(loadCount).toBe(3);

    const controller = new AbortController();
    controller.abort();
    const updates: BookSearchState[] = [];
    const aborted = await search(port, "alpha", { signal: controller.signal, updates });
    expect(aborted).toBeNull();
    expect(updates).toHaveLength(1);
    expect(loadCount).toBe(3);
  });
});
