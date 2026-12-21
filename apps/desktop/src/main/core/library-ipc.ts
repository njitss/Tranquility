import {
  type ImportEpubBatchResult,
  type LibraryChangeEvent,
  type LibraryRepository,
  type LibraryRpcRequest,
  LibraryRpcRequestSchema,
} from "@tranquility/shared";

type RequestOf<M extends LibraryRpcRequest["method"]> = Extract<LibraryRpcRequest, { method: M }>;

interface DispatchEntry<M extends LibraryRpcRequest["method"]> {
  execute: (repo: LibraryRepository, req: RequestOf<M>) => Promise<unknown>;
  changeEvent?: (req: RequestOf<M>, result: unknown) => LibraryChangeEvent | null;
}

const DISPATCH_TABLE: { [M in LibraryRpcRequest["method"]]: DispatchEntry<M> } = {
  listBooks: { execute: (repo, req) => repo.listBooks(req.query) },
  getBook: { execute: (repo, req) => repo.getBook(req.bookId) },
  listCollections: { execute: (repo) => repo.listCollections() },
  createCollection: {
    execute: (repo, req) => repo.createCollection(req.input),
    changeEvent: () => ({ kind: "library" }),
  },
  renameCollection: {
    execute: (repo, req) => repo.renameCollection(req.collectionId, req.input),
    changeEvent: () => ({ kind: "library" }),
  },
  moveCollection: {
    execute: (repo, req) => repo.moveCollection(req.collectionId, req.input),
    changeEvent: () => ({ kind: "library" }),
  },
  deleteCollection: {
    execute: (repo, req) => repo.deleteCollection(req.collectionId),
    changeEvent: () => ({ kind: "library" }),
  },
  assignBookToCollection: {
    execute: (repo, req) => repo.assignBookToCollection(req.bookId, req.collectionId),
    changeEvent: (req) => ({ kind: "library", bookId: req.bookId }),
  },
  assignBooksToCollection: {
    execute: (repo, req) => repo.assignBooksToCollection(req.bookIds, req.collectionId),
    changeEvent: () => ({ kind: "library" }),
  },
  unassignBookFromCollection: {
    execute: (repo, req) => repo.unassignBookFromCollection(req.bookId, req.collectionId),
    changeEvent: (req) => ({ kind: "library", bookId: req.bookId }),
  },
  unassignBooksFromCollection: {
    execute: (repo, req) => repo.unassignBooksFromCollection(req.bookIds, req.collectionId),
    changeEvent: () => ({ kind: "library" }),
  },
  updateBook: {
    execute: (repo, req) => repo.updateBook(req.bookId, req.patch),
    changeEvent: (req) => ({ kind: "library", bookId: req.bookId }),
  },
  removeBook: {
    execute: (repo, req) => repo.removeBook(req.bookId),
    changeEvent: (req) => ({ kind: "library", bookId: req.bookId }),
  },
  removeBooks: {
    execute: (repo, req) => repo.removeBooks(req.bookIds),
    changeEvent: () => ({ kind: "library" }),
  },
  undoLastBookRemoval: {
    execute: (repo) => repo.undoLastBookRemoval(),
    changeEvent: (_req, result) =>
      Array.isArray(result) && result.length > 0 ? { kind: "library" } : null,
  },
  updateReadingProgress: {
    execute: (repo, req) => repo.updateReadingProgress(req.bookId, req.progress),
    changeEvent: (req) => ({ kind: "library", bookId: req.bookId }),
  },
  getReaderFormatting: { execute: (repo) => repo.getReaderFormatting() },
  updateReaderFormatting: {
    execute: (repo, req) => repo.updateReaderFormatting(req.patch),
    changeEvent: () => ({ kind: "formatting" }),
  },
  resetReaderFormatting: {
    execute: (repo) => repo.resetReaderFormatting(),
    changeEvent: () => ({ kind: "formatting" }),
  },
  listAnnotations: { execute: (repo, req) => repo.listAnnotations(req.bookId) },
  listHighlightPalette: { execute: (repo) => repo.listHighlightPalette() },
  createHighlightPaletteEntry: {
    execute: (repo, req) => repo.createHighlightPaletteEntry(req.input),
    changeEvent: () => ({ kind: "palette" }),
  },
  updateHighlightPaletteEntry: {
    execute: (repo, req) => repo.updateHighlightPaletteEntry(req.id, req.patch),
    changeEvent: () => ({ kind: "palette" }),
  },
  deleteHighlightPaletteEntry: {
    execute: (repo, req) => repo.deleteHighlightPaletteEntry(req.id, req.options),
    changeEvent: (_req, result) => {
      const status = (result as { status?: string }).status;
      return status === "deleted" || status === "reassigned" ? { kind: "palette" } : null;
    },
  },
  createHighlight: {
    execute: (repo, req) => repo.createHighlight(req.input),
    changeEvent: (req) => ({ kind: "annotations", bookId: req.input.bookId }),
  },
  updateHighlight: {
    execute: (repo, req) => repo.updateHighlight(req.highlightId, req.patch),
    changeEvent: (_req, result) => ({
      kind: "annotations",
      bookId: (result as { bookId: string }).bookId,
    }),
  },
  deleteHighlight: {
    execute: (repo, req) => repo.deleteHighlight(req.highlightId),
    changeEvent: () => ({ kind: "annotations" }),
  },
  createNote: {
    execute: (repo, req) => repo.createNote(req.input),
    changeEvent: (req) => ({ kind: "annotations", bookId: req.input.bookId }),
  },
  updateNote: {
    execute: (repo, req) => repo.updateNote(req.noteId, req.patch),
    changeEvent: (_req, result) => ({
      kind: "annotations",
      bookId: (result as { bookId: string }).bookId,
    }),
  },
  deleteNote: {
    execute: (repo, req) => repo.deleteNote(req.noteId),
    changeEvent: () => ({ kind: "annotations" }),
  },
  createBookmark: {
    execute: (repo, req) => repo.createBookmark(req.input),
    changeEvent: (req) => ({ kind: "annotations", bookId: req.input.bookId }),
  },
  updateBookmark: {
    execute: (repo, req) => repo.updateBookmark(req.bookmarkId, req.patch),
    changeEvent: (_req, result) => ({
      kind: "annotations",
      bookId: (result as { bookId: string }).bookId,
    }),
  },
  deleteBookmark: {
    execute: (repo, req) => repo.deleteBookmark(req.bookmarkId),
    changeEvent: () => ({ kind: "annotations" }),
  },
  listPronunciationEntries: { execute: (repo, req) => repo.listPronunciationEntries(req.bookId) },
  createPronunciationEntry: {
    execute: (repo, req) => repo.createPronunciationEntry(req.input),
    changeEvent: () => ({ kind: "pronunciation" }),
  },
  updatePronunciationEntry: {
    execute: (repo, req) => repo.updatePronunciationEntry(req.entryId, req.patch),
    changeEvent: () => ({ kind: "pronunciation" }),
  },
  deletePronunciationEntry: {
    execute: (repo, req) => repo.deletePronunciationEntry(req.entryId),
    changeEvent: () => ({ kind: "pronunciation" }),
  },
  getNarrationSettings: {
    execute: (repo, req) => repo.getNarrationSettings(req.bookId),
  },
  updateNarrationSettings: {
    execute: (repo, req) => repo.updateNarrationSettings(req.bookId, req.patch),
    changeEvent: (req) => ({ kind: "narration", bookId: req.bookId }),
  },
  clearNarrationSetting: {
    execute: (repo, req) => repo.clearNarrationSetting(req.bookId, req.field),
    changeEvent: (req) => ({ kind: "narration", bookId: req.bookId }),
  },
  resetNarrationSettings: {
    execute: (repo, req) => repo.resetNarrationSettings(req.bookId),
    changeEvent: (req) => ({ kind: "narration", bookId: req.bookId }),
  },
  getSpokenPlace: { execute: (repo, req) => repo.getSpokenPlace(req.bookId) },
  saveSpokenPlace: {
    execute: (repo, req) => repo.saveSpokenPlace(req.bookId, req.input),
    changeEvent: (req) => ({ kind: "spokenPlace", bookId: req.bookId }),
  },
  clearSpokenPlace: {
    execute: (repo, req) => repo.clearSpokenPlace(req.bookId),
    changeEvent: (req) => ({ kind: "spokenPlace", bookId: req.bookId }),
  },
  importEpub: {
    execute: (repo, req) => repo.importEpub(req.filePath),
    changeEvent: (_req, result) => {
      const res = result as { status?: string; book?: { id: string } };
      if ((res.status === "imported" || res.status === "restored") && res.book) {
        return { kind: "library", bookId: res.book.id };
      }
      return null;
    },
  },
  importEpubs: {
    execute: (repo, req) => repo.importEpubs(req.filePaths),
    changeEvent: (_req, result) => {
      const res = result as ImportEpubBatchResult;
      if (
        res.status === "completed" &&
        res.results.some((item) => item.status === "imported" || item.status === "restored")
      ) {
        return { kind: "library" };
      }
      return null;
    },
  },
  lookupDefinition: { execute: (repo, req) => repo.lookupDefinition(req.term) },
};

async function executeLibraryRpc<M extends LibraryRpcRequest["method"]>(
  repository: LibraryRepository,
  request: RequestOf<M>,
  onChanged: (event: LibraryChangeEvent) => void,
): Promise<unknown> {
  const entry = DISPATCH_TABLE[request.method];
  const result = await entry.execute(repository, request);
  const event = entry.changeEvent?.(request, result);
  if (event) {
    onChanged(event);
  }
  return result;
}

/**
 * Validates a Library RPC payload, executes it against the host repository, and emits change events on mutations.
 */
export function dispatchLibraryRpc(
  repository: LibraryRepository,
  rawRequest: unknown,
  onChanged: (event: LibraryChangeEvent) => void,
): Promise<unknown> {
  const request = LibraryRpcRequestSchema.parse(rawRequest);
  return executeLibraryRpc(repository, request, onChanged);
}
