import {
  type EpubCfi,
  type OverlayViewState,
  type ReadAloudActiveChapterRequest,
  type ReadAloudChapterBoundaryRequest,
  type ReadAloudChapterBoundaryResult,
  type ReadAloudCommandMessage,
  SPOKEN_PLACE_UNRESOLVED_NOTICE,
  type SaveSpokenPlaceInput,
  type SpokenPlace,
  type TTSControlRequest,
  type TTSControlResponse,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
} from "@tranquility/shared";
import type { ReadAloudChapterInfo } from "./read-aloud-chapters.js";
import {
  type ReadAloudSentence,
  extractSectionSentences,
  findSentenceIndexForCfiOrQuote,
  findSentenceIndexForCfiOrQuoteMatch,
  findSentenceIndexForRange,
  normalizeLanguageCode,
} from "./read-aloud-sentences.js";

export const UNSUPPORTED_LANGUAGE_MESSAGE =
  "Switch to a Speech Engine that supports this language for the best experience";

export type ReadAloudStatus = "idle" | "loading" | "playing" | "paused" | "error";

export interface ReadAloudSnapshot {
  status: ReadAloudStatus;
  autoFollow: boolean;
  errorMessage: string | null;
  isUnsupportedLanguage: boolean;
  activeCfi: EpubCfi | null;
  resumeCfi: EpubCfi | null;
  hasSpokenPlace: boolean;
  spokenPlaceNotice: string | null;
}

export const SPOKEN_PLACE_SAVE_DEBOUNCE_MS = 1000;

export interface ReadAloudSpokenPlacePort {
  getSpokenPlace(bookId: string): Promise<SpokenPlace | null>;
  saveSpokenPlace(bookId: string, input: SaveSpokenPlaceInput): Promise<SpokenPlace>;
  clearSpokenPlace(bookId: string): Promise<void>;
}

export interface CurrentSectionInfo {
  index: number;
  doc: Document;
  language?: string | null;
  totalSections: number;
  visibleRange?: Range | null;
}

export interface ReadAloudReaderPort {
  getCurrentSection(): CurrentSectionInfo | null;
  getSectionCount(): number;
  getBookLanguage(): string | undefined;
  getCfiForRange(sectionIndex: number, range: Range): EpubCfi | null;
  setTransientHighlight(sectionIndex: number, range: Range | null): void;
  clearTransientHighlight(): void;
  scrollToRange(sectionIndex: number, range: Range, cfi?: EpubCfi): Promise<void>;
  goToSection(
    sectionIndex: number,
  ): Promise<{ index: number; doc: Document; language?: string | null } | null>;
  loadSectionDocument(
    sectionIndex: number,
  ): Promise<{ doc: Document; language?: string | null } | null>;
  persistProgress(cfi: EpubCfi): void;
}

export interface ReadAloudTtsPort {
  speak(request: TTSSpeakRequest): Promise<TTSSpeakResponse>;
  controlSpeech(request: TTSControlRequest): Promise<TTSControlResponse>;
}

export interface ReadingRoomReadAloudControllerOptions {
  bookId: string;
  reader: ReadAloudReaderPort;
  tts: ReadAloudTtsPort;
  spokenPlace?: ReadAloudSpokenPlacePort;
  chapterPauseMs?: number;
  onChange: (snapshot: ReadAloudSnapshot) => void;
  resolveChapterForSection?: (sectionIndex: number) => ReadAloudChapterInfo | null;
  onActiveChapter?: (signal: ReadAloudActiveChapterRequest) => void;
  onChapterBoundary?: (
    signal: ReadAloudChapterBoundaryRequest,
  ) => Promise<ReadAloudChapterBoundaryResult> | ReadAloudChapterBoundaryResult;
}

const LOOKAHEAD_WINDOW = 4;

interface LoadedReadAloudSection {
  sectionIndex: number;
  sentences: ReadAloudSentence[];
  language: string | undefined;
  fromLiveDocument: boolean;
}

function findPreviousParagraphStartIndex(
  sentences: readonly ReadAloudSentence[],
  currentIndex: number,
): number | null {
  const current = sentences[currentIndex];
  if (!current) {
    return null;
  }
  for (let i = currentIndex - 1; i >= 0; i -= 1) {
    const candidate = sentences[i];
    if (candidate?.isParagraphStart && candidate.paragraphIndex < current.paragraphIndex) {
      return i;
    }
  }
  return null;
}

function findNextParagraphStartIndex(
  sentences: readonly ReadAloudSentence[],
  currentIndex: number,
): number | null {
  const current = sentences[currentIndex];
  if (!current) {
    return null;
  }
  for (let i = currentIndex + 1; i < sentences.length; i += 1) {
    const candidate = sentences[i];
    if (candidate?.isParagraphStart && candidate.paragraphIndex > current.paragraphIndex) {
      return i;
    }
  }
  return null;
}

function findLastParagraphStartIndex(sentences: readonly ReadAloudSentence[]): number {
  for (let i = sentences.length - 1; i >= 0; i -= 1) {
    if (sentences[i]?.isParagraphStart) {
      return i;
    }
  }
  return 0;
}

function isUnsupportedLanguageError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("unsupported_language");
}

function isUnknownSessionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("unknown_session") || /unknown session/i.test(message);
}

/**
 * Coordinates continuous EPUB Read-Aloud: 4-sentence lookahead feeding, 1:1 transient highlighting,
 * auto-follow detach/re-attach, chapter transitions, progress persistence, and latest-request-wins.
 */
export class ReadingRoomReadAloudController {
  private readonly bookId: string;
  private readonly reader: ReadAloudReaderPort;
  private readonly tts: ReadAloudTtsPort;
  private readonly spokenPlacePort?: ReadAloudSpokenPlacePort;
  private readonly chapterPauseMs: number;
  private readonly onChange: (snapshot: ReadAloudSnapshot) => void;
  private readonly resolveChapterForSection?: (sectionIndex: number) => ReadAloudChapterInfo | null;
  private readonly onActiveChapter?: (signal: ReadAloudActiveChapterRequest) => void;
  private readonly onChapterBoundary?: (
    signal: ReadAloudChapterBoundaryRequest,
  ) => Promise<ReadAloudChapterBoundaryResult> | ReadAloudChapterBoundaryResult;
  private lastReportedChapterKey: string | null = null;

  private status: ReadAloudStatus = "idle";
  private autoFollow = true;
  private errorMessage: string | null = null;
  private isUnsupportedLanguage = false;

  private activeSessionId: string | null = null;
  private errorSessionId: string | null = null;
  private completedSessionId: string | null = null;
  private canceledLoadingSessionId: string | null = null;
  private currentSectionIndex = 0;
  private currentSectionLanguage: string | undefined;
  private sectionSentences: ReadAloudSentence[] = [];
  private sessionSentences: ReadAloudSentence[] = [];
  private nextEnqueuedSectionIdx = 0;
  private activeWorkerSentenceIdx = -1;
  private latestWorkerSentenceIdx = -1;
  private activeSentence: ReadAloudSentence | null = null;
  private resumePosition: {
    sectionIndex: number;
    indexInSection: number | null;
    cfi: EpubCfi;
    quote: string;
  } | null = null;
  private savedSpokenPlace: SpokenPlace | null = null;
  private pendingSpokenPlace: SaveSpokenPlaceInput | null = null;
  private spokenPlaceSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private spokenPlaceWriteInFlight: Promise<void> | null = null;
  private spokenPlaceWriteEpoch = 0;
  private spokenPlaceNotice: string | null = null;
  private readonly hydrationPromise: Promise<void>;

