import type { ReadAloudCommand, ReadAloudCommandMessage } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import {
  type ActiveReadAloudPlayback,
  ReadAloudCommandDispatcher,
} from "../src/main/core/read-aloud-command-dispatcher.js";

const ALL_COMMANDS: ReadAloudCommand[] = [
  "toggle_play_pause",
  "stop",
  "previous_sentence",
  "next_sentence",
  "previous_paragraph",
  "next_paragraph",
];

function createDispatcherHarness(initial: ActiveReadAloudPlayback, openBooks: string[]) {
  let active = { ...initial };
  let open = new Set(openBooks);
  const sent: Array<{ bookId: string; message: ReadAloudCommandMessage }> = [];
  const generic: ReadAloudCommand[] = [];
  const openedBooks = new Set<string>();
  const dispatcher = new ReadAloudCommandDispatcher({
    getActivePlayback: () => active,
    sendToReadingRoomWindow: (bookId, message) => {
      openedBooks.add(bookId);
      sent.push({ bookId, message });
      return open.has(bookId);
    },
    dispatchGeneric: async (command) => {
      generic.push(command);
    },
  });

  return {
    dispatcher,
    sent,
    generic,
    openedBooks,
    setActive: (next: ActiveReadAloudPlayback) => {
      active = { ...next };
    },
    setOpenBooks: (books: string[]) => {
      open = new Set(books);
    },
  };
}

