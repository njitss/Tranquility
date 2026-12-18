import type {
  OverlayViewState,
  ReadAloudCommand,
  TTSControlRequest,
  TTSControlResponse,
  TTSPlaybackProgress,
  TTSSpeakRequest,
  TTSSpeakResponse,
  TTSStreamEvent,
} from "@tranquility/shared";
import type { HotkeyAdapter, SelectionCaptureAdapter } from "../adapters/interfaces.js";
import type { SettingsStore } from "./settings-store.js";
import type { InferenceWorkerClientPort } from "./worker-client.js";

type TerminalStreamEvent = Extract<TTSStreamEvent, { type: "completed" | "cancelled" | "error" }>;

export interface SpeechTerminalOutcome {
  status: "completed" | "cancelled" | "error";
  sentenceCount: number;
  errorMessage?: string;
}

export interface SpeechWaitResult {
  response: TTSSpeakResponse;
  terminal: SpeechTerminalOutcome;
}

export interface TTSQueueCoordinatorDeps {
  settingsStore: SettingsStore;
  workerClient: InferenceWorkerClientPort;
  hotkeys: HotkeyAdapter;
  selectionCapture: SelectionCaptureAdapter;
  onOverlayUpdate: (overlay: OverlayViewState) => void;
}

export class TTSQueueCoordinator {
  private readonly deps: TTSQueueCoordinatorDeps;
  private unsubHotkey: (() => void) | null = null;
  private unsubStream: (() => void) | null = null;
  private activeSessionId: string | null = null;
  private activeOwnerBookId: string | null = null;
  private pendingOwnerBookId: string | null = null;
  private lastErrorSessionId: string | null = null;
  private speakSeq = 0;
  private selectionSeq = 0;
  private lastSubtitle: string | null = null;
  private lastSentenceIndex: number | null = null;
  private lastTotalSentences: number | null = null;
  private audioHostConnected = false;
  private isPaused = false;
  private commandChain: Promise<void> = Promise.resolve();
  private readonly handledSessions = new Map<string, "active" | "terminal">();
  private readonly sentenceCache = new Map<
    string,
    { totalSentences: number; texts: Map<number, string> }
  >();

  constructor(deps: TTSQueueCoordinatorDeps) {
    this.deps = deps;
  }

  setAudioHostConnected(connected: boolean): void {
    this.audioHostConnected = connected;
  }

  getActiveOwnerBookId(): string | null {
    return this.activeOwnerBookId;
  }

  getActivePlayback(): { sessionId: string | null; ownerBookId: string | null } {
    return {
      sessionId: this.activeSessionId,
      ownerBookId: this.activeOwnerBookId,
    };
  }

  getActiveSessionId(): string | null {
    return this.activeSessionId;
  }

  private clearSessionCache(): void {
    if (this.activeSessionId) {
      this.sentenceCache.delete(this.activeSessionId);
    }
    this.activeSessionId = null;
    this.activeOwnerBookId = null;
    this.lastErrorSessionId = null;
    this.lastSubtitle = null;
    this.lastSentenceIndex = null;
    this.lastTotalSentences = null;
    this.isPaused = false;
  }

  private cacheSentence(
    sessionId: string,
    sentenceIndex: number,
    text: string,
    totalSentences: number,
  ): void {
    let entry = this.sentenceCache.get(sessionId);
    if (!entry) {
      entry = { totalSentences, texts: new Map() };
      this.sentenceCache.set(sessionId, entry);
      if (this.sentenceCache.size > 32) {
        const oldest = this.sentenceCache.keys().next().value;
        if (oldest !== undefined) {
          this.sentenceCache.delete(oldest);
        }
      }
    }
    entry.totalSentences = Math.max(entry.totalSentences, totalSentences);
    entry.texts.set(sentenceIndex, text);
  }

  private recordSessionState(sessionId: string, state: "active" | "terminal"): void {
    this.handledSessions.set(sessionId, state);
    if (this.handledSessions.size > 32) {
      const oldest = this.handledSessions.keys().next().value;
      if (oldest !== undefined) {
        this.handledSessions.delete(oldest);
      }
    }
  }