  private feedingToken: number | null = null;
  private pendingOverlayDuringLoad: OverlayViewState | null = null;
  private activeSessionHasObservedPlayback = false;
  private pausedJumpPending = false;
  private suppressLookaheadKick = false;
  private scrollChain: Promise<void> = Promise.resolve();
  private scrollGeneration = 0;
  private runToken = 0;
  private chapterPauseTimer: ReturnType<typeof setTimeout> | null = null;
  private programmaticScrollDepth = 0;
  private disposed = false;

  constructor(options: ReadingRoomReadAloudControllerOptions) {
    this.bookId = options.bookId;
    this.reader = options.reader;
    this.tts = options.tts;
    this.spokenPlacePort = options.spokenPlace;
    this.chapterPauseMs = options.chapterPauseMs ?? 800;
    this.onChange = options.onChange;
    this.resolveChapterForSection = options.resolveChapterForSection;
    this.onActiveChapter = options.onActiveChapter;
    this.onChapterBoundary = options.onChapterBoundary;
    this.hydrationPromise = this.loadPersistedSpokenPlace();
  }

  private getChapterForSection(sectionIndex: number): ReadAloudChapterInfo {
    const resolved = this.resolveChapterForSection?.(sectionIndex);
    if (resolved) {
      return resolved;
    }
    const sectionCount = Math.max(1, this.reader.getSectionCount());
    return {
      chapterKey: `spine:${sectionIndex}`,
      isFinalChapter: sectionIndex >= sectionCount - 1,
    };
  }

  private reportActiveChapterForSection(sectionIndex: number): void {
    const chapter = this.getChapterForSection(sectionIndex);
    if (this.lastReportedChapterKey === chapter.chapterKey) {
      return;
    }
    this.lastReportedChapterKey = chapter.chapterKey;
    this.onActiveChapter?.({
      chapterKey: chapter.chapterKey,
      sectionIndex,
      isFinalChapter: chapter.isFinalChapter,
    });
  }

  private async reportChapterBoundary(
    signal: ReadAloudChapterBoundaryRequest,
  ): Promise<ReadAloudChapterBoundaryResult> {
    if (!this.onChapterBoundary) {
      return { stopRequested: false };
    }
    try {
      const result = await this.onChapterBoundary(signal);
      return result && typeof result.stopRequested === "boolean"
        ? result
        : { stopRequested: false };
    } catch {
      return { stopRequested: false };
    }
  }

  hydrate(): Promise<void> {
    return this.hydrationPromise;
  }

  private async loadPersistedSpokenPlace(): Promise<void> {
    const port = this.spokenPlacePort;
    if (!port) {
      return;
    }
    try {
      const record = await port.getSpokenPlace(this.bookId);
      if (this.disposed) {
        return;
      }
      if (record) {
        this.savedSpokenPlace = record;
        if (!this.resumePosition) {
          this.resumePosition = {
            sectionIndex: record.sectionIndex,
            indexInSection: null,
            cfi: record.cfi,
            quote: record.quote,
          };
        }
      } else if (!this.resumePosition) {
        this.savedSpokenPlace = null;
      }
      this.emit();
    } catch {
      // Hydration failures must never prevent the Reading Room from opening or playing.
    }
  }

  private scheduleSpokenPlaceSave(sentence: ReadAloudSentence): void {
    if (!this.spokenPlacePort) {
      return;
    }
    this.pendingSpokenPlace = {
      cfi: sentence.cfi,
      quote: sentence.text,
      sectionIndex: sentence.sectionIndex,
    };
    if (this.spokenPlaceSaveTimer !== null) {
      clearTimeout(this.spokenPlaceSaveTimer);
    }
    this.spokenPlaceSaveTimer = setTimeout(() => {
      this.spokenPlaceSaveTimer = null;
      void this.flushSpokenPlace();
    }, SPOKEN_PLACE_SAVE_DEBOUNCE_MS);
  }

  private enqueueSpokenPlaceWrite(task: () => Promise<void>): Promise<void> {
    const run = async (): Promise<void> => {
      try {
        await task();
      } catch {
        // Spoken-place persistence is best-effort and must never disturb playback.
      }
    };
    const previous = this.spokenPlaceWriteInFlight;
    const next = previous ? previous.then(run, run) : run();
    this.spokenPlaceWriteInFlight = next;
    void next.finally(() => {
      if (this.spokenPlaceWriteInFlight === next) {
        this.spokenPlaceWriteInFlight = null;
      }
    });
    return next;
  }

  async flushSpokenPlace(): Promise<void> {
    if (this.spokenPlaceSaveTimer !== null) {
      clearTimeout(this.spokenPlaceSaveTimer);
      this.spokenPlaceSaveTimer = null;
    }
    const port = this.spokenPlacePort;
    const pending = this.pendingSpokenPlace;
    const writeEpoch = this.spokenPlaceWriteEpoch;
    this.pendingSpokenPlace = null;
    if (port && pending) {
      const bookId = this.bookId;
      await this.enqueueSpokenPlaceWrite(async () => {
        const saved = await port.saveSpokenPlace(bookId, pending);
        if (!this.disposed && this.spokenPlaceWriteEpoch === writeEpoch) {
          this.savedSpokenPlace = saved;
        }
      });
      return;
    }
    if (this.spokenPlaceWriteInFlight) {
      await this.spokenPlaceWriteInFlight;
    }
  }

  private clearPersistedSpokenPlace(): void {
    if (this.spokenPlaceSaveTimer !== null) {
      clearTimeout(this.spokenPlaceSaveTimer);
      this.spokenPlaceSaveTimer = null;
    }
    const clearEpoch = ++this.spokenPlaceWriteEpoch;
    this.pendingSpokenPlace = null;
    this.savedSpokenPlace = null;
    this.resumePosition = null;
    this.spokenPlaceNotice = null;
    const port = this.spokenPlacePort;
    if (port) {
      const bookId = this.bookId;
      void this.enqueueSpokenPlaceWrite(async () => {
        await port.clearSpokenPlace(bookId);
        if (this.spokenPlaceWriteEpoch === clearEpoch) {
          this.savedSpokenPlace = null;
        }
      });
    }
  }

  getSnapshot(): ReadAloudSnapshot {
    return {
      status: this.status,
      autoFollow: this.autoFollow,
      errorMessage: this.errorMessage,
      isUnsupportedLanguage: this.isUnsupportedLanguage,
      activeCfi: this.activeSentence?.cfi ?? null,
      resumeCfi: this.resumePosition?.cfi ?? null,
      hasSpokenPlace: this.savedSpokenPlace !== null || this.resumePosition !== null,
      spokenPlaceNotice: this.spokenPlaceNotice,
    };
  }

