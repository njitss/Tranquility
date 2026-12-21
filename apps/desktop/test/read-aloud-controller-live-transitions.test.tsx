// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/renderer/src/vendor/foliate-js/view.js", () => ({}));
import { ReadingRoomReadAloudController } from "../src/renderer/src/views/reading-room/read-aloud-controller.js";
import {
  createFakeReaderPort,
  createFakeTtsPort,
  flushPromises,
  overlayState,
} from "./helpers/read-aloud-controller-fixtures.js";

describe("ReadingRoomReadAloudController — live spine transitions", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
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

  it("falls back to probed sentences when live section extraction throws", async () => {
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
    reader.failNextLiveSectionExtraction();
    await vi.advanceTimersByTimeAsync(800);
    await flushPromises();

    expect(tts.speakCalls[1]?.text).toBe("Start of chapter two.");
    expect(controller.getSnapshot().status).toBe("playing");
    expect(onChapterBoundary).toHaveBeenCalledTimes(1);
    expect(onChapterBoundary).not.toHaveBeenCalledWith(
      expect.objectContaining({ isBookEnd: true }),
    );

    controller.dispose();
  });

  it("uses the probed section language for live extraction when navigation omits it", async () => {
    vi.useFakeTimers();
    const reader = createFakeReaderPort(
      [
        { html: "<p>End of chapter one.</p>", lang: "en" },
        { html: "<p>Suite du chapitre.</p>", lang: "fr" },
      ],
      "en",
    );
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
    reader.setNextGoToSectionLanguage(null);
    await vi.advanceTimersByTimeAsync(800);
    await flushPromises();

    expect(tts.speakCalls[1]).toMatchObject({
      text: "Suite du chapitre.",
      language: "fr",
    });
    expect(reader.highlighted.at(-1)).toMatchObject({
      sectionIndex: 1,
      text: "Suite du chapitre.",
      isLive: true,
    });

    controller.dispose();
  });
});
