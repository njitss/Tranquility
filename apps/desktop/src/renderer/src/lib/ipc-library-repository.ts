import type {
  Annotation,
  Book,
  Bookmark,
  Collection,
  CreateBookmarkInput,
  CreateCollectionInput,
  CreateHighlightInput,
  CreateHighlightPaletteEntryInput,
  CreateNoteInput,
  CreatePronunciationEntryInput,
  DefinitionLookupResult,
  DeleteHighlightPaletteEntryOptions,
  Highlight,
  HighlightPaletteDeleteResult,
  HighlightPaletteEntry,
  ImportEpubBatchResult,
  ImportEpubResult,
  LibraryRepository,
  LibraryRpcRequest,
  ListBooksQuery,
  MoveCollectionInput,
  NarrationSettings,
  NarrationSettingsField,
  Note,
  PartialReaderFormatting,
  PronunciationEntry,
  ReaderFormatting,
  SaveSpokenPlaceInput,
  SpokenPlace,
  TranquilityBridge,
  UpdateBookInput,
  UpdateBookmarkInput,
  UpdateCollectionInput,
  UpdateHighlightInput,
  UpdateHighlightPaletteEntryInput,
  UpdateNarrationSettingsInput,
  UpdateNoteInput,
  UpdatePronunciationEntryInput,
  UpdateReadingProgressInput,
} from "@tranquility/shared";

export type LibraryIpcBridge = Pick<TranquilityBridge, "libraryCall" | "onLibraryChanged">;

/**
 * Constructs a renderer-side LibraryRepository adapter backed by the Electron preload IPC bridge.
 */