  getActiveSessionId(): string | null {
    return this.activeSessionId;
  }

  getErrorSessionId(): string | null {
    return this.status === "error" ? this.errorSessionId : null;
  }

  private emit(): void {
    if (!this.disposed) {
      this.onChange(this.getSnapshot());
    }
  }

  private matchesActiveOwnedSession(expectedSessionId: string): boolean {
    return (
      (this.status === "playing" || this.status === "paused") &&
      this.activeSessionId !== null &&
      this.activeSessionId === expectedSessionId
    );
  }

  private matchesErrorOwnedSession(expectedSessionId: string): boolean {
    return this.status === "error" && this.errorSessionId === expectedSessionId;
  }

  private matchesCompletedOwnedSession(expectedSessionId: string): boolean {
    return (
      (this.status === "playing" || this.status === "paused") &&
      this.activeSessionId === null &&
      this.completedSessionId === expectedSessionId
    );
  }

  private matchesLoadingOwnedSession(expectedSessionId: string): boolean {
    if (this.status !== "loading") {
      return false;
    }
    const pending = this.pendingOverlayDuringLoad;
    if (!pending) {
      return true;
    }
    return pending.sessionId === expectedSessionId && pending.ownerBookId === this.bookId;
  }

  private pendingOwnedLoadingSessionId(): string | null {
    if (this.status !== "loading") {
      return null;
    }
    const pending = this.pendingOverlayDuringLoad;
    if (
      !pending ||
      pending.ownerBookId !== this.bookId ||
      (pending.phase !== "speaking" && pending.phase !== "paused")
    ) {
      return null;
    }
    return pending.sessionId;
  }

  async handleReadAloudCommand(message: ReadAloudCommandMessage): Promise<void> {
    if (this.disposed) {
      return;
    }
    switch (message.command) {
      case "toggle_play_pause":
        await this.togglePlayPause(message.expectedSessionId);
        return;
      case "stop":
        await this.stop(message.expectedSessionId);
        return;
      case "previous_sentence":
        await this.prevSentence(message.expectedSessionId);
        return;
      case "next_sentence":
        await this.nextSentence(message.expectedSessionId);
        return;
      case "previous_paragraph":
        await this.prevParagraph(message.expectedSessionId);
        return;
      case "next_paragraph":
        await this.nextParagraph(message.expectedSessionId);
        return;
    }
  }

  async togglePlayPause(expectedSessionId: string): Promise<void> {
    if (!this.matchesActiveOwnedSession(expectedSessionId)) {
      return;
    }
    if (this.status === "playing") {
      await this.pause();
    } else if (this.status === "paused") {
      await this.play();
    }
  }

  private clearChapterTimer(): void {
    if (this.chapterPauseTimer !== null) {
      clearTimeout(this.chapterPauseTimer);
      this.chapterPauseTimer = null;
    }
  }

  private resetToIdle(incrementToken: boolean, clearSpokenPlace = false): void {
    this.clearChapterTimer();
    if (incrementToken) {
      this.runToken += 1;
    }
    this.scrollGeneration += 1;
    this.activeSessionId = null;
    this.errorSessionId = null;
    this.completedSessionId = null;
    this.canceledLoadingSessionId = null;
    this.activeSessionHasObservedPlayback = false;
    this.pausedJumpPending = false;
    this.pendingOverlayDuringLoad = null;
    this.feedingToken = null;
    this.status = "idle";
    this.errorMessage = null;
    this.isUnsupportedLanguage = false;
    this.autoFollow = true;
    this.reader.clearTransientHighlight();
    if (this.activeSentence) {
      this.reader.persistProgress(this.activeSentence.cfi);
    }
    this.activeSentence = null;
    if (clearSpokenPlace) {
      this.clearPersistedSpokenPlace();
    }
    this.emit();
  }

  private scrollToSentence(sentence: ReadAloudSentence): Promise<void> {
    const generation = ++this.scrollGeneration;
    const run = async (): Promise<void> => {
      if (this.disposed || generation !== this.scrollGeneration) {
        return;
      }
      this.programmaticScrollDepth += 1;
      try {
        await this.reader.scrollToRange(sentence.sectionIndex, sentence.range, sentence.cfi);
      } catch {
        // Auto-follow scroll failures must not escape or disturb playback state.
      } finally {
        this.programmaticScrollDepth = Math.max(0, this.programmaticScrollDepth - 1);
      }
    };
    const next = this.scrollChain.then(run, run);
    this.scrollChain = next;
    return next;
  }

  private resolveSectionLanguage(sectionLang?: string | null): string | undefined {
    return (
      normalizeLanguageCode(sectionLang) ?? normalizeLanguageCode(this.reader.getBookLanguage())
    );
  }

  private extractForSection(
    sectionIndex: number,
    doc: Document,
    language?: string | null,
  ): ReadAloudSentence[] {
    return extractSectionSentences({
      doc,
      sectionIndex,
      language: language ?? this.reader.getBookLanguage(),
      getCfi: (idx, range) => this.reader.getCfiForRange(idx, range),
    });
  }

  private refreshSectionSentences(
    sectionIndex: number,
    doc: Document,
    language?: string | null,
  ): ReadAloudSentence[] {
    const fresh = this.extractForSection(sectionIndex, doc, language);
    if (sectionIndex === this.currentSectionIndex && fresh.length > 0) {
      this.sectionSentences = fresh;
      this.sessionSentences = this.sessionSentences.map((entry) =>
        entry.sectionIndex === sectionIndex ? (fresh[entry.indexInSection] ?? entry) : entry,
      );
      if (this.activeSentence && this.activeSentence.sectionIndex === sectionIndex) {
        this.activeSentence = fresh[this.activeSentence.indexInSection] ?? this.activeSentence;
      }
    }
    return fresh;
  }

  private async loadNextNonEmptySection(
    startIndex: number,
    navigateIfFollowing: boolean,
  ): Promise<LoadedReadAloudSection | null> {
    const total = this.reader.getSectionCount();
    for (let idx = startIndex; idx < total; idx += 1) {
      try {
        const viaNavigation = navigateIfFollowing && this.autoFollow;
        const loaded = viaNavigation
          ? await this.reader.goToSection(idx)
          : await this.reader.loadSectionDocument(idx);
        if (!loaded) {
          continue;
        }
        const sentences = this.extractForSection(idx, loaded.doc, loaded.language);
        if (sentences.length > 0) {
          return {
            sectionIndex: idx,
            sentences,
            language: this.resolveSectionLanguage(loaded.language),
            fromLiveDocument: viaNavigation,
          };
        }
      } catch {
        // Skip sections that fail to load or navigate instead of erroring out of Read-Aloud.
      }
    }
    return null;
  }

