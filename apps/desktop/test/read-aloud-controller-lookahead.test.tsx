// @vitest-environment jsdom
import type {
  EpubCfi,
  TTSControlRequest,
  TTSControlResponse,
  TTSSpeakRequest,
  TTSSpeakResponse,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/renderer/src/vendor/foliate-js/view.js", () => ({}));
import {
  type ReadAloudSnapshot,
  ReadingRoomReadAloudController,
} from "../src/renderer/src/views/reading-room/read-aloud-controller.js";
import {
  createFakeReaderPort,
  createFakeTtsPort,
  overlayState,
} from "./helpers/read-aloud-controller-fixtures.js";

describe("ReadingRoomReadAloudController — lookahead", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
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
});
