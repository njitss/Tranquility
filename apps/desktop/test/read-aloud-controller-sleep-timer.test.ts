// @vitest-environment jsdom
import type {
  Chapter,
  EpubCfi,
  ReadAloudActiveChapterRequest,
  ReadAloudChapterBoundaryRequest,
  ReadAloudChapterBoundaryResult,
  SpokenPlace,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveReadAloudChapterForSection } from "../src/renderer/src/views/reading-room/read-aloud-chapters.js";
import { ReadingRoomReadAloudController } from "../src/renderer/src/views/reading-room/read-aloud-controller.js";
import {
  createFakeReaderPort,
  createFakeTtsPort,
  flushPromises,
  overlayState,
} from "./helpers/read-aloud-controller-fixtures.js";

function makeChapter(id: string, order: number): Chapter {
  return {
    id,
    title: id,
    order,
    startPage: order + 1,
    endPage: order + 1,
    parentChapterId: null,
    pages: [{ pageNumber: order + 1, cfi: "epubcfi(/6/2!/4/2/1:0)" as EpubCfi, paragraphs: [id] }],
  };
}

class FakeSpokenPlacePort {
  readonly saveCalls: Array<{ bookId: string; input: unknown }> = [];
  readonly clearCalls: string[] = [];
  async getSpokenPlace(): Promise<SpokenPlace | null> {
    return null;
  }
  async saveSpokenPlace(bookId: string, input: unknown): Promise<SpokenPlace> {
    this.saveCalls.push({ bookId, input });
    return { id: bookId, bookId, ...(input as Omit<SpokenPlace, "id" | "bookId">) };
  }
  async clearSpokenPlace(bookId: string): Promise<void> {
    this.clearCalls.push(bookId);
  }
}