  private reportError(err: unknown, sessionId: string | null = null): void {
    const message = err instanceof Error ? err.message : String(err);
    this.clearSessionCache();
    this.lastErrorSessionId = sessionId;
    this.deps.onOverlayUpdate({
      phase: "error",
      subtitle: null,
      sessionId,
      ownerBookId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: message,
    });
  }

  start(): void {
    if (!this.unsubStream) {
      this.unsubStream = this.deps.workerClient.subscribeToTtsStream((event) => {
        this.handleStreamEvent(event);
      });
    }
    if (!this.unsubHotkey) {
      this.unsubHotkey = this.deps.hotkeys.onHotkeyDown((action) => {
        if (action === "speak_selection") {
          void this.speakSelection().catch(() => {
            // Selection failures are reported with request-sequence guards in speakSelection.
          });
        }
      });
    }
  }

  private async reportSelectionError(err: unknown, selectionSeq: number): Promise<void> {
    if (selectionSeq !== this.selectionSeq) {
      return;
    }
    if (this.activeSessionId) {
      try {
        await this.control({ action: "cancel" });
      } catch {
        // control() resets the overlay on cancel failure; still report the capture error below.
      }
      if (selectionSeq !== this.selectionSeq) {
        return;
      }
    }
    this.reportError(err);
  }

  private shouldIgnoreSessionEvent(sessionId: string): boolean {
    if (this.handledSessions.get(sessionId) === "terminal") {
      return true;
    }
    if (this.activeSessionId && sessionId !== this.activeSessionId) {
      return true;
    }
    return !this.activeSessionId && this.handledSessions.has(sessionId);
  }

  private handleStreamEvent(event: TTSStreamEvent): void {
    if (this.shouldIgnoreSessionEvent(event.session_id)) {
      return;
    }

    switch (event.type) {
      case "started": {
        const alreadyActive = this.activeSessionId === event.session_id;
        if (!alreadyActive) {
          this.activeOwnerBookId = this.pendingOwnerBookId;
        }
        this.activeSessionId = event.session_id;
        this.isPaused = false;
        this.recordSessionState(event.session_id, "active");
        this.lastTotalSentences = Math.max(this.lastTotalSentences ?? 0, event.total_sentences);
        this.lastSentenceIndex = alreadyActive ? (this.lastSentenceIndex ?? 0) : 0;
        this.deps.onOverlayUpdate({
          phase: "speaking",
          subtitle: this.lastSubtitle ?? "Preparing speech...",
          sessionId: event.session_id,
          ownerBookId: this.activeOwnerBookId,
          sentenceIndex: this.lastSentenceIndex,
          totalSentences: this.lastTotalSentences,
          activeWord: null,
          errorMessage: null,
        });
        break;
      }
      case "sentence":
        if (this.activeSessionId !== event.session_id) {
          this.activeOwnerBookId = this.pendingOwnerBookId;
        }
        this.activeSessionId = event.session_id;
        this.recordSessionState(event.session_id, "active");
        this.cacheSentence(
          event.session_id,
          event.sentence_index,
          event.text,
          event.total_sentences,
        );
        this.lastTotalSentences = event.total_sentences;
        if (this.audioHostConnected) {
          break;
        }
        this.lastSubtitle = event.text;
        this.lastSentenceIndex = event.sentence_index;
        this.deps.onOverlayUpdate({
          phase: "speaking",
          subtitle: event.text,
          sessionId: event.session_id,
          ownerBookId: this.activeOwnerBookId,
          sentenceIndex: event.sentence_index,
          totalSentences: event.total_sentences,
          activeWord: null,
          errorMessage: null,
        });
        break;
      case "paused":
        this.isPaused = true;
        this.recordSessionState(event.session_id, "active");
        this.deps.onOverlayUpdate({
          phase: "paused",
          subtitle: this.lastSubtitle,
          sessionId: event.session_id,
          ownerBookId: this.activeOwnerBookId,
          sentenceIndex: this.audioHostConnected
            ? (this.lastSentenceIndex ?? 0)
            : event.sentence_index,
          totalSentences: this.lastTotalSentences,
          activeWord: null,
          errorMessage: null,
        });
        break;
      case "resumed":
        this.isPaused = false;
        this.recordSessionState(event.session_id, "active");
        this.deps.onOverlayUpdate({
          phase: "speaking",
          subtitle: this.lastSubtitle,
          sessionId: event.session_id,
          ownerBookId: this.activeOwnerBookId,
          sentenceIndex: this.audioHostConnected
            ? (this.lastSentenceIndex ?? 0)
            : event.sentence_index,
          totalSentences: this.lastTotalSentences,
          activeWord: null,
          errorMessage: null,
        });
        break;
      case "completed":
      case "cancelled":
        this.recordSessionState(event.session_id, "terminal");
        this.clearSessionCache();
        this.deps.onOverlayUpdate({
          phase: "idle",
          subtitle: null,
          sessionId: null,
          ownerBookId: null,
          sentenceIndex: null,
          totalSentences: null,
          activeWord: null,
          errorMessage: null,
        });
        break;
      case "error":
        this.recordSessionState(event.session_id, "terminal");
        this.clearSessionCache();
        this.lastErrorSessionId = event.session_id;
        this.deps.onOverlayUpdate({
          phase: "error",
          subtitle: null,
          sessionId: event.session_id,
          ownerBookId: null,
          sentenceIndex: null,
          totalSentences: null,
          activeWord: null,
          errorMessage: event.message,
        });
        break;
    }
  }

