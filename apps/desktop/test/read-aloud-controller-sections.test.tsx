// @vitest-environment jsdom
import { render } from "@testing-library/react";
import {
  DEFAULT_READER_FORMATTING,
  type EpubCfi,
  type TTSControlRequest,
  type TTSControlResponse,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
} from "@tranquility/shared";
import { createElement, createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/renderer/src/vendor/foliate-js/view.js", () => ({}));
import {
  FoliateReaderCanvas,
  type FoliateReaderHandle,
} from "../src/renderer/src/views/reading-room/FoliateReaderCanvas.js";
import { ReadingRoomReadAloudController } from "../src/renderer/src/views/reading-room/read-aloud-controller.js";
import {
  createFakeReaderPort,
  createFakeTtsPort,
  flushPromises,
  makeDoc,
  overlayState,
} from "./helpers/read-aloud-controller-fixtures.js";

describe("ReadingRoomReadAloudController — sections", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("detaches auto-follow on manual navigation while audio continues, and re-attaches on Return to audio or Prev/Next", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>Sentence one. Sentence two. Sentence three.</p>" },
    ]);
    const tts = createFakeTtsPort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.play();
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    const scrollCountBeforeDetach = reader.scrolled.length;

    controller.notifyManualNavigation();
    expect(controller.getSnapshot().autoFollow).toBe(false);
    expect(controller.getSnapshot().status).toBe("playing");

    // Advancing to sentence 1 does NOT scroll while detached, but still updates transient highlight
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    expect(reader.scrolled.length).toBe(scrollCountBeforeDetach);
    expect(reader.highlighted.at(-1)?.text).toBe("Sentence two.");

    // Return to audio snaps back and re-attaches auto-follow
    await controller.returnToAudio();
    expect(controller.getSnapshot().autoFollow).toBe(true);
    expect(reader.scrolled.at(-1)?.text).toBe("Sentence two.");

    // Detach again, then Next sentence snaps back and re-attaches
    controller.notifyManualNavigation();
    expect(controller.getSnapshot().autoFollow).toBe(false);
    await controller.nextSentence();
    expect(controller.getSnapshot().autoFollow).toBe(true);
    expect(tts.speakCalls.at(-1)?.text).toBe("Sentence three.");

    controller.dispose();
  });

  it("transitions across spine sections skipping image-only sections with an 800ms chapter pause, and stops cleanly at book end", async () => {
    vi.useFakeTimers();
    const reader = createFakeReaderPort([
      { html: "<p>End of chapter one.</p>" },
      { html: '<figure><img src="art.png" /></figure>' },
      { html: "<p>Start of chapter two.</p>" },
    ]);
    const tts = createFakeTtsPort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.play();
    expect(tts.speakCalls).toHaveLength(1);
    expect(tts.speakCalls[0]?.text).toBe("End of chapter one.");

    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );

    // Chapter 1 finishes -> triggers 800ms chapter pause before skipping section 1 and speaking section 2
    controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    expect(tts.speakCalls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(799);
    expect(tts.speakCalls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(tts.speakCalls).toHaveLength(2);
    expect(tts.speakCalls[1]?.text).toBe("Start of chapter two.");
    expect(tts.speakCalls[1]?.policy).toBe("interrupt");
    expect(reader.goToCalls).toEqual([1, 2]);
    expect(reader.highlighted.at(-1)).toMatchObject({
      sectionIndex: 2,
      text: "Start of chapter two.",
      isLive: true,
    });

    // Chapter 2 finishes -> end of book -> stops cleanly, clears highlight, persists progress
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-2",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    await vi.advanceTimersByTimeAsync(850);

    expect(controller.getSnapshot().status).toBe("idle");
    expect(reader.highlighted.at(-1)?.text).toBeNull();
    expect(reader.persistedCfis.length).toBeGreaterThan(0);

    controller.dispose();
  });

  it("highlights live-document sentences when continuous playback crosses into a new spine section with chapter-boundary reporting", async () => {
    vi.useFakeTimers();
    const reader = createFakeReaderPort([
      { html: "<p>End of chapter one.</p>" },
      { html: '<figure><img src="art.png" /></figure>' },
      { html: "<p>Start of chapter two. Next sentence.</p>" },
    ]);
    const tts = createFakeTtsPort();
    const onChapterBoundary = vi.fn(async () => ({ stopRequested: false }));
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      resolveChapterForSection: (sectionIndex) =>
        sectionIndex < 2
          ? { chapterKey: "ch-1", isFinalChapter: false }
          : { chapterKey: "ch-2", isFinalChapter: true },
      onChapterBoundary,
      onChange: () => {},
    });

    await controller.play();
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    await vi.advanceTimersByTimeAsync(800);
    await flushPromises();

    expect(onChapterBoundary).toHaveBeenCalledWith({
      chapterKey: "ch-1",
      sectionIndex: 0,
      isBookEnd: false,
    });
    expect(reader.goToCalls).toEqual([2]);
    expect(tts.speakCalls[1]?.text).toBe("Start of chapter two.");
    expect(reader.highlighted.at(-1)).toMatchObject({
      sectionIndex: 2,
      text: "Start of chapter two.",
      isLive: true,
    });
    expect(reader.scrolled.at(-1)).toMatchObject({
      sectionIndex: 2,
      text: "Start of chapter two.",
      isLive: true,
    });

    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-2",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    expect(reader.highlighted.at(-1)).toMatchObject({
      sectionIndex: 2,
      text: "Next sentence.",
      isLive: true,
    });

    controller.dispose();
  });

  it("re-extracts live highlight when adjacent spine sections share a TOC chapter", async () => {
    vi.useFakeTimers();
    const reader = createFakeReaderPort([
      { html: "<p>First section.</p>" },
      { html: "<p>Second section.</p>" },
    ]);
    const tts = createFakeTtsPort();
    const onChapterBoundary = vi.fn(async () => ({ stopRequested: false }));
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      resolveChapterForSection: () => ({ chapterKey: "ch-1", isFinalChapter: false }),
      onChapterBoundary,
      onChange: () => {},
    });

    await controller.play();
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    await vi.advanceTimersByTimeAsync(800);
    await flushPromises();

    expect(onChapterBoundary).not.toHaveBeenCalled();
    expect(reader.goToCalls).toEqual([1]);
    expect(reader.highlighted.at(-1)).toMatchObject({
      sectionIndex: 1,
      text: "Second section.",
      isLive: true,
    });

    controller.dispose();
  });

  it("keeps off-screen auto-advance detached and restores a live highlight on Return to audio", async () => {
    vi.useFakeTimers();
    const reader = createFakeReaderPort([
      { html: "<p>End of chapter one.</p>" },
      { html: "<p>Start of chapter two.</p>" },
    ]);
    const tts = createFakeTtsPort();
    const onChapterBoundary = vi.fn(async () => ({ stopRequested: false }));
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      resolveChapterForSection: (sectionIndex) =>
        sectionIndex === 0
          ? { chapterKey: "ch-1", isFinalChapter: false }
          : { chapterKey: "ch-2", isFinalChapter: true },
      onChapterBoundary,
      onChange: () => {},
    });

    await controller.play();
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    controller.notifyManualNavigation();
    controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    await vi.advanceTimersByTimeAsync(800);
    await flushPromises();

    expect(reader.goToCalls).toEqual([]);
    expect(tts.speakCalls[1]?.text).toBe("Start of chapter two.");
    expect(controller.getSnapshot().autoFollow).toBe(false);

    await controller.returnToAudio();
    expect(reader.goToCalls).toEqual([1]);
    expect(reader.highlighted.at(-1)).toMatchObject({
      sectionIndex: 1,
      text: "Start of chapter two.",
      isLive: true,
    });

    controller.dispose();
  });

  it("does not start a superseded section after live navigation resolves following Stop", async () => {
    vi.useFakeTimers();
    const reader = createFakeReaderPort([
      { html: "<p>End of chapter one.</p>" },
      { html: "<p>Start of chapter two.</p>" },
    ]);
    const tts = createFakeTtsPort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChapterBoundary: async () => ({ stopRequested: false }),
      onChange: () => {},
    });

    await controller.play();
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    const releaseNavigation = reader.holdNextGoToSection();
    await vi.advanceTimersByTimeAsync(800);
    await flushPromises();
    expect(reader.goToCalls).toEqual([1]);

    await controller.stop();
    releaseNavigation();
    await flushPromises();

    expect(tts.speakCalls).toHaveLength(1);
    expect(controller.getSnapshot().status).toBe("idle");
    expect(reader.highlighted.some((entry) => entry.sectionIndex === 1)).toBe(false);

    controller.dispose();
  });

  it("falls back to probed sentences when live section navigation fails", async () => {
    vi.useFakeTimers();
    const reader = createFakeReaderPort([
      { html: "<p>End of chapter one.</p>" },
      { html: "<p>Start of chapter two.</p>" },
    ]);
    const tts = createFakeTtsPort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChapterBoundary: async () => ({ stopRequested: false }),
      onChange: () => {},
    });

    await controller.play();
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    reader.failNextGoToSection();
    await vi.advanceTimersByTimeAsync(800);
    await flushPromises();

    expect(tts.speakCalls[1]?.text).toBe("Start of chapter two.");
    expect(controller.getSnapshot().status).toBe("playing");

    controller.dispose();
  });

  it("falls back to probed sentences when the live section yields no sentences", async () => {
    vi.useFakeTimers();
    const reader = createFakeReaderPort([
      { html: "<p>End of chapter one.</p>" },
      { html: "<p>Start of chapter two.</p>" },
    ]);
    const tts = createFakeTtsPort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChapterBoundary: async () => ({ stopRequested: false }),
      onChange: () => {},
    });

    await controller.play();
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    reader.returnEmptyLiveSectionOnNextGoTo();
    await vi.advanceTimersByTimeAsync(800);
    await flushPromises();

    expect(tts.speakCalls[1]?.text).toBe("Start of chapter two.");
    expect(controller.getSnapshot().status).toBe("playing");

    controller.dispose();
  });

  it("stops previous book on latest-request-wins, clears highlight, persists progress, and retains resume CFI", async () => {
    const reader = createFakeReaderPort([{ html: "<p>First line. Second line. Third line.</p>" }]);
    const tts = createFakeTtsPort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-a",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.play();
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-a",
        sentenceIndex: 1,
      }),
    );
    const secondLineCfi = controller.getSnapshot().resumeCfi;
    expect(secondLineCfi).toBeTruthy();

    // Another book (or MCP) starts sess-other -> Book A yields cleanly
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-other",
        ownerBookId: "book-b",
        sentenceIndex: 0,
      }),
    );
    expect(controller.getSnapshot().status).toBe("idle");
    expect(reader.highlighted.at(-1)?.text).toBeNull();
    expect(reader.persistedCfis).toContain(secondLineCfi);
    expect(controller.getSnapshot().resumeCfi).toBe(secondLineCfi);

    // Clicking Play again resumes from "Second line."
    tts.speakCalls.length = 0;
    await controller.play();
    expect(tts.speakCalls[0]?.text).toBe("Second line.");

    controller.dispose();
  });

  it("yields to external session and supports pause during the 800ms chapter pause", async () => {
    vi.useFakeTimers();
    const reader = createFakeReaderPort([
      { html: "<p>End of chapter one.</p>" },
      { html: "<p>Start of chapter two.</p>" },
    ]);
    const tts = createFakeTtsPort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.play();
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );

    // Chapter 1 ends -> 800ms chapter pause timer starts
    controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    expect(tts.speakCalls).toHaveLength(1);

    // External session starts during chapter pause -> cancels timer and yields cleanly
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-external",
        ownerBookId: "book-2",
        sentenceIndex: 0,
      }),
    );
    expect(controller.getSnapshot().status).toBe("idle");

    await vi.advanceTimersByTimeAsync(1000);
    expect(tts.speakCalls).toHaveLength(1);

    // Restart and test pause() during chapter pause
    await controller.play();
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-2",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    await controller.pause();
    expect(controller.getSnapshot().status).toBe("paused");

    await vi.advanceTimersByTimeAsync(1000);
    expect(tts.speakCalls).toHaveLength(2);

    controller.dispose();
  });

  it("updates highlight optimistically on prevSentence and preserves backward seek within a session", async () => {
    const reader = createFakeReaderPort([
      {
        html: "<p>Sentence one. Sentence two. Sentence three. Sentence four. Sentence five.</p>",
      },
    ]);
    const speakCalls: TTSSpeakRequest[] = [];
    let pendingSpeakResolve: ((res: TTSSpeakResponse) => void) | undefined;
    let pendingAppendResolve: ((res: TTSSpeakResponse) => void) | undefined;
    let holdNextInterrupt = false;
    let holdFifthAppend = false;
    let sessionCounter = 0;

    const tts = {
      speak: async (req: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
        speakCalls.push(req);
        if (holdNextInterrupt && req.policy === "interrupt") {
          holdNextInterrupt = false;
          return new Promise((resolve) => {
            pendingSpeakResolve = resolve;
          });
        }
        if (holdFifthAppend && req.policy === "append" && req.text === "Sentence five.") {
          holdFifthAppend = false;
          return new Promise((resolve) => {
            pendingAppendResolve = resolve;
          });
        }
        return {
          session_id:
            req.policy === "append" && req.session_id ? req.session_id : `sess-${++sessionCounter}`,
          sentence_count: req.policy === "append" ? speakCalls.length : 1,
          status: "started",
        };
      },
      controlSpeech: async (req: TTSControlRequest): Promise<TTSControlResponse> => ({
        session_id: req.session_id ?? "sess-1",
        status: "cancelled",
        sentence_index: 0,
      }),
    };

    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.play();
    expect(speakCalls).toHaveLength(4);
    // Advance to sentence 1, holding Sentence five's append to keep it in flight
    holdFifthAppend = true;
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    await vi.waitFor(() => expect(pendingAppendResolve).toBeDefined());
    expect(reader.highlighted.at(-1)?.text).toBe("Sentence two.");

    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 2,
      }),
    );
    expect(reader.highlighted.at(-1)?.text).toBe("Sentence three.");

    // Backward seek inside the same session (e.g. media key previoustrack) while append is in flight
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    expect(reader.highlighted.at(-1)?.text).toBe("Sentence two.");
    pendingAppendResolve?.({ session_id: "sess-1", sentence_count: 5, status: "started" });
    await vi.waitFor(() => expect(speakCalls).toHaveLength(5));
    expect(reader.highlighted.at(-1)?.text).toBe("Sentence two.");

    // Advance back to sentence 2, then test rapid Back clicks while speak() is pending:
    // first Back -> Sentence two (pending), second Back -> Sentence one (not repeating Sentence two).
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 2,
      }),
    );
    expect(reader.highlighted.at(-1)?.text).toBe("Sentence three.");

    holdNextInterrupt = true;
    const firstBack = controller.prevSentence();
    await vi.waitFor(() => expect(pendingSpeakResolve).toBeDefined());
    expect(reader.highlighted.at(-1)?.text).toBe("Sentence two.");

    const secondBack = controller.prevSentence();
    expect(reader.highlighted.at(-1)?.text).toBe("Sentence one.");
    pendingSpeakResolve?.({ session_id: "sess-2", sentence_count: 1, status: "started" });
    await Promise.all([firstBack, secondBack]);
    expect(speakCalls.filter((c) => c.policy === "interrupt").at(-1)?.text).toBe("Sentence one.");
    expect(reader.highlighted.at(-1)?.text).toBe("Sentence one.");

    controller.dispose();
  });

  it("passes sentence.cfi into reader.scrollToRange when auto-following sentences", async () => {
    const reader = createFakeReaderPort([{ html: "<p>Page one sentence. Page two sentence.</p>" }]);
    const tts = createFakeTtsPort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.play();
    expect(reader.scrolled.at(-1)?.cfi).toMatch(/^epubcfi\(/);

    controller.dispose();
  });

  it("advances Paginator across multi-column page boundaries with subpixel rects and falls back to CFI when Range is stale", async () => {
    class MockResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver);
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    if (typeof DOMRect === "undefined") {
      vi.stubGlobal(
        "DOMRect",
        class {
          constructor(
            public left = 0,
            public top = 0,
            public width = 0,
            public height = 0,
          ) {}
          get right() {
            return this.left + this.width;
          }
          get bottom() {
            return this.top + this.height;
          }
        },
      );
    }

    await import("../src/renderer/src/vendor/foliate-js/paginator.js");

    const paginator = document.createElement("foliate-paginator") as HTMLElement & {
      open: (book: unknown) => void;
      goTo: (target: unknown) => Promise<void>;
      scrollToAnchor: (anchor: Range, select?: boolean) => Promise<void>;
      getContents: () => Array<{ index: number; doc?: Document }>;
      pages: number;
      page: number;
      visibleScreen: number;
      visibleScreenCount: number;
    };
    const doc = makeDoc("<p>Page 1 sentence.</p><p>Page 2 sentence.</p>");

    // Wire minimal container metrics & section loader so Paginator computes 2-column spreads at size = 1000.4px.
    const scrollToAnchorSpy = vi.fn(async () => {});
    const goToCalls: unknown[] = [];

    // Find the internal container element inside paginator shadow and test scrollToAnchor with mocked container + Range geometry
    const hostDiv = document.createElement("div");
    document.body.appendChild(hostDiv);
    hostDiv.appendChild(paginator);

    const origRangeGetBCR = (
      Range.prototype as unknown as { getBoundingClientRect?: () => DOMRect }
    ).getBoundingClientRect;
    const origRangeGetClientRects = (
      Range.prototype as unknown as { getClientRects?: () => DOMRectList }
    ).getClientRects;
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 2000.8, 700),
    });
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value: () => [new DOMRect(0, 0, 200, 18)] as unknown as DOMRectList,
    });

    const origGetBCR = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      if (this.id === "container") {
        return new DOMRect(0, 0, 1000.4, 700);
      }
      if (this.parentElement?.id === "container") {
        // view.#element width = 4 pages * 1000.4px
        return new DOMRect(0, 0, 4001.6, 700);
      }
      return origGetBCR.call(this);
    });

    try {
      const iframeDoc = makeDoc("<p>Spread 1 text.</p><p>Spread 2 text.</p>");
      Object.defineProperty(iframeDoc, "defaultView", {
        configurable: true,
        value: window,
      });
      Object.defineProperty(iframeDoc, "fonts", {
        configurable: true,
        value: { ready: Promise.resolve() },
      });
      const origAppend = Element.prototype.append;
      let capturedContainer: HTMLElement | null = null;
      vi.spyOn(Element.prototype, "append").mockImplementation(function (
        this: Element,
        ...nodes: Array<Node | string>
      ) {
        origAppend.apply(this, nodes);
        if (this.id === "container") {
          capturedContainer = this as HTMLElement;
          const viewEl = nodes[0] as HTMLElement | undefined;
          const iframe = viewEl?.querySelector("iframe") as HTMLIFrameElement | null;
          if (iframe) {
            Object.defineProperty(iframe, "contentDocument", {
              configurable: true,
              value: iframeDoc,
            });
            queueMicrotask(() => {
              iframe.dispatchEvent(new Event("load"));
            });
          }
        }
      });

      paginator.open({
        dir: "ltr",
        sections: [
          {
            linear: "yes",
            load: () => "about:blank",
            unload: () => {},
          },
        ],
      });
      await paginator.goTo({ index: 0, anchor: 0 });
      expect(capturedContainer).not.toBeNull();
      expect(capturedContainer?.scrollLeft).toBe(1000.4);
      expect(paginator.visibleScreen).toBe(1);
      expect(paginator.visibleScreenCount).toBe(2);

      // Sentence starting at the Page 2 boundary (with a leading sub-1px rect at end of Page 1
      // and main text rect starting at 999.9px, just 0.5px shy of size 1000.4px).
      const page2Text = iframeDoc.querySelectorAll("p")[1]?.firstChild;
      if (!page2Text) {
        throw new Error("Expected page 2 text node");
      }
      const page2Range = iframeDoc.createRange();
      page2Range.selectNodeContents(page2Text);
      vi.spyOn(page2Range, "getClientRects").mockReturnValue([
        new DOMRect(968, 650, 0.3, 18),
        new DOMRect(999.9, 40, 240, 18),
      ] as unknown as DOMRectList);

      const relocateEvents: unknown[] = [];
      paginator.addEventListener("relocate", (ev) =>
        relocateEvents.push((ev as CustomEvent).detail),
      );
      await paginator.scrollToAnchor(page2Range, false);

      // Must turn to Page 2 (scrollLeft = 2 * 1000.4 = 2000.8), NOT stay on Page 1 (1000.4)!
      expect(capturedContainer?.scrollLeft).toBeCloseTo(2000.8, 1);
      expect(paginator.visibleScreen).toBe(2);
      expect(paginator.visibleScreenCount).toBe(2);
      expect(relocateEvents.length).toBeGreaterThan(0);
    } finally {
      Object.defineProperty(Range.prototype, "getBoundingClientRect", {
        configurable: true,
        value: origRangeGetBCR,
      });
      Object.defineProperty(Range.prototype, "getClientRects", {
        configurable: true,
        value: origRangeGetClientRects,
      });
      paginator.remove();
      hostDiv.remove();
    }

    // Verify FoliateReaderCanvas sets --overlayer-highlight-opacity: 0.38 and falls back to view.goTo(cfi) for stale ranges without calling onManualNavigation.
    class FakeFoliateView extends HTMLElement {
      public book = {
        toc: [],
        sections: [{ createDocument: async () => doc }],
        metadata: { language: "en" },
      };
      public renderer = {
        getContents: () => [{ index: 0, doc }],
        setStyles: () => {},
        scrollToAnchor: scrollToAnchorSpy,
      };
      async open() {}
      async init() {}
      async goTo(target: unknown) {
        goToCalls.push(target);
      }
      close() {}
      getCFI() {
        return "epubcfi(/6/2!/4/2/1:0)";
      }
    }
    if (!customElements.get("foliate-view")) {
      customElements.define("foliate-view", FakeFoliateView);
    }

    const ref = createRef<FoliateReaderHandle>();
    const onManualNavigation = vi.fn();
    render(
      createElement(FoliateReaderCanvas, {
        ref,
        epubSha256: "a".repeat(64),
        bookTitle: "Test Book",
        initialCfi: null,
        formatting: DEFAULT_READER_FORMATTING,
        resolvedTheme: "light",
        viewportWidth: 1100,
        highlights: [],
        onTocLoaded: () => {},
        onRelocate: () => {},
        onTextSelected: () => {},
        onSelectHighlight: () => {},
        onManualNavigation,
      }),
    );

    await vi.waitFor(() => {
      const view = document.querySelector("foliate-view") as HTMLElement | null;
      expect(view?.style.getPropertyValue("--overlayer-highlight-opacity")).toBe("0.38");
    });

    // Detached/stale Range from another document must fall back to view.goTo(cfi)
    const staleDoc = makeDoc("<p>Stale doc.</p>");
    const staleNode = staleDoc.body.firstChild;
    if (!staleNode) {
      throw new Error("Expected stale doc node");
    }
    const staleRange = staleDoc.createRange();
    staleRange.selectNodeContents(staleNode);
    const targetCfi = "epubcfi(/6/2!/4/4/1:0)" as EpubCfi;

    await ref.current?.scrollToRange(0, staleRange, targetCfi);
    expect(goToCalls).toEqual([targetCfi]);
    expect(scrollToAnchorSpy).not.toHaveBeenCalled();
    expect(onManualNavigation).not.toHaveBeenCalled();

    // Live range geometry failures and anchor scroll rejections are contained and fall back to CFI navigation.
    const livePara = doc.body.querySelector("p");
    const liveNode = livePara?.firstChild;
    if (!liveNode) {
      throw new Error("Expected live doc text node");
    }
    const throwingCfi = "epubcfi(/6/2!/4/6/1:0)" as EpubCfi;
    const throwingRange = doc.createRange();
    throwingRange.selectNodeContents(liveNode);
    vi.spyOn(throwingRange, "getClientRects").mockImplementation(() => {
      throw new Error("range geometry unavailable");
    });
    await expect(
      ref.current?.scrollToRange(0, throwingRange, throwingCfi),
    ).resolves.toBeUndefined();
    expect(goToCalls.at(-1)).toBe(throwingCfi);

    const anchorFailRange = doc.createRange();
    anchorFailRange.selectNodeContents(liveNode);
    vi.spyOn(anchorFailRange, "getClientRects").mockReturnValue([
      new DOMRect(0, 0, 120, 18),
    ] as unknown as DOMRectList);
    const viewEl = document.querySelector("foliate-view") as unknown as {
      renderer: { scrollToAnchor: (anchor: Range, select?: boolean) => Promise<void> };
      goTo: (target: unknown) => Promise<void>;
    };
    viewEl.renderer.scrollToAnchor = async () => {
      throw new Error("anchor scroll failed");
    };
    const anchorFailCfi = "epubcfi(/6/2!/4/8/1:0)" as EpubCfi;
    await expect(
      ref.current?.scrollToRange(0, anchorFailRange, anchorFailCfi),
    ).resolves.toBeUndefined();
    expect(goToCalls.at(-1)).toBe(anchorFailCfi);

    // Section navigation rejections or uncommitted navigations return null instead of throwing.
    viewEl.goTo = async () => {
      throw new Error("navigation failed");
    };
    await expect(ref.current?.goToSection(1)).resolves.toBeNull();
    viewEl.goTo = async () => {};
    await expect(ref.current?.goToSection(1)).resolves.toBeNull();
  });
});
