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

describe("ReadingRoomReadAloudController — paragraph navigation", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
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
});