export function createIpcLibraryRepository(bridge: LibraryIpcBridge): LibraryRepository {
  const call = <T>(request: LibraryRpcRequest): Promise<T> => {
    if (!bridge.libraryCall) {
      return Promise.reject(new Error("TranquilityBridge.libraryCall is unavailable"));
    }
    return bridge.libraryCall(request) as Promise<T>;
  };

  return {
    listBooks: (query?: ListBooksQuery) => call<Book[]>({ method: "listBooks", query }),
    getBook: (bookId: string) => call<Book | null>({ method: "getBook", bookId }),
    listCollections: () => call<Collection[]>({ method: "listCollections" }),
    createCollection: (input: CreateCollectionInput) =>
      call<Collection>({ method: "createCollection", input }),
    renameCollection: (collectionId: string, input: UpdateCollectionInput) =>
      call<Collection>({ method: "renameCollection", collectionId, input }),
    moveCollection: (collectionId: string, input: MoveCollectionInput) =>
      call<Collection>({ method: "moveCollection", collectionId, input }),
    deleteCollection: (collectionId: string) =>
      call<void>({ method: "deleteCollection", collectionId }),
    assignBookToCollection: (bookId: string, collectionId: string) =>
      call<Book>({ method: "assignBookToCollection", bookId, collectionId }),
    assignBooksToCollection: (bookIds: readonly string[], collectionId: string) =>
      call<Book[]>({ method: "assignBooksToCollection", bookIds: [...bookIds], collectionId }),
    unassignBookFromCollection: (bookId: string, collectionId: string) =>
      call<Book>({ method: "unassignBookFromCollection", bookId, collectionId }),
    unassignBooksFromCollection: (bookIds: readonly string[], collectionId: string) =>
      call<Book[]>({ method: "unassignBooksFromCollection", bookIds: [...bookIds], collectionId }),
    updateBook: (bookId: string, patch: UpdateBookInput) =>
      call<Book>({ method: "updateBook", bookId, patch }),
    removeBook: (bookId: string) => call<void>({ method: "removeBook", bookId }),
    removeBooks: (bookIds: readonly string[]) =>
      call<void>({ method: "removeBooks", bookIds: [...bookIds] }),
    undoLastBookRemoval: () => call<Book[]>({ method: "undoLastBookRemoval" }),
    updateReadingProgress: (bookId: string, progress: UpdateReadingProgressInput) =>
      call<Book>({ method: "updateReadingProgress", bookId, progress }),
    getReaderFormatting: () => call<ReaderFormatting>({ method: "getReaderFormatting" }),
    updateReaderFormatting: (patch: PartialReaderFormatting) =>
      call<ReaderFormatting>({ method: "updateReaderFormatting", patch }),
    resetReaderFormatting: () => call<ReaderFormatting>({ method: "resetReaderFormatting" }),
    listAnnotations: (bookId: string) => call<Annotation[]>({ method: "listAnnotations", bookId }),
    listHighlightPalette: () => call<HighlightPaletteEntry[]>({ method: "listHighlightPalette" }),
    createHighlightPaletteEntry: (input: CreateHighlightPaletteEntryInput) =>
      call<HighlightPaletteEntry>({ method: "createHighlightPaletteEntry", input }),
    updateHighlightPaletteEntry: (id: string, patch: UpdateHighlightPaletteEntryInput) =>
      call<HighlightPaletteEntry>({ method: "updateHighlightPaletteEntry", id, patch }),
    deleteHighlightPaletteEntry: (id: string, options?: DeleteHighlightPaletteEntryOptions) =>
      call<HighlightPaletteDeleteResult>({
        method: "deleteHighlightPaletteEntry",
        id,
        options,
      }),
    createHighlight: (input: CreateHighlightInput) =>
      call<Highlight>({ method: "createHighlight", input }),
    updateHighlight: (highlightId: string, patch: UpdateHighlightInput) =>
      call<Highlight>({ method: "updateHighlight", highlightId, patch }),
    deleteHighlight: (highlightId: string) =>
      call<void>({ method: "deleteHighlight", highlightId }),
    createNote: (input: CreateNoteInput) => call<Note>({ method: "createNote", input }),
    updateNote: (noteId: string, patch: UpdateNoteInput) =>
      call<Note>({ method: "updateNote", noteId, patch }),
    deleteNote: (noteId: string) => call<void>({ method: "deleteNote", noteId }),
    createBookmark: (input: CreateBookmarkInput) =>
      call<Bookmark>({ method: "createBookmark", input }),
    updateBookmark: (bookmarkId: string, patch: UpdateBookmarkInput) =>
      call<Bookmark>({ method: "updateBookmark", bookmarkId, patch }),
    deleteBookmark: (bookmarkId: string) => call<void>({ method: "deleteBookmark", bookmarkId }),
    listPronunciationEntries: (bookId?: string | null) =>
      call<PronunciationEntry[]>({
        method: "listPronunciationEntries",
        ...(bookId !== undefined ? { bookId } : {}),
      }),
    createPronunciationEntry: (input: CreatePronunciationEntryInput) =>
      call<PronunciationEntry>({ method: "createPronunciationEntry", input }),
    updatePronunciationEntry: (entryId: string, patch: UpdatePronunciationEntryInput) =>
      call<PronunciationEntry>({ method: "updatePronunciationEntry", entryId, patch }),
    deletePronunciationEntry: (entryId: string) =>
      call<void>({ method: "deletePronunciationEntry", entryId }),
    getNarrationSettings: (bookId: string) =>
      call<NarrationSettings | null>({ method: "getNarrationSettings", bookId }),
    updateNarrationSettings: (bookId: string, patch: UpdateNarrationSettingsInput) =>
      call<NarrationSettings | null>({ method: "updateNarrationSettings", bookId, patch }),
    clearNarrationSetting: (bookId: string, field: NarrationSettingsField) =>
      call<NarrationSettings | null>({ method: "clearNarrationSetting", bookId, field }),
    resetNarrationSettings: (bookId: string) =>
      call<void>({ method: "resetNarrationSettings", bookId }),
    getSpokenPlace: (bookId: string) =>
      call<SpokenPlace | null>({ method: "getSpokenPlace", bookId }),
    saveSpokenPlace: (bookId: string, input: SaveSpokenPlaceInput) =>
      call<SpokenPlace>({ method: "saveSpokenPlace", bookId, input }),
    clearSpokenPlace: (bookId: string) => call<void>({ method: "clearSpokenPlace", bookId }),
    importEpub: (filePath?: string) => call<ImportEpubResult>({ method: "importEpub", filePath }),
    importEpubs: (filePaths?: string[]) =>
      call<ImportEpubBatchResult>({ method: "importEpubs", filePaths }),
    lookupDefinition: (term: string) =>
      call<DefinitionLookupResult>({ method: "lookupDefinition", term }),
  };
}