  private async loadPrevNonEmptySection(startIndex: number): Promise<{
    sectionIndex: number;
    sentences: ReadAloudSentence[];
    language: string | undefined;
  } | null> {
    for (let idx = startIndex; idx >= 0; idx -= 1) {
      try {
        const loaded = await this.reader.goToSection(idx);
        if (!loaded) {
          continue;
        }
        const sentences = this.extractForSection(idx, loaded.doc, loaded.language);
        if (sentences.length > 0) {
          return {
            sectionIndex: idx,
            sentences,
            language: this.resolveSectionLanguage(loaded.language),
          };
        }
      } catch {
        // Skip sections that fail to navigate instead of erroring out of Read-Aloud.
      }
    }
    return null;
  }

  private async startFromSentenceList(
    sectionIndex: number,
    sentences: ReadAloudSentence[],
    startIdx: number,
    language: string | undefined,
  ): Promise<void> {
    this.clearChapterTimer();
    this.pausedJumpPending = false;
    const token = ++this.runToken;
    const clampedStart = Math.max(0, Math.min(startIdx, sentences.length - 1));
    const first = sentences[clampedStart];
    if (!first) {
      this.status = "idle";
      this.emit();
      return;
    }

    this.currentSectionIndex = sectionIndex;
    this.currentSectionLanguage = language;
    this.sectionSentences = sentences;
    this.sessionSentences = [first];
    this.nextEnqueuedSectionIdx = clampedStart;
    this.activeWorkerSentenceIdx = 0;
    this.latestWorkerSentenceIdx = 0;
    this.activeSessionId = null;
    this.errorSessionId = null;
    this.completedSessionId = null;
    this.canceledLoadingSessionId = null;
    this.activeSessionHasObservedPlayback = false;
    this.pendingOverlayDuringLoad = null;
    this.errorMessage = null;
    this.isUnsupportedLanguage = false;
    this.status = "loading";
    this.activateSentence(0, token);
    this.emit();

    try {
      const response = await this.tts.speak({
        text: first.text,
        policy: "interrupt",
        ...(language ? { language } : {}),
      });
      if (this.disposed || this.runToken !== token) {
        if (response.session_id !== this.canceledLoadingSessionId) {
          void this.tts
            .controlSpeech({ action: "cancel", session_id: response.session_id })
            .catch(() => {});
        }
        this.canceledLoadingSessionId = null;
        return;
      }
      if (response.session_id === "cancelled") {
        this.resetToIdle(true);
        return;
      }
      const slotCount = Math.max(0, response.sentence_count);
      if (slotCount === 0) {
        this.pendingOverlayDuringLoad = null;
        const nextIdx = clampedStart + 1;
        this.nextEnqueuedSectionIdx = nextIdx;
        if (nextIdx < sentences.length) {
          await this.startFromSentenceList(sectionIndex, sentences, nextIdx, language);
          return;
        }
        this.activeSessionId = null;
        this.activeSessionHasObservedPlayback = false;
        this.activeSentence = null;
        this.reader.clearTransientHighlight();
        this.status = "playing";
        this.emit();
        this.advanceToNextSection(token);
        return;
      }
      this.activeSessionId = response.session_id;
      this.sessionSentences = Array.from({ length: slotCount }, () => first);
      this.nextEnqueuedSectionIdx = clampedStart + 1;
      this.status = "playing";
      if (this.activeSentence !== first) {
        this.activateSentence(0, token);
      }
      const pendingOverlay = this.consumePendingOverlay();
      if (pendingOverlay) {
        if (pendingOverlay.sessionId === this.activeSessionId) {
          this.suppressLookaheadKick = true;
          try {
            this.handleOverlayState(pendingOverlay);
          } finally {
            this.suppressLookaheadKick = false;
          }
          if (this.disposed || this.runToken !== token) {
            return;
          }
          if (this.activeSessionId !== response.session_id) {
            return;
          }
        } else if (pendingOverlay.phase === "speaking" || pendingOverlay.phase === "paused") {
          this.handleOverlayState(pendingOverlay);
          if (this.activeSessionId !== response.session_id) {
            void this.tts
              .controlSpeech({ action: "cancel", session_id: response.session_id })
              .catch(() => {});
            return;
          }
        }
      }
      this.emit();
      await this.fillLookahead(token);
    } catch (error) {
      if (this.disposed || this.runToken !== token) {
        return;
      }
      this.activeSessionId = null;
      this.activeSessionHasObservedPlayback = false;
      this.pendingOverlayDuringLoad = null;
      this.activeSentence = null;
      this.reader.clearTransientHighlight();
      if (isUnsupportedLanguageError(error)) {
        this.status = "error";
        this.isUnsupportedLanguage = true;
        this.errorMessage = UNSUPPORTED_LANGUAGE_MESSAGE;
      } else {
        this.status = "error";
        this.isUnsupportedLanguage = false;
        this.errorMessage = error instanceof Error ? error.message : String(error);
      }
      this.emit();
    }
  }

  private consumePendingOverlay(): OverlayViewState | null {
    const pending = this.pendingOverlayDuringLoad;
    this.pendingOverlayDuringLoad = null;
    return pending;
  }

  private countLookaheadClientSentences(): number {
    const start = Math.max(0, this.activeWorkerSentenceIdx);
    let count = 0;
    let previous: ReadAloudSentence | undefined;
    for (let i = start; i < this.sessionSentences.length; i += 1) {
      const sentence = this.sessionSentences[i];
      if (!sentence) {
        continue;
      }
      if (sentence !== previous) {
        count += 1;
        previous = sentence;
      }
    }
    return count;
  }

  private async fillLookahead(token: number): Promise<void> {
    if (
      this.feedingToken === token ||
      !this.activeSessionId ||
      this.disposed ||
      this.runToken !== token
    ) {
      return;
    }
    this.feedingToken = token;
    try {
      while (
        !this.disposed &&
        this.runToken === token &&
        this.activeSessionId &&
        this.nextEnqueuedSectionIdx < this.sectionSentences.length &&
        this.countLookaheadClientSentences() < LOOKAHEAD_WINDOW
      ) {
        const nextSentence = this.sectionSentences[this.nextEnqueuedSectionIdx];
        if (!nextSentence) {
          break;
        }
        const sessionId: string = this.activeSessionId;
        const prevSlotCount = this.sessionSentences.length;
        let response: TTSSpeakResponse;
        try {
          response = await this.tts.speak({
            text: nextSentence.text,
            policy: "append",
            session_id: sessionId,
            ...(this.currentSectionLanguage ? { language: this.currentSectionLanguage } : {}),
          });
        } catch (error) {
          if (this.disposed || this.runToken !== token || this.activeSessionId !== sessionId) {
            return;
          }
          if (isUnknownSessionError(error) && this.status === "playing") {
            const activeClientIndex = this.activeSentence?.indexInSection;
            if (activeClientIndex !== undefined) {
              this.nextEnqueuedSectionIdx = Math.min(
                this.nextEnqueuedSectionIdx,
                activeClientIndex + 1,
              );
            }
            this.advanceAfterCompletedSession(token);
          }
          return;
        }
        if (this.disposed || this.runToken !== token || this.activeSessionId !== sessionId) {
          return;
        }
        const addedSlots = Math.max(0, response.sentence_count - prevSlotCount);
        for (let i = 0; i < addedSlots; i += 1) {
          this.sessionSentences.push(nextSentence);
        }
        this.nextEnqueuedSectionIdx += 1;

        if (
          this.latestWorkerSentenceIdx > this.activeWorkerSentenceIdx &&
          this.sessionSentences[this.latestWorkerSentenceIdx]
        ) {
          this.activateSentence(this.latestWorkerSentenceIdx, token);
          this.emit();
        }
      }
    } finally {
      if (this.feedingToken === token) {
        this.feedingToken = null;
      }
    }
  }

