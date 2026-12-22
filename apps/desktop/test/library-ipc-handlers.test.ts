import { IPC_CHANNELS } from "@tranquility/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

const electronMocks = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const windows: Array<{
    isDestroyed: () => boolean;
    webContents: { send: ReturnType<typeof vi.fn> };
  }> = [];
  return { handlers, windows };
});

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      electronMocks.handlers.set(channel, handler);
    },
    removeHandler: (channel: string) => {
      electronMocks.handlers.delete(channel);
    },
  },
  BrowserWindow: {
    getAllWindows: () => electronMocks.windows,
  },
}));

import type { AppController } from "../src/main/core/app-controller.js";
import { registerIpcHandlers } from "../src/main/ipc-handlers.js";

function invoke(channel: string, ...args: unknown[]) {
  const handler = electronMocks.handlers.get(channel);
  if (!handler) {
    throw new Error(`Missing handler for ${channel}`);
  }
  return handler({}, ...args);
}

function createFakeLibraryController() {
  return {
    invalidatePronunciationLexiconCache: vi.fn(),
    refreshTtsPlaybackConfig: vi.fn(),
    onSettingsChanged: vi.fn(() => () => {}),
    onStateChanged: vi.fn(() => () => {}),
  };
}

describe("Library IPC handlers", () => {
  beforeEach(() => {
    electronMocks.handlers.clear();
    electronMocks.windows.length = 0;
  });

  it("validates LIBRARY_CALL requests, delegates to LibraryRepository, and broadcasts LIBRARY_CHANGED on mutations", async () => {
    const controller = createFakeLibraryController();
    const libraryRepository = createTestLibraryRepository();
    const aliveWin = {
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };
    const destroyedWin = {
      isDestroyed: () => true,
      webContents: { send: vi.fn() },
    };
    electronMocks.windows.push(aliveWin, destroyedWin);

    registerIpcHandlers(
      controller as unknown as AppController,
      vi.fn(async () => true),
      libraryRepository,
    );

    expect(() => invoke(IPC_CHANNELS.LIBRARY_CALL, { method: "unknownMethod" })).toThrow();
    expect(() => invoke(IPC_CHANNELS.LIBRARY_CALL, { method: "getBook", bookId: "" })).toThrow();
    expect(() =>
      invoke(IPC_CHANNELS.LIBRARY_CALL, {
        method: "updateReaderFormatting",
        patch: { brightness: 10 },
      }),
    ).toThrow();

    // Read operations do not broadcast LIBRARY_CHANGED
    const books = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "listBooks",
      query: { sortBy: "recent" },
    })) as Array<{ id: string }>;
    expect(books.length).toBeGreaterThanOrEqual(4);
    expect(aliveWin.webContents.send).not.toHaveBeenCalled();

    const formatting = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updateReaderFormatting",
      patch: { fontSizePx: 21 },
    })) as { fontSizePx: number };
    expect(formatting.fontSizePx).toBe(21);
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "formatting",
    });
    expect(destroyedWin.webContents.send).not.toHaveBeenCalled();

    const bookId = books[0]?.id ?? "book-sample-1";
    const updatedBook = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updateReadingProgress",
      bookId,
      progress: { currentPage: 12 },
    })) as { currentPage: number };
    expect(updatedBook.currentPage).toBe(12);
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
      bookId,
    });

    const editedBook = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updateBook",
      bookId,
      patch: { title: "Edited in handler" },
    })) as { title: string };
    expect(editedBook.title).toBe("Edited in handler");
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
      bookId,
    });

    expect(
      await invoke(IPC_CHANNELS.LIBRARY_CALL, { method: "getSpokenPlace", bookId }),
    ).toBeNull();
    const savedSpokenPlace = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "saveSpokenPlace",
      bookId,
      input: {
        cfi: "epubcfi(/6/4!/4/2/1:0)",
        quote: "Inhabited space.",
        sectionIndex: 1,
      },
    })) as Record<string, unknown>;
    expect(savedSpokenPlace).toEqual({
      id: bookId,
      bookId,
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      quote: "Inhabited space.",
      sectionIndex: 1,
    });
    expect(Object.keys(savedSpokenPlace).sort()).toEqual([
      "bookId",
      "cfi",
      "id",
      "quote",
      "sectionIndex",
    ]);
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "spokenPlace",
      bookId,
    });
    expect(await invoke(IPC_CHANNELS.LIBRARY_CALL, { method: "getSpokenPlace", bookId })).toEqual(
      savedSpokenPlace,
    );
    await invoke(IPC_CHANNELS.LIBRARY_CALL, { method: "clearSpokenPlace", bookId });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "spokenPlace",
      bookId,
    });
    expect(
      await invoke(IPC_CHANNELS.LIBRARY_CALL, { method: "getSpokenPlace", bookId }),
    ).toBeNull();

    const createdHighlight = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createHighlight",
      input: {
        bookId,
        color: "botanical-sage",
        anchor: {
          cfi: "epubcfi(/6/4!/4/10,/1:0,/1:5)",
          chapterId: "sample-1-ch-01",
          pageNumber: 12,
          quote: "quiet",
        },
      },
    })) as { id: string; bookId: string };
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "annotations",
      bookId,
    });

    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updateHighlight",
      highlightId: createdHighlight.id,
      patch: { color: "cerulean" },
    });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "annotations",
      bookId,
    });

    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "deleteHighlight",
      highlightId: createdHighlight.id,
    });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "annotations",
    });

    expect(() =>
      invoke(IPC_CHANNELS.LIBRARY_CALL, {
        method: "createPronunciationEntry",
        input: { phrase: "Bad.", respelling: "Okay" },
      }),
    ).toThrow();
    expect(() =>
      invoke(IPC_CHANNELS.LIBRARY_CALL, {
        method: "createPronunciationEntry",
        input: { phrase: "Good", respelling: "Bad1" },
      }),
    ).toThrow();
    const createdPronunciation = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createPronunciationEntry",
      input: { phrase: "Siobhan", respelling: "Shiv-awn" },
    })) as {
      id: string;
      phrase: string;
      respelling: string;
    };
    expect(createdPronunciation).toMatchObject({
      id: "pronunciation::global::siobhan",
      phrase: "Siobhan",
      respelling: "Shiv-awn",
    });
    expect("deviceId" in createdPronunciation).toBe(false);
    expect("deletedAt" in createdPronunciation).toBe(false);
    expect(controller.invalidatePronunciationLexiconCache).toHaveBeenCalled();
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "pronunciation",
    });
    expect(await invoke(IPC_CHANNELS.LIBRARY_CALL, { method: "listPronunciationEntries" })).toEqual(
      [createdPronunciation],
    );
    const updatedPronunciation = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updatePronunciationEntry",
      entryId: createdPronunciation.id,
      patch: { respelling: "Shiv-awn-n" },
    })) as { respelling: string };
    expect(updatedPronunciation.respelling).toBe("Shiv-awn-n");
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "pronunciation",
    });
    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "deletePronunciationEntry",
      entryId: createdPronunciation.id,
    });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "pronunciation",
    });

    const renamedCollection = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updateCollection",
      collectionId: "col-alpha",
      input: {
        name: "Renamed Notes",
        icon: { kind: "lucide", name: "book-open", color: null },
      },
    })) as { name: string; icon: unknown };
    expect(renamedCollection.name).toBe("Renamed Notes");
    expect(renamedCollection.icon).toEqual({ kind: "lucide", name: "book-open", color: null });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
    });

    const childCollection = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createCollection",
      input: {
        name: "Nested Notes",
        parentId: "col-alpha",
        icon: { kind: "emoji", emoji: "📚" },
      },
    })) as { id: string; parentId: string | null; icon: unknown };
    expect(childCollection.parentId).toBe("col-alpha");
    expect(childCollection.icon).toEqual({ kind: "emoji", emoji: "📚" });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
    });

    const movedCollection = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "moveCollection",
      collectionId: childCollection.id,
      input: { parentId: null },
    })) as { id: string; parentId: string | null };
    expect(movedCollection.parentId).toBeNull();
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
    });

    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "unassignBookFromCollection",
      bookId: "book-sample-1",
      collectionId: "col-alpha",
    });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
      bookId: "book-sample-1",
    });

    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "deleteCollection",
      collectionId: "col-alpha",
    });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "library",
    });

    const createdPaletteEntry = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createHighlightPaletteEntry",
      input: { name: "Study Blue", color: "#3a7d44" },
    })) as { id: string };
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "palette",
    });
    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "updateHighlightPaletteEntry",
      id: createdPaletteEntry.id,
      patch: { name: "Ocean" },
    });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "palette",
    });
    await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "deleteHighlightPaletteEntry",
      id: createdPaletteEntry.id,
      options: {},
    });
    expect(aliveWin.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.LIBRARY_CHANGED, {
      kind: "palette",
    });

    const depthRoot = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createCollection",
      input: { name: "Depth Root" },
    })) as { id: string };
    const depthChild = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createCollection",
      input: { name: "Depth Child", parentId: depthRoot.id },
    })) as { id: string };
    const depthGrandchild = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createCollection",
      input: { name: "Depth Grandchild", parentId: depthChild.id },
    })) as { id: string };
    const depthOtherRoot = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createCollection",
      input: { name: "Depth Other Root" },
    })) as { id: string };
    const depthOtherChild = (await invoke(IPC_CHANNELS.LIBRARY_CALL, {
      method: "createCollection",
      input: { name: "Depth Other Child", parentId: depthOtherRoot.id },
    })) as { id: string };

    // Failed mutations do not broadcast LIBRARY_CHANGED
    aliveWin.webContents.send.mockClear();
    await expect(
      invoke(IPC_CHANNELS.LIBRARY_CALL, {
        method: "updateReadingProgress",
        bookId: "missing-book",
        progress: { currentPage: 1 },
      }),
    ).rejects.toThrow();
    await expect(
      invoke(IPC_CHANNELS.LIBRARY_CALL, {
        method: "moveCollection",
        collectionId: "missing-col",
        input: { parentId: null },
      }),
    ).rejects.toThrow();
    await expect(
      invoke(IPC_CHANNELS.LIBRARY_CALL, {
        method: "createCollection",
        input: { name: "Depth Too Deep", parentId: depthGrandchild.id },
      }),
    ).rejects.toThrow(/3 levels/i);
    await expect(
      invoke(IPC_CHANNELS.LIBRARY_CALL, {
        method: "moveCollection",
        collectionId: depthChild.id,
        input: { parentId: depthOtherChild.id },
      }),
    ).rejects.toThrow(/3 levels/i);
    expect(aliveWin.webContents.send).not.toHaveBeenCalled();
  });
});