  async ensureTtsModelReady(): Promise<void> {
    const settings = this.deps.settingsStore.get();
    const health = await this.deps.workerClient.health();
    if (
      health.active_tts.state !== "ready" ||
      health.active_tts.provider_id !== settings.tts.providerId ||
      health.active_tts.model_id !== settings.tts.modelId
    ) {
      await this.deps.workerClient.loadModel({
        kind: "tts",
        provider_id: settings.tts.providerId,
        model_id: settings.tts.modelId,
        config: {
          ...(settings.tts.providerConfig[settings.tts.providerId] ?? {}),
          expressiveness: settings.tts.expressiveness,
        },
      });
    }
  }

  async speakText(
    request: TTSSpeakRequest,
    ownerBookId?: string | null,
  ): Promise<TTSSpeakResponse> {
    return this.speakTextRequest(request, ownerBookId ?? null, null);
  }

  private async speakTextRequest(
    request: TTSSpeakRequest,
    ownerBookId: string | null,
    selectionRequestSeq: number | null,
  ): Promise<TTSSpeakResponse> {
    this.start();
    const isAppend = request.policy === "append";
    const seq = isAppend ? this.speakSeq : ++this.speakSeq;
    if (!isAppend) {
      if (selectionRequestSeq === null) {
        this.selectionSeq += 1;
      }
      this.clearSessionCache();
      this.pendingOwnerBookId = ownerBookId ?? null;
      this.deps.onOverlayUpdate({
        phase: "idle",
        subtitle: null,
        sessionId: null,
        ownerBookId: null,
        sentenceIndex: null,
        totalSentences: null,
        activeWord: null,
        errorMessage: null,
      });
    }

    try {
      await this.ensureTtsModelReady();
    } catch (error) {
      if (!isAppend && seq === this.speakSeq) {
        this.pendingOwnerBookId = null;
      }
      throw error;
    }

    if (!isAppend && seq !== this.speakSeq) {
      return { session_id: "cancelled", sentence_count: 0, status: "queued" };
    }

    const settings = this.deps.settingsStore.get();
    const providerConfig = settings.tts.providerConfig[settings.tts.providerId] ?? {};
    const rawInstruct = providerConfig.instruct;
    const configuredInstruct =
      typeof rawInstruct === "string" && rawInstruct.trim().length > 0
        ? rawInstruct.trim()
        : undefined;
    const instruct = request.instruct ?? configuredInstruct;
    let response: TTSSpeakResponse;
    try {
      response = await this.deps.workerClient.speak({
        ...request,
        voice_id: request.voice_id ?? settings.tts.voiceId,
        speed: request.speed ?? settings.tts.speed,
        pitch: request.pitch ?? settings.tts.pitch,
        volume: request.volume ?? settings.tts.volume,
        sentence_pause_ms: request.sentence_pause_ms ?? settings.tts.sentencePauseMs,
        ...(instruct ? { instruct } : {}),
        options: {
          ...providerConfig,
          expressiveness: settings.tts.expressiveness,
          ...(request.options ?? {}),
        },
      });
    } catch (error) {
      if (!isAppend && seq === this.speakSeq) {
        this.pendingOwnerBookId = null;
      }
      throw error;
    }

    if (!isAppend && seq !== this.speakSeq) {
      this.recordSessionState(response.session_id, "terminal");
      // Stale or cancelled-while-loading speak: cancel ghost session if it started while no newer session owns it.
      if (this.activeSessionId === null) {
        void this.deps.workerClient
          .controlSpeech({ action: "cancel", session_id: response.session_id })
          .catch(() => {});
      }
      return { session_id: "cancelled", sentence_count: 0, status: "queued" };
    }

    const resolvedOwner = isAppend ? this.activeOwnerBookId : (ownerBookId ?? null);
    if (!isAppend) {
      this.pendingOwnerBookId = null;
    }

    const streamState = this.handledSessions.get(response.session_id);
    if (streamState === "terminal") {
      return response;
    }

    if (streamState !== "active") {
      this.activeSessionId = response.session_id;
      this.activeOwnerBookId = resolvedOwner;
      this.lastSubtitle = request.text;
      this.lastTotalSentences = response.sentence_count;
      this.lastSentenceIndex = 0;
      this.deps.onOverlayUpdate({
        phase: "speaking",
        subtitle: request.text,
        sessionId: response.session_id,
        ownerBookId: this.activeOwnerBookId,
        sentenceIndex: 0,
        totalSentences: response.sentence_count,
        activeWord: null,
        errorMessage: null,
      });
    } else if (!isAppend && !this.isPaused) {
      this.deps.onOverlayUpdate({
        phase: "speaking",
        subtitle:
          this.lastSubtitle ??
          (this.activeSessionId === response.session_id ? "Preparing speech..." : request.text),
        sessionId: response.session_id,
        ownerBookId: this.activeOwnerBookId ?? resolvedOwner,
        sentenceIndex: this.lastSentenceIndex ?? 0,
        totalSentences: this.lastTotalSentences ?? response.sentence_count,
        activeWord: null,
        errorMessage: null,
      });
    }
    return response;
  }

