import { DEFAULT_READER_FORMATTING } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import { buildFoliateStyles } from "../src/renderer/src/views/reading-room/foliate-helpers.js";
import type { PaginationTarget } from "../src/renderer/src/views/reading-room/page-index.js";
import {
  type FoliatePageBookLike,
  type FoliatePageLayout,
  type FoliatePaginatorLike,
  measureBookWithPaginator,
} from "../src/renderer/src/views/reading-room/page-measurer.js";

const layout: FoliatePageLayout = {
  signature: "layout-sig",
  formatting: DEFAULT_READER_FORMATTING,
  resolvedTheme: "light",
  box: { width: 1024, height: 720 },
  attributes: {
    gap: "5%",
    margin: "48px",
    maxInlineSize: "680px",
    maxColumnCount: "2",
  },
};

function makeBook(): FoliatePageBookLike {
  return {
    sections: [{ linear: "yes" }, { linear: "no" }, { linear: "yes" }, { linear: "yes" }],
    resolveHref(href: string) {
      return href === "ch1.xhtml" ? { index: 0, anchor: () => ({ kind: "href" }) } : null;
    },
    resolveCFI() {
      return { index: 2, anchor: () => ({ kind: "range" }) };
    },
  };
}

const targets: PaginationTarget[] = [
  { key: "toc-ch1", kind: "toc", href: "ch1.xhtml" },
  { key: "hl-range", kind: "annotation", cfi: "epubcfi(/6/4!/4/2,/1:0,/1:5)" },
  { key: "toc-failed", kind: "toc", href: "failed.xhtml" },
];

function makeRenderer() {
  const events: string[] = [];
  const styles: string[] = [];
  let currentIndex = -1;
  let currentDoc: Document | undefined;
  let screenCount = 0;
  let screen = 1;

  const renderer: FoliatePaginatorLike = {
    get visibleScreenCount() {
      return screenCount;
    },
    get visibleScreen() {
      return screen;
    },
    setStyles(css: string) {
      events.push("setStyles");
      styles.push(css);
    },
    setAttribute(name) {
      events.push(`attr:${name}`);
    },
    render() {
      events.push("render");
    },
    async goTo(target) {
      const index = typeof target === "object" && target ? target.index : -1;
      events.push(`goTo:${index}`);
      if (index === 3) {
        throw new Error("section failed to load");
      }
      currentIndex = index;
      currentDoc = { fonts: { ready: Promise.resolve() } } as unknown as Document;
      if (index === 0) {
        screenCount = 3;
        screen = 1;
      } else if (index === 2) {
        screenCount = 5;
        screen = 1;
      }
    },
    getContents() {
      return currentIndex >= 0 ? [{ index: currentIndex, doc: currentDoc }] : [];
    },
    async scrollToAnchor(anchor) {
      const kind =
        typeof anchor === "number"
          ? "start"
          : ((anchor as { kind?: string } | null)?.kind ?? "unknown");
      events.push(`scroll:${kind}`);
      if (kind === "start") {
        screen = 1;
        return;
      }
      if (kind === "noop") {
        return;
      }
      screen = kind === "href" ? 2 : 4;
    },
  };

  return { renderer, events, styles };
}

