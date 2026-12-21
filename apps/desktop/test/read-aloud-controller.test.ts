// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render } from "@testing-library/react";
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_READER_FORMATTING,
  type EpubCfi,
  type OverlayViewState,
  type ReadAloudCommand,
  type TTSControlRequest,
  type TTSControlResponse,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
} from "@tranquility/shared";
import { createElement, createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/renderer/src/vendor/foliate-js/view.js", () => ({}));
import { createMockAdapters } from "../src/main/adapters/mocks.js";
import { ReadAloudCommandDispatcher } from "../src/main/core/read-aloud-command-dispatcher.js";
import type { SettingsStore } from "../src/main/core/settings-store.js";
import { TTSQueueCoordinator } from "../src/main/core/tts-coordinator.js";
import type { InferenceWorkerClientPort } from "../src/main/core/worker-client.js";
import {
  FoliateReaderCanvas,
  type FoliateReaderHandle,
} from "../src/renderer/src/views/reading-room/FoliateReaderCanvas.js";
import {
  type ReadAloudReaderPort,
  type ReadAloudSnapshot,
  ReadingRoomReadAloudController,
  UNSUPPORTED_LANGUAGE_MESSAGE,
} from "../src/renderer/src/views/reading-room/read-aloud-controller.js";

async function flushPromises(): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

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
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps a four-sentence lookahead window fed ahead of playback to absorb slow Speech Engines", async () => {
    const reader = createFakeReaderPort([
      {
        html: "<p>One sentence. Two sentence. Three sentence. Four sentence. Five sentence.</p>",
      },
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
    expect(tts.speakCalls.map((call) => call.text)).toEqual([
      "One sentence.",
      "Two sentence.",
      "Three sentence.",
      "Four sentence.",
    ]);
    expect(tts.speakCalls.map((call) => call.policy)).toEqual([
      "interrupt",
      "append",
      "append",
      "append",
    ]);

    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    await vi.waitFor(() => expect(tts.speakCalls).toHaveLength(5));
    expect(tts.speakCalls[4]).toMatchObject({
      text: "Five sentence.",
      policy: "append",
      session_id: "sess-1",
    });

    controller.dispose();
  });

  it("feeds /v1/tts/speak with a 4-sentence lookahead (interrupt then append) and highlights 1:1", async () => {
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

    // Sentence 0 sent with interrupt + language "en"; Sentences 1 and 2 append into the 4-slot window
    expect(tts.speakCalls).toHaveLength(3);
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
    expect(tts.speakCalls[2]).toMatchObject({
      text: "Third sentence.",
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

    // Worker advances to sentence 1 -> highlights "Second sentence." without extra lookahead appends
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    expect(tts.speakCalls).toHaveLength(3);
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
    expect(speakCalls).toHaveLength(3);
    expect(speakCalls[0]?.text).toBe("She whispered... softly.");
    expect(speakCalls[1]?.text).toBe("He opened the window.");
    expect(speakCalls[2]?.text).toBe("The room felt cool.");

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

    // Backend index 2 maps cleanly to "He opened the window." (zero drift)
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-abbr",
        ownerBookId: "book-1",
        sentenceIndex: 2,
      }),
    );
    expect(reader.highlighted.at(-1)?.text).toBe("He opened the window.");
    expect(speakCalls).toHaveLength(3);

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
    vi.restoreAllMocks();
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

  it("cancels orphan worker session if stop() is called while speak() is still loading", async () => {
    const reader = createFakeReaderPort([{ html: "<p>Opening sentence. Second sentence.</p>" }]);
    const controlCalls: TTSControlRequest[] = [];
    let resolveSpeak!: (res: TTSSpeakResponse) => void;
    const tts = {
      speak: async (_req: TTSSpeakRequest): Promise<TTSSpeakResponse> =>
        new Promise((resolve) => {
          resolveSpeak = resolve;
        }),
      controlSpeech: async (req: TTSControlRequest): Promise<TTSControlResponse> => {
        controlCalls.push(req);
        return {
          session_id: req.session_id ?? "sess-orphan",
          status: "cancelled",
          sentence_index: 0,
        };
      },
    };

    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    const playPromise = controller.play();
    await vi.waitFor(() => expect(resolveSpeak).toBeDefined());
    expect(controller.getSnapshot().status).toBe("loading");

    await controller.stop();
    expect(controller.getSnapshot().status).toBe("idle");
    expect(controlCalls).toEqual([]);

    resolveSpeak({ session_id: "sess-orphan", sentence_count: 1, status: "started" });
    await playPromise;

    expect(controlCalls).toEqual([{ action: "cancel", session_id: "sess-orphan" }]);
    expect(controller.getSnapshot().status).toBe("idle");

    controller.dispose();
  });

  it("contains auto-follow scroll failures without unhandled rejections and keeps programmatic scroll depth balanced", async () => {
    const reader = createFakeReaderPort([{ html: "<p>First sentence. Second sentence.</p>" }]);
    let scrollAttempts = 0;
    reader.port.scrollToRange = async () => {
      scrollAttempts += 1;
      throw new Error("goTo failed");
    };
    const tts = createFakeTtsPort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.play();
    await vi.waitFor(() => expect(scrollAttempts).toBeGreaterThan(0));
    controller.notifyManualNavigation();
    expect(controller.getSnapshot().autoFollow).toBe(false);
    await expect(controller.returnToAudio()).resolves.toBeUndefined();

    controller.dispose();
  });

  it("serializes auto-follow scroll requests and drops superseded queued scrolls", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>One sentence. Two sentence. Three sentence. Four sentence.</p>" },
    ]);
    const scrollStarts: string[] = [];
    const resolvers: Array<() => void> = [];
    reader.port.scrollToRange = (_sectionIndex, range) => {
      scrollStarts.push(range.toString().trim());
      return new Promise<void>((resolve) => {
        resolvers.push(resolve);
      });
    };
    const tts = createFakeTtsPort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.play();
    expect(scrollStarts).toEqual(["One sentence."]);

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
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    expect(tts.speakCalls).toHaveLength(4);
    expect(scrollStarts).toEqual(["One sentence."]);

    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 2,
      }),
    );
    resolvers.shift()?.();
    await vi.waitFor(() => expect(scrollStarts).toEqual(["One sentence.", "Three sentence."]));

    resolvers.shift()?.();
    await vi.waitFor(() => expect(resolvers).toHaveLength(0));
    controller.notifyManualNavigation();
    expect(controller.getSnapshot().autoFollow).toBe(false);

    controller.dispose();
  });

  it("does not run a queued auto-follow scroll after stop()", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>One sentence. Two sentence. Three sentence.</p>" },
    ]);
    const scrollStarts: string[] = [];
    const resolvers: Array<() => void> = [];
    reader.port.scrollToRange = (_sectionIndex, range) => {
      scrollStarts.push(range.toString().trim());
      return new Promise<void>((resolve) => {
        resolvers.push(resolve);
      });
    };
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
        sentenceIndex: 1,
      }),
    );
    expect(scrollStarts).toEqual(["One sentence."]);

    await controller.stop();
    resolvers.shift()?.();
    await flushPromises();
    expect(scrollStarts).toEqual(["One sentence."]);
    expect(controller.getSnapshot().status).toBe("idle");

    controller.dispose();
  });

  it("ignores late global idle overlays before the current session reports playback", async () => {
    const reader = createFakeReaderPort([{ html: "<p>First sentence. Second sentence.</p>" }]);
    const tts = createFakeTtsPort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.play();
    const speakCountAfterPlay = tts.speakCalls.length;
    controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    expect(controller.getSnapshot().status).toBe("playing");
    expect(tts.speakCalls).toHaveLength(speakCountAfterPlay);

    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-1",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    await vi.waitFor(() => expect(controller.getSnapshot().status).toBe("idle"));

    controller.dispose();
  });

  it("buffers early speaking overlay progress while loading and applies it when the session resolves", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>She whispered... softly. He opened the window.</p>" },
    ]);
    let resolveSpeak!: (res: TTSSpeakResponse) => void;
    const speakCalls: TTSSpeakRequest[] = [];
    const tts = {
      speak: async (req: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
        speakCalls.push(req);
        if (speakCalls.length === 1) {
          return new Promise((resolve) => {
            resolveSpeak = resolve;
          });
        }
        return {
          session_id: req.session_id ?? "sess-early",
          sentence_count: req.policy === "append" ? 3 : 2,
          status: "started",
        };
      },
      controlSpeech: async (req: TTSControlRequest): Promise<TTSControlResponse> => ({
        session_id: req.session_id ?? "sess-early",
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
    await vi.waitFor(() => expect(resolveSpeak).toBeDefined());
    expect(controller.getSnapshot().status).toBe("loading");

    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-early",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    resolveSpeak({ session_id: "sess-early", sentence_count: 2, status: "started" });
    await playPromise;
    expect(controller.getSnapshot().status).toBe("playing");

    controller.handleOverlayState(overlayState({ phase: "idle", sessionId: null }));
    await vi.waitFor(() => expect(controller.getSnapshot().status).toBe("idle"));

    controller.dispose();
  });

  it("cancels a buffered owned loading session immediately on local Stop without duplicate ghost cancel", async () => {
    const reader = createFakeReaderPort([{ html: "<p>Loading sentence. Second sentence.</p>" }]);
    const controlCalls: TTSControlRequest[] = [];
    let resolveSpeak!: (res: TTSSpeakResponse) => void;
    const tts = {
      speak: async (_req: TTSSpeakRequest): Promise<TTSSpeakResponse> =>
        new Promise((resolve) => {
          resolveSpeak = resolve;
        }),
      controlSpeech: async (req: TTSControlRequest): Promise<TTSControlResponse> => {
        controlCalls.push(req);
        return {
          session_id: req.session_id ?? "sess-loading",
          status: "cancelled",
          sentence_index: 0,
        };
      },
    };
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    const playPromise = controller.play();
    await vi.waitFor(() => expect(controller.getSnapshot().status).toBe("loading"));
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-loading",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );

    await controller.stop();
    expect(controller.getSnapshot().status).toBe("idle");
    expect(controlCalls).toEqual([{ action: "cancel", session_id: "sess-loading" }]);

    resolveSpeak({ session_id: "sess-loading", sentence_count: 1, status: "started" });
    await playPromise;
    expect(controller.getSnapshot().status).toBe("idle");
    expect(controlCalls).toEqual([{ action: "cancel", session_id: "sess-loading" }]);
    controller.dispose();
  });

  it("yields when another owner starts speaking while initial speak() is still loading", async () => {
    const reader = createFakeReaderPort([{ html: "<p>First sentence. Second sentence.</p>" }]);
    const controlCalls: TTSControlRequest[] = [];
    let resolveSpeak!: (res: TTSSpeakResponse) => void;
    const tts = {
      speak: async (_req: TTSSpeakRequest): Promise<TTSSpeakResponse> =>
        new Promise((resolve) => {
          resolveSpeak = resolve;
        }),
      controlSpeech: async (req: TTSControlRequest): Promise<TTSControlResponse> => {
        controlCalls.push(req);
        return {
          session_id: req.session_id ?? "sess-local",
          status: "cancelled",
          sentence_index: 0,
        };
      },
    };
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    const playPromise = controller.play();
    await vi.waitFor(() => expect(resolveSpeak).toBeDefined());
    expect(controller.getSnapshot().status).toBe("loading");

    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-external",
        ownerBookId: "book-2",
        sentenceIndex: 0,
      }),
    );
    expect(controller.getSnapshot().status).toBe("idle");

    resolveSpeak({ session_id: "sess-local", sentence_count: 1, status: "started" });
    await playPromise;
    expect(controller.getSnapshot().status).toBe("idle");
    expect(controlCalls).toContainEqual({ action: "cancel", session_id: "sess-local" });

    controller.dispose();
  });

  it("yields to an external session whose speaking overlay arrived while loading even before session ids match", async () => {
    const reader = createFakeReaderPort([{ html: "<p>First sentence. Second sentence.</p>" }]);
    const controlCalls: TTSControlRequest[] = [];
    let resolveSpeak!: (res: TTSSpeakResponse) => void;
    const tts = {
      speak: async (_req: TTSSpeakRequest): Promise<TTSSpeakResponse> =>
        new Promise((resolve) => {
          resolveSpeak = resolve;
        }),
      controlSpeech: async (req: TTSControlRequest): Promise<TTSControlResponse> => {
        controlCalls.push(req);
        return {
          session_id: req.session_id ?? "sess-local",
          status: "cancelled",
          sentence_index: 0,
        };
      },
    };
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    const playPromise = controller.play();
    await vi.waitFor(() => expect(resolveSpeak).toBeDefined());
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-external",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    expect(controller.getSnapshot().status).toBe("loading");

    resolveSpeak({ session_id: "sess-local", sentence_count: 1, status: "started" });
    await playPromise;
    expect(controller.getSnapshot().status).toBe("idle");
    expect(controlCalls).toContainEqual({ action: "cancel", session_id: "sess-local" });

    controller.dispose();
  });

  it("resets to idle when an interrupt speak response is superseded (cancelled sentinel)", async () => {
    const reader = createFakeReaderPort([{ html: "<p>First sentence. Second sentence.</p>" }]);
    const speakCalls: TTSSpeakRequest[] = [];
    const controlCalls: TTSControlRequest[] = [];
    const tts = {
      speak: async (req: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
        speakCalls.push(req);
        return { session_id: "cancelled", sentence_count: 0, status: "queued" };
      },
      controlSpeech: async (req: TTSControlRequest): Promise<TTSControlResponse> => {
        controlCalls.push(req);
        return {
          session_id: req.session_id ?? "cancelled",
          status: "cancelled",
          sentence_index: 0,
        };
      },
    };
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.play();
    expect(controller.getSnapshot().status).toBe("idle");
    expect(speakCalls).toHaveLength(1);
    expect(controlCalls).toEqual([]);

    controller.dispose();
  });

  it("restarts lookahead feeding for a new session even while a previous append is still pending", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>One sentence. Two sentence. Three sentence.</p>" },
    ]);
    const speakCalls: TTSSpeakRequest[] = [];
    let resolveHeldAppend: ((res: TTSSpeakResponse) => void) | undefined;
    let sessionCounter = 0;
    const tts = {
      speak: async (req: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
        speakCalls.push(req);
        if (req.policy === "append" && req.text === "Two sentence.") {
          return new Promise((resolve) => {
            resolveHeldAppend = resolve;
          });
        }
        const sessionId =
          req.policy === "append" && req.session_id ? req.session_id : `sess-${++sessionCounter}`;
        return {
          session_id: sessionId,
          sentence_count: req.policy === "append" ? 2 : 1,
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

    const playPromise = controller.play();
    await vi.waitFor(() => expect(speakCalls).toHaveLength(2));
    await controller.nextSentence();
    expect(speakCalls.at(-1)).toMatchObject({
      text: "Three sentence.",
      policy: "append",
      session_id: "sess-2",
    });

    resolveHeldAppend?.({ session_id: "sess-1", sentence_count: 2, status: "started" });
    await playPromise;
    expect(controller.getSnapshot().status).toBe("playing");

    controller.dispose();
  });

  it("skips zero-slot appended sentences and keeps worker slot mapping aligned", async () => {
    const reader = createFakeReaderPort([{ html: "<p>First sentence. Skip. Third sentence.</p>" }]);
    const speakCalls: TTSSpeakRequest[] = [];
    let spokenSlots = 0;
    const tts = {
      speak: async (req: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
        speakCalls.push(req);
        if (req.policy !== "append" || req.text !== "Skip.") {
          spokenSlots += 1;
        }
        return {
          session_id: req.session_id ?? "sess-zero",
          sentence_count: spokenSlots,
          status: "started",
        };
      },
      controlSpeech: async (req: TTSControlRequest): Promise<TTSControlResponse> => ({
        session_id: req.session_id ?? "sess-zero",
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
    expect(speakCalls.map((call) => call.text)).toEqual([
      "First sentence.",
      "Skip.",
      "Third sentence.",
    ]);
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-zero",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    expect(reader.highlighted.at(-1)?.text).toBe("Third sentence.");

    controller.dispose();
  });

  it("advances to the next non-empty spine section when the targeted trailing sentence produces zero slots", async () => {
    vi.useFakeTimers();
    const reader = createFakeReaderPort([
      { html: "<p>Real sentence. Skip.</p>" },
      { html: "<p>Next section sentence.</p>" },
    ]);
    const speakCalls: TTSSpeakRequest[] = [];
    let sessionCounter = 0;
    const tts = {
      speak: async (req: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
        speakCalls.push(req);
        if (req.text === "Skip.") {
          return {
            session_id: `zero-${++sessionCounter}`,
            sentence_count: 0,
            status: "started",
          };
        }
        return { session_id: `sess-${++sessionCounter}`, sentence_count: 1, status: "started" };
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

    await controller.playFromPassage("epubcfi(/6/2!/4/0:0)" as EpubCfi, "Skip.");
    expect(speakCalls).toHaveLength(1);
    expect(controller.getSnapshot().status).toBe("playing");

    await vi.advanceTimersByTimeAsync(799);
    expect(speakCalls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(speakCalls).toHaveLength(2);
    expect(speakCalls[1]).toMatchObject({
      text: "Next section sentence.",
      policy: "interrupt",
    });
    expect(controller.getSnapshot().status).toBe("playing");

    controller.dispose();
  });

  it("resets to idle when a trailing zero-slot sentence is in the final spine section", async () => {
    const reader = createFakeReaderPort([{ html: "<p>Real sentence. Skip.</p>" }]);
    const speakCalls: TTSSpeakRequest[] = [];
    const tts = {
      speak: async (req: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
        speakCalls.push(req);
        return {
          session_id: "zero-final",
          sentence_count: req.text === "Skip." ? 0 : 1,
          status: "started",
        };
      },
      controlSpeech: async (req: TTSControlRequest): Promise<TTSControlResponse> => ({
        session_id: req.session_id ?? "zero-final",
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

    await controller.playFromPassage("epubcfi(/6/2!/4/0:0)" as EpubCfi, "Skip.");
    expect(speakCalls).toHaveLength(1);
    expect(controller.getSnapshot().status).toBe("idle");
    expect(reader.highlighted.at(-1)?.text).toBeNull();

    controller.dispose();
  });

  it("recovers from an in-flight lookahead append hitting a terminal session (unknown_session 404)", async () => {
    const reader = createFakeReaderPort([{ html: "<p>First sentence. Second sentence.</p>" }]);
    const speakCalls: TTSSpeakRequest[] = [];
    let sessionCounter = 0;
    const tts = {
      speak: async (req: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
        speakCalls.push(req);
        if (req.policy === "append") {
          throw new Error(
            'Worker HTTP 404 on /v1/tts/speak: {"code":"unknown_session","message":"Unknown session"}',
          );
        }
        return { session_id: `sess-${++sessionCounter}`, sentence_count: 1, status: "started" };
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
    await vi.waitFor(() => expect(speakCalls).toHaveLength(3));
    expect(speakCalls[2]).toMatchObject({ text: "Second sentence.", policy: "interrupt" });
    expect(controller.getSnapshot().status).toBe("playing");
    expect(reader.highlighted.at(-1)?.text).toBe("Second sentence.");

    controller.dispose();
  });

  it("recovers from unknown_session without skipping an already-queued following sentence", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>First sentence. Second sentence. Third sentence.</p>" },
    ]);
    const speakCalls: TTSSpeakRequest[] = [];
    const sessionCounts = new Map<string, number>();
    let sessionCounter = 0;
    let threwUnknownSession = false;
    const tts = {
      speak: async (req: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
        speakCalls.push(req);
        if (req.policy === "append" && req.text === "Third sentence." && !threwUnknownSession) {
          threwUnknownSession = true;
          throw new Error(
            'Worker HTTP 404 on /v1/tts/speak: {"code":"unknown_session","message":"Unknown session"}',
          );
        }
        if (req.policy === "append") {
          const sessionId = req.session_id ?? "sess-1";
          const nextCount = (sessionCounts.get(sessionId) ?? 1) + 1;
          sessionCounts.set(sessionId, nextCount);
          return { session_id: sessionId, sentence_count: nextCount, status: "started" };
        }
        const sessionId = `sess-${++sessionCounter}`;
        sessionCounts.set(sessionId, 1);
        return { session_id: sessionId, sentence_count: 1, status: "started" };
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
    await vi.waitFor(() => expect(speakCalls).toHaveLength(5));
    expect(speakCalls.map((call) => `${call.policy}:${call.text}`)).toEqual([
      "interrupt:First sentence.",
      "append:Second sentence.",
      "append:Third sentence.",
      "interrupt:Second sentence.",
      "append:Third sentence.",
    ]);
    expect(controller.getSnapshot().status).toBe("playing");
    expect(reader.highlighted.at(-1)?.text).toBe("Second sentence.");

    controller.dispose();
  });

  it("jumps to adjacent Paragraph starts while playing with lookahead, highlight, auto-follow, and sentence-slot mapping updates", async () => {
    const reader = createFakeReaderPort([
      {
        html: "<p>Alpha one. Alpha two. Alpha three.</p><p>Bravo one. Bravo two.</p><h2>Charlie heading</h2>",
      },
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
        sentenceIndex: 1,
      }),
    );
    expect(reader.highlighted.at(-1)?.text).toBe("Alpha two.");
    tts.speakCalls.length = 0;

    // Mid-paragraph Next skips remaining current-Paragraph sentences and speaks the target Paragraph start.
    await controller.nextParagraph();
    expect(tts.speakCalls[0]).toMatchObject({ text: "Bravo one.", policy: "interrupt" });
    expect(tts.speakCalls.slice(1).map((call) => call.text)).toEqual([
      "Bravo two.",
      "Charlie heading",
    ]);
    expect(reader.highlighted.at(-1)?.text).toBe("Bravo one.");
    expect(reader.scrolled.at(-1)?.text).toBe("Bravo one.");
    expect(controller.getSnapshot()).toMatchObject({ status: "playing", autoFollow: true });

    // Worker slots stay mapped to the new Paragraph's sentences after the jump.
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-2",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    expect(reader.highlighted.at(-1)?.text).toBe("Bravo two.");

    // Mid-paragraph Previous jumps to the preceding Paragraph start, not the current Paragraph start.
    tts.speakCalls.length = 0;
    await controller.prevParagraph();
    expect(tts.speakCalls[0]).toMatchObject({ text: "Alpha one.", policy: "interrupt" });
    expect(reader.highlighted.at(-1)?.text).toBe("Alpha one.");
    expect(reader.scrolled.at(-1)?.text).toBe("Alpha one.");

    controller.dispose();
  });

  it("crosses non-empty spine sections, restarts at book start, and stops Read-Aloud at book end for Paragraph navigation", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>Section zero one. Section zero two.</p><p>Section zero three.</p>" },
      { html: '<figure><img src="art.png" /></figure>' },
      { html: "<p>Section two one.</p><p>Section two two. Section two three.</p>" },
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
        sentenceIndex: 1,
      }),
    );

    // Book start Previous restarts the first sentence of the first Paragraph.
    await controller.prevParagraph();
    expect(tts.speakCalls[0]).toMatchObject({ text: "Section zero one.", policy: "interrupt" });
    expect(reader.highlighted.at(-1)?.text).toBe("Section zero one.");

    // Next Paragraph moves to the second Paragraph in the current section.
    await controller.nextParagraph();
    expect(tts.speakCalls.filter((call) => call.policy === "interrupt").at(-1)).toMatchObject({
      text: "Section zero three.",
      policy: "interrupt",
    });
    expect(reader.highlighted.at(-1)?.text).toBe("Section zero three.");

    // Next Paragraph from the last Paragraph crosses the empty section to the next non-empty section.
    await controller.nextParagraph();
    expect(tts.speakCalls.filter((call) => call.policy === "interrupt").at(-1)).toMatchObject({
      text: "Section two one.",
      policy: "interrupt",
    });
    expect(reader.highlighted.at(-1)?.text).toBe("Section two one.");
    expect(reader.port.getCurrentSection()?.index).toBe(2);

    // Previous Paragraph from a section's first Paragraph lands on the last Paragraph start of the previous section.
    await controller.prevParagraph();
    expect(tts.speakCalls.filter((call) => call.policy === "interrupt").at(-1)).toMatchObject({
      text: "Section zero three.",
      policy: "interrupt",
    });
    expect(reader.highlighted.at(-1)?.text).toBe("Section zero three.");

    // Return to section two and advance to its last Paragraph.
    await controller.nextParagraph();
    await controller.nextParagraph();
    expect(tts.speakCalls.filter((call) => call.policy === "interrupt").at(-1)).toMatchObject({
      text: "Section two two.",
      policy: "interrupt",
    });
    expect(reader.highlighted.at(-1)?.text).toBe("Section two two.");

    // Move mid-Paragraph in the final Paragraph, then Next Paragraph reaches book end and stops Read-Aloud.
    const finalSessionCount = tts.speakCalls.filter((call) => call.policy === "interrupt").length;
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: `sess-${finalSessionCount}`,
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    expect(reader.highlighted.at(-1)?.text).toBe("Section two three.");
    await controller.nextParagraph();
    expect(controller.getSnapshot().status).toBe("idle");
    expect(reader.highlighted.at(-1)?.text).toBeNull();

    controller.dispose();
  });

  it("moves position and highlight while staying paused on Paragraph jumps and resumes from the target on Play", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>Alpha one. Alpha two.</p><p>Alpha three.</p>" },
      { html: "<p>Beta one. Beta two.</p>" },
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
        sentenceIndex: 1,
      }),
    );
    await controller.pause();
    expect(controller.getSnapshot().status).toBe("paused");
    tts.speakCalls.length = 0;

    await controller.nextParagraph();
    expect(controller.getSnapshot()).toMatchObject({ status: "paused", autoFollow: true });
    expect(tts.speakCalls).toEqual([]);
    expect(reader.highlighted.at(-1)?.text).toBe("Alpha three.");
    expect(reader.scrolled.at(-1)?.text).toBe("Alpha three.");
    expect(controller.getSnapshot().activeCfi).toBeTruthy();
    expect(reader.persistedCfis.at(-1)).toBe(controller.getSnapshot().activeCfi);
    expect(tts.controlCalls.filter((call) => call.action === "cancel")).toEqual([]);

    // Play cancels the superseded paused session and starts from the jumped-to position.
    await controller.play();
    expect(tts.controlCalls).toContainEqual({ action: "cancel", session_id: "sess-1" });
    expect(tts.speakCalls[0]).toMatchObject({ text: "Alpha three.", policy: "interrupt" });
    expect(controller.getSnapshot().status).toBe("playing");

    // Paused cross-section Next stays paused and lands on the next non-empty section's first Paragraph.
    await controller.pause();
    tts.speakCalls.length = 0;
    await controller.nextParagraph();
    expect(controller.getSnapshot().status).toBe("paused");
    expect(tts.speakCalls).toEqual([]);
    expect(reader.highlighted.at(-1)?.text).toBe("Beta one.");
    expect(reader.scrolled.at(-1)?.text).toBe("Beta one.");

    await controller.play();
    expect(tts.speakCalls[0]).toMatchObject({ text: "Beta one.", policy: "interrupt" });

    // Paused Previous from a section's first Paragraph crosses back to the previous section's last Paragraph.
    await controller.pause();
    tts.speakCalls.length = 0;
    await controller.prevParagraph();
    expect(controller.getSnapshot().status).toBe("paused");
    expect(tts.speakCalls).toEqual([]);
    expect(reader.highlighted.at(-1)?.text).toBe("Alpha three.");

    await controller.play();
    expect(tts.speakCalls[0]).toMatchObject({ text: "Alpha three.", policy: "interrupt" });

    controller.dispose();
  });

  it("no-ops Paragraph navigation when idle/stopped or in error without an active position", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>First para one. First para two.</p><p>Second para.</p>" },
    ]);
    const tts = createFakeTtsPort();
    const controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts,
      chapterPauseMs: 800,
      onChange: () => {},
    });

    await controller.nextParagraph();
    await controller.prevParagraph();
    expect(tts.speakCalls).toEqual([]);
    expect(reader.highlighted).toEqual([]);
    expect(controller.getSnapshot().status).toBe("idle");

    await controller.play();
    await controller.stop();
    const speakCountAfterStop = tts.speakCalls.length;
    const highlightCountAfterStop = reader.highlighted.length;
    await controller.nextParagraph();
    await controller.prevParagraph();
    expect(tts.speakCalls).toHaveLength(speakCountAfterStop);
    expect(reader.highlighted).toHaveLength(highlightCountAfterStop);
    expect(controller.getSnapshot().status).toBe("idle");

    tts.setNextSpeakError(new Error("Speech Engine unavailable"));
    await controller.play();
    expect(controller.getSnapshot().status).toBe("error");
    const speakCountAfterError = tts.speakCalls.length;
    const highlightCountAfterError = reader.highlighted.length;
    await controller.nextParagraph();
    await controller.prevParagraph();
    expect(tts.speakCalls).toHaveLength(speakCountAfterError);
    expect(reader.highlighted).toHaveLength(highlightCountAfterError);
    expect(controller.getSnapshot().status).toBe("error");

    controller.dispose();
  });

  it("restarts from resumePosition instead of getting stuck in playing when resume returns terminal/idle or throws", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>Sentence one. Sentence two. Sentence three.</p>" },
    ]);
    const speakCalls: TTSSpeakRequest[] = [];
    let sessionCounter = 0;
    let resumeBehavior: { status: TTSControlResponse["status"] } | "throw" = {
      status: "completed",
    };

    const tts = {
      speak: async (req: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
        speakCalls.push(req);
        return {
          session_id:
            req.policy === "append" && req.session_id ? req.session_id : `sess-${++sessionCounter}`,
          sentence_count: req.policy === "append" ? speakCalls.length : 1,
          status: "started",
        };
      },
      controlSpeech: async (req: TTSControlRequest): Promise<TTSControlResponse> => {
        if (req.action === "resume") {
          if (resumeBehavior === "throw") {
            throw new Error("Worker connection lost");
          }
          return {
            session_id: req.session_id ?? "sess-1",
            status: resumeBehavior.status,
            sentence_index: 0,
          };
        }
        return {
          session_id: req.session_id ?? "sess-1",
          status: req.action === "pause" ? "paused" : "cancelled",
          sentence_index: 0,
        };
      },
    };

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
        sentenceIndex: 1,
      }),
    );
    await controller.pause();
    expect(controller.getSnapshot().status).toBe("paused");

    // 1. Worker returned terminal status ("completed") -> must restart from "Sentence two."
    speakCalls.length = 0;
    resumeBehavior = { status: "completed" };
    await controller.play();
    expect(speakCalls[0]).toMatchObject({ text: "Sentence two.", policy: "interrupt" });
    expect(controller.getSnapshot().status).toBe("playing");

    // 2. Pause again, then resume throws while reader section is gone -> must revert to "idle", not stuck in "playing"
    await controller.pause();
    expect(controller.getSnapshot().status).toBe("paused");
    resumeBehavior = "throw";
    reader.setCurrentIndex(99);
    reader.port.goToSection = async () => null;
    await controller.play();
    expect(controller.getSnapshot().status).toBe("idle");

    controller.dispose();
  });

  it("handles typed Read-Aloud commands for the owned session, preserves lookahead/highlight, and ignores stale expected session ids", async () => {
    const reader = createFakeReaderPort([
      {
        html: "<p>Alpha one. Alpha two. Alpha three.</p><p>Bravo one. Bravo two.</p>",
      },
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
        sentenceIndex: 1,
      }),
    );
    expect(reader.highlighted.at(-1)?.text).toBe("Alpha two.");

    // Every command with a stale/mismatched expectedSessionId is ignored.
    tts.speakCalls.length = 0;
    tts.controlCalls.length = 0;
    for (const command of [
      "toggle_play_pause",
      "stop",
      "previous_sentence",
      "next_sentence",
      "previous_paragraph",
      "next_paragraph",
    ] as const) {
      await controller.handleReadAloudCommand({
        command,
        expectedSessionId: "sess-stale",
      });
    }
    expect(tts.speakCalls).toEqual([]);
    expect(tts.controlCalls).toEqual([]);
    expect(controller.getSnapshot().status).toBe("playing");
    expect(reader.highlighted.at(-1)?.text).toBe("Alpha two.");

    // Play/Pause toggles pause while playing, then resume while paused.
    await controller.handleReadAloudCommand({
      command: "toggle_play_pause",
      expectedSessionId: "sess-1",
    });
    expect(controller.getSnapshot().status).toBe("paused");
    expect(tts.controlCalls).toContainEqual({ action: "pause", session_id: "sess-1" });

    await controller.handleReadAloudCommand({
      command: "toggle_play_pause",
      expectedSessionId: "sess-1",
    });
    expect(controller.getSnapshot().status).toBe("playing");
    expect(tts.controlCalls).toContainEqual({ action: "resume", session_id: "sess-1" });

    // Next Paragraph via command routes through the controller with lookahead, highlight, and auto-follow.
    tts.speakCalls.length = 0;
    await controller.handleReadAloudCommand({
      command: "next_paragraph",
      expectedSessionId: "sess-1",
    });
    expect(tts.speakCalls[0]).toMatchObject({ text: "Bravo one.", policy: "interrupt" });
    expect(tts.speakCalls.slice(1).map((call) => call.text)).toEqual(["Bravo two."]);
    expect(tts.speakCalls.slice(1).every((call) => call.policy === "append")).toBe(true);
    expect(reader.highlighted.at(-1)?.text).toBe("Bravo one.");
    expect(reader.scrolled.at(-1)?.text).toBe("Bravo one.");
    expect(controller.getSnapshot()).toMatchObject({ status: "playing", autoFollow: true });

    // After the jump the old session id is stale and must be ignored.
    tts.speakCalls.length = 0;
    tts.controlCalls.length = 0;
    await controller.handleReadAloudCommand({
      command: "stop",
      expectedSessionId: "sess-1",
    });
    expect(tts.speakCalls).toEqual([]);
    expect(tts.controlCalls).toEqual([]);
    expect(controller.getSnapshot().status).toBe("playing");

    // Stop with the current active session cancels and returns to idle.
    await controller.handleReadAloudCommand({
      command: "stop",
      expectedSessionId: "sess-2",
    });
    expect(controller.getSnapshot().status).toBe("idle");
    expect(tts.controlCalls).toEqual([{ action: "cancel", session_id: "sess-2" }]);
    expect(reader.highlighted.at(-1)?.text).toBeNull();

    controller.dispose();
  });

  it("handles Prev/Next Sentence commands at boundaries and keeps paused Paragraph jumps consistent while unfocused", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>Alpha one. Alpha two.</p><p>Alpha three.</p>" },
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

    // Previous Sentence at the first sentence restarts sentence 0.
    tts.speakCalls.length = 0;
    await controller.handleReadAloudCommand({
      command: "previous_sentence",
      expectedSessionId: "sess-1",
    });
    expect(tts.speakCalls[0]).toMatchObject({ text: "Alpha one.", policy: "interrupt" });
    expect(reader.highlighted.at(-1)?.text).toBe("Alpha one.");

    // Next Sentence re-attaches auto-follow, updates highlight, and keeps lookahead fed.
    controller.notifyManualNavigation();
    expect(controller.getSnapshot().autoFollow).toBe(false);
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-2",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    tts.speakCalls.length = 0;
    await controller.handleReadAloudCommand({
      command: "next_sentence",
      expectedSessionId: "sess-2",
    });
    expect(tts.speakCalls[0]).toMatchObject({ text: "Alpha two.", policy: "interrupt" });
    expect(tts.speakCalls.every((call, index) => index === 0 || call.policy === "append")).toBe(
      true,
    );
    expect(reader.highlighted.at(-1)?.text).toBe("Alpha two.");
    expect(reader.scrolled.at(-1)?.text).toBe("Alpha two.");
    expect(controller.getSnapshot().autoFollow).toBe(true);

    // Next Sentence at the final sentence stops Read-Aloud.
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-3",
        ownerBookId: "book-1",
        sentenceIndex: 1,
      }),
    );
    await controller.handleReadAloudCommand({
      command: "next_sentence",
      expectedSessionId: "sess-3",
    });
    await vi.waitFor(() => expect(controller.getSnapshot().status).toBe("idle"));
    expect(reader.highlighted.at(-1)?.text).toBeNull();

    // Paused Paragraph jump via typed command preserves paused state and highlight even when unfocused.
    await controller.play();
    controller.handleOverlayState(
      overlayState({
        phase: "speaking",
        sessionId: "sess-4",
        ownerBookId: "book-1",
        sentenceIndex: 0,
      }),
    );
    await controller.pause();
    expect(controller.getSnapshot().status).toBe("paused");
    tts.speakCalls.length = 0;
    const visibilitySpy = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    window.dispatchEvent(new Event("blur"));
    expect(document.visibilityState).toBe("hidden");

    await controller.handleReadAloudCommand({
      command: "previous_paragraph",
      expectedSessionId: "sess-4",
    });
    expect(controller.getSnapshot()).toMatchObject({ status: "paused", autoFollow: true });
    expect(tts.speakCalls).toEqual([]);
    expect(
      tts.controlCalls.filter((call) => call.action === "cancel" && call.session_id === "sess-4"),
    ).toEqual([]);
    expect(reader.highlighted.at(-1)?.text).toBe("Alpha one.");
    expect(reader.scrolled.at(-1)?.text).toBe("Alpha one.");

    // Follow-up command with the preserved paused session ownership resumes from the new position.
    await controller.handleReadAloudCommand({
      command: "toggle_play_pause",
      expectedSessionId: "sess-4",
    });
    expect(tts.controlCalls).toContainEqual({ action: "cancel", session_id: "sess-4" });
    expect(tts.speakCalls[0]).toMatchObject({ text: "Alpha one.", policy: "interrupt" });
    expect(controller.getSnapshot().status).toBe("playing");
    visibilitySpy.mockRestore();

    controller.dispose();
  });

  it("routes pause -> next_paragraph -> toggle_play_pause through the dispatcher and resumes from the new Paragraph", async () => {
    const reader = createFakeReaderPort([
      { html: "<p>Alpha one. Alpha two.</p><p>Bravo one.</p>" },
    ]);
    const adapters = createMockAdapters();
    const speakCalls: TTSSpeakRequest[] = [];
    const sessionSentenceCounts = new Map<string, number>();
    let sessionCounter = 0;
    const workerClient: InferenceWorkerClientPort = {
      health: vi.fn(async () => ({
        status: "ok",
        version: "0.1.0",
        pid: 1,
        mock_mode: true,
        active_stt: { provider_id: null, model_id: null, state: "unloaded", error_message: null },
        active_tts: {
          provider_id: DEFAULT_APP_SETTINGS.tts.providerId,
          model_id: DEFAULT_APP_SETTINGS.tts.modelId,
          state: "ready",
          error_message: null,
        },
        playback_state: "idle",
      })),
      listProviders: vi.fn(async () => ({ stt: [], tts: [] })),
      loadModel: vi.fn(),
      unloadModel: vi.fn(),
      transcribe: vi.fn(),
      speak: vi.fn(async (request: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
        speakCalls.push(request);
        const sessionId =
          request.policy === "append" && request.session_id
            ? request.session_id
            : `sess-${++sessionCounter}`;
        const sentenceCount =
          request.policy === "append" ? (sessionSentenceCounts.get(sessionId) ?? 1) + 1 : 1;
        sessionSentenceCounts.set(sessionId, sentenceCount);
        return { session_id: sessionId, sentence_count: sentenceCount, status: "started" };
      }),
      controlSpeech: vi.fn(
        async (request: TTSControlRequest): Promise<TTSControlResponse> => ({
          session_id: request.session_id ?? "sess-1",
          status:
            request.action === "pause"
              ? "paused"
              : request.action === "resume" || request.action === "seek_sentence"
                ? "speaking"
                : "cancelled",
          sentence_index: request.sentence_index ?? 0,
        }),
      ),
      subscribeToTtsStream: () => () => {},
      close: vi.fn(),
    };

    let controller: ReadingRoomReadAloudController | null = null;
    const coordinator = new TTSQueueCoordinator({
      settingsStore: {
        get: () => structuredClone(DEFAULT_APP_SETTINGS),
      } as unknown as SettingsStore,
      workerClient,
      hotkeys: adapters.hotkeys,
      selectionCapture: adapters.selectionCapture,
      onOverlayUpdate: (overlay) => controller?.handleOverlayState(overlay),
    });
    coordinator.start();
    controller = new ReadingRoomReadAloudController({
      bookId: "book-1",
      reader: reader.port,
      tts: {
        speak: (request) => coordinator.speakText(request, "book-1"),
        controlSpeech: (request) => coordinator.control(request),
      },
      chapterPauseMs: 800,
      onChange: () => {},
    });

    const delivered: Array<{ command: ReadAloudCommand; expectedSessionId: string }> = [];
    const generic: ReadAloudCommand[] = [];
    let pendingCommand: Promise<void> = Promise.resolve();
    const dispatcher = new ReadAloudCommandDispatcher({
      getActivePlayback: () => coordinator.getActivePlayback(),
      sendToReadingRoomWindow: (bookId, message) => {
        if (bookId !== "book-1") {
          return false;
        }
        delivered.push(message);
        pendingCommand = pendingCommand.then(() => controller?.handleReadAloudCommand(message));
        return true;
      },
      dispatchGeneric: async (command) => {
        generic.push(command);
        await coordinator.handleReadAloudCommand(command);
      },
    });
    const dispatch = async (command: ReadAloudCommand): Promise<void> => {
      await dispatcher.dispatch(command);
      await pendingCommand;
    };

    try {
      await controller.play();
      expect(coordinator.getActivePlayback()).toEqual({
        sessionId: "sess-1",
        ownerBookId: "book-1",
      });

      await dispatch("toggle_play_pause");
      expect(controller.getSnapshot().status).toBe("paused");
      expect(coordinator.getActivePlayback()).toEqual({
        sessionId: "sess-1",
        ownerBookId: "book-1",
      });

      await dispatch("next_paragraph");
      expect(controller.getSnapshot().status).toBe("paused");
      expect(reader.highlighted.at(-1)?.text).toBe("Bravo one.");
      expect(coordinator.getActivePlayback()).toEqual({
        sessionId: "sess-1",
        ownerBookId: "book-1",
      });
      expect(
        speakCalls.filter((call) => call.policy === "interrupt").map((call) => call.text),
      ).toEqual(["Alpha one."]);

      await dispatch("toggle_play_pause");
      expect(controller.getSnapshot().status).toBe("playing");
      expect(coordinator.getActivePlayback()).toEqual({
        sessionId: "sess-2",
        ownerBookId: "book-1",
      });
      expect(
        speakCalls.filter((call) => call.policy === "interrupt").map((call) => call.text),
      ).toEqual(["Alpha one.", "Bravo one."]);
      expect(delivered).toEqual([
        { command: "toggle_play_pause", expectedSessionId: "sess-1" },
        { command: "next_paragraph", expectedSessionId: "sess-1" },
        { command: "toggle_play_pause", expectedSessionId: "sess-1" },
      ]);
      expect(generic).toEqual([]);
    } finally {
      controller.dispose();
      coordinator.dispose();
    }
  });
});
