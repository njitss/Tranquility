import { createHash } from "node:crypto";
import { realpathSync, rmSync } from "node:fs";
import type {
  Book,
  Bookmark,
  Collection,
  Highlight,
  HighlightPaletteEntry,
  LibraryChangeEvent,
  LibraryRpcRequest,
  Note,
  PronunciationEntry,
  SyncRecords,
} from "@tranquility/shared";
import { IPC_CHANNELS } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electronMocks = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  return {
    handlers,
    windows: [] as Array<{
      isDestroyed: () => boolean;
      webContents: { send: ReturnType<typeof vi.fn> };
    }>,
  };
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
import { GoogleDriveApiError } from "../src/main/core/google-drive-api.js";
import { ProviderFsError } from "../src/main/core/provider-file-system.js";
import { serializeSyncSnapshot } from "../src/main/core/sync-snapshot.js";
import { registerIpcHandlers } from "../src/main/ipc-handlers.js";
import {
  type CloudSyncHarness,
  type CloudSyncProviderKind,
  DEFAULT_BOOK_ID,
  FIXED_NOW,
  REMOTE_DEVICE,
  createCloudSyncHarness,
  createDefaultSeed,
  createFakeController,
  createSeedBook,
} from "./helpers/cloud-sync-harness.js";
import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

function invoke(channel: string, ...args: unknown[]) {
  const handler = electronMocks.handlers.get(channel);
  if (!handler) {
    throw new Error(`Missing handler for ${channel}`);
  }
  return handler({}, ...args);
}