describe("page-measurer", () => {
  it("applies layout attributes/styles with explicit render, measures linear sections sequentially, resolves targets, and falls back failed sections", async () => {
    const { renderer, events } = makeRenderer();
    const result = await measureBookWithPaginator(renderer, layout, makeBook(), targets, {
      generation: 1,
    });

    expect(result.totalPages).toBe(9);
    expect(result.sectionCounts).toEqual([3, 1, 5, 1]);
    expect(result.sectionLinear).toEqual([true, false, true, true]);
    expect(result.targetPages["toc-ch1"]).toBe(2);
    expect(result.targetPages["hl-range"]).toBe(7);
    expect(result.targetPages["toc-failed"]).toBeUndefined();
    expect(events).toContain("setStyles");
    expect(events.filter((event) => event.startsWith("goTo:"))).toEqual([
      "goTo:0",
      "goTo:2",
      "goTo:3",
    ]);
    expect(events).toContain("scroll:href");
    expect(events).toContain("scroll:range");
    expect(events.indexOf("render")).toBeGreaterThan(events.indexOf("attr:max-column-count"));
  });

  it("applies the exact resolved reader colors to the hidden measurer styles", async () => {
    const { renderer, styles } = makeRenderer();
    const readerColors = {
      pageBackground: "#f6efe0",
      pageText: "#2a2620",
      mutedText: "#827a6e",
      selection: "#e2d9c5",
    };
    const coloredLayout: FoliatePageLayout = {
      ...layout,
      readerColors,
    };
    await measureBookWithPaginator(renderer, coloredLayout, makeBook(), targets, {
      generation: 1,
    });
    expect(styles).toContain(
      buildFoliateStyles(coloredLayout.formatting, coloredLayout.resolvedTheme, readerColors),
    );
    expect(styles.some((css) => css.includes("color: #2a2620 !important;"))).toBe(true);
    expect(styles.some((css) => css.includes("background: #f6efe0 !important;"))).toBe(true);
  });

  it("keeps fragment-less hrefs as section starts and treats missing anchor fragments as unresolved", async () => {
    const { renderer } = makeRenderer();
    const book: FoliatePageBookLike = {
      sections: [{ linear: "yes" }],
      resolveHref(href: string) {
        if (href === "ch1.xhtml") return { index: 0, anchor: () => 0 };
        if (href === "ch2.xhtml#missing") return { index: 0, anchor: () => null };
        return null;
      },
    };

    const result = await measureBookWithPaginator(
      renderer,
      layout,
      book,
      [
        { key: "toc-start", kind: "toc", href: "ch1.xhtml" },
        { key: "toc-missing-fragment", kind: "toc", href: "ch2.xhtml#missing" },
      ],
      { generation: 3 },
    );

    expect(result.targetPages["toc-start"]).toBe(1);
    expect(result.targetPages["toc-missing-fragment"]).toBeUndefined();
  });

  it("stops iterating once the generation token is stale and rejects instead of publishing partial pages", async () => {
    const { renderer } = makeRenderer();
    let stale = false;
    let goToCount = 0;
    const originalGoTo = renderer.goTo;
    renderer.goTo = async (target) => {
      goToCount += 1;
      await originalGoTo?.(target as { index: number });
      if (goToCount === 1) {
        stale = true;
      }
    };

    await expect(
      measureBookWithPaginator(renderer, layout, makeBook(), targets, {
        generation: 2,
        isStale: () => stale,
      }),
    ).rejects.toThrow(/stale/i);

    expect(goToCount).toBe(1);
  });

  it("resets the hidden paginator to section start before each target so a no-op anchor resolves to screen 1", async () => {
    const { renderer } = makeRenderer();
    const book: FoliatePageBookLike = {
      sections: [{ linear: "yes" }],
      resolveHref(href: string) {
        if (href === "first.xhtml") {
          return { index: 0, anchor: () => ({ kind: "href" }) };
        }
        if (href === "second.xhtml") {
          return { index: 0, anchor: () => ({ kind: "noop" }) };
        }
        return null;
      },
      resolveCFI: () => null,
    };

    const result = await measureBookWithPaginator(
      renderer,
      layout,
      book,
      [
        { key: "first", kind: "toc", href: "first.xhtml" },
        { key: "second", kind: "toc", href: "second.xhtml" },
      ],
      { generation: 1 },
    );

    expect(result.targetPages.first).toBe(2);
    expect(result.targetPages.second).toBe(1);
  });

  it("falls back safely for failed navigation, non-stale scroll errors, invalid screen counts, and missing sections", async () => {
    const { renderer, events } = makeRenderer();
    renderer.goTo = async (target) => {
      const index = typeof target === "object" && target ? target.index : -1;
      events.push(`goTo:${index}`);
      if (index === 0) {
        throw new Error("navigation failed");
      }
      const contents = renderer.getContents?.() ?? [];
      void contents;
    };
    renderer.scrollToAnchor = async () => {
      throw new Error("anchor failed");
    };
    const result = await measureBookWithPaginator(
      renderer,
      layout,
      {
        sections: [{ linear: "yes" }, { linear: "yes" }],
        resolveHref: () => ({ index: 0, anchor: () => ({ kind: "href" }) }),
      },
      [{ key: "toc", kind: "toc", href: "ch1.xhtml" }],
      { generation: 1 },
    );
    expect(result.sectionCounts).toEqual([1, 1]);
    expect(result.targetPages.toc).toBeUndefined();

    const noSections = makeRenderer();
    const emptyResult = await measureBookWithPaginator(
      noSections.renderer,
      layout,
      { sections: undefined },
      [],
      { generation: 1 },
    );
    expect(emptyResult.totalPages).toBe(1);

    const failedScroll = makeRenderer();
    const book = makeBook();
    await expect(
      measureBookWithPaginator(failedScroll.renderer, layout, book, targets, {
        generation: 1,
        isStale: () => true,
      }),
    ).rejects.toThrow(/stale/i);
  });
});