describe("Read-Aloud sleep timer chapter classification", () => {
  it("resolves the TOC chapter containing a spine section with final-chapter detection", () => {
    const chapters = [makeChapter("ch-1", 0), makeChapter("ch-2", 1)];
    const hrefByChapterId = new Map([
      ["ch-1", "Text/ch1.xhtml#start"],
      ["ch-2", "Text/ch2.xhtml"],
    ]);
    const input = {
      chapters,
      hrefByChapterId,
      getSectionHref: (index: number) =>
        ["Text/ch1.xhtml", "Text/middle.xhtml", "Text/ch2.xhtml", "Text/after.xhtml"][index] ??
        null,
      sectionCount: 4,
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
    expect(resolveReadAloudChapterForSection(input, 3)).toEqual({
      chapterKey: "ch-2",
      isFinalChapter: true,
    });
    expect(
      resolveReadAloudChapterForSection({ ...input, chapters: [], hrefByChapterId: new Map() }, 0),
    ).toBeNull();
  });

  it("treats multiple TOC chapters anchored inside the same spine section as unresolvable fallback", () => {
    const chapters = [makeChapter("ch-one", 0), makeChapter("ch-two", 1)];
    const hrefByChapterId = new Map([
      ["ch-one", "Text/ch1.xhtml#one"],
      ["ch-two", "Text/ch1.xhtml#two"],
    ]);
    const input = {
      chapters,
      hrefByChapterId,
      getSectionHref: (index: number) => ["Text/ch1.xhtml", "Text/ch2.xhtml"][index] ?? null,
      sectionCount: 2,
    };
    expect(resolveReadAloudChapterForSection(input, 0)).toBeNull();
    expect(resolveReadAloudChapterForSection(input, 1)).toBeNull();
  });
});

describe("ReadingRoomReadAloudController sleep timer chapter signals", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  async function setup(options: {
    sections: string[];
    resolveChapterForSection?: (sectionIndex: number) => {
      chapterKey: string;
      isFinalChapter: boolean;
    } | null;
    boundaryResult?: ReadAloudChapterBoundaryResult;
    spokenPlace?: FakeSpokenPlacePort;
  }) {
    vi.useFakeTimers();
    const reader = createFakeReaderPort(options.sections.map((html) => ({ html })));
    const tts = createFakeTtsPort();
    const activeChapters: ReadAloudActiveChapterRequest[] = [];
    const boundaries: ReadAloudChapterBoundaryRequest[] = [];
    const onChapterBoundary = vi.fn(
      async (request: ReadAloudChapterBoundaryRequest): Promise<ReadAloudChapterBoundaryResult> => {
        boundaries.push(request);
        return options.boundaryResult ?? { stopRequested: false };
      },
    );
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      ...(options.spokenPlace ? { spokenPlace: options.spokenPlace } : {}),
      chapterPauseMs: 10,
      resolveChapterForSection: options.resolveChapterForSection,
      onActiveChapter: (signal) => activeChapters.push(signal),
      onChapterBoundary,
      onChange: () => {},
    });
    return { controller, reader, tts, activeChapters, boundaries, onChapterBoundary };
  }

  it("reports active audio chapters, does not signal boundaries between spine sections of one TOC chapter, and signals at chapter and book end", async () => {
    const resolver = (sectionIndex: number) =>
      sectionIndex <= 1
        ? { chapterKey: "ch-1", isFinalChapter: false }
        : { chapterKey: "ch-2", isFinalChapter: true };
    const h = await setup({
      sections: ["<p>Chapter one.</p>", "<p>Chapter one continued.</p>", "<p>Chapter two.</p>"],
      resolveChapterForSection: resolver,
    });
    await h.controller.play();
    expect(h.activeChapters.at(-1)).toEqual({
      chapterKey: "ch-1",
      sectionIndex: 0,
      isFinalChapter: false,
    });
    expect(h.tts.speakCalls).toHaveLength(1);

    h.controller.handleOverlayState(
      overlayState({ phase: "speaking", sessionId: "sess-1", ownerBookId: "book-1" }),
    );
    h.controller.notifyManualNavigation();
    h.controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    await vi.advanceTimersByTimeAsync(10);
    await flushPromises();
    expect(h.boundaries).toEqual([]);
    expect(h.tts.speakCalls).toHaveLength(2);
    expect(h.tts.speakCalls[1]?.text).toBe("Chapter one continued.");

    h.controller.handleOverlayState(
      overlayState({ phase: "speaking", sessionId: "sess-2", ownerBookId: "book-1" }),
    );
    h.controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    await vi.advanceTimersByTimeAsync(10);
    await flushPromises();
    expect(h.boundaries).toEqual([{ chapterKey: "ch-1", sectionIndex: 1, isBookEnd: false }]);
    expect(h.tts.speakCalls).toHaveLength(3);
    expect(h.tts.speakCalls[2]?.text).toBe("Chapter two.");
    expect(h.activeChapters.at(-1)).toEqual({
      chapterKey: "ch-2",
      sectionIndex: 2,
      isFinalChapter: true,
    });

    h.controller.handleOverlayState(
      overlayState({ phase: "speaking", sessionId: "sess-3", ownerBookId: "book-1" }),
    );
    h.controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    await vi.advanceTimersByTimeAsync(10);
    await flushPromises();
    expect(h.boundaries.at(-1)).toEqual({
      chapterKey: "ch-2",
      sectionIndex: 2,
      isBookEnd: true,
    });
    expect(h.controller.getSnapshot().status).toBe("idle");
    h.controller.dispose();
  });

  it("retargets only on active audio jumps and never from detached manual viewport navigation", async () => {
    const h = await setup({
      sections: ["<p>Chapter one.</p>", "<p>Chapter two.</p>"],
      resolveChapterForSection: (sectionIndex) =>
        sectionIndex === 0
          ? { chapterKey: "ch-1", isFinalChapter: false }
          : { chapterKey: "ch-2", isFinalChapter: true },
    });
    await h.controller.play();
    h.controller.handleOverlayState(
      overlayState({ phase: "speaking", sessionId: "sess-1", ownerBookId: "book-1" }),
    );
    const initialReports = h.activeChapters.length;
    h.controller.notifyManualNavigation();
    expect(h.activeChapters).toHaveLength(initialReports);
    expect(h.activeChapters.at(-1)?.chapterKey).toBe("ch-1");

    await h.controller.nextSentence();
    expect(h.activeChapters.at(-1)).toEqual({
      chapterKey: "ch-2",
      sectionIndex: 1,
      isFinalChapter: true,
    });
    h.controller.dispose();
  });

  it("stops before the next chapter and flushes the spoken place when the coordinator requests a boundary stop", async () => {
    const spokenPlace = new FakeSpokenPlacePort();
    const h = await setup({
      sections: ["<p>Chapter one.</p>", "<p>Chapter two.</p>"],
      resolveChapterForSection: (sectionIndex) =>
        sectionIndex === 0
          ? { chapterKey: "ch-1", isFinalChapter: false }
          : { chapterKey: "ch-2", isFinalChapter: true },
      boundaryResult: { stopRequested: true },
      spokenPlace,
    });
    await h.controller.play();
    h.controller.handleOverlayState(
      overlayState({ phase: "speaking", sessionId: "sess-1", ownerBookId: "book-1" }),
    );
    h.controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    await vi.advanceTimersByTimeAsync(10);
    await flushPromises();
    expect(h.boundaries).toEqual([{ chapterKey: "ch-1", sectionIndex: 0, isBookEnd: false }]);
    expect(h.reader.goToCalls).toEqual([]);
    expect(h.tts.speakCalls).toHaveLength(1);
    expect(h.controller.getSnapshot().status).toBe("idle");
    expect(spokenPlace.saveCalls).toHaveLength(1);
    expect(spokenPlace.clearCalls).toEqual([]);
    h.controller.dispose();
  });

  it("uses each spine section as the fallback chapter when TOC mapping is unavailable", async () => {
    const h = await setup({
      sections: ["<p>Section one.</p>", "<p>Section two.</p>"],
    });
    await h.controller.play();
    expect(h.activeChapters.at(-1)).toEqual({
      chapterKey: "spine:0",
      sectionIndex: 0,
      isFinalChapter: false,
    });
    h.controller.handleOverlayState(
      overlayState({ phase: "speaking", sessionId: "sess-1", ownerBookId: "book-1" }),
    );
    h.controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    await vi.advanceTimersByTimeAsync(10);
    await flushPromises();
    expect(h.boundaries).toEqual([{ chapterKey: "spine:0", sectionIndex: 0, isBookEnd: false }]);
    expect(h.activeChapters.at(-1)).toEqual({
      chapterKey: "spine:1",
      sectionIndex: 1,
      isFinalChapter: true,
    });
    h.controller.handleOverlayState(
      overlayState({ phase: "speaking", sessionId: "sess-2", ownerBookId: "book-1" }),
    );
    h.controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    await vi.advanceTimersByTimeAsync(10);
    await flushPromises();
    expect(h.boundaries.at(-1)).toEqual({
      chapterKey: "spine:1",
      sectionIndex: 1,
      isBookEnd: true,
    });
    expect(h.controller.getSnapshot().status).toBe("idle");
    h.controller.dispose();
  });
});
