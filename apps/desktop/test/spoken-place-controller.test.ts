// @vitest-environment jsdom
import {
  type EpubCfi,
  type OverlayViewState,
  SPOKEN_PLACE_UNRESOLVED_NOTICE,
  type SpokenPlace,
  type TTSControlRequest,
  type TTSControlResponse,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ReadAloudReaderPort,
  type ReadAloudSpokenPlacePort,
  ReadingRoomReadAloudController,
} from "../src/renderer/src/views/reading-room/read-aloud-controller.js";

function makeDoc(html: string, lang = "en"): Document {
  const doc = document.implementation.createHTMLDocument("Section");
  doc.documentElement.lang = lang;
  doc.body.innerHTML = html;
  return doc;
}

function cfiForText(sectionIndex: number, text: string): EpubCfi {
  return `epubcfi(/6/${(sectionIndex + 1) * 2}!/4/${encodeURIComponent(text)})` as EpubCfi;
}

function findTextNode(doc: Document, needle: string): Text {
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    if (node.textContent?.includes(needle)) {
      return node as Text;
    }
    node = walker.nextNode();
  }
  throw new Error(`Unable to find text node containing ${needle}`);
}

function rangeForText(doc: Document, needle: string): Range {
  const node = findTextNode(doc, needle);
  const start = node.textContent?.indexOf(needle) ?? -1;
  if (start < 0) {
    throw new Error(`Unable to find text offset for ${needle}`);
  }
  const range = doc.createRange();
  range.setStart(node, start);
  range.setEnd(node, start + needle.length);
  return range;
}

function createFakeReaderPort(sections: Array<{ html: string; lang?: string }>, bookLang = "en") {
  const docs = sections.map((s) => makeDoc(s.html, s.lang ?? bookLang));
  let currentIndex = 0;
  const visibleRanges = new Map<number, Range | null>();
  const highlighted: Array<{ sectionIndex: number; text: string | null }> = [];
  const scrolled: Array<{ sectionIndex: number; text: string; cfi?: EpubCfi }> = [];
  const persistedCfis: EpubCfi[] = [];

  const port: ReadAloudReaderPort = {
    getCurrentSection: () => {
      const doc = docs[currentIndex];
      if (!doc) {
        return null;
      }
      return {
        index: currentIndex,
        doc,
        language: doc.documentElement.lang || bookLang,
        totalSections: docs.length,
        visibleRange: visibleRanges.get(currentIndex) ?? null,
      };
    },
    getSectionCount: () => docs.length,
    getBookLanguage: () => bookLang,
    getCfiForRange: (sectionIndex, range) => cfiForText(sectionIndex, range.toString().trim()),
    setTransientHighlight: (sectionIndex, range) => {
      highlighted.push({ sectionIndex, text: range ? range.toString().trim() : null });
    },
    clearTransientHighlight: () => {
      highlighted.push({ sectionIndex: -1, text: null });
    },
    scrollToRange: async (sectionIndex, range, cfi) => {
      currentIndex = sectionIndex;
      scrolled.push({ sectionIndex, text: range.toString().trim(), cfi });
    },
    goToSection: async (sectionIndex) => {
      const doc = docs[sectionIndex];
      if (!doc) {
        return null;
      }
      currentIndex = sectionIndex;
      return {
        index: sectionIndex,
        doc,
        language: doc.documentElement.lang || bookLang,
      };
    },
    loadSectionDocument: async (sectionIndex) => {
      const doc = docs[sectionIndex];
      if (!doc) {
        return null;
      }
      return { doc, language: doc.documentElement.lang || bookLang };
    },
    persistProgress: (cfi) => {
      persistedCfis.push(cfi);
    },
  };

  return {
    port,
    docs,
    highlighted,
    scrolled,
    persistedCfis,
    setCurrentIndex: (index: number) => {
      currentIndex = index;
    },
    setVisibleRange: (sectionIndex: number, needle: string | null) => {
      const doc = docs[sectionIndex];
      if (!doc || needle === null) {
        visibleRanges.set(sectionIndex, null);
        return;
      }
      visibleRanges.set(sectionIndex, rangeForText(doc, needle));
    },
    currentIndex: () => currentIndex,
  };
}