  async speakTextAndWait(
    request: TTSSpeakRequest,
    ownerBookId?: string | null,
    timeoutMs = 30_000,
    onSessionCreated?: (sessionId: string) => void,
  ): Promise<SpeechWaitResult> {
    this.start();
    const earlyTerminalEvents = new Map<string, TerminalStreamEvent>();
    const earlySentenceCounts = new Map<string, number>();
    let targetSessionId: string | null = null;
    let targetSentenceCount = 0;
    let unsubscribe: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let resolveWait: ((outcome: SpeechTerminalOutcome) => void) | null = null;
    let rejectWait: ((err: Error) => void) | null = null;

    const clearTimer = (): void => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const cleanup = (): void => {
      clearTimer();
      unsubscribe?.();
      unsubscribe = null;
    };

    const outcomeFromEvent = (
      event: TerminalStreamEvent,
      fallbackSentenceCount: number,
      sessionId: string | null,
    ): SpeechTerminalOutcome => {
      const sentenceCount =
        event.type === "completed"
          ? Math.max(fallbackSentenceCount, event.total_sentences)
          : fallbackSentenceCount;
      return {
        status: event.type,
        sentenceCount,
        ...(event.type === "error" ? { errorMessage: event.message } : {}),
      };
    };

    const resetTimer = (): void => {
      clearTimer();
      timer = setTimeout(() => {
        cleanup();
        rejectWait?.(
          new Error(
            `Timed out waiting for speech session ${targetSessionId ?? ""} after ${timeoutMs}ms.`,
          ),
        );
      }, timeoutMs);
    };

    unsubscribe = this.deps.workerClient.subscribeToTtsStream((event) => {
      if (targetSessionId === null) {
        if (event.type === "started" || event.type === "sentence") {
          earlySentenceCounts.set(
            event.session_id,
            Math.max(earlySentenceCounts.get(event.session_id) ?? 0, event.total_sentences),
          );
        }
        if (event.type === "completed" || event.type === "cancelled" || event.type === "error") {
          earlyTerminalEvents.set(event.session_id, event);
        }
        return;
      }
      if (event.session_id !== targetSessionId) {
        return;
      }
      if (event.type === "started" || event.type === "sentence") {
        targetSentenceCount = Math.max(targetSentenceCount, event.total_sentences);
      } else if (event.type === "completed") {
        targetSentenceCount = Math.max(targetSentenceCount, event.total_sentences);
      }
      resetTimer();
      if (event.type === "completed" || event.type === "cancelled" || event.type === "error") {
        const outcome = outcomeFromEvent(event, targetSentenceCount, targetSessionId);
        cleanup();
        resolveWait?.(outcome);
      }
    });

    let response: TTSSpeakResponse;
    try {
      response = await this.speakText(request, ownerBookId);
    } catch (error) {
      cleanup();
      throw error;
    }

    if (response.session_id === "cancelled") {
      cleanup();
      return {
        response,
        terminal: { status: "cancelled", sentenceCount: 0 },
      };
    }

    targetSessionId = response.session_id;
    targetSentenceCount = Math.max(
      response.sentence_count,
      earlySentenceCounts.get(targetSessionId) ?? 0,
    );
    onSessionCreated?.(targetSessionId);
    const early = earlyTerminalEvents.get(targetSessionId);
    if (early) {
      cleanup();
      return {
        response,
        terminal: outcomeFromEvent(early, targetSentenceCount, targetSessionId),
      };
    }

    const terminal = await new Promise<SpeechTerminalOutcome>((resolve, reject) => {
      resolveWait = resolve;
      rejectWait = reject;
      resetTimer();
    });
    return { response, terminal };
  }

