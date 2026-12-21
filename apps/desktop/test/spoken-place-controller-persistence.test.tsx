// @vitest-environment jsdom
import type { EpubCfi } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomReadAloudController } from "../src/renderer/src/views/reading-room/read-aloud-controller.js";
import {
  FakeSpokenPlacePort,
  cfiForText,
  createFakeReaderPort,
  createFakeTtsPort,
  overlayState,
} from "./helpers/spoken-place-controller-fixtures.js";

describe("Reading Room Read-Aloud controller Spoken Place persistence and flushing", () => {
  afterEach(() => {
    vi.useRealTimers();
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
