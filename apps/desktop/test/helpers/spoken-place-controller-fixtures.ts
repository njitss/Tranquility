import type {
  EpubCfi,
  OverlayViewState,
  SpokenPlace,
  TTSControlRequest,
  TTSControlResponse,
  TTSSpeakRequest,
  TTSSpeakResponse,
} from "@tranquility/shared";
import type {
  ReadAloudReaderPort,
  ReadAloudSpokenPlacePort,
} from "../../src/renderer/src/views/reading-room/read-aloud-controller.js";

export function makeDoc(html: string, lang = "en"): Document {
  const doc = document.implementation.createHTMLDocument("Section");
  doc.documentElement.lang = lang;
  doc.body.innerHTML = html;
  return doc;
}

export function cfiForText(sectionIndex: number, text: string): EpubCfi {
  return `epubcfi(/6/${(sectionIndex + 1) * 2}!/4/${encodeURIComponent(text)})` as EpubCfi;
}

export function findTextNode(doc: Document, needle: string): Text {
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    if (node.textContent?.includes(needle)) {
      return node as Text;
    }
    node = walker.nextNode();
  }
  throw new Error(`Unable to find text node containing ${needle}`);
}

export function rangeForText(doc: Document, needle: string): Range {
  const node = findTextNode(doc, needle);
  const start = node.textContent?.indexOf(needle) ?? -1;
  if (start < 0) {
    throw new Error(`Unable to find text offset for ${needle}`);
  }
  const range = doc.createRange();
  range.setStart(node, start);
  range.setEnd(node, start + needle.length);
  return range;
}

export function createFakeReaderPort(
  sections: Array<{ html: string; lang?: string }>,
  bookLang = "en",
) {
  const docs = sections.map((s) => makeDoc(s.html, s.lang ?? bookLang));
  let currentIndex = 0;
  const visibleRanges = new Map<number, Range | null>();
  const highlighted: Array<{ sectionIndex: number; text: string | null; isLive: boolean }> = [];
  const scrolled: Array<{
    sectionIndex: number;
    text: string;
    cfi?: EpubCfi;
    isLive: boolean;
  }> = [];
  const persistedCfis: EpubCfi[] = [];

  const port: ReadAloudReaderPort = {
    getCurrentSection: () => {
      const doc = docs[currentIndex];
      if (!doc) {
        return null;
      }
      return {
        index: currentIndex,
        doc,
        language: doc.documentElement.lang || bookLang,
        totalSections: docs.length,
        visibleRange: visibleRanges.get(currentIndex) ?? null,
      };
    },
    getSectionCount: () => docs.length,
    getBookLanguage: () => bookLang,
    getCfiForRange: (sectionIndex, range) => cfiForText(sectionIndex, range.toString().trim()),
    setTransientHighlight: (sectionIndex, range) => {
      highlighted.push({
        sectionIndex,
        text: range ? range.toString().trim() : null,
        isLive: Boolean(range && range.startContainer.ownerDocument === docs[sectionIndex]),
      });
    },
    clearTransientHighlight: () => {
      highlighted.push({ sectionIndex: -1, text: null, isLive: false });
    },
    scrollToRange: async (sectionIndex, range, cfi) => {
      currentIndex = sectionIndex;
      scrolled.push({
        sectionIndex,
        text: range.toString().trim(),
        cfi,
        isLive: range.startContainer.ownerDocument === docs[sectionIndex],
      });
    },
    goToSection: async (sectionIndex) => {
      const doc = docs[sectionIndex];
      if (!doc) {
        return null;
      }
      currentIndex = sectionIndex;
      return {
        index: sectionIndex,
        doc,
        language: doc.documentElement.lang || bookLang,
      };
    },
    loadSectionDocument: async (sectionIndex) => {
      const source = sections[sectionIndex];
      if (!source) {
        return null;
      }
      const detached = makeDoc(source.html, source.lang ?? bookLang);
      return {
        doc: detached,
        language: detached.documentElement.lang || bookLang,
      };
    },
    persistProgress: (cfi) => {
      persistedCfis.push(cfi);
    },
  };

  return {
    port,
    docs,
    highlighted,
    scrolled,
    persistedCfis,
    setCurrentIndex: (index: number) => {
      currentIndex = index;
    },
    setVisibleRange: (sectionIndex: number, needle: string | null) => {
      const doc = docs[sectionIndex];
      if (!doc || needle === null) {
        visibleRanges.set(sectionIndex, null);
        return;
      }
      visibleRanges.set(sectionIndex, rangeForText(doc, needle));
    },
    currentIndex: () => currentIndex,
  };
}