  private activateSentence(workerIndex: number, token = this.runToken): void {
    const sentence = this.sessionSentences[workerIndex];
    if (!sentence || this.runToken !== token) {
      return;
    }
    const previous = this.activeSentence;
    const isNewSentence =
      !previous ||
      previous.cfi !== sentence.cfi ||
      previous.sectionIndex !== sentence.sectionIndex ||
      previous.text !== sentence.text;
    this.activeWorkerSentenceIdx = workerIndex;
    this.activeSentence = sentence;
    this.reportActiveChapterForSection(sentence.sectionIndex);
    this.resumePosition = {
      sectionIndex: sentence.sectionIndex,
      indexInSection: sentence.indexInSection,
      cfi: sentence.cfi,
      quote: sentence.text,
    };
    if (isNewSentence) {
      this.scheduleSpokenPlaceSave(sentence);
    }
    this.reader.setTransientHighlight(sentence.sectionIndex, sentence.range);
    if (this.autoFollow) {
      void this.scrollToSentence(sentence);
    }
  }

  private resolveVisibleRangeIndex(
    sentences: readonly ReadAloudSentence[],
    visibleRange: Range | null | undefined,
  ): number | null {
    if (!visibleRange || sentences.length === 0) {
      return null;
    }
    for (let i = 0; i < sentences.length; i += 1) {
      const candidate = sentences[i];
      if (!candidate) {
        continue;
      }
      try {
        if (candidate.range.compareBoundaryPoints(Range.START_TO_END, visibleRange) > 0) {
          return i;
        }
      } catch {
        return null;
      }
    }
    return null;
  }

  private async resumeFromSavedPlace(token: number): Promise<boolean> {
    const saved = this.resumePosition;
    if (!saved) {
      return false;
    }
    const currentBefore = this.reader.getCurrentSection();
    let savedSentences: ReadAloudSentence[] = [];
    let savedLanguage: string | null | undefined;
    let savedDoc: Document | null = null;

    if (currentBefore && currentBefore.index === saved.sectionIndex) {
      savedDoc = currentBefore.doc;
      savedLanguage = currentBefore.language;
    } else {
      try {
        const loaded = await this.reader.loadSectionDocument(saved.sectionIndex);
        if (this.disposed || this.runToken !== token) {
          return true;
        }
        if (loaded) {
          savedDoc = loaded.doc;
          savedLanguage = loaded.language;
        }
      } catch {
        savedDoc = null;
      }
    }

    if (savedDoc) {
      savedSentences = this.extractForSection(saved.sectionIndex, savedDoc, savedLanguage);
      const restoredCandidate =
        saved.indexInSection !== null ? savedSentences[saved.indexInSection] : undefined;
      const matchedIndex =
        restoredCandidate?.text === saved.quote
          ? saved.indexInSection
          : findSentenceIndexForCfiOrQuoteMatch(savedSentences, saved.cfi, saved.quote);
      if (matchedIndex !== null) {
        let finalSentences = savedSentences;
        let finalIndex = matchedIndex;
        let finalLanguage = savedLanguage;
        let navigationValid = true;
        if (!currentBefore || currentBefore.index !== saved.sectionIndex) {
          try {
            const navigated = await this.reader.goToSection(saved.sectionIndex);
            if (this.disposed || this.runToken !== token) {
              return true;
            }
            if (navigated) {
              const fresh = this.extractForSection(
                saved.sectionIndex,
                navigated.doc,
                navigated.language,
              );
              const freshCandidate =
                saved.indexInSection !== null ? fresh[saved.indexInSection] : undefined;
              const freshIndex =
                freshCandidate?.text === saved.quote
                  ? saved.indexInSection
                  : findSentenceIndexForCfiOrQuoteMatch(fresh, saved.cfi, saved.quote);
              if (fresh.length > 0 && freshIndex !== null) {
                finalSentences = fresh;
                finalIndex = freshIndex;
                finalLanguage = navigated.language;
              } else {
                navigationValid = false;
              }
            } else {
              navigationValid = false;
            }
          } catch {
            navigationValid = false;
          }
        }
        if (navigationValid) {
          const target = finalSentences[finalIndex];
          this.spokenPlaceNotice = null;
          if (target) {
            this.resumePosition = {
              sectionIndex: saved.sectionIndex,
              indexInSection: finalIndex,
              cfi: target.cfi,
              quote: target.text,
            };
          }
          await this.startFromSentenceList(
            saved.sectionIndex,
            finalSentences,
            finalIndex,
            this.resolveSectionLanguage(finalLanguage),
          );
          return true;
        }
        savedSentences = [];
        savedDoc = null;
      }
    }

    this.spokenPlaceNotice = SPOKEN_PLACE_UNRESOLVED_NOTICE;

    if (currentBefore?.visibleRange) {
      const currentSentences = this.extractForSection(
        currentBefore.index,
        currentBefore.doc,
        currentBefore.language,
      );
      const visibleIndex = this.resolveVisibleRangeIndex(
        currentSentences,
        currentBefore.visibleRange,
      );
      if (visibleIndex !== null) {
        await this.startFromSentenceList(
          currentBefore.index,
          currentSentences,
          visibleIndex,
          this.resolveSectionLanguage(currentBefore.language),
        );
        return true;
      }
    }

    if (savedSentences.length > 0) {
      await this.startFromSentenceList(
        saved.sectionIndex,
        savedSentences,
        0,
        this.resolveSectionLanguage(savedLanguage),
      );
      return true;
    }

    if (currentBefore) {
      const currentSentences = this.extractForSection(
        currentBefore.index,
        currentBefore.doc,
        currentBefore.language,
      );
      if (currentSentences.length > 0) {
        await this.startFromSentenceList(
          currentBefore.index,
          currentSentences,
          0,
          this.resolveSectionLanguage(currentBefore.language),
        );
        return true;
      }
    }

    return false;
  }