function callLibraryRpc(request: LibraryRpcRequest): Promise<unknown> {
  return Promise.resolve(invoke(IPC_CHANNELS.LIBRARY_CALL, request));
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function emptyRecords(): SyncRecords {
  return {
    books: [],
    collections: [],
    bookCollections: [],
    highlights: [],
    notes: [],
    bookmarks: [],
    highlightPalette: [],
    pronunciationEntries: [],
    narrationSettings: [],
    spokenPlaces: [],
    voices: [],
  };
}

function makeRemoteCollection(id: string, name: string, updatedAt: string) {
  return {
    id,
    name,
    parentId: null,
    icon: null,
    createdAt: "2020-01-01T00:00:00.000Z",
    updatedAt,
    deletedAt: null,
    deviceId: REMOTE_DEVICE,
  };
}

function makeSnapshotText(writerDeviceId: string, records: SyncRecords): string {
  return serializeSyncSnapshot({
    writerDeviceId,
    appVersion: "0.1.0",
    exportedAt: "2020-01-01T00:00:00.000Z",
    records,
  });
}

const PROVIDERS: readonly CloudSyncProviderKind[] = ["icloud-folder", "google-drive"];

describe("Library CRUD Cloud Sync propagation", () => {
  const harnesses: CloudSyncHarness[] = [];
  const unregisters: Array<() => void> = [];

  beforeEach(() => {
    electronMocks.handlers.clear();
    electronMocks.windows.length = 0;
  });

  afterEach(async () => {
    for (const harness of harnesses.splice(0)) {
      await harness.dispose();
      rmSync(harness.rootDir, { recursive: true, force: true });
    }
    for (const unregister of unregisters.splice(0)) {
      unregister();
    }
  });

  const openHarness = async (
    kind: CloudSyncProviderKind,
    seedFactory?: Parameters<typeof createCloudSyncHarness>[0]["seedFactory"],
  ) => {
    const harness = await createCloudSyncHarness({
      kind,
      invokeLibrary: callLibraryRpc,
      ...(seedFactory ? { seedFactory } : {}),
    });
    harnesses.push(harness);
    return harness;
  };

  it("notifies Cloud Sync for every sync-ready Library mutation and excludes reads and local-only formatting", async () => {
    const repo = createTestLibraryRepository();
    const onLibraryMutated = vi.fn<(event: LibraryChangeEvent) => void>();
    unregisters.push(
      registerIpcHandlers(
        createFakeController() as unknown as AppController,
        async () => true,
        repo,
        undefined,
        { onLibraryMutated },
      ),
    );

    const expectMutation = async <T>(request: LibraryRpcRequest, event: LibraryChangeEvent) => {
      onLibraryMutated.mockClear();
      const result = await callLibraryRpc(request);
      expect(onLibraryMutated).toHaveBeenCalledTimes(1);
      expect(onLibraryMutated).toHaveBeenCalledWith(event);
      return result as T;
    };
    const expectNoNotification = async (request: LibraryRpcRequest) => {
      onLibraryMutated.mockClear();
      await callLibraryRpc(request);
      expect(onLibraryMutated).not.toHaveBeenCalled();
    };

    const books = (await callLibraryRpc({ method: "listBooks" })) as Book[];
    const [book, secondBook, thirdBook] = books;
    if (!book || !secondBook || !thirdBook) {
      throw new Error("Expected at least three seeded books.");
    }

    for (const request of [
      { method: "getBook", bookId: book.id },
      { method: "listCollections" },
      { method: "getReaderFormatting" },
      { method: "listAnnotations", bookId: book.id },
      { method: "listHighlightPalette" },
      { method: "getNarrationSettings", bookId: book.id },
      { method: "getSpokenPlace", bookId: book.id },
      { method: "listPronunciationEntries" },
      { method: "lookupDefinition", term: "haven" },
    ] satisfies LibraryRpcRequest[]) {
      await expectNoNotification(request);
    }

    await expectNoNotification({ method: "updateReaderFormatting", patch: { fontSizePx: 21 } });
    await expectNoNotification({ method: "resetReaderFormatting" });

    const collection = await expectMutation<Collection>(
      { method: "createCollection", input: { name: "Sync Audit" } },
      { kind: "library" },
    );
    const child = await expectMutation<Collection>(
      { method: "createCollection", input: { name: "Sync Audit Child", parentId: collection.id } },
      { kind: "library" },
    );
    await expectMutation(
      { method: "updateCollection", collectionId: child.id, input: { name: "Renamed Child" } },
      { kind: "library" },
    );
    await expectMutation(
      { method: "moveCollection", collectionId: child.id, input: { parentId: null } },
      { kind: "library" },
    );
    await expectMutation(
      { method: "deleteCollection", collectionId: child.id },
      { kind: "library" },
    );

    await expectMutation(
      { method: "assignBookToCollection", bookId: book.id, collectionId: collection.id },
      { kind: "library", bookId: book.id },
    );
    await expectMutation(
      {
        method: "assignBooksToCollection",
        bookIds: [secondBook.id, thirdBook.id],
        collectionId: collection.id,
      },
      { kind: "library" },
    );
    await expectMutation(
      { method: "unassignBookFromCollection", bookId: book.id, collectionId: collection.id },
      { kind: "library", bookId: book.id },
    );
    await expectMutation(
      {
        method: "unassignBooksFromCollection",
        bookIds: [secondBook.id, thirdBook.id],
        collectionId: collection.id,
      },
      { kind: "library" },
    );

    await expectMutation(
      { method: "updateBook", bookId: book.id, patch: { title: "Updated Book" } },
      { kind: "library", bookId: book.id },
    );
    await expectMutation(
      {
        method: "updateReadingProgress",
        bookId: book.id,
        progress: { currentPage: 18 },
      },
      { kind: "library", bookId: book.id },
    );
    await expectMutation(
      { method: "removeBook", bookId: secondBook.id },
      {
        kind: "library",
        bookId: secondBook.id,
      },
    );
    await expectMutation({ method: "removeBooks", bookIds: [thirdBook.id] }, { kind: "library" });
    await expectMutation({ method: "undoLastBookRemoval" }, { kind: "library" });
    await expectNoNotification({ method: "undoLastBookRemoval" });

    const paletteEntry = await expectMutation<HighlightPaletteEntry>(
      { method: "createHighlightPaletteEntry", input: { name: "Audit Blue", color: "#3a7d44" } },
      { kind: "palette" },
    );
    await expectMutation(
      {
        method: "updateHighlightPaletteEntry",
        id: paletteEntry.id,
        patch: { name: "Audit Ocean", color: "#224466" },
      },
      { kind: "palette" },
    );
    await expectMutation(
      { method: "deleteHighlightPaletteEntry", id: paletteEntry.id },
      { kind: "palette" },
    );

    const anchor = {
      cfi: "epubcfi(/6/4!/4/10,/1:0,/1:5)",
      chapterId: "sample-1-ch-01",
      pageNumber: 12,
      quote: "quiet",
    };
    const highlight = await expectMutation<Highlight>(
      {
        method: "createHighlight",
        input: { bookId: book.id, color: "botanical-sage", anchor },
      },
      { kind: "annotations", bookId: book.id },
    );
    await expectMutation(
      {
        method: "updateHighlight",
        highlightId: highlight.id,
        patch: { color: "coral-rose" },
      },
      { kind: "annotations", bookId: book.id },
    );
    const note = await expectMutation<Note>(
      {
        method: "createNote",
        input: { bookId: book.id, highlightId: highlight.id, body: "Audit note" },
      },
      { kind: "annotations", bookId: book.id },
    );
    await expectMutation(
      { method: "updateNote", noteId: note.id, patch: { body: "Audit note edited" } },
      { kind: "annotations", bookId: book.id },
    );
    const bookmark = await expectMutation<Bookmark>(
      {
        method: "createBookmark",
        input: { bookId: book.id, anchor, label: "Audit mark" },
      },
      { kind: "annotations", bookId: book.id },
    );
    await expectMutation(
      { method: "updateBookmark", bookmarkId: bookmark.id, patch: { label: "Audit mark edited" } },
      { kind: "annotations", bookId: book.id },
    );
    await expectMutation(
      { method: "deleteBookmark", bookmarkId: bookmark.id },
      { kind: "annotations" },
    );
    await expectMutation({ method: "deleteNote", noteId: note.id }, { kind: "annotations" });
    await expectMutation(
      { method: "deleteHighlight", highlightId: highlight.id },
      { kind: "annotations" },
    );

    await expectMutation(
      {
        method: "updateNarrationSettings",
        bookId: book.id,
        patch: {
          providerId: "kokoro-tts",
          modelId: "mlx-community/Kokoro-82M-bf16",
          voiceId: "af_heart",
        },
      },
      { kind: "narration", bookId: book.id },
    );
    await expectMutation(
      { method: "clearNarrationSetting", bookId: book.id, field: "voice" },
      { kind: "narration", bookId: book.id },
    );
    await expectMutation(
      { method: "resetNarrationSettings", bookId: book.id },
      { kind: "narration", bookId: book.id },
    );

    await expectMutation(
      {
        method: "saveSpokenPlace",
        bookId: book.id,
        input: {
          cfi: "epubcfi(/6/4!/4/2/1:0)",
          quote: "Inhabited space.",
          sectionIndex: 1,
        },
      },
      { kind: "spokenPlace", bookId: book.id },
    );
    await expectMutation(
      { method: "clearSpokenPlace", bookId: book.id },
      { kind: "spokenPlace", bookId: book.id },
    );

    const pronunciation = await expectMutation<PronunciationEntry>(
      { method: "createPronunciationEntry", input: { phrase: "Siobhan", respelling: "Shiv-awn" } },
      { kind: "pronunciation" },
    );
    await expectMutation(
      {
        method: "updatePronunciationEntry",
        entryId: pronunciation.id,
        patch: { respelling: "Shiv-awn-n" },
      },
      { kind: "pronunciation" },
    );
    await expectMutation(
      { method: "deletePronunciationEntry", entryId: pronunciation.id },
      { kind: "pronunciation" },
    );

    vi.spyOn(repo, "importEpub").mockResolvedValueOnce({
      status: "imported",
      book,
      filePath: "/tmp/imported.epub",
      message: "Imported.",
    });
    await expectMutation(
      { method: "importEpub", filePath: "/tmp/imported.epub" },
      { kind: "library", bookId: book.id },
    );
    const importEpubsSpy = vi.spyOn(repo, "importEpubs");
    importEpubsSpy.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "restored",
          book,
          filePath: "/tmp/restored.epub",
          message: "Restored.",
        },
      ],
      message: "Processed 1 file.",
    });
    await expectMutation(
      { method: "importEpubs", filePaths: ["/tmp/restored.epub"] },
      {
        kind: "library",
      },
    );
    importEpubsSpy.mockResolvedValueOnce({
      status: "cancelled",
      message: "EPUB import cancelled.",
    });
    await expectNoNotification({ method: "importEpubs" });

    await expectMutation(
      { method: "deleteCollection", collectionId: collection.id },
      { kind: "library" },
    );
  });

  it.each(PROVIDERS)(
    "propagates Library CRUD, deterministic merges, and tombstones through debounced Cloud Sync for %s",
    async (kind) => {
      const harness = await openHarness(kind);
      const remoteRecords = emptyRecords();
      remoteRecords.collections = [
        makeRemoteCollection("col-remote", "Remote Collection", "2020-01-01T00:00:01.000Z"),
      ];
      harness.writeRemoteSnapshot(REMOTE_DEVICE, makeSnapshotText(REMOTE_DEVICE, remoteRecords));
      const remoteDeviceSnapshotBefore = harness.readRemoteSnapshot(REMOTE_DEVICE);

      await harness.connect();
      expect(harness.engine.getSyncState()).toMatchObject({
        phase: "synced",
        lastSyncedAt: FIXED_NOW,
        pendingCount: 0,
        errorReason: null,
      });
      expect(harness.timers.scheduled.size).toBe(0);

      const initialSnapshot = harness.readOwnSnapshot();
      const initialBook = initialSnapshot.books.find((record) => record.id === DEFAULT_BOOK_ID);
      expect(initialBook).toMatchObject({
        title: "Lanterns at Dusk",
        deletedAt: null,
        deviceId: harness.repo.deviceId,
      });
      expect(initialSnapshot.collections.map((collection) => collection.id)).toEqual([
        "col-remote",
      ]);
      const initialEpubSha = initialBook?.epubSha256 ?? "";
      const initialCoverSha = initialBook?.coverSha256 ?? "";
      const initialEpub = harness.localEpubBytes(initialEpubSha);
      const initialCover = harness.localCoverBytes(initialCoverSha, "png");
      expect(initialEpub).not.toBeNull();
      expect(initialCover).not.toBeNull();
      const remoteInitialEpub = harness.remoteEpubBytes(initialEpubSha);
      const remoteInitialCover = harness.remoteCoverBytes(initialCoverSha, "png");
      expect(remoteInitialEpub).toEqual(initialEpub);
      expect(remoteInitialCover).toEqual(initialCover);
      expect(sha256Hex(remoteInitialEpub as Uint8Array)).toBe(initialEpubSha);
      expect(sha256Hex(remoteInitialCover as Uint8Array)).toBe(initialCoverSha);

      const ownBeforeResync = harness.readRemoteSnapshot(harness.repo.deviceId);
      const uploadsBeforeResync = harness.driveClient?.count("upload") ?? 0;
      const blobWritesBeforeResync = harness.blobWriteOperations().length;
      const resyncState = await harness.syncNow();
      expect(resyncState).toMatchObject({ phase: "synced", pendingCount: 0 });
      expect(harness.readRemoteSnapshot(harness.repo.deviceId)).toBe(ownBeforeResync);
      expect(harness.driveClient?.count("upload") ?? uploadsBeforeResync).toBe(uploadsBeforeResync);
      expect(harness.blobWriteOperations().length).toBe(blobWritesBeforeResync);

      const colA = await harness.mutateAndSync<Collection>({
        method: "createCollection",
        input: { name: "CRUD Collection" },
      });
      let snapshot = harness.readOwnSnapshot();
      const activeColA = snapshot.collections.find((record) => record.id === colA.id);
      expect(activeColA).toMatchObject({
        name: "CRUD Collection",
        parentId: null,
        deletedAt: null,
        deviceId: harness.repo.deviceId,
      });

      const colB = await harness.mutateAndSync<Collection>({
        method: "createCollection",
        input: { name: "Parent Collection" },
      });
      await harness.mutateAndSync({
        method: "updateCollection",
        collectionId: colA.id,
        input: { name: "CRUD Collection Updated" },
      });
      snapshot = harness.readOwnSnapshot();
      expect(snapshot.collections.find((record) => record.id === colA.id)).toMatchObject({
        name: "CRUD Collection Updated",
        deletedAt: null,
      });
      await harness.mutateAndSync({
        method: "moveCollection",
        collectionId: colA.id,
        input: { parentId: colB.id },
      });
      snapshot = harness.readOwnSnapshot();
      expect(snapshot.collections.find((record) => record.id === colA.id)).toMatchObject({
        parentId: colB.id,
        deletedAt: null,
      });

      await harness.mutateAndSync({
        method: "assignBookToCollection",
        bookId: DEFAULT_BOOK_ID,
        collectionId: colB.id,
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.bookCollections.find((record) => record.id === `${DEFAULT_BOOK_ID}::${colB.id}`),
      ).toMatchObject({ bookId: DEFAULT_BOOK_ID, collectionId: colB.id, deletedAt: null });
      await harness.mutateAndSync({
        method: "unassignBookFromCollection",
        bookId: DEFAULT_BOOK_ID,
        collectionId: colB.id,
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.bookCollections.find((record) => record.id === `${DEFAULT_BOOK_ID}::${colB.id}`)
          ?.deletedAt,
      ).not.toBeNull();
      await harness.mutateAndSync({
        method: "assignBookToCollection",
        bookId: DEFAULT_BOOK_ID,
        collectionId: colA.id,
      });
      await harness.mutateAndSync({
        method: "deleteCollection",
        collectionId: colB.id,
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.collections.find((record) => record.id === colB.id)?.deletedAt,
      ).not.toBeNull();
      expect(snapshot.collections.find((record) => record.id === colA.id)).toMatchObject({
        parentId: null,
        deletedAt: null,
      });

      const updatedTitle = "Updated CRUD Book";
      const replacementCoverBytes = new TextEncoder().encode("tranquility-replacement-cover-bytes");
      const replacementCoverSha = sha256Hex(replacementCoverBytes);
      const updatedBook = await harness.mutateAndSync<Book>({
        method: "updateBook",
        bookId: DEFAULT_BOOK_ID,
        patch: {
          title: updatedTitle,
          cover: { bytesBase64: Buffer.from(replacementCoverBytes).toString("base64"), ext: "png" },
        },
      });
      expect(updatedBook.coverSha256).toBe(replacementCoverSha);
      snapshot = harness.readOwnSnapshot();
      expect(snapshot.books.find((record) => record.id === DEFAULT_BOOK_ID)).toMatchObject({
        title: updatedTitle,
        coverSha256: replacementCoverSha,
        coverExt: "png",
        deletedAt: null,
      });
      expect(harness.remoteCoverBytes(replacementCoverSha, "png")).toEqual(replacementCoverBytes);
      expect(harness.remoteCoverBytes(initialCoverSha, "png")).toEqual(initialCover);

      await harness.mutateAndSync({
        method: "updateReadingProgress",
        bookId: DEFAULT_BOOK_ID,
        progress: { currentPage: 21 },
      });
      snapshot = harness.readOwnSnapshot();
      expect(snapshot.books.find((record) => record.id === DEFAULT_BOOK_ID)?.currentPage).toBe(21);

      const paletteEntry = await harness.mutateAndSync<HighlightPaletteEntry>({
        method: "createHighlightPaletteEntry",
        input: { name: "CRUD Blue", color: "#3a7d44" },
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.highlightPalette.find((record) => record.id === paletteEntry.id),
      ).toMatchObject({
        name: "CRUD Blue",
        color: "#3a7d44",
        deletedAt: null,
      });
      await harness.mutateAndSync({
        method: "updateHighlightPaletteEntry",
        id: paletteEntry.id,
        patch: { name: "CRUD Ocean", color: "#224466" },
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.highlightPalette.find((record) => record.id === paletteEntry.id),
      ).toMatchObject({
        name: "CRUD Ocean",
        color: "#224466",
        deletedAt: null,
      });
      await harness.mutateAndSync({
        method: "deleteHighlightPaletteEntry",
        id: paletteEntry.id,
      });
      snapshot = harness.readOwnSnapshot();
      const deletedPalette = snapshot.highlightPalette.find(
        (record) => record.id === paletteEntry.id,
      );
      expect(deletedPalette?.deletedAt).not.toBeNull();
      expect(deletedPalette?.updatedAt).toBe(deletedPalette?.deletedAt);

      const reassignedPalette = await harness.mutateAndSync<HighlightPaletteEntry>({
        method: "createHighlightPaletteEntry",
        input: { name: "CRUD Amber", color: "#aa5500" },
      });
      const anchor = {
        cfi: "epubcfi(/6/4!/4/10,/1:0,/1:5)",
        chapterId: "chapter-1",
        pageNumber: 12,
        quote: "Early light enters the room.",
      };
      const paletteHighlight = await harness.mutateAndSync<Highlight>({
        method: "createHighlight",
        input: { bookId: DEFAULT_BOOK_ID, color: reassignedPalette.id, anchor },
      });
      await harness.mutateAndSync({
        method: "deleteHighlightPaletteEntry",
        id: reassignedPalette.id,
        options: { reassignTo: "cerulean" },
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.highlightPalette.find((record) => record.id === reassignedPalette.id)?.deletedAt,
      ).not.toBeNull();
      expect(snapshot.highlights.find((record) => record.id === paletteHighlight.id)).toMatchObject(
        { color: "cerulean", deletedAt: null },
      );

      const highlight = await harness.mutateAndSync<Highlight>({
        method: "createHighlight",
        input: { bookId: DEFAULT_BOOK_ID, color: "botanical-sage", anchor },
      });
      snapshot = harness.readOwnSnapshot();
      expect(snapshot.highlights.find((record) => record.id === highlight.id)).toMatchObject({
        color: "botanical-sage",
        deletedAt: null,
      });
      await harness.mutateAndSync({
        method: "updateHighlight",
        highlightId: highlight.id,
        patch: { color: "iris-plum" },
      });
      snapshot = harness.readOwnSnapshot();
      expect(snapshot.highlights.find((record) => record.id === highlight.id)).toMatchObject({
        color: "iris-plum",
        deletedAt: null,
      });
      const note = await harness.mutateAndSync<Note>({
        method: "createNote",
        input: { bookId: DEFAULT_BOOK_ID, highlightId: highlight.id, body: "CRUD note" },
      });
      await harness.mutateAndSync({
        method: "updateNote",
        noteId: note.id,
        patch: { body: "CRUD note updated" },
      });
      snapshot = harness.readOwnSnapshot();
      expect(snapshot.notes.find((record) => record.id === note.id)).toMatchObject({
        body: "CRUD note updated",
        deletedAt: null,
      });
      const noteToDelete = await harness.mutateAndSync<Note>({
        method: "createNote",
        input: { bookId: DEFAULT_BOOK_ID, highlightId: highlight.id, body: "Delete me" },
      });
      await harness.mutateAndSync({ method: "deleteNote", noteId: noteToDelete.id });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.notes.find((record) => record.id === noteToDelete.id)?.deletedAt,
      ).not.toBeNull();

      const bookmark = await harness.mutateAndSync<Bookmark>({
        method: "createBookmark",
        input: { bookId: DEFAULT_BOOK_ID, anchor, label: "CRUD mark" },
      });
      await harness.mutateAndSync({
        method: "updateBookmark",
        bookmarkId: bookmark.id,
        patch: { label: "CRUD mark updated" },
      });
      snapshot = harness.readOwnSnapshot();
      expect(snapshot.bookmarks.find((record) => record.id === bookmark.id)).toMatchObject({
        label: "CRUD mark updated",
        deletedAt: null,
      });
      await harness.mutateAndSync({ method: "deleteBookmark", bookmarkId: bookmark.id });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.bookmarks.find((record) => record.id === bookmark.id)?.deletedAt,
      ).not.toBeNull();
      const highlightToDelete = await harness.mutateAndSync<Highlight>({
        method: "createHighlight",
        input: { bookId: DEFAULT_BOOK_ID, color: "seafoam-teal", anchor },
      });
      const noteToCascade = await harness.mutateAndSync<Note>({
        method: "createNote",
        input: {
          bookId: DEFAULT_BOOK_ID,
          highlightId: highlightToDelete.id,
          body: "Cascade note",
        },
      });
      snapshot = harness.readOwnSnapshot();
      expect(snapshot.notes.find((record) => record.id === noteToCascade.id)).toMatchObject({
        body: "Cascade note",
        deletedAt: null,
      });
      await harness.mutateAndSync({
        method: "deleteHighlight",
        highlightId: highlightToDelete.id,
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.highlights.find((record) => record.id === highlightToDelete.id)?.deletedAt,
      ).not.toBeNull();
      expect(
        snapshot.notes.find((record) => record.id === noteToCascade.id)?.deletedAt,
      ).not.toBeNull();
      expect(
        snapshot.highlights.find((record) => record.id === highlight.id)?.deletedAt,
      ).toBeNull();
      expect(snapshot.notes.find((record) => record.id === note.id)?.deletedAt).toBeNull();

      const globalPronunciation = await harness.mutateAndSync<PronunciationEntry>({
        method: "createPronunciationEntry",
        input: { phrase: "Siobhan", respelling: "Shiv-awn" },
      });
      await harness.mutateAndSync({
        method: "updatePronunciationEntry",
        entryId: globalPronunciation.id,
        patch: { respelling: "Shiv-awn-n" },
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.pronunciationEntries.find((record) => record.id === globalPronunciation.id),
      ).toMatchObject({ respelling: "Shiv-awn-n", deletedAt: null });
      const renamedPronunciation = await harness.mutateAndSync<PronunciationEntry>({
        method: "updatePronunciationEntry",
        entryId: globalPronunciation.id,
        patch: {
          phrase: "Siobhan Ní Bhriain",
          respelling: "Shiv-awn nee vree-an",
        },
      });
      expect(renamedPronunciation.id).not.toBe(globalPronunciation.id);
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.pronunciationEntries.find((record) => record.id === globalPronunciation.id)
          ?.deletedAt,
      ).not.toBeNull();
      expect(
        snapshot.pronunciationEntries.find((record) => record.id === renamedPronunciation.id),
      ).toMatchObject({
        phrase: "Siobhan Ní Bhriain",
        respelling: "Shiv-awn nee vree-an",
        deletedAt: null,
      });
      await harness.mutateAndSync({
        method: "deletePronunciationEntry",
        entryId: renamedPronunciation.id,
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.pronunciationEntries.find((record) => record.id === renamedPronunciation.id)
          ?.deletedAt,
      ).not.toBeNull();
      const bookPronunciation = await harness.mutateAndSync<PronunciationEntry>({
        method: "createPronunciationEntry",
        input: { phrase: "Oneiric", respelling: "oh-nye-rik", bookId: DEFAULT_BOOK_ID },
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.pronunciationEntries.find((record) => record.id === bookPronunciation.id),
      ).toMatchObject({ bookId: DEFAULT_BOOK_ID, deletedAt: null });

      await harness.mutateAndSync({
        method: "updateNarrationSettings",
        bookId: DEFAULT_BOOK_ID,
        patch: {
          providerId: "kokoro-tts",
          modelId: "mlx-community/Kokoro-82M-bf16",
          voiceId: "af_heart",
          speed: 1.25,
        },
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.narrationSettings.find((record) => record.id === DEFAULT_BOOK_ID),
      ).toMatchObject({
        providerId: "kokoro-tts",
        voiceId: "af_heart",
        speed: 1.25,
        deletedAt: null,
      });
      await harness.mutateAndSync({
        method: "clearNarrationSetting",
        bookId: DEFAULT_BOOK_ID,
        field: "voice",
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.narrationSettings.find((record) => record.id === DEFAULT_BOOK_ID),
      ).toMatchObject({ voiceId: null, speed: 1.25, deletedAt: null });
      await harness.mutateAndSync({
        method: "resetNarrationSettings",
        bookId: DEFAULT_BOOK_ID,
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.narrationSettings.find((record) => record.id === DEFAULT_BOOK_ID)?.deletedAt,
      ).not.toBeNull();

      await harness.mutateAndSync({
        method: "updateNarrationSettings",
        bookId: DEFAULT_BOOK_ID,
        patch: {
          providerId: "kokoro-tts",
          modelId: "mlx-community/Kokoro-82M-bf16",
          voiceId: "af_heart",
          speed: 1.15,
        },
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.narrationSettings.find((record) => record.id === DEFAULT_BOOK_ID),
      ).toMatchObject({
        providerId: "kokoro-tts",
        voiceId: "af_heart",
        speed: 1.15,
        deletedAt: null,
      });

      await harness.mutateAndSync({
        method: "saveSpokenPlace",
        bookId: DEFAULT_BOOK_ID,
        input: {
          cfi: "epubcfi(/6/4!/4/2/1:0)",
          quote: "Inhabited space.",
          sectionIndex: 1,
        },
      });
      snapshot = harness.readOwnSnapshot();
      expect(snapshot.spokenPlaces.find((record) => record.id === DEFAULT_BOOK_ID)).toMatchObject({
        cfi: "epubcfi(/6/4!/4/2/1:0)",
        sectionIndex: 1,
        deletedAt: null,
      });
      await harness.mutateAndSync({
        method: "clearSpokenPlace",
        bookId: DEFAULT_BOOK_ID,
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.spokenPlaces.find((record) => record.id === DEFAULT_BOOK_ID)?.deletedAt,
      ).not.toBeNull();

      const retainedSpokenCfi = "epubcfi(/6/4!/4/6/1:0)";
      await harness.mutateAndSync({
        method: "updateNarrationSettings",
        bookId: DEFAULT_BOOK_ID,
        patch: {
          providerId: "kokoro-tts",
          modelId: "mlx-community/Kokoro-82M-bf16",
          voiceId: "af_heart",
          speed: 1.2,
        },
      });
      await harness.mutateAndSync({
        method: "saveSpokenPlace",
        bookId: DEFAULT_BOOK_ID,
        input: {
          cfi: retainedSpokenCfi,
          quote: "Retained spoken place.",
          sectionIndex: 2,
        },
      });
      snapshot = harness.readOwnSnapshot();
      expect(
        snapshot.narrationSettings.find((record) => record.id === DEFAULT_BOOK_ID),
      ).toMatchObject({ voiceId: "af_heart", speed: 1.2, deletedAt: null });
      expect(snapshot.spokenPlaces.find((record) => record.id === DEFAULT_BOOK_ID)).toMatchObject({
        cfi: retainedSpokenCfi,
        sectionIndex: 2,
        deletedAt: null,
      });

      const snapshotBeforeFormatting = harness.readRemoteSnapshot(harness.repo.deviceId);
      await callLibraryRpc({ method: "updateReaderFormatting", patch: { fontSizePx: 22 } });
      await callLibraryRpc({ method: "resetReaderFormatting" });
      expect(harness.timers.scheduled.size).toBe(0);
      await harness.syncNow();
      expect(harness.readRemoteSnapshot(harness.repo.deviceId)).toBe(snapshotBeforeFormatting);

      await harness.mutateAndSync({
        method: "updateCollection",
        collectionId: "col-remote",
        input: { name: "Remote Collection Updated Locally" },
      });
      snapshot = harness.readOwnSnapshot();
      expect(snapshot.collections.find((record) => record.id === "col-remote")).toMatchObject({
        name: "Remote Collection Updated Locally",
        deletedAt: null,
      });
      expect(harness.readRemoteSnapshot(REMOTE_DEVICE)).toBe(remoteDeviceSnapshotBefore);
      await harness.syncNow();
      expect(harness.readRemoteSnapshot(REMOTE_DEVICE)).toBe(remoteDeviceSnapshotBefore);
      expect(
        harness.readOwnSnapshot().collections.find((record) => record.id === "col-remote")?.name,
      ).toBe("Remote Collection Updated Locally");

      const remoteEpubBeforeRemove = harness.remoteEpubBytes(initialEpubSha);
      const remoteInitialCoverBeforeRemove = harness.remoteCoverBytes(initialCoverSha, "png");
      const remoteReplacementCoverBeforeRemove = harness.remoteCoverBytes(
        replacementCoverSha,
        "png",
      );
      await harness.mutateAndSync({
        method: "removeBooks",
        bookIds: [DEFAULT_BOOK_ID],
      });
      snapshot = harness.readOwnSnapshot();
      const removedBook = snapshot.books.find((record) => record.id === DEFAULT_BOOK_ID);
      expect(removedBook?.deletedAt).not.toBeNull();
      expect(removedBook?.updatedAt).toBe(removedBook?.deletedAt);
      expect(
        snapshot.bookCollections.find((record) => record.id === `${DEFAULT_BOOK_ID}::${colA.id}`)
          ?.deletedAt,
      ).not.toBeNull();
      expect(
        snapshot.highlights.find((record) => record.id === highlight.id)?.deletedAt,
      ).not.toBeNull();
      expect(snapshot.notes.find((record) => record.id === note.id)?.deletedAt).not.toBeNull();
      expect(
        snapshot.pronunciationEntries.find((record) => record.id === bookPronunciation.id)
          ?.deletedAt,
      ).not.toBeNull();
      expect(
        snapshot.narrationSettings.find((record) => record.id === DEFAULT_BOOK_ID)?.deletedAt,
      ).not.toBeNull();
      expect(
        snapshot.spokenPlaces.find((record) => record.id === DEFAULT_BOOK_ID)?.deletedAt,
      ).not.toBeNull();
      expect(snapshot.collections.find((record) => record.id === colA.id)).toMatchObject({
        deletedAt: null,
      });
      expect(harness.remoteEpubBytes(initialEpubSha)).toEqual(remoteEpubBeforeRemove);
      expect(harness.remoteCoverBytes(initialCoverSha, "png")).toEqual(
        remoteInitialCoverBeforeRemove,
      );
      expect(harness.remoteCoverBytes(replacementCoverSha, "png")).toEqual(
        remoteReplacementCoverBeforeRemove,
      );
      expect(harness.readRemoteSnapshot(REMOTE_DEVICE)).toBe(remoteDeviceSnapshotBefore);
      if (harness.driveClient) {
        expect(harness.driveClient.items.size).toBeGreaterThan(0);
      }

      const restoredBooks = await harness.mutateAndSync<Book[]>({
        method: "undoLastBookRemoval",
      });
      expect(restoredBooks.map((book) => book.id)).toEqual([DEFAULT_BOOK_ID]);
      snapshot = harness.readOwnSnapshot();
      expect(snapshot.books.find((record) => record.id === DEFAULT_BOOK_ID)).toMatchObject({
        title: updatedTitle,
        deletedAt: null,
      });
      expect(
        snapshot.bookCollections.find((record) => record.id === `${DEFAULT_BOOK_ID}::${colA.id}`)
          ?.deletedAt,
      ).toBeNull();
      expect(
        snapshot.highlights.find((record) => record.id === highlight.id)?.deletedAt,
      ).toBeNull();
      expect(snapshot.notes.find((record) => record.id === note.id)?.deletedAt).toBeNull();
      expect(
        snapshot.pronunciationEntries.find((record) => record.id === bookPronunciation.id)
          ?.deletedAt,
      ).toBeNull();
      expect(
        snapshot.narrationSettings.find((record) => record.id === DEFAULT_BOOK_ID),
      ).toMatchObject({ voiceId: "af_heart", speed: 1.2, deletedAt: null });
      expect(snapshot.spokenPlaces.find((record) => record.id === DEFAULT_BOOK_ID)).toMatchObject({
        cfi: retainedSpokenCfi,
        sectionIndex: 2,
        deletedAt: null,
      });
      expect(harness.remoteEpubBytes(initialEpubSha)).toEqual(remoteEpubBeforeRemove);
      expect(harness.remoteCoverBytes(replacementCoverSha, "png")).toEqual(
        remoteReplacementCoverBeforeRemove,
      );
    },
  );

  it.each(PROVIDERS)(
    "supports pause/resume, Sync now, restart persistence, and non-destructive disconnect for %s",
    async (kind) => {
      const harness = await openHarness(kind);
      await harness.connect();
      const deviceId = harness.repo.deviceId;
      const canonicalFolder = harness.folderPath !== null ? realpathSync(harness.folderPath) : null;
      const initialBook = harness
        .readOwnSnapshot()
        .books.find((record) => record.id === DEFAULT_BOOK_ID);
      const epubSha = initialBook?.epubSha256 ?? "";
      const epubBytes = harness.remoteEpubBytes(epubSha);
      expect(epubBytes).not.toBeNull();

      const paused = await harness.engine.setSyncPaused(true);
      expect(paused.phase).toBe("paused");
      const ownBeforePausedMutation = harness.readRemoteSnapshot(deviceId);
      await callLibraryRpc({
        method: "createCollection",
        input: { name: "Paused Collection" },
      });
      expect(harness.timers.scheduled.size).toBe(0);
      await expect(harness.syncNow()).resolves.toMatchObject({ phase: "paused" });
      expect(harness.readRemoteSnapshot(deviceId)).toBe(ownBeforePausedMutation);

      const resumed = await harness.engine.setSyncPaused(false);
      expect(resumed).toMatchObject({ phase: "synced", errorReason: null });
      expect(harness.readOwnSnapshot().collections.map((record) => record.name)).toContain(
        "Paused Collection",
      );

      await callLibraryRpc({
        method: "createCollection",
        input: { name: "Immediate Collection" },
      });
      expect(harness.timers.scheduled.size).toBe(1);
      const immediateState = await harness.syncNow();
      expect(immediateState).toMatchObject({ phase: "synced", pendingCount: 0 });
      expect(harness.timers.scheduled.size).toBe(0);
      expect(harness.readOwnSnapshot().collections.map((record) => record.name)).toEqual(
        expect.arrayContaining(["Paused Collection", "Immediate Collection"]),
      );

      await harness.restart();
      expect(harness.repo.deviceId).toBe(deviceId);
      const restartedState = harness.engine.getSyncState();
      if (kind === "icloud-folder") {
        expect(restartedState).toEqual({
          phase: "synced",
          connectedFolderPath: canonicalFolder,
          lastSyncedAt: FIXED_NOW,
          pendingCount: 0,
          errorReason: null,
        });
        expect(harness.settings.get().storage).toMatchObject({
          syncFolderPath: canonicalFolder,
          syncPaused: false,
          lastSyncedAt: FIXED_NOW,
        });
      } else {
        expect(restartedState).toEqual({
          phase: "synced",
          connectedFolderPath: null,
          connectedProvider: "google-drive",
          lastSyncedAt: FIXED_NOW,
          pendingCount: 0,
          errorReason: null,
        });
        expect(harness.settings.get().storage).toMatchObject({
          syncFolderPath: null,
          syncProvider: "google-drive",
          googleDriveConnection: { connectedAt: FIXED_NOW },
          syncPaused: false,
          lastSyncedAt: FIXED_NOW,
        });
      }
      const startedState = await harness.startAndAwaitSync();
      expect(startedState).toMatchObject({ phase: "synced", errorReason: null });

      await harness.mutateAndSync({
        method: "createCollection",
        input: { name: "After Restart" },
      });
      expect(harness.readOwnSnapshot().collections.map((record) => record.name)).toContain(
        "After Restart",
      );
      expect(harness.remoteEpubBytes(epubSha)).toEqual(epubBytes);

      const disconnected = await harness.engine.disconnectSyncFolder();
      expect(disconnected.phase).toBe("not-connected");
      expect(harness.readRemoteSnapshot(deviceId)).not.toBeNull();
      expect(harness.readRemoteSnapshot(deviceId)).toContain("After Restart");
      expect(harness.remoteEpubBytes(epubSha)).toEqual(epubBytes);
      const collections = (await callLibraryRpc({ method: "listCollections" })) as Collection[];
      expect(collections.map((collection) => collection.name)).toContain("After Restart");
      if (kind === "icloud-folder") {
        expect(harness.settings.get().storage.syncFolderPath).toBeNull();
      } else {
        expect(harness.settings.get().storage.syncProvider).toBeNull();
        expect(harness.settings.get().storage.googleDriveConnection).toBeNull();
      }
      await expect(harness.engine.syncNow()).resolves.toMatchObject({ phase: "not-connected" });
    },
  );

  it.each(PROVIDERS)(
    "refuses newer-format remote snapshots read-only and recovers after removal for %s",
    async (kind) => {
      const harness = await openHarness(kind);
      await harness.connect();
      const ownSnapshotBefore = harness.readRemoteSnapshot(harness.repo.deviceId);
      harness.writeRemoteSnapshot(
        REMOTE_DEVICE,
        JSON.stringify({
          formatVersion: 7,
          writerDeviceId: REMOTE_DEVICE,
          appVersion: "0.2.0",
          exportedAt: FIXED_NOW,
          records: emptyRecords(),
        }),
      );

      await callLibraryRpc({
        method: "createCollection",
        input: { name: "Blocked Collection" },
      });
      expect(harness.timers.scheduled.size).toBe(1);
      const blocked = await harness.fireDebouncedSync();
      expect(blocked).toMatchObject({
        phase: "error",
        errorReason: "newer-format",
        lastSyncedAt: FIXED_NOW,
      });
      expect(harness.readRemoteSnapshot(harness.repo.deviceId)).toBe(ownSnapshotBefore);
      expect(harness.readRemoteSnapshot(REMOTE_DEVICE)).not.toBeNull();
      const localCollections = (await callLibraryRpc({
        method: "listCollections",
      })) as Collection[];
      expect(localCollections.map((collection) => collection.name)).toContain("Blocked Collection");

      harness.removeRemoteSnapshot(REMOTE_DEVICE);
      const recovered = await harness.syncNow();
      expect(recovered).toMatchObject({
        phase: "synced",
        errorReason: null,
        lastSyncedAt: FIXED_NOW,
      });
      expect(harness.readOwnSnapshot().collections.map((collection) => collection.name)).toContain(
        "Blocked Collection",
      );
    },
  );

  it.each(PROVIDERS)(
    "merges valid remote snapshots while reporting corrupt remote files and retries cleanly for %s",
    async (kind) => {
      const harness = await openHarness(kind);
      await harness.connect();
      harness.writeRemoteSnapshot("device-bad", "{not-valid-json");
      const validRemote = emptyRecords();
      validRemote.collections = [
        makeRemoteCollection("col-merged-remote", "Merged Remote", "2020-01-01T00:00:02.000Z"),
      ];
      const validRemoteText = makeSnapshotText("device-good", validRemote);
      harness.writeRemoteSnapshot("device-good", validRemoteText);

      const outcome = await harness.syncNow();
      expect(outcome).toMatchObject({
        phase: "error",
        errorReason: "corrupt-remote",
        lastSyncedAt: FIXED_NOW,
      });
      const mergedCollections = (await callLibraryRpc({
        method: "listCollections",
      })) as Collection[];
      expect(mergedCollections.map((collection) => collection.id)).toContain("col-merged-remote");
      expect(harness.readOwnSnapshot().collections.map((collection) => collection.id)).toContain(
        "col-merged-remote",
      );
      expect(harness.readRemoteSnapshot("device-good")).toBe(validRemoteText);

      harness.removeRemoteSnapshot("device-bad");
      const recovered = await harness.syncNow();
      expect(recovered).toMatchObject({
        phase: "synced",
        errorReason: null,
        lastSyncedAt: FIXED_NOW,
      });
      expect(harness.readRemoteSnapshot("device-good")).toBe(validRemoteText);
      expect(harness.readOwnSnapshot().collections.map((collection) => collection.id)).toContain(
        "col-merged-remote",
      );
    },
  );

  it.each(PROVIDERS)(
    "propagates EPUB and cover blobs with SHA-256 verification, pending counts, and download retry for %s",
    async (kind) => {
      const downloadBytes = new TextEncoder().encode("remote-download-epub");
      const downloadSha = sha256Hex(downloadBytes);
      const missingBytes = new TextEncoder().encode("remote-missing-epub");
      const missingSha = sha256Hex(missingBytes);
      const harness = await openHarness(kind, (blobStore) => {
        const seed = createDefaultSeed(blobStore);
        return {
          ...seed,
          books: [
            ...(seed.books ?? []),
            createSeedBook({
              id: "book-download",
              title: "Download Book",
              epubSha256: downloadSha,
              coverSha256: null,
              coverExt: null,
            }),
            createSeedBook({
              id: "book-missing",
              title: "Missing Blob Book",
              epubSha256: missingSha,
              coverSha256: null,
              coverExt: null,
            }),
          ],
        };
      });
      harness.writeRemoteEpub(downloadSha, new TextEncoder().encode("corrupt-download-bytes"));

      await harness.connect();
      expect(harness.engine.getSyncState()).toMatchObject({ phase: "synced", pendingCount: 2 });
      expect(harness.localEpubBytes(downloadSha)).toBeNull();
      expect(harness.localEpubBytes(missingSha)).toBeNull();

      const defaultBook = harness
        .readOwnSnapshot()
        .books.find((record) => record.id === DEFAULT_BOOK_ID);
      const defaultEpubSha = defaultBook?.epubSha256 ?? "";
      const defaultCoverSha = defaultBook?.coverSha256 ?? "";
      const defaultEpub = harness.remoteEpubBytes(defaultEpubSha);
      const defaultCover = harness.remoteCoverBytes(defaultCoverSha, "png");
      expect(defaultEpub).not.toBeNull();
      expect(defaultCover).not.toBeNull();
      expect(sha256Hex(defaultEpub as Uint8Array)).toBe(defaultEpubSha);
      expect(sha256Hex(defaultCover as Uint8Array)).toBe(defaultCoverSha);

      harness.writeRemoteEpub(downloadSha, downloadBytes);
      const afterDownload = await harness.syncNow();
      expect(afterDownload).toMatchObject({ phase: "synced", pendingCount: 1 });
      expect(harness.localEpubBytes(downloadSha)).toEqual(downloadBytes);
      expect(sha256Hex(harness.localEpubBytes(downloadSha) as Uint8Array)).toBe(downloadSha);
      expect(harness.localEpubBytes(missingSha)).toBeNull();

      harness.writeRemoteEpub(missingSha, missingBytes);
      const afterMissing = await harness.syncNow();
      expect(afterMissing).toMatchObject({ phase: "synced", pendingCount: 0 });
      expect(harness.localEpubBytes(missingSha)).toEqual(missingBytes);
      expect(sha256Hex(harness.localEpubBytes(missingSha) as Uint8Array)).toBe(missingSha);

      const uploadsBefore = harness.driveClient?.count("upload") ?? 0;
      const blobWritesBefore = harness.blobWriteOperations().length;
      const skipped = await harness.syncNow();
      expect(skipped).toMatchObject({ phase: "synced", pendingCount: 0 });
      expect(harness.driveClient?.count("upload") ?? uploadsBefore).toBe(uploadsBefore);
      expect(harness.blobWriteOperations().length).toBe(blobWritesBefore);
    },
  );

  it.each(PROVIDERS)(
    "isolates a cover blob upload failure and retries on a later sync for %s",
    async (kind) => {
      const harness = await openHarness(kind);
      await harness.connect();
      const initialBook = harness
        .readOwnSnapshot()
        .books.find((record) => record.id === DEFAULT_BOOK_ID);
      const initialCoverSha = initialBook?.coverSha256 ?? "";
      const initialCoverBytes = harness.remoteCoverBytes(initialCoverSha, "png");
      expect(initialCoverBytes).not.toBeNull();

      const replacementBytes = new TextEncoder().encode("retryable-cover-bytes");
      const replacementSha = sha256Hex(replacementBytes);
      if (harness.folderPath !== null) {
        harness.fsHook = (method, args) => {
          const path = typeof args[0] === "string" ? args[0] : "";
          if (
            method === "writeFile" &&
            path.includes("/Tranquility/blobs/covers/") &&
            path.endsWith(".tmp")
          ) {
            throw new ProviderFsError("EIO", "simulated upload failure");
          }
        };
      }
      if (harness.driveClient) {
        harness.driveClient.failNext(
          "upload",
          new GoogleDriveApiError("unavailable", "EIO", "simulated upload failure"),
        );
      }

      await callLibraryRpc({
        method: "updateBook",
        bookId: DEFAULT_BOOK_ID,
        patch: {
          cover: { bytesBase64: Buffer.from(replacementBytes).toString("base64"), ext: "png" },
        },
      });
      expect(harness.timers.scheduled.size).toBe(1);
      const failedUploadOutcome = await harness.fireDebouncedSync();
      expect(failedUploadOutcome).toMatchObject({ phase: "synced", pendingCount: 1 });
      expect(harness.remoteCoverBytes(replacementSha, "png")).toBeNull();
      expect(harness.localCoverBytes(replacementSha, "png")).toEqual(replacementBytes);
      expect(harness.remoteCoverBytes(initialCoverSha, "png")).toEqual(initialCoverBytes);

      if (harness.folderPath !== null) {
        harness.fsHook = null;
      }
      const retried = await harness.syncNow();
      expect(retried).toMatchObject({ phase: "synced", pendingCount: 0 });
      expect(harness.remoteCoverBytes(replacementSha, "png")).toEqual(replacementBytes);
      expect(sha256Hex(harness.remoteCoverBytes(replacementSha, "png") as Uint8Array)).toBe(
        replacementSha,
      );
      expect(harness.remoteCoverBytes(initialCoverSha, "png")).toEqual(initialCoverBytes);
    },
  );
});
