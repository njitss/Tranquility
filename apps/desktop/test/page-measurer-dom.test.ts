// @vitest-environment jsdom
import { DEFAULT_READER_FORMATTING } from "@tranquility/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  type FoliatePageBookLike,
  type FoliatePageLayout,
  createFoliatePageMeasurer,
} from "../src/renderer/src/views/reading-room/page-measurer.js";

class FakePaginator extends HTMLElement {
  static instances: FakePaginator[] = [];
  static throwOnGetContents = false;
  visibleScreen = 1;
  renderCalls = 0;
  openCalls = 0;
  destroyed = false;
  currentIndex = -1;
  currentDoc: Document | undefined;
  private visibleScreenCountValue = 0;
  private headings: number[] = [];

  constructor() {
    super();
    FakePaginator.instances.push(this);
  }

  get visibleScreenCount() {
    return this.visibleScreenCountValue;
  }

  setStyles() {}
  render() {
    this.renderCalls += 1;
  }
  open(book: FoliatePageBookLike) {
    this.openCalls += 1;
    this.headings = (book.sections ?? []).map((_section, index) => index + 2);
  }
  async goTo({ index }: { index: number }) {
    this.currentIndex = index;
    this.visibleScreenCountValue = this.headings[index] ?? 1;
    this.currentDoc = { fonts: { ready: Promise.resolve() } } as unknown as Document;
  }
  getContents() {
    if (FakePaginator.throwOnGetContents) {
      throw new Error("hidden paginator contents failed");
    }
    return this.currentIndex >= 0 ? [{ index: this.currentIndex, doc: this.currentDoc }] : [];
  }
  async scrollToAnchor() {}
  destroy() {
    this.destroyed = true;
  }
}

if (!customElements.get("foliate-paginator")) {
  customElements.define("foliate-paginator", FakePaginator);
}

const layout: FoliatePageLayout = {
  signature: "sig-1",
  formatting: DEFAULT_READER_FORMATTING,
  resolvedTheme: "light",
  box: { width: 800, height: 600 },
  attributes: {
    gap: "5%",
    margin: "48px",
    maxInlineSize: "680px",
    maxColumnCount: "2",
  },
};

function makeBook(): FoliatePageBookLike {
  return {
    dir: "ltr",
    transformTarget: new EventTarget(),
    sections: [{ linear: "yes" }, { linear: "yes" }],
    resolveHref: () => null,
    resolveCFI: () => null,
  };
}

describe("production foliate page measurer", () => {
  afterEach(() => {
    FakePaginator.instances.length = 0;
    FakePaginator.throwOnGetContents = false;
  });

  it("reuses one hidden offscreen paginator with the exact box/styles/attributes and removes it on dispose", async () => {
    const measurer = createFoliatePageMeasurer();
    const book = makeBook();
    const result = await measurer.measure(layout, book, [], { generation: 1 });

    expect(result.totalPages).toBe(5);
    expect(FakePaginator.instances).toHaveLength(1);
    const hidden = FakePaginator.instances[0] as FakePaginator;
    expect(hidden.isConnected).toBe(true);
    expect(hidden.style.width).toBe("800px");
    expect(hidden.style.height).toBe("600px");
    expect(hidden.style.position).toBe("fixed");
    expect(hidden.style.opacity).toBe("0");
    expect(hidden.style.pointerEvents).toBe("none");
    expect(hidden.style.left).not.toBe("0px");
    expect(hidden.getAttribute("aria-hidden")).toBe("true");
    expect(hidden.getAttribute("inert")).toBe("");
    expect(hidden.getAttribute("gap")).toBe("5%");
    expect(hidden.getAttribute("margin")).toBe("48px");
    expect(hidden.getAttribute("max-inline-size")).toBe("680px");
    expect(hidden.getAttribute("max-column-count")).toBe("2");
    expect(hidden.renderCalls).toBeGreaterThan(0);
    expect(hidden.openCalls).toBe(1);

    await measurer.measure(
      { ...layout, signature: "sig-2", box: { width: 900, height: 700 } },
      book,
      [],
      { generation: 2 },
    );
    expect(FakePaginator.instances).toHaveLength(1);
    expect(hidden.style.width).toBe("900px");
    expect(hidden.style.height).toBe("700px");
    expect(hidden.openCalls).toBe(1);

    measurer.dispose();
    expect(hidden.destroyed).toBe(true);
    expect(hidden.isConnected).toBe(false);

    await expect(measurer.measure(layout, book, [], { generation: 3 })).rejects.toThrow(/stale/i);
    expect(FakePaginator.instances).toHaveLength(1);
  });

  it("rejects measurement failures and resets hidden paginator state instead of fabricating an exact index", async () => {
    const measurer = createFoliatePageMeasurer();
    const book = makeBook();
    FakePaginator.throwOnGetContents = true;

    await expect(measurer.measure(layout, book, [], { generation: 1 })).rejects.toThrow(
      /contents failed/,
    );
    const failed = FakePaginator.instances[0] as FakePaginator;
    expect(failed.destroyed).toBe(true);
    expect(failed.isConnected).toBe(false);

    FakePaginator.throwOnGetContents = false;
    const result = await measurer.measure(layout, book, [], { generation: 2 });
    expect(result.totalPages).toBe(5);
    expect(FakePaginator.instances).toHaveLength(2);

    await expect(
      measurer.measure({ ...layout, box: { width: 0, height: 600 } }, book, [], { generation: 3 }),
    ).rejects.toThrow(/reader box/i);
    await expect(
      measurer.measure(layout, book, [], { generation: 4, isStale: () => true }),
    ).rejects.toThrow(/stale/i);

    measurer.dispose();
  });
});