describe("ReadAloudCommandDispatcher", () => {
  it("routes all six commands only to the open owner Reading Room window by bookId with expectedSessionId", async () => {
    const harness = createDispatcherHarness({ sessionId: "sess-book-a", ownerBookId: "book-a" }, [
      "book-a",
      "book-b",
    ]);

    for (const command of ALL_COMMANDS) {
      await harness.dispatcher.dispatch(command);
    }

    expect(harness.sent).toEqual(
      ALL_COMMANDS.map((command) => ({
        bookId: "book-a",
        message: { command, expectedSessionId: "sess-book-a" },
      })),
    );
    expect(harness.generic).toEqual([]);
    expect(harness.openedBooks).toEqual(new Set(["book-a"]));
  });

  it("re-resolves the authoritative owner for each dispatch and never reuses a stale session or window", async () => {
    const harness = createDispatcherHarness({ sessionId: "sess-old", ownerBookId: "book-a" }, [
      "book-a",
      "book-b",
    ]);

    await harness.dispatcher.dispatch("next_sentence");
    harness.setActive({ sessionId: "sess-new", ownerBookId: "book-b" });
    await harness.dispatcher.dispatch("next_sentence");

    expect(harness.sent).toEqual([
      {
        bookId: "book-a",
        message: { command: "next_sentence", expectedSessionId: "sess-old" },
      },
      {
        bookId: "book-b",
        message: { command: "next_sentence", expectedSessionId: "sess-new" },
      },
    ]);
    expect(harness.generic).toEqual([]);
  });

  it("routes late Stop to the last owner and still lets generic terminal-error cleanup run", async () => {
    const sent: Array<{ bookId: string; message: ReadAloudCommandMessage }> = [];
    const generic: Array<{ command: ReadAloudCommand; expectedSessionId?: string }> = [];
    const dispatcher = new ReadAloudCommandDispatcher({
      getActivePlayback: () => ({ sessionId: null, ownerBookId: null }),
      getLastOwnerPlayback: () => ({ sessionId: "sess-1", ownerBookId: "book-a" }),
      sendToReadingRoomWindow: (bookId, message) => {
        sent.push({ bookId, message });
        return true;
      },
      dispatchGeneric: async (command, options) => {
        generic.push({ command, expectedSessionId: options?.expectedSessionId });
      },
    });

    await dispatcher.dispatch("stop", { expectedSessionId: "sess-1" });

    expect(sent).toEqual([
      { bookId: "book-a", message: { command: "stop", expectedSessionId: "sess-1" } },
    ]);
    expect(generic).toEqual([{ command: "stop", expectedSessionId: "sess-1" }]);
  });

  it("blocks non-owner Reading Room requester stops from controlling another book's playback", async () => {
    const harness = createDispatcherHarness({ sessionId: "sess-a", ownerBookId: "book-a" }, [
      "book-a",
      "book-b",
    ]);

    await harness.dispatcher.dispatch("stop", {
      expectedSessionId: "sess-a",
      requesterBookId: "book-b",
    });
    expect(harness.sent).toEqual([]);
    expect(harness.generic).toEqual([]);

    await harness.dispatcher.dispatch("stop", {
      expectedSessionId: "sess-a",
      requesterBookId: "book-a",
    });
    expect(harness.sent).toEqual([
      { bookId: "book-a", message: { command: "stop", expectedSessionId: "sess-a" } },
    ]);
  });

  it("falls back to generic controls when ownerBookId is missing or stale without an active session", async () => {
    const harness = createDispatcherHarness({ sessionId: "sess-mcp", ownerBookId: null }, [
      "book-a",
    ]);

    await harness.dispatcher.dispatch("toggle_play_pause");
    harness.setActive({ sessionId: null, ownerBookId: "book-a" });
    await harness.dispatcher.dispatch("stop");
    harness.setActive({ sessionId: "sess-mcp", ownerBookId: null });
    await harness.dispatcher.dispatch("previous_sentence");

    expect(harness.sent).toEqual([]);
    expect(harness.generic).toEqual(["toggle_play_pause", "stop", "previous_sentence"]);
  });

  it("guards stop dispatch by expectedSessionId so stale or non-owner stops no-op", async () => {
    const harness = createDispatcherHarness({ sessionId: "sess-new", ownerBookId: "book-a" }, [
      "book-a",
      "book-b",
    ]);

    await harness.dispatcher.dispatch("stop", { expectedSessionId: "sess-old" });
    expect(harness.sent).toEqual([]);
    expect(harness.generic).toEqual([]);

    harness.setActive({ sessionId: "sess-new", ownerBookId: "book-a" });
    await harness.dispatcher.dispatch("stop", { expectedSessionId: "sess-new" });
    expect(harness.sent).toEqual([
      { bookId: "book-a", message: { command: "stop", expectedSessionId: "sess-new" } },
    ]);

    harness.setActive({ sessionId: "sess-mcp", ownerBookId: null });
    await harness.dispatcher.dispatch("stop", { expectedSessionId: "sess-mcp" });
    expect(harness.generic).toEqual(["stop"]);

    // No active session: generic coordinator receives the expected id so it can dismiss a
    // matching terminal error or safely no-op.
    harness.setActive({ sessionId: null, ownerBookId: null });
    await harness.dispatcher.dispatch("stop", { expectedSessionId: "sess-old" });
    expect(harness.generic).toEqual(["stop", "stop"]);
  });

  it("falls back to generic controls when the owner window is closed or missing and when delivery throws", async () => {
    const harness = createDispatcherHarness({ sessionId: "sess-a", ownerBookId: "book-a" }, [
      "book-b",
    ]);

    await harness.dispatcher.dispatch("next_sentence");
    harness.setOpenBooks(["book-a"]);
    harness.setActive({ sessionId: "sess-closed", ownerBookId: "book-closed" });
    await harness.dispatcher.dispatch("next_sentence");

    const throwingGeneric: ReadAloudCommand[] = [];
    const dispatcher = new ReadAloudCommandDispatcher({
      getActivePlayback: () => ({ sessionId: "sess-a", ownerBookId: "book-a" }),
      sendToReadingRoomWindow: () => {
        throw new Error("webContents destroyed");
      },
      dispatchGeneric: async (command) => {
        throwingGeneric.push(command);
      },
    });
    await dispatcher.dispatch("previous_paragraph");

    expect(harness.generic).toEqual(["next_sentence", "next_sentence"]);
    expect(throwingGeneric).toEqual(["previous_paragraph"]);
  });
});