  async stopIfOwnedByBook(bookId: string): Promise<boolean> {
    let owned = false;
    if (this.pendingOwnerBookId === bookId) {
      this.speakSeq += 1;
      this.pendingOwnerBookId = null;
      owned = true;
    }
    if (this.activeOwnerBookId !== bookId) {
      return owned;
    }
    try {
      await this.control({ action: "cancel" });
    } catch {
      // control() owns cancel cleanup, including guarding against stale rejections.
    }
    return true;
  }

  async speakSelection(): Promise<TTSSpeakResponse | null> {
    const requestSeq = ++this.selectionSeq;
    try {
      const selected = await this.deps.selectionCapture.captureSelectedText();
      if (requestSeq !== this.selectionSeq) {
        return null;
      }
      if (!selected || !selected.trim()) {
        return null;
      }
      return await this.speakTextRequest({ text: selected.trim() }, null, requestSeq);
    } catch (err) {
      if (requestSeq !== this.selectionSeq) {
        return null;
      }
      await this.reportSelectionError(err, requestSeq);
      throw err;
    }
  }

  private shouldClearCancelledState(
    targetSessionId: string | undefined,
    responseSessionId?: string | null,
  ): boolean {
    if (targetSessionId === undefined) {
      return this.activeSessionId === null;
    }
    const responseMatches =
      responseSessionId === undefined ||
      responseSessionId === null ||
      responseSessionId === targetSessionId;
    if (this.activeSessionId === null) {
      return targetSessionId === this.lastErrorSessionId && responseMatches;
    }
    if (this.activeSessionId !== targetSessionId) {
      return false;
    }
    return responseMatches;
  }

  async control(request: TTSControlRequest): Promise<TTSControlResponse> {
    const targetSessionId = request.session_id ?? this.activeSessionId ?? undefined;
    let res: TTSControlResponse;
    try {
      res = await this.deps.workerClient.controlSpeech({
        ...request,
        session_id: targetSessionId,
      });
    } catch (err) {
      if (request.action === "cancel" && this.shouldClearCancelledState(targetSessionId)) {
        this.clearSessionCache();
        this.deps.onOverlayUpdate({
          phase: "idle",
          subtitle: null,
          sessionId: null,
          ownerBookId: null,
          sentenceIndex: null,
          totalSentences: null,
          activeWord: null,
          errorMessage: null,
        });
      }
      throw err;
    }
    if (this.activeSessionId !== null && this.activeSessionId !== targetSessionId) {
      return res;
    }
    if (
      (request.action === "seek_sentence" || request.action === "skip_next") &&
      (res.status === "speaking" || res.status === "paused")
    ) {
      this.lastSentenceIndex = res.sentence_index;
    }
    if (res.status === "paused") {
      this.isPaused = true;
      this.deps.onOverlayUpdate({
        phase: "paused",
        subtitle: this.lastSubtitle,
        sessionId: res.session_id,
        ownerBookId: this.activeOwnerBookId,
        sentenceIndex: this.audioHostConnected ? (this.lastSentenceIndex ?? 0) : res.sentence_index,
        totalSentences: this.lastTotalSentences,
        activeWord: null,
        errorMessage: null,
      });
    } else if (res.status === "speaking") {
      this.isPaused = false;
      this.deps.onOverlayUpdate({
        phase: "speaking",
        subtitle: this.lastSubtitle,
        sessionId: res.session_id,
        ownerBookId: this.activeOwnerBookId,
        sentenceIndex: this.audioHostConnected ? (this.lastSentenceIndex ?? 0) : res.sentence_index,
        totalSentences: this.lastTotalSentences,
        activeWord: null,
        errorMessage: null,
      });
    } else if (
      res.status === "cancelled" ||
      res.status === "idle" ||
      res.status === "completed" ||
      (request.action === "cancel" && res.status === "error")
    ) {
      if (res.session_id) {
        this.recordSessionState(res.session_id, "terminal");
      }
      if (this.shouldClearCancelledState(targetSessionId, res.session_id)) {
        this.clearSessionCache();
        this.deps.onOverlayUpdate({
          phase: "idle",
          subtitle: null,
          sessionId: null,
          ownerBookId: null,
          sentenceIndex: null,
          totalSentences: null,
          activeWord: null,
          errorMessage: null,
        });
      }
    }
    return res;
  }