  async play(): Promise<void> {
    await this.hydrate();
    if (this.disposed || this.status === "loading" || this.status === "playing") {
      return;
    }

    this.autoFollow = true;
    const token = this.runToken;
    if (this.status === "paused" && this.activeSessionId) {
      const sessionId = this.activeSessionId;
      if (this.pausedJumpPending) {
        this.pausedJumpPending = false;
        try {
          await this.tts.controlSpeech({ action: "cancel", session_id: sessionId });
        } catch {
          // Best-effort cancel of the superseded paused session before restarting.
        }
        if (this.disposed || this.runToken !== token) {
          return;
        }
        this.activeSessionId = null;
        this.activeSessionHasObservedPlayback = false;
        this.pendingOverlayDuringLoad = null;
        this.status = "idle";
        this.emit();
      } else {
        this.status = "playing";
        this.emit();
        try {
          const res = await this.tts.controlSpeech({
            action: "resume",
            session_id: sessionId,
          });
          if (this.disposed || this.runToken !== token) {
            return;
          }
          if (
            res.status !== "idle" &&
            res.status !== "cancelled" &&
            res.status !== "completed" &&
            res.status !== "error"
          ) {
            if (this.activeSentence) {
              void this.scrollToSentence(this.activeSentence);
            }
            return;
          }
        } catch {
          if (this.disposed || this.runToken !== token) {
            return;
          }
        }
        this.activeSessionId = null;
        this.status = "idle";
        this.emit();
      }
    }

    this.autoFollow = true;

    // Resume from last spoken sentence if we have a saved resume position.
    if (this.resumePosition) {
      if (await this.resumeFromSavedPlace(token)) {
        return;
      }
      if (this.disposed || this.runToken !== token) {
        return;
      }
    } else {
      this.spokenPlaceNotice = null;
    }

    // New session: start from the top of the current spread.
    const current = this.reader.getCurrentSection();
    if (!current) {
      return;
    }
    const currentSentences = this.extractForSection(current.index, current.doc, current.language);
    if (currentSentences.length > 0) {
      const startIdx = findSentenceIndexForRange(currentSentences, current.visibleRange);
      await this.startFromSentenceList(
        current.index,
        currentSentences,
        startIdx,
        this.resolveSectionLanguage(current.language),
      );
      return;
    }

    // Current section is empty/image-only; skip to next non-empty spine section.
    const nextSection = await this.loadNextNonEmptySection(current.index + 1, true);
    if (this.disposed || this.runToken !== token) {
      return;
    }
    if (nextSection) {
      await this.startFromSentenceList(
        nextSection.sectionIndex,
        nextSection.sentences,
        0,
        nextSection.language,
      );
    }
  }

  async playFromPassage(cfi: EpubCfi, quote: string, range?: Range | null): Promise<void> {
    await this.hydrate();
    const current = this.reader.getCurrentSection();
    if (!current) {
      return;
    }
    const sentences = this.extractForSection(current.index, current.doc, current.language);
    if (sentences.length === 0) {
      return;
    }
    this.autoFollow = true;
    this.spokenPlaceNotice = null;
    const sameDocumentRange =
      range && range.startContainer.ownerDocument === current.doc ? range : null;
    const startIdx = sameDocumentRange
      ? findSentenceIndexForRange(sentences, sameDocumentRange)
      : findSentenceIndexForCfiOrQuote(sentences, cfi, quote);
    await this.startFromSentenceList(
      current.index,
      sentences,
      startIdx,
      this.resolveSectionLanguage(current.language),
    );
  }

  async pause(): Promise<void> {
    if (this.status !== "playing" || (!this.activeSessionId && this.chapterPauseTimer === null)) {
      return;
    }
    const sessionId = this.activeSessionId;
    this.clearChapterTimer();
    this.status = "paused";
    if (this.activeSentence) {
      this.reader.persistProgress(this.activeSentence.cfi);
    }
    this.emit();
    const pauseTask = sessionId
      ? this.tts.controlSpeech({ action: "pause", session_id: sessionId }).catch(() => {})
      : Promise.resolve();
    await Promise.all([pauseTask, this.flushSpokenPlace()]);
  }

  async stop(expectedSessionId?: string): Promise<void> {
    const matchesLoading =
      expectedSessionId !== undefined && this.matchesLoadingOwnedSession(expectedSessionId);
    if (
      expectedSessionId !== undefined &&
      !this.matchesActiveOwnedSession(expectedSessionId) &&
      !this.matchesErrorOwnedSession(expectedSessionId) &&
      !this.matchesCompletedOwnedSession(expectedSessionId) &&
      !matchesLoading
    ) {
      return;
    }
    const loadingSessionId = matchesLoading
      ? expectedSessionId
      : expectedSessionId === undefined
        ? this.pendingOwnedLoadingSessionId()
        : null;
    const sessionId = this.activeSessionId ?? loadingSessionId;
    this.resetToIdle(true);
    if (loadingSessionId) {
      this.canceledLoadingSessionId = loadingSessionId;
    }
    const flushTask = this.flushSpokenPlace();
    if (sessionId) {
      try {
        await Promise.all([
          this.tts.controlSpeech({ action: "cancel", session_id: sessionId }).catch(() => {}),
          flushTask,
        ]);
      } catch {
        await flushTask;
      }
    } else {
      await flushTask;
    }
  }

  private canNavigateParagraph(): boolean {
    return (
      this.status !== "idle" && Boolean(this.activeSentence) && this.sectionSentences.length > 0
    );
  }

  private async ensureCurrentSectionVisibleForJump(token: number): Promise<boolean> {
    const visible = this.reader.getCurrentSection();
    if (!visible || visible.index !== this.currentSectionIndex) {
      const navigated = await this.reader.goToSection(this.currentSectionIndex);
      if (this.disposed || this.runToken !== token) {
        return false;
      }
      if (navigated) {
        this.refreshSectionSentences(this.currentSectionIndex, navigated.doc, navigated.language);
      }
    }
    return true;
  }

  private async moveActivePositionWhilePaused(
    sectionIndex: number,
    sentences: ReadAloudSentence[],
    targetIdx: number,
    language: string | undefined,
  ): Promise<void> {
    const target = sentences[targetIdx];
    if (!target) {
      return;
    }
    this.clearChapterTimer();
    this.activeSessionHasObservedPlayback = false;
    this.pausedJumpPending = true;
    this.pendingOverlayDuringLoad = null;
    this.runToken += 1;
    this.currentSectionIndex = sectionIndex;
    this.currentSectionLanguage = language;
    this.sectionSentences = sentences;
    this.sessionSentences = [target];
    this.nextEnqueuedSectionIdx = target.indexInSection + 1;
    this.activeWorkerSentenceIdx = 0;
    this.latestWorkerSentenceIdx = 0;
    this.activeSentence = target;
    this.reportActiveChapterForSection(target.sectionIndex);
    this.resumePosition = {
      sectionIndex: target.sectionIndex,
      indexInSection: target.indexInSection,
      cfi: target.cfi,
      quote: target.text,
    };
    this.reader.setTransientHighlight(target.sectionIndex, target.range);
    this.reader.persistProgress(target.cfi);
    this.scheduleSpokenPlaceSave(target);
    this.emit();
    await this.flushSpokenPlace();
    if (this.autoFollow) {
      await this.scrollToSentence(target);
    }
  }

  private async commitParagraphJump(
    sectionIndex: number,
    sentences: ReadAloudSentence[],
    targetIdx: number,
    language: string | undefined,
  ): Promise<void> {
    if (this.status === "paused") {
      await this.moveActivePositionWhilePaused(sectionIndex, sentences, targetIdx, language);
      return;
    }
    await this.startFromSentenceList(sectionIndex, sentences, targetIdx, language);
  }

