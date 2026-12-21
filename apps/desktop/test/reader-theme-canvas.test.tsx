// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { DEFAULT_READER_FORMATTING } from "@tranquility/shared";
import { createElement, createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/renderer/src/vendor/foliate-js/view.js", () => ({}));
vi.mock("../src/renderer/src/vendor/foliate-js/overlayer.js", () => ({
  Overlayer: {
    highlight: () => document.createElementNS("http://www.w3.org/2000/svg", "g"),
  },
}));

import {
  FoliateReaderCanvas,
  type FoliateReaderHandle,
  TRANSIENT_READ_ALOUD_KEY,
} from "../src/renderer/src/views/reading-room/FoliateReaderCanvas.js";

const transientAddCalls: Array<{
  key: string;
  options?: {
    color?: string;
    opacity?: string;
    radius?: number;
    paddingX?: number;
    paddingY?: number;
    fillLineGaps?: boolean;
  };
}> = [];

class FakeFoliateView extends HTMLElement {
  initCalled = false;
  styles: string[] = [];
  renderer: unknown;

  constructor() {
    super();
    const overlayer = {
      add: (
        key: string,
        _range: Range,
        _draw: unknown,
        options?: {
          color?: string;
          opacity?: string;
          radius?: number;
          paddingX?: number;
          paddingY?: number;
          fillLineGaps?: boolean;
        },
      ) => {
        transientAddCalls.push({ key, options });
      },
      remove: vi.fn(),
      redraw: vi.fn(),
    };
    this.renderer = {
      setStyles: (css: string) => {
        this.styles.push(css);
      },
      setAttribute: () => {},
      render: () => {},
      getContents: () => [{ index: 0, doc: document, overlayer }],
    };
  }

  async open() {}
  async init() {
    this.initCalled = true;
  }
  async prev() {}
  async next() {}
  async goTo() {}
  close() {}
  getCFI() {
    return "epubcfi(/6/2!/4/2/1:0)";
  }
  async addAnnotation() {}
  async deleteAnnotation() {}
  getBoundingClientRect(): DOMRect {
    return {
      x: 0,
      y: 0,
      width: 800,
      height: 600,
      top: 0,
      left: 0,
      right: 800,
      bottom: 600,
      toJSON: () => ({}),
    } as DOMRect;
  }
}

if (!customElements.get("foliate-view")) {
  customElements.define("foliate-view", FakeFoliateView);
}

describe("FoliateReaderCanvas resolved reader colors", () => {
  afterEach(() => {
    cleanup();
    transientAddCalls.length = 0;
  });

  it("injects resolved colors into renderer styles and redraws the transient Read-Aloud highlight when colors change", async () => {
    const ref = createRef<FoliateReaderHandle>();
    const initialColors = {
      pageBackground: "#f6efe0",
      pageText: "#2a2620",
      mutedText: "#827a6e",
      selection: "#111111",
    };
    const { rerender } = render(
      createElement(FoliateReaderCanvas, {
        ref,
        epubSha256: "a".repeat(64),
        bookTitle: "Theme Canvas Book",
        initialCfi: null,
        formatting: DEFAULT_READER_FORMATTING,
        resolvedTheme: "light",
        readerColors: initialColors,
        viewportWidth: 800,
        highlights: [],
        onTocLoaded: () => {},
        onRelocate: () => {},
        onTextSelected: () => {},
        onSelectHighlight: () => {},
      }),
    );

    const view = await waitFor(() => {
      const element = document.querySelector("foliate-view") as FakeFoliateView | null;
      expect(element?.initCalled).toBe(true);
      return element as FakeFoliateView;
    });
    await waitFor(() => {
      expect(view.styles.some((css) => css.includes("background: #f6efe0 !important;"))).toBe(true);
    });

    const range = document.createRange();
    range.selectNodeContents(document.body);
    ref.current?.setTransientHighlight(0, range);
    const addedAfterInitial = transientAddCalls.at(-1);
    expect(addedAfterInitial?.key).toBe(TRANSIENT_READ_ALOUD_KEY);
    expect(addedAfterInitial?.options).toMatchObject({
      color: "#111111",
      radius: 4,
      paddingX: 4,
      paddingY: 3,
      fillLineGaps: true,
    });

    const updatedColors = { ...initialColors, pageBackground: "#e8dfcf", selection: "#222222" };
    rerender(
      createElement(FoliateReaderCanvas, {
        ref,
        epubSha256: "a".repeat(64),
        bookTitle: "Theme Canvas Book",
        initialCfi: null,
        formatting: DEFAULT_READER_FORMATTING,
        resolvedTheme: "light",
        readerColors: updatedColors,
        viewportWidth: 800,
        highlights: [],
        onTocLoaded: () => {},
        onRelocate: () => {},
        onTextSelected: () => {},
        onSelectHighlight: () => {},
      }),
    );

    await waitFor(() => {
      expect(transientAddCalls.at(-1)?.options?.color).toBe("#222222");
    });
    expect(transientAddCalls.at(-1)?.key).toBe(TRANSIENT_READ_ALOUD_KEY);
    expect(view.styles.some((css) => css.includes("background: #e8dfcf !important;"))).toBe(true);
  });
});