  handleReadAloudCommand(command: ReadAloudCommand): Promise<void> {
    const sessionId = this.activeSessionId;
    const run = async (): Promise<void> => {
      if (!sessionId || this.activeSessionId !== sessionId) {
        return;
      }
      switch (command) {
        case "toggle_play_pause":
          await this.control({
            action: this.isPaused ? "resume" : "pause",
            session_id: sessionId,
          });
          return;
        case "stop":
          await this.control({ action: "cancel", session_id: sessionId });
          return;
        case "previous_sentence": {
          const currentIndex = Math.max(0, this.lastSentenceIndex ?? 0);
          await this.control({
            action: "seek_sentence",
            sentence_index: Math.max(0, currentIndex - 1),
            session_id: sessionId,
          });
          return;
        }
        case "next_sentence": {
          const currentIndex = Math.max(0, this.lastSentenceIndex ?? 0);
          const totalSentences = this.lastTotalSentences;
          if (totalSentences !== null && currentIndex + 1 >= totalSentences) {
            await this.control({ action: "cancel", session_id: sessionId });
            return;
          }
          await this.control({
            action: "seek_sentence",
            sentence_index: currentIndex + 1,
            session_id: sessionId,
          });
          return;
        }
        case "previous_paragraph":
        case "next_paragraph":
          return;
      }
    };
    const next = this.commandChain.then(run, run);
    this.commandChain = next.catch(() => {});
    return next;
  }

  handleAudioSentenceStarted(progress: TTSPlaybackProgress): void {
    if (this.shouldIgnoreSessionEvent(progress.session_id)) {
      return;
    }
    if (this.activeSessionId !== progress.session_id) {
      this.activeOwnerBookId = this.pendingOwnerBookId;
      this.activeSessionId = progress.session_id;
      this.isPaused = false;
      this.recordSessionState(progress.session_id, "active");
    }

    const cached = this.sentenceCache.get(progress.session_id);
    const subtitle =
      progress.text ||
      cached?.texts.get(progress.sentence_index) ||
      this.lastSubtitle ||
      "Preparing speech...";
    const totalSentences = Math.max(
      progress.total_sentences,
      cached?.totalSentences ?? 0,
      this.lastTotalSentences ?? 0,
    );

    this.lastSubtitle = subtitle;
    this.lastSentenceIndex = progress.sentence_index;
    this.lastTotalSentences = totalSentences;

    this.deps.onOverlayUpdate({
      phase: this.isPaused ? "paused" : "speaking",
      subtitle,
      sessionId: progress.session_id,
      ownerBookId: this.activeOwnerBookId,
      sentenceIndex: progress.sentence_index,
      totalSentences,
      activeWord: null,
      errorMessage: null,
    });
  }

  dispose(): void {
    this.unsubHotkey?.();
    this.unsubHotkey = null;
    this.unsubStream?.();
    this.unsubStream = null;
    this.handledSessions.clear();
    this.sentenceCache.clear();
  }
}
