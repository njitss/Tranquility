import type {
  EpubCfi,
  OverlayViewState,
  TTSControlRequest,
  TTSControlResponse,
  TTSSpeakRequest,
  TTSSpeakResponse,
} from "@tranquility/shared";
import {
  type ReadAloudSentence,
  extractSectionSentences,
  findSentenceIndexForCfiOrQuote,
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
  scrollToRange(sectionIndex: number, range: Range): Promise<void>;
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
  chapterPauseMs?: number;
  onChange: (snapshot: ReadAloudSnapshot) => void;
}

const LOOKAHEAD_WINDOW = 2;

function isUnsupportedLanguageError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("unsupported_language");
}

/**
 * Coordinates continuous EPUB Read-Aloud: 2-sentence lookahead feeding, 1:1 transient highlighting,
 * auto-follow detach/re-attach, chapter transitions, progress persistence, and latest-request-wins.
 */
export class ReadingRoomReadAloudController {
  private readonly bookId: string;
  private readonly reader: ReadAloudReaderPort;
  private readonly tts: ReadAloudTtsPort;
  private readonly chapterPauseMs: number;
  private readonly onChange: (snapshot: ReadAloudSnapshot) => void;

  private status: ReadAloudStatus = "idle";
  private autoFollow = true;
  private errorMessage: string | null = null;
  private isUnsupportedLanguage = false;

  private activeSessionId: string | null = null;
  private currentSectionIndex = 0;
  private currentSectionLanguage: string | undefined;
  private sectionSentences: ReadAloudSentence[] = [];
  private sessionSentences: ReadAloudSentence[] = [];
  private nextEnqueuedSectionIdx = 0;
  private activeWorkerSentenceIdx = -1;
  private activeSentence: ReadAloudSentence | null = null;
  private resumePosition: { sectionIndex: number; cfi: EpubCfi; quote: string } | null = null;

  private feeding = false;
  private runToken = 0;
  private chapterPauseTimer: ReturnType<typeof setTimeout> | null = null;
  private programmaticScrollDepth = 0;
  private disposed = false;

  constructor(options: ReadingRoomReadAloudControllerOptions) {
    this.bookId = options.bookId;
    this.reader = options.reader;
    this.tts = options.tts;
    this.chapterPauseMs = options.chapterPauseMs ?? 800;
    this.onChange = options.onChange;
  }

  getSnapshot(): ReadAloudSnapshot {
    return {
      status: this.status,
      autoFollow: this.autoFollow,
      errorMessage: this.errorMessage,
      isUnsupportedLanguage: this.isUnsupportedLanguage,
      activeCfi: this.activeSentence?.cfi ?? null,
      resumeCfi: this.resumePosition?.cfi ?? null,
    };
  }

  isProgrammaticScroll(): boolean {
    return this.programmaticScrollDepth > 0;
  }

  private emit(): void {
    if (!this.disposed) {
      this.onChange(this.getSnapshot());
    }
  }

  private clearChapterTimer(): void {
    if (this.chapterPauseTimer !== null) {
      clearTimeout(this.chapterPauseTimer);
      this.chapterPauseTimer = null;
    }
  }

