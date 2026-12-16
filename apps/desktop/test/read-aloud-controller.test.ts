// @vitest-environment jsdom
import type {
  EpubCfi,
  OverlayViewState,
  TTSControlRequest,
  TTSControlResponse,
  TTSSpeakRequest,
  TTSSpeakResponse,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ReadAloudReaderPort,
  type ReadAloudSnapshot,
  ReadingRoomReadAloudController,
  UNSUPPORTED_LANGUAGE_MESSAGE,
} from "../src/renderer/src/views/reading-room/read-aloud-controller.js";

function makeDoc(html: string, lang = "en"): Document {
  const doc = document.implementation.createHTMLDocument("Section");
  doc.documentElement.lang = lang;
  doc.body.innerHTML = html;
  return doc;
}

function createFakeReaderPort(sections: Array<{ html: string; lang?: string }>, bookLang = "en") {
  const docs = sections.map((s) => makeDoc(s.html, s.lang ?? bookLang));
  let currentIndex = 0;
  const highlighted: Array<{ sectionIndex: number; text: string | null }> = [];
  const scrolled: Array<{ sectionIndex: number; text: string }> = [];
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
        visibleRange: null,
      };
    },
    getSectionCount: () => docs.length,
    getBookLanguage: () => bookLang,
    getCfiForRange: (sectionIndex, range) =>
      `epubcfi(/6/${(sectionIndex + 1) * 2}!/4/${range.startOffset}:${range.endOffset})` as EpubCfi,
    setTransientHighlight: (sectionIndex, range) => {
      highlighted.push({ sectionIndex, text: range ? range.toString().trim() : null });
    },
    clearTransientHighlight: () => {
      highlighted.push({ sectionIndex: -1, text: null });
    },
    scrollToRange: async (sectionIndex, range) => {
      currentIndex = sectionIndex;
      scrolled.push({ sectionIndex, text: range.toString().trim() });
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
      return {
        doc,
        language: doc.documentElement.lang || bookLang,
      };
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
    setCurrentIndex: (i: number) => {
      currentIndex = i;
    },
  };
}

function createFakeTtsPort() {
  const speakCalls: TTSSpeakRequest[] = [];
  const controlCalls: TTSControlRequest[] = [];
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
      return { session_id: sessionId, sentence_count: 1, status: "started" };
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

describe("ReadingRoomReadAloudController", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("feeds /v1/tts/speak with a 2-sentence lookahead (interrupt then append) and highlights 1:1", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>First sentence. Second sentence. Third sentence.</p>", lang: "en-US" },
    ]);
    const tts = createFakeTtsPort();
    const snapshots: ReadAloudSnapshot[] = [];

    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: (snap) => snapshots.push(snap),
    });

    await controller.play();

    // Sentence 0 sent with interrupt + language "en", Sentence 1 sent with append + session_id
    expect(tts.speakCalls).toHaveLength(2);
    expect(tts.speakCalls[0]).toMatchObject({
      text: "First sentence.",
      policy: "interrupt",
      language: "en",
    });
    expect(tts.speakCalls[1]).toMatchObject({
      text: "Second sentence.",
      policy: "append",
      session_id: "sess-1",
      language: "en",
    });

    // Worker reports sentence 0 playing -> highlights "First sentence."
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    expect(reader.highlighted.at(-1)?.text).toBe("First sentence.");
    expect(reader.scrolled.at(-1)?.text).toBe("First sentence.");

    // Worker advances to sentence 1 -> highlights "Second sentence." and appends "Third sentence."
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    await vi.waitFor(() => {
      expect(tts.speakCalls).toHaveLength(3);
    });
    expect(tts.speakCalls[2]).toMatchObject({
      text: "Third sentence.",
      policy: "append",
      session_id: "sess-1",
    });
    expect(reader.highlighted.at(-1)?.text).toBe("Second sentence.");

    controller.dispose();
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

  it("surfaces exact error message and unsupported-language flag on HTTP 422 unsupported_language", async () => {
    const reader = createFakeReaderPort([{ html: "<p>Hallo wereld.</p>", lang: "nl-NL" }], "nl-NL");
    const tts = createFakeTtsPort();
    tts.setNextSpeakError(
      new Error(
        'Worker HTTP 422 on /v1/tts/speak: {"code":"unsupported_language","requested_language":"nl"}',
      ),
    );
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-nl",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.play();

    expect(tts.speakCalls[0]?.language).toBe("nl");
    expect(controller.getSnapshot()).toMatchObject({
      status: "error",
      errorMessage: UNSUPPORTED_LANGUAGE_MESSAGE,
      isUnsupportedLanguage: true,
    });

    controller.dispose();
  });

  it("aligns highlight mapping when backend splits a sentence into multiple backend slots", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>She whispered... softly. He opened the window. The room felt cool.</p>" },
    ]);
    const speakCalls: TTSSpeakRequest[] = [];
    let totalBackendSentences = 0;
    const tts = {
      speak: async (req: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
        speakCalls.push(req);
        const added = req.text.includes("...") ? 2 : 1;
        totalBackendSentences = req.policy === "append" ? totalBackendSentences + added : added;
        return {
          session_id: "sess-abbr",
          sentence_count: totalBackendSentences,
          status: "started",
        };
      },
      controlSpeech: async (req: TTSControlRequest): Promise<TTSControlResponse> => ({
        session_id: req.session_id ?? "sess-abbr",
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
    expect(speakCalls).toHaveLength(2);
    expect(speakCalls[0]?.text).toBe("She whispered... softly.");
    expect(speakCalls[1]?.text).toBe("He opened the window.");

    // Backend index 0 and 1 both map to "She whispered... softly."
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-abbr",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    expect(reader.highlighted.at(-1)?.text).toBe("She whispered... softly.");

    // Backend index 2 maps cleanly to "He opened the window." (zero drift) and prefetches 3rd sentence
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-abbr",
        ownerBookId: "book-1",
        sentenceIndex: 2,
      }),
    );
    expect(reader.highlighted.at(-1)?.text).toBe("He opened the window.");
    await vi.waitFor(() => expect(speakCalls).toHaveLength(3));
    expect(speakCalls[2]?.text).toBe("The room felt cool.");

    controller.dispose();
  });

  it("activates early worker sentenceIndex after delayed lookahead append resolves", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>Sentence one. Sentence two. Sentence three.</p>" },
    ]);
    const speakCalls: TTSSpeakRequest[] = [];
    let resolveAppend: ((res: TTSSpeakResponse) => void) | undefined;
    const tts = {
      speak: async (req: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
        speakCalls.push(req);
        if (req.policy === "append" && speakCalls.length === 2) {
          return new Promise((resolve) => {
            resolveAppend = resolve;
          });
        }
        return {
          session_id: "sess-race",
          sentence_count: speakCalls.length,
          status: "started",
        };
      },
      controlSpeech: async (req: TTSControlRequest): Promise<TTSControlResponse> => ({
        session_id: req.session_id ?? "sess-race",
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

    const playPromise = controller.play();
    await vi.waitFor(() => expect(resolveAppend).toBeDefined());

    // Stream advances to sentence 1 BEFORE the append HTTP response resolves
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-race",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );

    resolveAppend?.({ session_id: "sess-race", sentence_count: 2, status: "started" });
    await playPromise;

    expect(reader.highlighted.at(-1)?.text).toBe("Sentence two.");
    expect(speakCalls).toHaveLength(3);
    expect(speakCalls[2]?.text).toBe("Sentence three.");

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
});
