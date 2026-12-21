// @vitest-environment jsdom
import type {
  TTSControlRequest,
  TTSControlResponse,
  TTSSpeakRequest,
  TTSSpeakResponse,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/renderer/src/vendor/foliate-js/view.js", () => ({}));
import { ReadingRoomReadAloudController } from "../src/renderer/src/views/reading-room/read-aloud-controller.js";
import {
  createFakeReaderPort,
  createFakeTtsPort,
  overlayState,
} from "./helpers/read-aloud-controller-fixtures.js";

describe("ReadingRoomReadAloudController — overlay ownership", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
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
});