  private async scrollToSentence(sentence: ReadAloudSentence): Promise<void> {
    this.programmaticScrollDepth += 1;
    try {
      await this.reader.scrollToRange(sentence.sectionIndex, sentence.range);
    } finally {
      this.programmaticScrollDepth = Math.max(0, this.programmaticScrollDepth - 1);
    }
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

  private async loadNextNonEmptySection(
    startIndex: number,
    navigateIfFollowing: boolean,
  ): Promise<{
    sectionIndex: number;
    sentences: ReadAloudSentence[];
    language: string | undefined;
  } | null> {
    const total = this.reader.getSectionCount();
    for (let idx = startIndex; idx < total; idx += 1) {
      const loaded =
        navigateIfFollowing && this.autoFollow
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
        };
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
    this.sessionSentences = [];
    this.nextEnqueuedSectionIdx = clampedStart;
    this.activeWorkerSentenceIdx = -1;
    this.activeSessionId = null;
    this.errorMessage = null;
    this.isUnsupportedLanguage = false;
    this.status = "loading";
    this.emit();

    try {
      const response = await this.tts.speak({
        text: first.text,
        policy: "interrupt",
        ...(language ? { language } : {}),
      });
      if (this.disposed || this.runToken !== token) {
        return;
      }
      this.activeSessionId = response.session_id;
      this.sessionSentences = [first];
      this.nextEnqueuedSectionIdx = clampedStart + 1;
      this.status = "playing";
      this.activateSentence(0, token);
      this.emit();
      await this.fillLookahead(token);
    } catch (error) {
      if (this.disposed || this.runToken !== token) {
        return;
      }
      this.activeSessionId = null;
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

  private async fillLookahead(token: number): Promise<void> {
    if (this.feeding || !this.activeSessionId) {
      return;
    }
    this.feeding = true;
    try {
      while (
        !this.disposed &&
        this.runToken === token &&
        this.activeSessionId &&
        this.nextEnqueuedSectionIdx < this.sectionSentences.length &&
        this.sessionSentences.length - Math.max(0, this.activeWorkerSentenceIdx) < LOOKAHEAD_WINDOW
      ) {
        const nextSentence = this.sectionSentences[this.nextEnqueuedSectionIdx];
        if (!nextSentence) {
          break;
        }
        const sessionId: string = this.activeSessionId;
        await this.tts.speak({
          text: nextSentence.text,
          policy: "append",
          session_id: sessionId,
          ...(this.currentSectionLanguage ? { language: this.currentSectionLanguage } : {}),
        });
        if (this.disposed || this.runToken !== token || this.activeSessionId !== sessionId) {
          return;
        }
        this.sessionSentences.push(nextSentence);
        this.nextEnqueuedSectionIdx += 1;
      }
    } catch {
      // Errors on lookahead append will surface if session fails.
    } finally {
      this.feeding = false;
    }
  }

  private activateSentence(workerIndex: number, token = this.runToken): void {
    const sentence = this.sessionSentences[workerIndex];
    if (!sentence || this.runToken !== token) {
      return;
    }
    this.activeWorkerSentenceIdx = workerIndex;
    this.activeSentence = sentence;
    this.resumePosition = {
      sectionIndex: sentence.sectionIndex,
      cfi: sentence.cfi,
      quote: sentence.text,
    };
    this.reader.setTransientHighlight(sentence.sectionIndex, sentence.range);
    if (this.autoFollow) {
      void this.scrollToSentence(sentence);
    }
  }

  async play(): Promise<void> {
    if (this.status === "paused" && this.activeSessionId) {
      this.status = "playing";
      this.emit();
      try {
        await this.tts.controlSpeech({ action: "resume", session_id: this.activeSessionId });
      } catch {
        // Fallback if session expired on worker.
      }
      return;
    }

    if (this.status === "loading" || this.status === "playing") {
      return;
    }

    this.autoFollow = true;

    // Resume from last spoken sentence if we have a saved resume position.
    if (this.resumePosition) {
      const saved = this.resumePosition;
      const current = this.reader.getCurrentSection();
      let doc = current && current.index === saved.sectionIndex ? current.doc : null;
      let lang = current && current.index === saved.sectionIndex ? current.language : undefined;
      if (!doc) {
        const navigated = await this.reader.goToSection(saved.sectionIndex);
        if (navigated) {
          doc = navigated.doc;
          lang = navigated.language;
        }
      }
      if (doc) {
        const sentences = this.extractForSection(saved.sectionIndex, doc, lang);
        if (sentences.length > 0) {
          const idx = findSentenceIndexForCfiOrQuote(sentences, saved.cfi, saved.quote);
          await this.startFromSentenceList(
            saved.sectionIndex,
            sentences,
            idx,
            this.resolveSectionLanguage(lang),
          );
          return;
        }
      }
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
    if (nextSection) {
      await this.startFromSentenceList(
        nextSection.sectionIndex,
        nextSection.sentences,
        0,
        nextSection.language,
      );
    }
  }

  async playFromPassage(cfi: EpubCfi, quote: string): Promise<void> {
    const current = this.reader.getCurrentSection();
    if (!current) {
      return;
    }
    const sentences = this.extractForSection(current.index, current.doc, current.language);
    if (sentences.length === 0) {
      return;
    }
    this.autoFollow = true;
    const startIdx = findSentenceIndexForCfiOrQuote(sentences, cfi, quote);
    await this.startFromSentenceList(
      current.index,
      sentences,
      startIdx,
      this.resolveSectionLanguage(current.language),
    );
  }

  async pause(): Promise<void> {
    if (this.status !== "playing" || !this.activeSessionId) {
      return;
    }
    this.clearChapterTimer();
    this.status = "paused";
    if (this.activeSentence) {
      this.reader.persistProgress(this.activeSentence.cfi);
    }
    this.emit();
    try {
      await this.tts.controlSpeech({ action: "pause", session_id: this.activeSessionId });
    } catch {
      // Best-effort pause.
    }
  }

  async stop(): Promise<void> {
    this.clearChapterTimer();
    const sessionId = this.activeSessionId;
    this.runToken += 1;
    this.activeSessionId = null;
    this.status = "idle";
    this.errorMessage = null;
    this.isUnsupportedLanguage = false;
    this.autoFollow = true;
    this.reader.clearTransientHighlight();
    if (this.activeSentence) {
      this.reader.persistProgress(this.activeSentence.cfi);
    }
    this.activeSentence = null;
    this.emit();
    if (sessionId) {
      try {
        await this.tts.controlSpeech({ action: "cancel", session_id: sessionId });
      } catch {
        // Best-effort cancel.
      }
    }
  }

  async nextSentence(): Promise<void> {
    if (this.sectionSentences.length === 0) {
      await this.play();
      return;
    }
    this.autoFollow = true;
    const currentInSection = this.activeSentence?.indexInSection ?? 0;
    const targetIdx = currentInSection + 1;
    if (targetIdx < this.sectionSentences.length) {
      await this.startFromSentenceList(
        this.currentSectionIndex,
        this.sectionSentences,
        targetIdx,
        this.currentSectionLanguage,
      );
      return;
    }
    const nextSection = await this.loadNextNonEmptySection(this.currentSectionIndex + 1, true);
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

  async prevSentence(): Promise<void> {
    if (this.sectionSentences.length === 0) {
      await this.play();
      return;
    }
    this.autoFollow = true;
    const currentInSection = this.activeSentence?.indexInSection ?? 0;
    const targetIdx = currentInSection - 1;
    if (targetIdx >= 0) {
      await this.startFromSentenceList(
        this.currentSectionIndex,
        this.sectionSentences,
        targetIdx,
        this.currentSectionLanguage,
      );
      return;
    }
    const prevSection = await this.loadPrevNonEmptySection(this.currentSectionIndex - 1);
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
    this.autoFollow = true;
    this.emit();
    if (this.activeSentence) {
      const current = this.reader.getCurrentSection();
      if (!current || current.index !== this.activeSentence.sectionIndex) {
        const navigated = await this.reader.goToSection(this.activeSentence.sectionIndex);
        if (navigated) {
          const freshSentences = this.extractForSection(
            this.activeSentence.sectionIndex,
            navigated.doc,
            navigated.language,
          );
          const freshIdx = findSentenceIndexForCfiOrQuote(
            freshSentences,
            this.activeSentence.cfi,
            this.activeSentence.text,
          );
          const freshSentence = freshSentences[freshIdx];
          if (freshSentence) {
            this.activeSentence = freshSentence;
            this.reader.setTransientHighlight(freshSentence.sectionIndex, freshSentence.range);
            await this.scrollToSentence(freshSentence);
            return;
          }
        }
      }
      this.reader.setTransientHighlight(
        this.activeSentence.sectionIndex,
        this.activeSentence.range,
      );
      await this.scrollToSentence(this.activeSentence);
    }
  }

  reapplyActiveHighlight(): void {
    if ((this.status === "playing" || this.status === "paused") && this.activeSentence) {
      this.reader.setTransientHighlight(
        this.activeSentence.sectionIndex,
        this.activeSentence.range,
      );
    }
  }

  dismissError(): void {
    if (this.status === "error") {
      this.status = "idle";
      this.errorMessage = null;
      this.isUnsupportedLanguage = false;
      this.emit();
    }
  }

  handleOverlayState(overlay: OverlayViewState): void {
    if (this.disposed || !this.activeSessionId) {
      return;
    }

    // Latest-request-wins: another Reading Room window or MCP took over playback.
    if (
      overlay.sessionId &&
      overlay.sessionId !== this.activeSessionId &&
      (overlay.phase === "speaking" || overlay.phase === "paused")
    ) {
      this.yieldToExternalSession();
      return;
    }
    if (
      overlay.ownerBookId &&
      overlay.ownerBookId !== this.bookId &&
      (overlay.phase === "speaking" || overlay.phase === "paused")
    ) {
      this.yieldToExternalSession();
      return;
    }

    if (overlay.sessionId === this.activeSessionId) {
      if (overlay.phase === "speaking") {
        if (this.status !== "playing") {
          this.status = "playing";
        }
        if (
          typeof overlay.sentenceIndex === "number" &&
          overlay.sentenceIndex !== this.activeWorkerSentenceIdx
        ) {
          this.activateSentence(overlay.sentenceIndex);
          void this.fillLookahead(this.runToken);
        }
        this.emit();
        return;
      }

      if (overlay.phase === "paused") {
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
        this.activeSessionId = null;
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
    if (overlay.phase === "idle" && overlay.sessionId === null && this.status === "playing") {
      const token = this.runToken;
      this.activeSessionId = null;
      if (this.nextEnqueuedSectionIdx < this.sectionSentences.length) {
        // Still have sentences left in this section (e.g. worker finished before append arrived)
        void this.startFromSentenceList(
          this.currentSectionIndex,
          this.sectionSentences,
          this.nextEnqueuedSectionIdx,
          this.currentSectionLanguage,
        );
        return;
      }

      const nextStartSection = this.currentSectionIndex + 1;
      if (nextStartSection >= this.reader.getSectionCount()) {
        this.finishBookCleanly();
        return;
      }

      this.clearChapterTimer();
      this.chapterPauseTimer = setTimeout(() => {
        this.chapterPauseTimer = null;
        if (this.disposed || this.runToken !== token) {
          return;
        }
        void this.loadNextNonEmptySection(nextStartSection, true).then((next) => {
          if (this.disposed || this.runToken !== token) {
            return;
          }
          if (!next) {
            this.finishBookCleanly();
            return;
          }
          void this.startFromSentenceList(next.sectionIndex, next.sentences, 0, next.language);
        });
      }, this.chapterPauseMs);
    }
  }

  private yieldToExternalSession(): void {
    this.clearChapterTimer();
    this.runToken += 1;
    this.activeSessionId = null;
    this.status = "idle";
    this.errorMessage = null;
    this.isUnsupportedLanguage = false;
    this.autoFollow = true;
    this.reader.clearTransientHighlight();
    if (this.activeSentence) {
      this.reader.persistProgress(this.activeSentence.cfi);
    }
    this.activeSentence = null;
    this.emit();
  }

  private finishBookCleanly(): void {
    this.clearChapterTimer();
    this.activeSessionId = null;
    this.status = "idle";
    this.errorMessage = null;
    this.isUnsupportedLanguage = false;
    this.autoFollow = true;
    this.reader.clearTransientHighlight();
    if (this.activeSentence) {
      this.reader.persistProgress(this.activeSentence.cfi);
    }
    this.activeSentence = null;
    this.emit();
  }

  dispose(): void {
    this.disposed = true;
    this.clearChapterTimer();
    this.runToken += 1;
    this.activeSessionId = null;
  }
}
