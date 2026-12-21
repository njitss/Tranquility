// @vitest-environment jsdom
import type {
  TTSControlRequest,
  TTSControlResponse,
  TTSSpeakRequest,
  TTSSpeakResponse,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/renderer/src/vendor/foliate-js/view.js", () => ({}));
import {
  ReadingRoomReadAloudController,
  UNSUPPORTED_LANGUAGE_MESSAGE,
} from "../src/renderer/src/views/reading-room/read-aloud-controller.js";
import {
  createFakeReaderPort,
  createFakeTtsPort,
  overlayState,
} from "./helpers/read-aloud-controller-fixtures.js";

describe("ReadingRoomReadAloudController — errors stop", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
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
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(scrollStarts).toEqual(["One sentence."]);
    expect(controller.getSnapshot().status).toBe("idle");

    controller.dispose();
  });
});
