// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  DEFAULT_APP_SETTINGS,
  type TTSSpeakRequest,
  type TranquilityBridge,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/renderer/src/vendor/foliate-js/view.js", () => ({}));
vi.mock("../src/renderer/src/vendor/foliate-js/overlayer.js", () => ({
  Overlayer: {
    highlight: () => document.createElementNS("http://www.w3.org/2000/svg", "g"),
  },
}));

import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";
import { TEST_BOOKS, createTestLibraryRepository } from "./helpers/library-fixtures.js";

class FakeFoliateView extends HTMLElement {
  initCalled = false;
  lastLocation?: { range?: Range };
  currentIndex = 0;
  private readonly docs: Document[];
  book: {
    toc: Array<{ label: string; href: string }>;
    metadata: { language: string };
    sections: Array<{
      id: string;
      linear: string;
      size: number;
      createDocument: () => Promise<Document>;
    }>;
    resolveHref: (href: string) => { index: number; anchor: () => number } | null;
    resolveCFI: (cfi: string) => { index: number; anchor: () => Range } | null;
  };
  renderer: {
    visibleScreen: number;
    visibleScreenCount: number;
    setStyles: () => void;
    setAttribute: () => void;
    render: () => void;
    getContents: () => Array<{
      index: number;
      doc: Document;
      overlayer: { add: () => void; remove: () => void; redraw: () => void };
    }>;
    scrollToAnchor: () => Promise<void>;
  };

  constructor() {
    super();
    const doc = document.implementation.createHTMLDocument("Chapter One");
    doc.documentElement.lang = "en";
    doc.body.innerHTML = "<p>Alpha sentence. Beta sentence.</p>";
    this.docs = [doc];
    const overlayer = { add: () => {}, remove: () => {}, redraw: () => {} };
    this.book = {
      toc: [{ label: "Chapter One", href: "ch1.xhtml" }],
      metadata: { language: "en" },
      sections: [
        {
          id: "ch1.xhtml",
          linear: "yes",
          size: 4000,
          createDocument: async () => doc,
        },
      ],
      resolveHref: (href) => (href === "ch1.xhtml" ? { index: 0, anchor: () => 0 } : null),
      resolveCFI: () => {
        const range = doc.createRange();
        range.selectNodeContents(doc.body);
        return { index: 0, anchor: () => range };
      },
    };
    this.renderer = {
      get visibleScreen() {
        return 1;
      },
      get visibleScreenCount() {
        return 2;
      },
      setStyles: () => {},
      setAttribute: () => {},
      render: () => {},
      getContents: () => {
        const current = this.docs[this.currentIndex];
        return current ? [{ index: this.currentIndex, doc: current, overlayer }] : [];
      },
      scrollToAnchor: async () => {},
    };
  }

  async open() {}
  async init() {
    this.initCalled = true;
  }
  async prev() {}
  async next() {}
  async goTo(target: string | number) {
    if (typeof target === "number") {
      this.currentIndex = target;
    }
    return undefined;
  }
  close() {}
  getCFI(index: number, range: Range) {
    return `epubcfi(/6/${(index + 1) * 2}!/4/2,/1:${range.startOffset},/1:${range.endOffset})`;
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

class FakePaginator extends HTMLElement {
  visibleScreen = 1;
  visibleScreenCount = 2;
  setStyles() {}
  setAttribute() {}
  render() {}
  open() {}
  async goTo() {}
  getContents() {
    const doc = document.implementation.createHTMLDocument("Section");
    return [{ index: 0, doc }];
  }
  async scrollToAnchor() {}
  destroy() {}
}

if (!customElements.get("foliate-paginator")) {
  customElements.define("foliate-paginator", FakePaginator);
}

class FakeResizeObserver implements ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const originalResizeObserver = globalThis.ResizeObserver;

describe("Reading Room Read-Aloud pipeline integration", () => {
  afterEach(() => {
    Reflect.deleteProperty(window, "tranquility");
    if (originalResizeObserver === undefined) {
      Reflect.deleteProperty(globalThis, "ResizeObserver");
    } else {
      Object.defineProperty(globalThis, "ResizeObserver", {
        configurable: true,
        writable: true,
        value: originalResizeObserver,
      });
    }
  });

  it("wires the real Reading Room view, Read-Aloud controller, and Foliate canvas through external bridge ports", async () => {
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      writable: true,
      value: FakeResizeObserver,
    });
    const seedBook = TEST_BOOKS[0];
    if (!seedBook) {
      throw new Error("Expected seed book");
    }
    const epubBook = {
      ...seedBook,
      id: "book-integration-epub",
      title: "Integration EPUB",
      epubSha256: "f".repeat(64),
    };
    const repository = createTestLibraryRepository({ books: [epubBook] });
    const speak = vi.fn(async (_request: TTSSpeakRequest) => ({
      session_id: "integration-session",
      sentence_count: 2,
      status: "started" as const,
    }));
    const bridge: TranquilityBridge = {
      getSettings: vi.fn(async () => structuredClone(DEFAULT_APP_SETTINGS)),
      updateSettings: vi.fn(async () => structuredClone(DEFAULT_APP_SETTINGS)),
      getState: vi.fn(async () => ({
        workerConnected: true,
        workerHealth: null,
        providers: { stt: [], tts: [] },
        overlay: {
          phase: "idle",
          subtitle: null,
          sessionId: null,
          ownerBookId: null,
          sentenceIndex: null,
          totalSentences: null,
          activeWord: null,
          errorMessage: null,
        },
        permissions: {
          microphone: "granted",
          accessibility: "granted",
          speechRecognition: "granted",
          inputMonitoring: "granted",
          postEvent: "granted",
        },
      })),
      refreshWorker: vi.fn(async () => bridge.getState()),
      listProviders: vi.fn(async () => ({ stt: [], tts: [] })),
      loadModel: vi.fn(),
      unloadModel: vi.fn(),
      speak,
      controlSpeech: vi.fn(async () => ({
        session_id: "integration-session",
        status: "paused" as const,
        sentence_index: 0,
      })),
      toggleOverlay: vi.fn(async () => true),
      onSettingsChanged: vi.fn(() => () => {}),
      onStateChanged: vi.fn(() => () => {}),
      onNavigate: vi.fn(() => () => {}),
      onLibraryChanged: vi.fn(() => () => {}),
      onTtsAudioFrame: vi.fn(() => () => {}),
      ackTtsSentence: vi.fn(async () => {}),
      reportTtsPlaybackProgress: vi.fn(async () => {}),
      getTtsPlaybackConfig: vi.fn(async () => ({
        speed: 1,
        volume: 1,
        nativeSpeed: true,
      })),
      onTtsPlaybackConfigChanged: vi.fn(() => () => {}),
    };
    Object.defineProperty(window, "tranquility", {
      configurable: true,
      value: bridge,
    });

    render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);

    await screen.findByTestId("foliate-host");
    await waitFor(() => {
      const element = document.querySelector("foliate-view") as FakeFoliateView | null;
      expect(element?.initCalled).toBe(true);
    });
    const fab = await screen.findByTestId("read-aloud-fab");
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(within(fab).getByRole("button", { name: /Play Read-Aloud/i }));

    await waitFor(() => expect(speak).toHaveBeenCalled());
    expect(speak.mock.calls[0]?.[0]).toMatchObject({
      text: expect.stringContaining("Alpha sentence."),
      policy: "interrupt",
    });

    // The real controller's playing state flows back into the FAB controls.
    await within(fab).findByRole("button", { name: /Pause Read-Aloud/i });
  });
});