  async nextParagraph(expectedSessionId?: string): Promise<void> {
    if (
      (expectedSessionId !== undefined && !this.matchesActiveOwnedSession(expectedSessionId)) ||
      !this.canNavigateParagraph()
    ) {
      return;
    }
    const token = this.runToken;
    this.autoFollow = true;
    const active = this.activeSentence;
    if (!active) {
      return;
    }
    const currentIndex = active.indexInSection;
    const nextStart = findNextParagraphStartIndex(this.sectionSentences, currentIndex);
    if (nextStart !== null) {
      if (!(await this.ensureCurrentSectionVisibleForJump(token))) {
        return;
      }
      await this.commitParagraphJump(
        this.currentSectionIndex,
        this.sectionSentences,
        nextStart,
        this.currentSectionLanguage,
      );
      return;
    }
    const nextSection = await this.loadNextNonEmptySection(this.currentSectionIndex + 1, true);
    if (this.disposed || this.runToken !== token) {
      return;
    }
    if (!nextSection) {
      await this.stop();
      return;
    }
    await this.commitParagraphJump(
      nextSection.sectionIndex,
      nextSection.sentences,
      0,
      nextSection.language,
    );
  }

  async prevParagraph(expectedSessionId?: string): Promise<void> {
    if (
      (expectedSessionId !== undefined && !this.matchesActiveOwnedSession(expectedSessionId)) ||
      !this.canNavigateParagraph()
    ) {
      return;
    }
    const token = this.runToken;
    this.autoFollow = true;
    const active = this.activeSentence;
    if (!active) {
      return;
    }
    const currentIndex = active.indexInSection;
    const previousStart = findPreviousParagraphStartIndex(this.sectionSentences, currentIndex);
    if (previousStart !== null) {
      if (!(await this.ensureCurrentSectionVisibleForJump(token))) {
        return;
      }
      await this.commitParagraphJump(
        this.currentSectionIndex,
        this.sectionSentences,
        previousStart,
        this.currentSectionLanguage,
      );
      return;
    }
    const prevSection = await this.loadPrevNonEmptySection(this.currentSectionIndex - 1);
    if (this.disposed || this.runToken !== token) {
      return;
    }
    if (prevSection) {
      const targetIndex = findLastParagraphStartIndex(prevSection.sentences);
      await this.commitParagraphJump(
        prevSection.sectionIndex,
        prevSection.sentences,
        targetIndex,
        prevSection.language,
      );
      return;
    }
    if (!(await this.ensureCurrentSectionVisibleForJump(token))) {
      return;
    }
    await this.commitParagraphJump(
      this.currentSectionIndex,
      this.sectionSentences,
      0,
      this.currentSectionLanguage,
    );
  }

  async nextSentence(expectedSessionId?: string): Promise<void> {
    if (expectedSessionId !== undefined && !this.matchesActiveOwnedSession(expectedSessionId)) {
      return;
    }
    if (this.sectionSentences.length === 0) {
      await this.play();
      return;
    }
    const token = this.runToken;
    this.autoFollow = true;
    const currentInSection = this.activeSentence?.indexInSection ?? 0;
    const targetIdx = currentInSection + 1;
    if (targetIdx < this.sectionSentences.length) {
      const visible = this.reader.getCurrentSection();
      if (!visible || visible.index !== this.currentSectionIndex) {
        const navigated = await this.reader.goToSection(this.currentSectionIndex);
        if (this.disposed || this.runToken !== token) {
          return;
        }
        if (navigated) {
          this.refreshSectionSentences(this.currentSectionIndex, navigated.doc, navigated.language);
        }
      }
      await this.startFromSentenceList(
        this.currentSectionIndex,
        this.sectionSentences,
        targetIdx,
        this.currentSectionLanguage,
      );
      return;
    }
    const nextSection = await this.loadNextNonEmptySection(this.currentSectionIndex + 1, true);
    if (this.disposed || this.runToken !== token) {
      return;
    }
    if (nextSection) {
      await this.startFromSentenceList(
        nextSection.sectionIndex,
        nextSection.sentences,
        0,
        nextSection.language,
      );
    } else {
      await this.stop();
    }
  }

  async prevSentence(expectedSessionId?: string): Promise<void> {
    if (expectedSessionId !== undefined && !this.matchesActiveOwnedSession(expectedSessionId)) {
      return;
    }
    if (this.sectionSentences.length === 0) {
      await this.play();
      return;
    }
    const token = this.runToken;
    this.autoFollow = true;
    const currentInSection = this.activeSentence?.indexInSection ?? 0;
    const targetIdx = currentInSection - 1;
    if (targetIdx >= 0) {
      const visible = this.reader.getCurrentSection();
      if (!visible || visible.index !== this.currentSectionIndex) {
        const navigated = await this.reader.goToSection(this.currentSectionIndex);
        if (this.disposed || this.runToken !== token) {
          return;
        }
        if (navigated) {
          this.refreshSectionSentences(this.currentSectionIndex, navigated.doc, navigated.language);
        }
      }
      await this.startFromSentenceList(
        this.currentSectionIndex,
        this.sectionSentences,
        targetIdx,
        this.currentSectionLanguage,
      );
      return;
    }
    const prevSection = await this.loadPrevNonEmptySection(this.currentSectionIndex - 1);
    if (this.disposed || this.runToken !== token) {
      return;
    }
    if (prevSection) {
      await this.startFromSentenceList(
        prevSection.sectionIndex,
        prevSection.sentences,
        prevSection.sentences.length - 1,
        prevSection.language,
      );
    } else {
      await this.startFromSentenceList(
        this.currentSectionIndex,
        this.sectionSentences,
        0,
        this.currentSectionLanguage,
      );
    }
  }

  notifyManualNavigation(): void {
    if (this.programmaticScrollDepth > 0) {
      return;
    }
    if ((this.status === "playing" || this.status === "paused") && this.autoFollow) {
      this.autoFollow = false;
      this.emit();
    }
  }

  async returnToAudio(): Promise<void> {
    const token = this.runToken;
    this.autoFollow = true;
    this.emit();
    const target = this.activeSentence;
    if (!target) {
      return;
    }
    const current = this.reader.getCurrentSection();
    if (!current || current.index !== target.sectionIndex) {
      const navigated = await this.reader.goToSection(target.sectionIndex);
      if (this.disposed || this.runToken !== token || !this.activeSentence) {
        return;
      }
      if (navigated) {
        this.refreshSectionSentences(target.sectionIndex, navigated.doc, navigated.language);
      }
    }
    const live = this.activeSentence;
    if (!live || this.disposed || this.runToken !== token) {
      return;
    }
    this.reader.setTransientHighlight(live.sectionIndex, live.range);
    await this.scrollToSentence(live);
  }

  dismissError(): void {
    if (this.status === "error") {
      this.status = "idle";
      this.errorSessionId = null;
      this.completedSessionId = null;
      this.errorMessage = null;
      this.isUnsupportedLanguage = false;
      this.emit();
    }
  }

