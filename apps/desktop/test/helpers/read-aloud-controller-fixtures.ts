import type {
  EpubCfi,
  OverlayViewState,
  TTSControlRequest,
  TTSControlResponse,
  TTSSpeakRequest,
  TTSSpeakResponse,
} from "@tranquility/shared";
import type { ReadAloudReaderPort } from "../src/renderer/src/views/reading-room/read-aloud-controller.js";

export async function flushPromises(): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

export function makeDoc(html: string, lang = "en"): Document {
  const doc = document.implementation.createHTMLDocument("Section");
  doc.documentElement.lang = lang;
  doc.body.innerHTML = html;
  return doc;
}

export function createFakeReaderPort(
  sections: Array<{ html: string; lang?: string }>,
  bookLang = "en",
) {
  const docs = sections.map((s) => makeDoc(s.html, s.lang ?? bookLang));
  let currentIndex = 0;
  const highlighted: Array<{ sectionIndex: number; text: string | null; isLive: boolean }> = [];
  const scrolled: Array<{ sectionIndex: number; text: string; cfi?: EpubCfi; isLive: boolean }> =
    [];
  const persistedCfis: EpubCfi[] = [];
  const goToCalls: number[] = [];
  let goToGate: Promise<void> | null = null;
  let goToError: Error | null = null;
  let goToEmptyDocument = false;
  let goToLanguageOverride: { value: string | null } | null = null;
  let failLiveExtraction = false;

  const isLiveRange = (sectionIndex: number, range: Range | null): boolean =>
    Boolean(range && range.startContainer.ownerDocument === docs[sectionIndex]);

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
        visibleRange: null,
      };
    },
    getSectionCount: () => docs.length,
    getBookLanguage: () => bookLang,
    getCfiForRange: (sectionIndex, range) => {
      if (failLiveExtraction && range.startContainer.ownerDocument === docs[sectionIndex]) {
        failLiveExtraction = false;
        throw new Error("live extraction failed");
      }
      return `epubcfi(/6/${(sectionIndex + 1) * 2}!/4/${range.startOffset}:${range.endOffset})` as EpubCfi;
    },
    setTransientHighlight: (sectionIndex, range) => {
      highlighted.push({
        sectionIndex,
        text: range ? range.toString().trim() : null,
        isLive: isLiveRange(sectionIndex, range),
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
        isLive: isLiveRange(sectionIndex, range),
      });
    },
    goToSection: async (sectionIndex) => {
      goToCalls.push(sectionIndex);
      const gate = goToGate;
      if (gate) {
        goToGate = null;
        await gate;
      }
      if (goToError) {
        const error = goToError;
        goToError = null;
        throw error;
      }
      if (goToEmptyDocument) {
        goToEmptyDocument = false;
        currentIndex = sectionIndex;
        const emptyDoc = makeDoc("", bookLang);
        return {
          index: sectionIndex,
          doc: emptyDoc,
          language: emptyDoc.documentElement.lang || bookLang,
        };
      }
      const doc = docs[sectionIndex];
      if (!doc) {
        return null;
      }
      currentIndex = sectionIndex;
      const languageOverride = goToLanguageOverride;
      goToLanguageOverride = null;
      return {
        index: sectionIndex,
        doc,
        language: languageOverride ? languageOverride.value : doc.documentElement.lang || bookLang,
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
    goToCalls,
    setCurrentIndex: (i: number) => {
      currentIndex = i;
    },
    holdNextGoToSection: () => {
      let release!: () => void;
      goToGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
    failNextGoToSection: () => {
      goToError = new Error("navigation failed");
    },
    returnEmptyLiveSectionOnNextGoTo: () => {
      goToEmptyDocument = true;
    },
    setNextGoToSectionLanguage: (language: string | null) => {
      goToLanguageOverride = { value: language };
    },
    failNextLiveSectionExtraction: () => {
      failLiveExtraction = true;
    },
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