export function createFakeTtsPort() {
  const speakCalls: TTSSpeakRequest[] = [];
  const controlCalls: TTSControlRequest[] = [];
  const sessionSentenceCounts = new Map<string, number>();
  let sessionCounter = 0;
  let nextSpeakError: Error | null = null;

  return {
    speakCalls,
    controlCalls,
    setNextSpeakError: (err: Error | null) => {
      nextSpeakError = err;
    },
    speak: async (req: TTSSpeakRequest): Promise<TTSSpeakResponse> => {
      speakCalls.push(req);
      if (nextSpeakError) {
        const err = nextSpeakError;
        nextSpeakError = null;
        throw err;
      }
      const sessionId =
        req.policy === "append" && req.session_id ? req.session_id : `sess-${++sessionCounter}`;
      const sentenceCount =
        req.policy === "append" ? (sessionSentenceCounts.get(sessionId) ?? 1) + 1 : 1;
      sessionSentenceCounts.set(sessionId, sentenceCount);
      return { session_id: sessionId, sentence_count: sentenceCount, status: "started" };
    },
    controlSpeech: async (req: TTSControlRequest): Promise<TTSControlResponse> => {
      controlCalls.push(req);
      return {
        session_id: req.session_id ?? "sess-1",
        status:
          req.action === "pause" ? "paused" : req.action === "resume" ? "speaking" : "cancelled",
        sentence_index: req.sentence_index ?? 0,
      };
    },
  };
}

export class FakeSpokenPlacePort implements ReadAloudSpokenPlacePort {
  stored: SpokenPlace | null;
  deferNextSave = false;
  readonly getCalls: string[] = [];
  readonly saveCalls: Array<{
    bookId: string;
    input: { cfi: EpubCfi; quote: string; sectionIndex: number };
  }> = [];
  readonly clearCalls: string[] = [];
  private pendingSave: {
    bookId: string;
    input: { cfi: EpubCfi; quote: string; sectionIndex: number };
    resolve: (record: SpokenPlace) => void;
  } | null = null;

  constructor(initial: SpokenPlace | null = null) {
    this.stored = initial;
  }

  hasPendingSave(): boolean {
    return this.pendingSave !== null;
  }

  resolvePendingSave(): void {
    const pending = this.pendingSave;
    this.pendingSave = null;
    if (!pending) {
      return;
    }
    const record: SpokenPlace = { id: pending.bookId, bookId: pending.bookId, ...pending.input };
    this.stored = record;
    pending.resolve(structuredClone(record));
  }

  async getSpokenPlace(bookId: string): Promise<SpokenPlace | null> {
    this.getCalls.push(bookId);
    return this.stored ? structuredClone(this.stored) : null;
  }

  async saveSpokenPlace(
    bookId: string,
    input: { cfi: EpubCfi; quote: string; sectionIndex: number },
  ): Promise<SpokenPlace> {
    this.saveCalls.push({ bookId, input: { ...input } });
    if (this.deferNextSave) {
      this.deferNextSave = false;
      return new Promise<SpokenPlace>((resolve) => {
        this.pendingSave = { bookId, input: { ...input }, resolve };
      });
    }
    this.stored = { id: bookId, bookId, ...input };
    return structuredClone(this.stored);
  }

  async clearSpokenPlace(bookId: string): Promise<void> {
    this.clearCalls.push(bookId);
    this.stored = null;
  }
}

export function overlayState(overrides: Partial<OverlayViewState>): OverlayViewState {
  return {
    phase: "idle",
    subtitle: null,
    sessionId: null,
    ownerBookId: null,
    sentenceIndex: null,
    totalSentences: null,
    activeWord: null,
    errorMessage: null,
    ...overrides,
  };
}