function createFakeTtsPort() {
  const speakCalls: TTSSpeakRequest[] = [];
  const controlCalls: TTSControlRequest[] = [];
  const sessionSentenceCounts = new Map<string, number>();
  let sessionCounter = 0;
  let nextSpeakError: Error | null = null;

  return {
    speakCalls,
    controlCalls,
    setNextSpeakError: (err: Error | null) => {
      nextSpeakError = err;
    },
    speak: async (req: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
      speakCalls.push(req);
      if (nextSpeakError) {
        const err = nextSpeakError;
        nextSpeakError = null;
        throw err;
      }
      const sessionId =
        req.policy === "append" && req.session_id ? req.session_id : `sess-${++sessionCounter}`;
      const sentenceCount =
        req.policy === "append" ? (sessionSentenceCounts.get(sessionId) ?? 1) + 1 : 1;
      sessionSentenceCounts.set(sessionId, sentenceCount);
      return { session_id: sessionId, sentence_count: sentenceCount, status: "started" };
    },
    controlSpeech: async (req: TTSControlRequest): Promise<TTSControlResponse> => {
      controlCalls.push(req);
      return {
        session_id: req.session_id ?? "sess-1",
        status:
          req.action === "pause" ? "paused" : req.action === "resume" ? "speaking" : "cancelled",
        sentence_index: req.sentence_index ?? 0,
      };
    },
  };
}

class FakeSpokenPlacePort implements ReadAloudSpokenPlacePort {
  stored: SpokenPlace | null;
  deferNextSave = false;
  readonly getCalls: string[] = [];
  readonly saveCalls: Array<{
    bookId: string;
    input: { cfi: EpubCfi; quote: string; sectionIndex: number };
  }> = [];
  readonly clearCalls: string[] = [];
  private pendingSave: {
    bookId: string;
    input: { cfi: EpubCfi; quote: string; sectionIndex: number };
    resolve: (record: SpokenPlace) => void;
  } | null = null;

  constructor(initial: SpokenPlace | null = null) {
    this.stored = initial;
  }

  hasPendingSave(): boolean {
    return this.pendingSave !== null;
  }

  resolvePendingSave(): void {
    const pending = this.pendingSave;
    this.pendingSave = null;
    if (!pending) {
      return;
    }
    const record: SpokenPlace = { id: pending.bookId, bookId: pending.bookId, ...pending.input };
    this.stored = record;
    pending.resolve(structuredClone(record));
  }

  async getSpokenPlace(bookId: string): Promise<SpokenPlace | null> {
    this.getCalls.push(bookId);
    return this.stored ? structuredClone(this.stored) : null;
  }

  async saveSpokenPlace(
    bookId: string,
    input: { cfi: EpubCfi; quote: string; sectionIndex: number },
  ): Promise<SpokenPlace> {
    this.saveCalls.push({ bookId, input: { ...input } });
    if (this.deferNextSave) {
      this.deferNextSave = false;
      return new Promise<SpokenPlace>((resolve) => {
        this.pendingSave = { bookId, input: { ...input }, resolve };
      });
    }
    this.stored = { id: bookId, bookId, ...input };
    return structuredClone(this.stored);
  }

  async clearSpokenPlace(bookId: string): Promise<void> {
    this.clearCalls.push(bookId);
    this.stored = null;
  }
}

function overlayState(overrides: Partial<OverlayViewState>): OverlayViewState {
  return {
    phase: "idle",
    subtitle: null,
    sessionId: null,
    ownerBookId: null,
    sentenceIndex: null,
    totalSentences: null,
    activeWord: null,
    errorMessage: null,
    ...overrides,
  };
}