  private finishAtBookEnd(token: number): void {
    if (this.disposed || this.runToken !== token) {
      return;
    }
    if (!this.onChapterBoundary) {
      this.resetToIdle(false, true);
      return;
    }
    void this.reportChapterBoundary({
      chapterKey: this.getChapterForSection(this.currentSectionIndex).chapterKey,
      sectionIndex: this.currentSectionIndex,
      isBookEnd: true,
    }).then(async (outcome) => {
      if (this.disposed || this.runToken !== token) {
        return;
      }
      if (outcome.stopRequested) {
        await this.stop();
        return;
      }
      this.resetToIdle(false, true);
    });
  }

  private advanceToNextSection(token: number): void {
    if (this.disposed || this.runToken !== token) {
      return;
    }
    const nextStartSection = this.currentSectionIndex + 1;
    if (nextStartSection >= this.reader.getSectionCount()) {
      this.finishAtBookEnd(token);
      return;
    }

    this.clearChapterTimer();
    this.chapterPauseTimer = setTimeout(() => {
      this.chapterPauseTimer = null;
      if (this.disposed || this.runToken !== token) {
        return;
      }
      const probeWithoutNavigating = Boolean(this.onChapterBoundary);
      void this.loadNextNonEmptySection(nextStartSection, !probeWithoutNavigating)
        .then(async (next) => {
          if (this.disposed || this.runToken !== token) {
            return;
          }
          if (!next) {
            this.finishAtBookEnd(token);
            return;
          }
          if (this.onChapterBoundary) {
            const currentChapter = this.getChapterForSection(this.currentSectionIndex);
            const nextChapter = this.getChapterForSection(next.sectionIndex);
            if (nextChapter.chapterKey !== currentChapter.chapterKey) {
              const outcome = await this.reportChapterBoundary({
                chapterKey: currentChapter.chapterKey,
                sectionIndex: this.currentSectionIndex,
                isBookEnd: false,
              });
              if (this.disposed || this.runToken !== token) {
                return;
              }
              if (outcome.stopRequested) {
                await this.stop();
                return;
              }
            }
          }
          let sentences = next.sentences;
          let language = next.language;
          if (!next.fromLiveDocument && this.autoFollow) {
            let navigated: { doc: Document; language?: string | null } | null = null;
            try {
              navigated = await this.reader.goToSection(next.sectionIndex);
            } catch {
              // Best-effort auto-follow navigation; speech can continue from probed sentences.
            }
            if (this.disposed || this.runToken !== token) {
              return;
            }
            if (navigated) {
              const liveLanguage = navigated.language ?? next.language;
              let fresh: ReadAloudSentence[] = [];
              try {
                fresh = this.extractForSection(next.sectionIndex, navigated.doc, liveLanguage);
              } catch {
                // Keep probed sentences if live extraction fails.
              }
              if (fresh.length > 0) {
                sentences = fresh;
                language = this.resolveSectionLanguage(liveLanguage);
              }
            }
          }
          await this.startFromSentenceList(next.sectionIndex, sentences, 0, language);
        })
        .catch(() => {
          if (!this.disposed && this.runToken === token) {
            this.finishAtBookEnd(token);
          }
        });
    }, this.chapterPauseMs);
  }

  private advanceAfterCompletedSession(token: number): void {
    if (this.disposed || this.runToken !== token) {
      return;
    }
    if (this.activeSessionId) {
      this.completedSessionId = this.activeSessionId;
    }
    this.activeSessionId = null;
    this.activeSessionHasObservedPlayback = false;
    if (this.nextEnqueuedSectionIdx < this.sectionSentences.length) {
      void this.startFromSentenceList(
        this.currentSectionIndex,
        this.sectionSentences,
        this.nextEnqueuedSectionIdx,
        this.currentSectionLanguage,
      );
      return;
    }
    this.advanceToNextSection(token);
  }

  handleOverlayState(overlay: OverlayViewState): void {
    if (this.disposed) {
      return;
    }
    if (!this.activeSessionId) {
      if (
        this.status === "loading" &&
        overlay.sessionId &&
        (overlay.phase === "speaking" || overlay.phase === "paused" || overlay.phase === "error")
      ) {
        if (
          (overlay.phase === "speaking" || overlay.phase === "paused") &&
          overlay.ownerBookId != null &&
          overlay.ownerBookId !== this.bookId
        ) {
          this.resetToIdle(true);
          return;
        }
        this.pendingOverlayDuringLoad = overlay;
      }
      if (this.chapterPauseTimer === null) {
        return;
      }
    }

    // Latest-request-wins: another Reading Room window or MCP took over playback (including during chapter pause).
    const isExternalActive =
      (overlay.phase === "speaking" || overlay.phase === "paused") &&
      ((overlay.sessionId !== null && overlay.sessionId !== this.activeSessionId) ||
        (overlay.ownerBookId != null && overlay.ownerBookId !== this.bookId));
    if (isExternalActive) {
      this.resetToIdle(true);
      return;
    }

    if (this.activeSessionId && overlay.sessionId === this.activeSessionId) {
      if (overlay.phase === "speaking") {
        this.activeSessionHasObservedPlayback = true;
        if (this.status !== "playing") {
          this.status = "playing";
        }
        if (typeof overlay.sentenceIndex === "number") {
          this.latestWorkerSentenceIdx = overlay.sentenceIndex;
          if (overlay.sentenceIndex !== this.activeWorkerSentenceIdx) {
            this.activateSentence(overlay.sentenceIndex);
            if (!this.suppressLookaheadKick) {
              void this.fillLookahead(this.runToken);
            }
          }
        }
        this.emit();
        return;
      }

      if (overlay.phase === "paused") {
        this.activeSessionHasObservedPlayback = true;
        if (this.status !== "paused") {
          this.status = "paused";
          if (this.activeSentence) {
            this.reader.persistProgress(this.activeSentence.cfi);
          }
          this.emit();
        }
        return;
      }

      if (overlay.phase === "error") {
        this.clearChapterTimer();
        this.errorSessionId = overlay.sessionId;
        this.completedSessionId = null;
        this.activeSessionId = null;
        this.activeSessionHasObservedPlayback = false;
        this.reader.clearTransientHighlight();
        this.status = "error";
        this.isUnsupportedLanguage = Boolean(
          overlay.errorMessage?.includes("unsupported_language"),
        );
        this.errorMessage = this.isUnsupportedLanguage
          ? UNSUPPORTED_LANGUAGE_MESSAGE
          : (overlay.errorMessage ?? "Read-Aloud encountered an error.");
        this.emit();
        return;
      }
    }

    // Current section's worker session finished cleanly -> advance to next spine section after chapter pause.
    // Only accept idle after our session has reported playback, so late idle from a superseded session cannot advance.
    if (
      this.activeSessionId &&
      overlay.phase === "idle" &&
      overlay.sessionId === null &&
      this.status === "playing" &&
      this.activeSessionHasObservedPlayback
    ) {
      this.advanceAfterCompletedSession(this.runToken);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.clearChapterTimer();
    this.runToken += 1;
    this.scrollGeneration += 1;
    this.activeSessionId = null;
    this.errorSessionId = null;
    this.completedSessionId = null;
    this.canceledLoadingSessionId = null;
    this.pausedJumpPending = false;
    void this.flushSpokenPlace();
  }
}
