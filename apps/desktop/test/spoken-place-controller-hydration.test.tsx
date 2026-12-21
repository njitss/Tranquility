// @vitest-environment jsdom
import { SPOKEN_PLACE_UNRESOLVED_NOTICE, type SpokenPlace } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomReadAloudController } from "../src/renderer/src/views/reading-room/read-aloud-controller.js";
import {
  FakeSpokenPlacePort,
  cfiForText,
  createFakeReaderPort,
  createFakeTtsPort,
  overlayState,
} from "./helpers/spoken-place-controller-fixtures.js";

describe("Reading Room Read-Aloud controller Spoken Place hydration and fallback", () => {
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
        isLive: true,
      }),
    );
    expect(reader.highlighted.at(-1)).toMatchObject({
      sectionIndex: 1,
      text: "Second two.",
      isLive: true,
    });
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
});