describe("ReadingRoomReadAloudController persistent Spoken Place", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("hydrates the saved place without auto-starting, and Play resumes it with auto-follow and scroll", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>Opening one. Opening two.</p>" },
      { html: "<p>Second one. Second two. Second three.</p>" },
    ]);
    const tts = createFakeTtsPort();
    const stored: SpokenPlace = {
      id: "book-1",
      bookId: "book-1",
      cfi: "epubcfi(/6/4!/4/stale-cfi)",
      quote: "Second two.",
      sectionIndex: 1,
    };
    const spokenPlace = new FakeSpokenPlacePort(stored);
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      spokenPlace,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.hydrate();

    expect(spokenPlace.getCalls).toEqual(["book-1"]);
    expect(tts.speakCalls).toEqual([]);
    expect(tts.controlCalls).toEqual([]);
    expect(reader.scrolled).toEqual([]);
    expect(controller.getSnapshot()).toMatchObject({
      status: "idle",
      autoFollow: true,
      hasSpokenPlace: true,
      resumeCfi: stored.cfi,
      spokenPlaceNotice: null,
    });

    await controller.play();

    expect(tts.speakCalls[0]?.text).toBe("Second two.");
    expect(tts.speakCalls[0]?.policy).toBe("interrupt");
    expect(controller.getSnapshot()).toMatchObject({
      status: "playing",
      autoFollow: true,
      hasSpokenPlace: true,
      spokenPlaceNotice: null,
    });
    await vi.waitFor(() =>
      expect(reader.scrolled.at(-1)).toMatchObject({
        sectionIndex: 1,
        text: "Second two.",
      }),
    );
    controller.dispose();
  });

  it("resolves a saved place by raw CFI before quote without comparing rewritten speech text", async () => {
    const reader = createFakeReaderPort([{ html: "<p>Alpha. Beta. Gamma.</p>" }]);
    const tts = createFakeTtsPort();
    const spokenPlace = new FakeSpokenPlacePort({
      id: "book-1",
      bookId: "book-1",
      cfi: cfiForText(0, "Gamma."),
      quote: "Stale quote that no longer exists.",
      sectionIndex: 0,
    });
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      spokenPlace,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.hydrate();
    await controller.play();

    expect(tts.speakCalls[0]?.text).toBe("Gamma.");
    expect(controller.getSnapshot().spokenPlaceNotice).toBeNull();
    controller.dispose();
  });

  it("re-enables detached auto-follow on Play", async () => {
    const reader = createFakeReaderPort([{ html: "<p>One sentence. Two sentence.</p>" }]);
    const tts = createFakeTtsPort();
    const spokenPlace = new FakeSpokenPlacePort({
      id: "book-1",
      bookId: "book-1",
      cfi: cfiForText(0, "One sentence."),
      quote: "One sentence.",
      sectionIndex: 0,
    });
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      spokenPlace,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.hydrate();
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
    expect(controller.getSnapshot().autoFollow).toBe(false);

    await controller.pause();
    await controller.play();
    expect(controller.getSnapshot().autoFollow).toBe(true);
    controller.dispose();
  });

  it("falls back to the current visible range with a quiet notice when the saved place is unresolved", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>Opening one. Opening two. Opening three.</p>" },
      { html: "<p>Second one. Second two.</p>" },
    ]);
    reader.setVisibleRange(0, "Opening two.");
    const tts = createFakeTtsPort();
    const spokenPlace = new FakeSpokenPlacePort({
      id: "book-1",
      bookId: "book-1",
      cfi: "epubcfi(/6/4!/4/missing)",
      quote: "Missing quote.",
      sectionIndex: 1,
    });
    const snapshots: Array<{ spokenPlaceNotice: string | null; autoFollow: boolean }> = [];
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      spokenPlace,
      chapterPauseMs: 800,
      onChange: (snapshot) => {
        snapshots.push({
          spokenPlaceNotice: snapshot.spokenPlaceNotice ?? null,
          autoFollow: snapshot.autoFollow,
        });
      },
    });

    await controller.hydrate();
    await controller.play();

    expect(tts.speakCalls[0]?.text).toBe("Opening two.");
    expect(controller.getSnapshot()).toMatchObject({
      status: "playing",
      autoFollow: true,
      hasSpokenPlace: true,
      spokenPlaceNotice: SPOKEN_PLACE_UNRESOLVED_NOTICE,
    });
    expect(snapshots.some((s) => s.spokenPlaceNotice === SPOKEN_PLACE_UNRESOLVED_NOTICE)).toBe(
      true,
    );
    expect(reader.scrolled.at(-1)).toMatchObject({
      sectionIndex: 0,
      text: "Opening two.",
    });
    controller.dispose();
  });

  it("does not resolve stale partial quote substrings and shows the quiet fallback notice", async () => {
    const reader = createFakeReaderPort([
      {
        html: "<p>Inhabited space transcends geometrical space. Every corner in a house shelters daydreaming.</p>",
      },
    ]);
    reader.setVisibleRange(0, "Every corner in a house");
    const tts = createFakeTtsPort();
    const spokenPlace = new FakeSpokenPlacePort({
      id: "book-1",
      bookId: "book-1",
      cfi: "epubcfi(/6/2!/4/missing)",
      quote: "Inhabited space",
      sectionIndex: 0,
    });
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      spokenPlace,
      chapterPauseMs: 800,
      onChange: () => {},
    });
    await controller.hydrate();
    await controller.play();
    expect(tts.speakCalls[0]?.text).toBe("Every corner in a house shelters daydreaming.");
    expect(controller.getSnapshot().spokenPlaceNotice).toBe(SPOKEN_PLACE_UNRESOLVED_NOTICE);
    controller.dispose();

    const reader2 = createFakeReaderPort([
      { html: "<p>Inhabited space transcends geometrical space.</p>" },
    ]);
    const tts2 = createFakeTtsPort();
    const spokenPlace2 = new FakeSpokenPlacePort({
      id: "book-1",
      bookId: "book-1",
      cfi: "epubcfi(/6/2!/4/missing)",
      quote: "Inhabited space transcends geometrical space. Every corner in a house.",
      sectionIndex: 0,
    });
    const controller2 = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader2.port,
      tts: tts2,
      spokenPlace: spokenPlace2,
      chapterPauseMs: 800,
      onChange: () => {},
    });
    await controller2.hydrate();
    await controller2.play();
    expect(tts2.speakCalls[0]?.text).toBe("Inhabited space transcends geometrical space.");
    expect(controller2.getSnapshot().spokenPlaceNotice).toBe(SPOKEN_PLACE_UNRESOLVED_NOTICE);
    controller2.dispose();
  });

  it("falls back to the saved section's first sentence, then the current section, when no visible range is valid", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>Opening one. Opening two.</p>" },
      { html: "<p>Second one. Second two.</p>" },
    ]);
    const tts = createFakeTtsPort();
    const spokenPlace = new FakeSpokenPlacePort({
      id: "book-1",
      bookId: "book-1",
      cfi: "epubcfi(/6/4!/4/missing)",
      quote: "Missing quote.",
      sectionIndex: 1,
    });
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      spokenPlace,
      chapterPauseMs: 800,
      onChange: () => {},
    });
    await controller.hydrate();
    await controller.play();
    expect(tts.speakCalls[0]?.text).toBe("Second one.");
    expect(controller.getSnapshot().spokenPlaceNotice).toBe(SPOKEN_PLACE_UNRESOLVED_NOTICE);
    controller.dispose();

    const reader2 = createFakeReaderPort([{ html: "<p>Opening one. Opening two.</p>" }]);
    const tts2 = createFakeTtsPort();
    const spokenPlace2 = new FakeSpokenPlacePort({
      id: "book-1",
      bookId: "book-1",
      cfi: "epubcfi(/6/999!/4/missing)",
      quote: "Missing quote.",
      sectionIndex: 99,
    });
    const controller2 = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader2.port,
      tts: tts2,
      spokenPlace: spokenPlace2,
      chapterPauseMs: 800,
      onChange: () => {},
    });
    await controller2.hydrate();
    await controller2.play();
    expect(tts2.speakCalls[0]?.text).toBe("Opening one.");
    expect(controller2.getSnapshot().spokenPlaceNotice).toBe(SPOKEN_PLACE_UNRESOLVED_NOTICE);
    controller2.dispose();
  });

  it("coalesces routine saves for ~1s and flushes promptly on pause and manual Stop", async () => {
    vi.useFakeTimers();
    const reader = createFakeReaderPort([
      {
        html: "<p>One sentence. Two sentence. Three sentence. Four sentence. Five sentence.</p>",
      },
    ]);
    const tts = createFakeTtsPort();
    const spokenPlace = new FakeSpokenPlacePort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      spokenPlace,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.play();
    await vi.advanceTimersByTimeAsync(500);
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    await vi.advanceTimersByTimeAsync(400);
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 2,
      }),
    );
    await vi.advanceTimersByTimeAsync(999);
    expect(spokenPlace.saveCalls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(spokenPlace.saveCalls).toHaveLength(1);
    expect(spokenPlace.saveCalls[0]).toMatchObject({
      bookId: "book-1",
      input: {
        cfi: cfiForText(0, "Three sentence."),
        quote: "Three sentence.",
        sectionIndex: 0,
      },
    });

    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 3,
      }),
    );
    await controller.pause();
    expect(spokenPlace.saveCalls).toHaveLength(2);
    expect(spokenPlace.saveCalls[1]?.input.quote).toBe("Four sentence.");
    await vi.advanceTimersByTimeAsync(2000);
    expect(spokenPlace.saveCalls).toHaveLength(2);
    expect(spokenPlace.clearCalls).toEqual([]);
    controller.dispose();

    const tts2 = createFakeTtsPort();
    const spokenPlace2 = new FakeSpokenPlacePort();
    const controller2 = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: createFakeReaderPort([{ html: "<p>One sentence. Two sentence.</p>" }]).port,
      tts: tts2,
      spokenPlace: spokenPlace2,
      chapterPauseMs: 800,
      onChange: () => {},
    });
    await controller2.play();
    controller2.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    expect(spokenPlace2.saveCalls).toHaveLength(0);
    await controller2.stop();
    expect(spokenPlace2.saveCalls).toHaveLength(1);
    expect(spokenPlace2.saveCalls[0]?.input.quote).toBe("Two sentence.");
    expect(spokenPlace2.clearCalls).toEqual([]);
    expect(controller2.getSnapshot()).toMatchObject({
      status: "idle",
      hasSpokenPlace: true,
      resumeCfi: cfiForText(0, "Two sentence."),
    });
    controller2.dispose();
  });

  it("flushes pending saves on controller dispose (window close/app quit)", async () => {
    const reader = createFakeReaderPort([{ html: "<p>One sentence. Two sentence.</p>" }]);
    const tts = createFakeTtsPort();
    const spokenPlace = new FakeSpokenPlacePort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      spokenPlace,
      chapterPauseMs: 800,
      onChange: () => {},
    });
    await controller.play();
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    expect(spokenPlace.saveCalls).toHaveLength(0);
    controller.dispose();
    await controller.flushSpokenPlace();
    expect(spokenPlace.saveCalls).toHaveLength(1);
    expect(spokenPlace.saveCalls[0]?.input.quote).toBe("Two sentence.");
    expect(spokenPlace.clearCalls).toEqual([]);
  });

  it("updates the saved place on paused paragraph jumps and keeps saving when auto-follow is detached", async () => {
    vi.useFakeTimers();
    const reader = createFakeReaderPort([
      { html: "<p>One. Two.</p><p>Three. Four.</p><p>Five.</p>" },
    ]);
    const tts = createFakeTtsPort();
    const spokenPlace = new FakeSpokenPlacePort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      spokenPlace,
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
    await controller.pause();
    expect(spokenPlace.saveCalls.at(-1)?.input.quote).toBe("One.");
    const saveCountAfterPause = spokenPlace.saveCalls.length;

    await controller.nextParagraph();
    expect(controller.getSnapshot().status).toBe("paused");
    expect(spokenPlace.saveCalls).toHaveLength(saveCountAfterPause + 1);
    expect(spokenPlace.saveCalls.at(-1)?.input.quote).toBe("Three.");
    expect(spokenPlace.saveCalls.at(-1)?.input.sectionIndex).toBe(0);

    controller.dispose();

    const reader2 = createFakeReaderPort([
      { html: "<p>One sentence. Two sentence. Three sentence.</p>" },
    ]);
    const tts2 = createFakeTtsPort();
    const spokenPlace2 = new FakeSpokenPlacePort();
    const controller2 = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader2.port,
      tts: tts2,
      spokenPlace: spokenPlace2,
      chapterPauseMs: 800,
      onChange: () => {},
    });
    await controller2.play();
    controller2.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(spokenPlace2.saveCalls.at(-1)?.input.quote).toBe("One sentence.");
    controller2.notifyManualNavigation();
    expect(controller2.getSnapshot().autoFollow).toBe(false);
    const scrolledBefore = reader2.scrolled.length;
    controller2.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(spokenPlace2.saveCalls.at(-1)?.input.quote).toBe("Two sentence.");
    expect(reader2.scrolled.length).toBe(scrolledBefore);
    expect(controller2.getSnapshot().autoFollow).toBe(false);
    controller2.dispose();
  });

  it("updates the spoken place when Read from here begins, while selection/MCP overlays never modify it", async () => {
    vi.useFakeTimers();
    const reader = createFakeReaderPort([{ html: "<p>Alpha. Beta. Gamma.</p>" }]);
    const tts = createFakeTtsPort();
    const spokenPlace = new FakeSpokenPlacePort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      spokenPlace,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.playFromPassage(cfiForText(0, "Beta."), "Beta.");
    expect(tts.speakCalls[0]?.text).toBe("Beta.");
    await vi.advanceTimersByTimeAsync(1000);
    expect(spokenPlace.saveCalls.at(-1)).toMatchObject({
      bookId: "book-1",
      input: {
        cfi: cfiForText(0, "Beta."),
        quote: "Beta.",
        sectionIndex: 0,
      },
    });
    expect(spokenPlace.clearCalls).toEqual([]);
    const savesBeforeExternal = spokenPlace.saveCalls.length;
    const storedBeforeExternal = structuredClone(spokenPlace.stored);

    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "selection-session",
        ownerBookId: null,
        sentenceIndex: 0,
      }),
    );
    expect(controller.getSnapshot().status).toBe("idle");
    await vi.advanceTimersByTimeAsync(2000);
    expect(spokenPlace.saveCalls).toHaveLength(savesBeforeExternal);
    expect(spokenPlace.clearCalls).toEqual([]);
    expect(spokenPlace.stored).toEqual(storedBeforeExternal);
    controller.dispose();

    const idleTts = createFakeTtsPort();
    const idleSpokenPlace = new FakeSpokenPlacePort(storedBeforeExternal);
    const idleController = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: createFakeReaderPort([{ html: "<p>Alpha. Beta.</p>" }]).port,
      tts: idleTts,
      spokenPlace: idleSpokenPlace,
      chapterPauseMs: 800,
      onChange: () => {},
    });
    await idleController.hydrate();
    idleController.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "mcp-session",
        ownerBookId: null,
        sentenceIndex: 0,
      }),
    );
    await vi.advanceTimersByTimeAsync(2000);
    expect(idleSpokenPlace.saveCalls).toEqual([]);
    expect(idleSpokenPlace.clearCalls).toEqual([]);
    expect(idleSpokenPlace.stored).toEqual(storedBeforeExternal);
    idleController.dispose();
  });

  it("matches a partial Read-from-here selection quote without a range", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>First sentence. Second sentence speaks a passage. Third sentence.</p>" },
    ]);
    const tts = createFakeTtsPort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.playFromPassage("epubcfi(/6/2!/4/missing)", "Second sentence speaks");

    expect(tts.speakCalls[0]?.text).toBe("Second sentence speaks a passage.");
    controller.dispose();
  });

  it("retains the place on pause, manual Stop, and playback error, but clears it at natural book end", async () => {
    vi.useFakeTimers();
    const reader = createFakeReaderPort([{ html: "<p>End one.</p>" }]);
    const tts = createFakeTtsPort();
    const spokenPlace = new FakeSpokenPlacePort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      spokenPlace,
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
    controller.handleOverlayState(
      overlayState({
        phase: "error",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        errorMessage: "Playback failed",
      }),
    );
    expect(controller.getSnapshot().status).toBe("error");
    expect(spokenPlace.clearCalls).toEqual([]);
    expect(controller.getSnapshot().hasSpokenPlace).toBe(true);
    await controller.stop();
    expect(spokenPlace.clearCalls).toEqual([]);
    expect(spokenPlace.stored).not.toBeNull();
    expect(controller.getSnapshot().hasSpokenPlace).toBe(true);
    controller.dispose();

    const reader2 = createFakeReaderPort([{ html: "<p>End one.</p>" }]);
    const tts2 = createFakeTtsPort();
    const spokenPlace2 = new FakeSpokenPlacePort({
      id: "book-1",
      bookId: "book-1",
      cfi: cfiForText(0, "End one."),
      quote: "End one.",
      sectionIndex: 0,
    });
    const controller2 = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader2.port,
      tts: tts2,
      spokenPlace: spokenPlace2,
      chapterPauseMs: 800,
      onChange: () => {},
    });
    await controller2.hydrate();
    await controller2.play();
    controller2.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    controller2.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    await vi.advanceTimersByTimeAsync(10);
    expect(controller2.getSnapshot()).toMatchObject({
      status: "idle",
      hasSpokenPlace: false,
      resumeCfi: null,
      spokenPlaceNotice: null,
    });
    expect(spokenPlace2.clearCalls).toEqual(["book-1"]);
    expect(spokenPlace2.stored).toBeNull();
    controller2.dispose();
  });

  it("does not restore stale hasSpokenPlace when an in-flight save resolves after natural-end clear", async () => {
    vi.useFakeTimers();
    const reader = createFakeReaderPort([{ html: "<p>End one.</p>" }]);
    const tts = createFakeTtsPort();
    const spokenPlace = new FakeSpokenPlacePort();
    spokenPlace.deferNextSave = true;
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      spokenPlace,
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
    await vi.advanceTimersByTimeAsync(1000);
    expect(spokenPlace.saveCalls).toHaveLength(1);
    expect(spokenPlace.hasPendingSave()).toBe(true);
    expect(controller.getSnapshot().hasSpokenPlace).toBe(true);

    controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    expect(controller.getSnapshot()).toMatchObject({
      status: "idle",
      hasSpokenPlace: false,
      resumeCfi: null,
      spokenPlaceNotice: null,
    });
    expect(spokenPlace.clearCalls).toEqual([]);

    spokenPlace.resolvePendingSave();
    await controller.flushSpokenPlace();
    expect(spokenPlace.clearCalls).toEqual(["book-1"]);
    expect(spokenPlace.stored).toBeNull();
    expect(controller.getSnapshot()).toMatchObject({
      status: "idle",
      hasSpokenPlace: false,
      resumeCfi: null,
      spokenPlaceNotice: null,
    });
    controller.dispose();
  });

  it("persists across close/reopen/restart and only resumes when Play is pressed", async () => {
    const sharedPlace = new FakeSpokenPlacePort();
    const reader1 = createFakeReaderPort([{ html: "<p>First line. Second line. Third line.</p>" }]);
    const tts1 = createFakeTtsPort();
    const controller1 = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader1.port,
      tts: tts1,
      spokenPlace: sharedPlace,
      chapterPauseMs: 800,
      onChange: () => {},
    });
    await controller1.hydrate();
    await controller1.play();
    controller1.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    await controller1.pause();
    controller1.dispose();
    expect(sharedPlace.stored).toMatchObject({
      bookId: "book-1",
      cfi: cfiForText(0, "Second line."),
      quote: "Second line.",
      sectionIndex: 0,
    });

    const reader2 = createFakeReaderPort([{ html: "<p>First line. Second line. Third line.</p>" }]);
    const tts2 = createFakeTtsPort();
    const snapshots2: Array<{ hasSpokenPlace?: boolean; resumeCfi: EpubCfi | null }> = [];
    const controller2 = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader2.port,
      tts: tts2,
      spokenPlace: sharedPlace,
      chapterPauseMs: 800,
      onChange: (snapshot) => {
        snapshots2.push({
          hasSpokenPlace: snapshot.hasSpokenPlace,
          resumeCfi: snapshot.resumeCfi,
        });
      },
    });
    await controller2.hydrate();
    expect(tts2.speakCalls).toEqual([]);
    expect(controller2.getSnapshot().status).toBe("idle");
    expect(controller2.getSnapshot().hasSpokenPlace).toBe(true);
    expect(controller2.getSnapshot().resumeCfi).toBe(cfiForText(0, "Second line."));
    expect(snapshots2.at(-1)?.hasSpokenPlace).toBe(true);

    await controller2.play();
    expect(tts2.speakCalls[0]?.text).toBe("Second line.");
    expect(controller2.getSnapshot().autoFollow).toBe(true);
    await vi.waitFor(() =>
      expect(reader2.scrolled.at(-1)).toMatchObject({
        sectionIndex: 0,
        text: "Second line.",
      }),
    );
    controller2.dispose();
  });
});
