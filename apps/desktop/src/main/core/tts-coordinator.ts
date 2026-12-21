import {
  type ActiveSlotStatus,
  type CompiledPronunciationLexicon,
  type ModelEvent,
  type NarrationSettings,
  type OverlayViewState,
  type PronunciationDraft,
  PronunciationDraftSchema,
  type PronunciationEntry,
  type ProviderDescriptor,
  READ_ALOUD_NOW_PLAYING_ARTIST,
  READ_ALOUD_NOW_PLAYING_FALLBACK_TITLE,
  type ReadAloudCommand,
  type TTSAudioStreamFrame,
  type TTSControlRequest,
  type TTSControlResponse,
  type TTSPlaybackConfig,
  type TTSPlaybackProgress,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
  type TTSStreamEvent,
  compilePronunciationLexicon,
  narrationEngineSupportsExpressiveness,
  normalizePronunciationKey,
  resolveEffectiveNarrationSettings,
} from "@tranquility/shared";
import type {
  HotkeyAdapter,
  ReadAloudNowPlayingPresentation,
  SelectionCaptureAdapter,
} from "../adapters/interfaces.js";
import type { ReadAloudSleepTimerPlayback } from "./read-aloud-sleep-timer.js";
import type { SettingsStore } from "./settings-store.js";
import type { InferenceWorkerClientPort } from "./worker-client.js";

export const NO_TEXT_SELECTED_MESSAGE = "No text selected.";
export const SELECTION_CAPTURE_PERMISSION_MESSAGE =
  "Couldn't read the selected text. Check Accessibility permissions in Settings.";
export const SELECTION_CAPTURE_FAILED_MESSAGE = "Couldn't read the selected text.";
export const TTS_MODEL_DOWNLOADING_MESSAGE =
  "Read-Aloud Model is downloading. Wait for it to finish in Settings.";
export const TRANSIENT_OVERLAY_ERROR_MS = 2500;
const TTS_MODEL_READY_POLL_MS = 500;
const MAX_BOOK_PRONUNCIATION_CACHE_ENTRIES = 16;
const PREPARING_SPEECH_SUBTITLE = "Preparing speech…";
const TTS_SHUTDOWN_CANCEL_TIMEOUT_MS = 1_000;

class TtsModelDownloadingError extends Error {
  constructor() {
    super(TTS_MODEL_DOWNLOADING_MESSAGE);
    this.name = "TtsModelDownloadingError";
  }
}

class TtsModelWaitCancelledError extends Error {
  constructor() {
    super("Read-Aloud preparation cancelled.");
    this.name = "TtsModelWaitCancelledError";
  }
}

interface ModelLoadOperation {
  preparing: boolean;
  readonly preparingListeners: Set<() => void>;
  cancelled: boolean;
  readonly cancelListeners: Set<() => void>;
  promise: Promise<void>;
}

function sanitizeProviderConfig(config: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(config).filter(([key]) => key !== "expressiveness"));
}

interface PronunciationLexiconCacheEntry {
  readonly revision: number;
  readonly entries: readonly PronunciationEntry[];
  readonly lexicon: CompiledPronunciationLexicon;
}

function createCancelledSpeakResponse(): TTSSpeakResponse {
  return { session_id: "cancelled", sentence_count: 0, status: "queued" };
}

function createIdleOverlay(): OverlayViewState {
  return {
    phase: "idle",
    subtitle: null,
    sessionId: null,
    ownerBookId: null,
    sentenceIndex: null,
    totalSentences: null,
    activeWord: null,
    errorMessage: null,
  };
}

function selectionCaptureErrorMessage(error: unknown): string {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? (error as { code?: unknown }).code
      : undefined;
  return code === "permission-denied"
    ? SELECTION_CAPTURE_PERMISSION_MESSAGE
    : SELECTION_CAPTURE_FAILED_MESSAGE;
}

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

export interface NarrationSettingsReader {
  getNarrationSettings(bookId: string): Promise<NarrationSettings | null>;
}

export interface ReadAloudPlaybackObserver {
  onSpeechStart(ownerBookId: string | null): void;
  onPlaybackState(playback: ReadAloudSleepTimerPlayback): void;
  onPlaybackError(): void;
}

export interface PreviewBookReader {
  getBook(bookId: string): Promise<{ id: string } | null> | { id: string } | null;
}

export interface TTSQueueCoordinatorDeps {
  settingsStore: SettingsStore;
  workerClient: InferenceWorkerClientPort;
  hotkeys: HotkeyAdapter;
  selectionCapture: SelectionCaptureAdapter;
  onOverlayUpdate: (overlay: OverlayViewState) => void;
  cancelDictation?: () => Promise<void> | void;
  getPronunciationEntries?: (
    bookId?: string | null,
  ) => Promise<readonly PronunciationEntry[]> | readonly PronunciationEntry[];
  narrationSettingsReader?: NarrationSettingsReader;
  previewBookReader?: PreviewBookReader;
  getTtsProviders?: () => readonly ProviderDescriptor[];
  playbackObserver?: ReadAloudPlaybackObserver;
  onActiveOwnerChanged?: (ownerBookId: string | null) => void;
  onEffectivePlaybackConfig?: (config: TTSPlaybackConfig) => void;
  onReadAloudPresentationChanged?: (presentation: ReadAloudNowPlayingPresentation | null) => void;
}

interface EffectiveSpeechSettings {
  providerId: string;
  modelId: string;
  voiceId: string;
  speed: number;
  expressiveness: number | null;
  supportsExpressiveness: boolean;
  providerConfig: Record<string, unknown>;
  pitch: number;
  volume: number;
  sentencePauseMs: number;
}

export class TTSQueueCoordinator {
  private readonly deps: TTSQueueCoordinatorDeps;
  private unsubHotkey: (() => void) | null = null;
  private unsubStream: (() => void) | null = null;
  private unsubAudioStream: (() => void) | null = null;
  private readonly audioStreamListeners = new Set<(frame: TTSAudioStreamFrame) => void>();
  private readonly sessionPlaybackConfigs = new Map<string, TTSPlaybackConfig>();
  private readonly pendingAudioFrames = new Map<string, TTSAudioStreamFrame[]>();
  private activeSessionId: string | null = null;
  private activeOwnerBookId: string | null = null;
  private pendingOwnerBookId: string | null = null;
  private lastOwnerPlayback: { sessionId: string; ownerBookId: string } | null = null;
  private lastErrorSessionId: string | null = null;
  private lastErrorOwnerBookId: string | null = null;
  private pendingInterruptSeq: number | null = null;
  private speakSeq = 0;
  private selectionSeq = 0;
  private lastSubtitle: string | null = null;
  private lastSentenceIndex: number | null = null;
  private lastTotalSentences: number | null = null;
  private audioHostConnected = false;
  private isPaused = false;
  private disposed = false;
  private disposePromise: Promise<void> | null = null;
  private pendingReadAloudStarts = 0;
  private transientErrorTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly modelLoadOperations = new Map<string, ModelLoadOperation>();
  private readonly inFlightSpeaks = new Set<Promise<unknown>>();
  private commandChain: Promise<void> = Promise.resolve();
  private readonly handledSessions = new Map<string, "active" | "terminal">();
  private readonly sentenceCache = new Map<
    string,
    { totalSentences: number; texts: Map<number, string> }
  >();
  private pronunciationLexiconRevision = 0;
  private pronunciationLexiconCache: PronunciationLexiconCacheEntry | null = null;
  private pronunciationLexiconPromise: {
    readonly revision: number;
    readonly promise: Promise<PronunciationLexiconCacheEntry>;
  } | null = null;
  private readonly bookPronunciationLexiconCache = new Map<
    string,
    PronunciationLexiconCacheEntry
  >();
  private readonly bookPronunciationLexiconPromises = new Map<
    string,
    { readonly revision: number; readonly promise: Promise<PronunciationLexiconCacheEntry> }
  >();
  private readonly pronunciationOverlayLexicons = new Map<string, CompiledPronunciationLexicon>();

  constructor(deps: TTSQueueCoordinatorDeps) {
    this.deps = deps;
  }

  setAudioHostConnected(connected: boolean): void {
    this.audioHostConnected = connected;
  }

  getActiveOwnerBookId(): string | null {
    return this.activeOwnerBookId;
  }

  private setActiveOwnerBookId(ownerBookId: string | null): void {
    if (this.activeOwnerBookId === ownerBookId) {
      return;
    }
    this.activeOwnerBookId = ownerBookId;
    this.deps.onActiveOwnerChanged?.(ownerBookId);
  }

  private buildPlaybackConfig(
    effective: EffectiveSpeechSettings,
    ownerBookId: string | null,
  ): TTSPlaybackConfig {
    const providers = this.deps.getTtsProviders?.() ?? [];
    const provider = providers.find((candidate) => candidate.id === effective.providerId);
    return {
      speed: effective.speed,
      volume: effective.volume,
      nativeSpeed: provider?.capabilities.native_speed ?? true,
      ownerBookId,
    };
  }

  async getEffectivePlaybackConfig(ownerBookId?: string | null): Promise<TTSPlaybackConfig> {
    const resolvedOwner = ownerBookId === undefined ? this.activeOwnerBookId : ownerBookId;
    let effective: EffectiveSpeechSettings;
    try {
      effective = await this.resolveSpeechSettings(resolvedOwner);
    } catch {
      effective = this.resolveGlobalTtsSettings(this.deps.settingsStore.get());
    }
    return this.buildPlaybackConfig(effective, resolvedOwner);
  }

  subscribeToTtsAudioStream(listener: (frame: TTSAudioStreamFrame) => void): () => void {
    this.audioStreamListeners.add(listener);
    if (!this.unsubAudioStream) {
      this.unsubAudioStream =
        this.deps.workerClient.subscribeToTtsAudioStream?.((frame) => {
          this.handleAudioStreamFrame(frame);
        }) ?? null;
    }
    return () => {
      this.audioStreamListeners.delete(listener);
      if (this.audioStreamListeners.size === 0) {
        this.unsubAudioStream?.();
        this.unsubAudioStream = null;
      }
    };
  }

  private forwardAudioStreamFrame(frame: TTSAudioStreamFrame, config: TTSPlaybackConfig): void {
    const enriched: TTSAudioStreamFrame = { ...frame, playbackConfig: config };
    for (const listener of this.audioStreamListeners) {
      listener(enriched);
    }
  }

  private handleAudioStreamFrame(frame: TTSAudioStreamFrame): void {
    const sessionId = frame.event.session_id;
    const config = this.sessionPlaybackConfigs.get(sessionId);
    if (!config) {
      const pending = this.pendingAudioFrames.get(sessionId) ?? [];
      pending.push(frame);
      this.pendingAudioFrames.set(sessionId, pending);
      return;
    }
    this.forwardAudioStreamFrame(frame, config);
  }

  private registerSessionPlaybackConfig(sessionId: string, config: TTSPlaybackConfig): void {
    if (!this.sessionPlaybackConfigs.has(sessionId)) {
      if (this.sessionPlaybackConfigs.size >= 32) {
        const oldest = this.sessionPlaybackConfigs.keys().next().value;
        if (oldest !== undefined) {
          this.sessionPlaybackConfigs.delete(oldest);
        }
      }
      this.sessionPlaybackConfigs.set(sessionId, config);
    }
    const activeConfig = this.sessionPlaybackConfigs.get(sessionId) ?? config;
    const pending = this.pendingAudioFrames.get(sessionId);
    if (pending) {
      this.pendingAudioFrames.delete(sessionId);
      for (const frame of pending) {
        this.forwardAudioStreamFrame(frame, activeConfig);
      }
    }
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

  getLastOwnerPlayback(): { sessionId: string; ownerBookId: string } | null {
    return this.lastOwnerPlayback ? { ...this.lastOwnerPlayback } : null;
  }

  getTerminalErrorPlayback(): { sessionId: string; ownerBookId: string } | null {
    if (
      this.activeSessionId === null &&
      this.lastErrorSessionId !== null &&
      this.lastErrorOwnerBookId !== null
    ) {
      return {
        sessionId: this.lastErrorSessionId,
        ownerBookId: this.lastErrorOwnerBookId,
      };
    }
    return null;
  }

  getSleepTimerPlaybackState(): ReadAloudSleepTimerPlayback {
    if (this.activeSessionId !== null) {
      return {
        status: this.isPaused ? "paused" : "speaking",
        sessionId: this.activeSessionId,
        ownerBookId: this.activeOwnerBookId,
      };
    }
    if (this.pendingOwnerBookId !== null && this.pendingReadAloudStarts > 0) {
      return {
        status: "paused",
        sessionId: this.lastOwnerPlayback?.sessionId ?? null,
        ownerBookId: this.pendingOwnerBookId,
      };
    }
    if (this.lastOwnerPlayback) {
      return {
        status: "paused",
        sessionId: this.lastOwnerPlayback.sessionId,
        ownerBookId: this.lastOwnerPlayback.ownerBookId,
      };
    }
    return { status: "idle", sessionId: null, ownerBookId: null };
  }

  private notifyPlaybackState(): void {
    this.deps.playbackObserver?.onPlaybackState(this.getSleepTimerPlaybackState());
  }

  private notifyPlaybackError(): void {
    this.deps.playbackObserver?.onPlaybackError();
  }

  clearCompletedOwnerPlayback(bookId?: string | null): void {
    if (!this.lastOwnerPlayback) {
      return;
    }
    if (bookId && this.lastOwnerPlayback.ownerBookId !== bookId) {
      return;
    }
    this.lastOwnerPlayback = null;
    this.notifyPlaybackState();
  }

  private rememberCompletedOwnerForLateStop(): void {
    if (this.activeSessionId && this.activeOwnerBookId) {
      this.lastOwnerPlayback = {
        sessionId: this.activeSessionId,
        ownerBookId: this.activeOwnerBookId,
      };
    } else {
      this.lastOwnerPlayback = null;
    }
  }

  private cancelPendingSpeechPreparation(requesterBookId?: string): void {
    const hadPendingSpeech = this.pendingInterruptSeq !== null || this.pendingOwnerBookId !== null;
    if (!hadPendingSpeech) {
      return;
    }
    if (requesterBookId !== undefined && this.pendingOwnerBookId !== requesterBookId) {
      return;
    }
    this.speakSeq += 1;
    this.selectionSeq += 1;
    this.pendingOwnerBookId = null;
    this.pendingInterruptSeq = null;
    this.lastOwnerPlayback = null;
    this.cancelActiveModelOperations();
    this.clearSessionCache();
    this.updateOverlay(createIdleOverlay());
  }

  isActivelySpeakingOrPaused(): boolean {
    return this.activeSessionId !== null || this.pendingReadAloudStarts > 0;
  }

  private async trackReadAloudStart<T>(operation: () => Promise<T>): Promise<T> {
    this.pendingReadAloudStarts += 1;
    try {
      return await operation();
    } finally {
      this.pendingReadAloudStarts -= 1;
    }
  }

  private cancelDictationBeforeReadAloud(): Promise<void> | null {
    let pending: Promise<void> | void;
    try {
      pending = this.deps.cancelDictation?.();
    } catch {
      return null;
    }
    if (!pending) {
      return null;
    }
    return Promise.resolve(pending).catch(() => {});
  }

  private clearSessionCache(): void {
    if (this.activeSessionId) {
      this.sentenceCache.delete(this.activeSessionId);
    }
    this.activeSessionId = null;
    this.setActiveOwnerBookId(null);
    this.lastErrorSessionId = null;
    this.lastErrorOwnerBookId = null;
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

  private cancelTransientErrorTimer(): void {
    if (this.transientErrorTimer !== null) {
      clearTimeout(this.transientErrorTimer);
      this.transientErrorTimer = null;
    }
  }

  cancelTransientOverlayError(): void {
    this.cancelTransientErrorTimer();
  }

  private updateOverlay(overlay: OverlayViewState): void {
    this.cancelTransientOverlayError();
    if (this.disposed) {
      return;
    }
    this.deps.onOverlayUpdate(overlay);
    this.notifyPlaybackState();
    this.notifyReadAloudPresentation();
  }

  private notifyReadAloudPresentation(): void {
    const observer = this.deps.onReadAloudPresentationChanged;
    if (!observer) {
      return;
    }
    if (this.activeSessionId === null) {
      observer(null);
      return;
    }
    observer({
      state: this.isPaused ? "paused" : "playing",
      title: this.lastSubtitle ?? READ_ALOUD_NOW_PLAYING_FALLBACK_TITLE,
      artist: READ_ALOUD_NOW_PLAYING_ARTIST,
      ownerBookId: this.activeOwnerBookId,
    });
  }

  private showTransientError(message: string): void {
    this.updateOverlay({
      phase: "error",
      subtitle: null,
      sessionId: null,
      ownerBookId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: message,
    });
    this.transientErrorTimer = setTimeout(() => {
      this.transientErrorTimer = null;
      this.updateOverlay(createIdleOverlay());
    }, TRANSIENT_OVERLAY_ERROR_MS);
  }

  private reportError(err: unknown, sessionId: string | null = null): void {
    const message = err instanceof Error ? err.message : String(err);
    const ownerBookId = this.activeOwnerBookId;
    this.lastOwnerPlayback = null;
    this.clearSessionCache();
    this.lastErrorSessionId = sessionId;
    this.lastErrorOwnerBookId = ownerBookId;
    this.notifyPlaybackError();
    this.updateOverlay({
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
    if (this.disposed) {
      return;
    }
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
      // control("cancel") invalidates the selection sequence once; a newer selection bumps it again.
      const expectedSelectionSeq = this.selectionSeq + 1;
      try {
        await this.control({ action: "cancel" });
      } catch {
        // control() resets the overlay on cancel failure; still report the capture error below.
      }
      if (this.disposed || this.selectionSeq !== expectedSelectionSeq) {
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
          this.setActiveOwnerBookId(this.pendingOwnerBookId);
        }
        this.activeSessionId = event.session_id;
        this.isPaused = false;
        this.recordSessionState(event.session_id, "active");
        this.lastTotalSentences = Math.max(this.lastTotalSentences ?? 0, event.total_sentences);
        this.lastSentenceIndex = alreadyActive ? (this.lastSentenceIndex ?? 0) : 0;
        this.updateOverlay({
          phase: "speaking",
          subtitle: this.lastSubtitle ?? PREPARING_SPEECH_SUBTITLE,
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
          this.setActiveOwnerBookId(this.pendingOwnerBookId);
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
        this.updateOverlay({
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
        this.updateOverlay({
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
        this.updateOverlay({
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
        this.recordSessionState(event.session_id, "terminal");
        this.rememberCompletedOwnerForLateStop();
        this.clearSessionCache();
        this.updateOverlay({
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
      case "cancelled":
        this.recordSessionState(event.session_id, "terminal");
        this.lastOwnerPlayback = null;
        this.clearSessionCache();
        this.updateOverlay({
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
      case "error": {
        this.recordSessionState(event.session_id, "terminal");
        const ownerBookId = this.activeOwnerBookId;
        this.lastOwnerPlayback = null;
        this.clearSessionCache();
        this.lastErrorSessionId = event.session_id;
        this.lastErrorOwnerBookId = ownerBookId;
        this.notifyPlaybackError();
        this.updateOverlay({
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
  }

  async preloadSelectedModel(): Promise<void> {
    try {
      const effective = this.resolveGlobalTtsSettings(this.deps.settingsStore.get());
      await this.ensureTtsModelReady(undefined, effective);
    } catch {
      // Background preload failures stay out of the Overlay Pill; speech reports its own errors.
    }
  }

  private resolveGlobalTtsSettings(
    settings: ReturnType<SettingsStore["get"]>,
  ): EffectiveSpeechSettings {
    const providers = this.deps.getTtsProviders?.() ?? [];
    const provider = providers.find((candidate) => candidate.id === settings.tts.providerId);
    const model = provider?.models.find((candidate) => candidate.id === settings.tts.modelId);
    const supportsExpressiveness = provider
      ? narrationEngineSupportsExpressiveness(provider, model)
      : true;
    return {
      providerId: settings.tts.providerId,
      modelId: settings.tts.modelId,
      voiceId: settings.tts.voiceId,
      speed: settings.tts.speed,
      expressiveness: supportsExpressiveness ? settings.tts.expressiveness : null,
      supportsExpressiveness,
      providerConfig: sanitizeProviderConfig(
        settings.tts.providerConfig[settings.tts.providerId] ?? {},
      ),
      pitch: settings.tts.pitch,
      volume: settings.tts.volume,
      sentencePauseMs: settings.tts.sentencePauseMs,
    };
  }

  private async resolveSpeechSettings(
    ownerBookId: string | null,
  ): Promise<EffectiveSpeechSettings> {
    const settings = this.deps.settingsStore.get();
    if (!ownerBookId || !this.deps.narrationSettingsReader) {
      return this.resolveGlobalTtsSettings(settings);
    }
    let override: NarrationSettings | null = null;
    try {
      override = await this.deps.narrationSettingsReader.getNarrationSettings(ownerBookId);
    } catch {
      override = null;
    }
    const providers = this.deps.getTtsProviders?.() ?? [];
    const resolved = resolveEffectiveNarrationSettings({
      override,
      global: settings.tts,
      providers,
    });
    return {
      providerId: resolved.providerId,
      modelId: resolved.modelId,
      voiceId: resolved.voiceId,
      speed: resolved.speed,
      expressiveness: resolved.expressiveness,
      supportsExpressiveness: resolved.supportsExpressiveness,
      providerConfig: sanitizeProviderConfig(
        settings.tts.providerConfig[resolved.providerId] ?? {},
      ),
      pitch: settings.tts.pitch,
      volume: settings.tts.volume,
      sentencePauseMs: settings.tts.sentencePauseMs,
    };
  }

  private assertModelOperationActive(operation: ModelLoadOperation): void {
    if (this.disposed || operation.cancelled) {
      throw new TtsModelWaitCancelledError();
    }
  }

  private notifyModelPreparing(operation: ModelLoadOperation): void {
    if (this.disposed || operation.cancelled || operation.preparing) {
      return;
    }
    operation.preparing = true;
    for (const listener of [...operation.preparingListeners]) {
      listener();
    }
  }

  private awaitModelOperation<T>(operation: ModelLoadOperation, promise: Promise<T>): Promise<T> {
    if (this.disposed || operation.cancelled) {
      void promise.catch(() => {});
      return Promise.reject(new TtsModelWaitCancelledError());
    }
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const onCancel = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        operation.cancelListeners.delete(onCancel);
        reject(new TtsModelWaitCancelledError());
      };
      operation.cancelListeners.add(onCancel);
      promise.then(
        (value) => {
          if (settled) {
            return;
          }
          settled = true;
          operation.cancelListeners.delete(onCancel);
          resolve(value);
        },
        (error) => {
          if (settled) {
            return;
          }
          settled = true;
          operation.cancelListeners.delete(onCancel);
          reject(error instanceof Error ? error : new Error(String(error)));
        },
      );
    });
  }

  private cancelModelOperation(operation: ModelLoadOperation): void {
    if (operation.cancelled) {
      return;
    }
    operation.cancelled = true;
    operation.preparingListeners.clear();
    const cancelListeners = [...operation.cancelListeners];
    operation.cancelListeners.clear();
    for (const cancel of cancelListeners) {
      cancel();
    }
  }

  private cancelActiveModelOperations(): void {
    const operations = [...this.modelLoadOperations.values()];
    this.modelLoadOperations.clear();
    for (const operation of operations) {
      this.cancelModelOperation(operation);
    }
  }

  async ensureTtsModelReady(
    onPreparing?: () => void,
    effective?: EffectiveSpeechSettings,
  ): Promise<void> {
    if (this.disposed) {
      throw new TtsModelWaitCancelledError();
    }
    const settings = this.deps.settingsStore.get();
    const resolvedEffective = effective ?? this.resolveGlobalTtsSettings(settings);
    const providerId = resolvedEffective.providerId;
    const modelId = resolvedEffective.modelId;
    const key = `${providerId}:${modelId}`;
    let operation = this.modelLoadOperations.get(key);
    if (!operation || operation.cancelled) {
      const created: ModelLoadOperation = {
        preparing: false,
        preparingListeners: new Set(),
        cancelled: false,
        cancelListeners: new Set(),
        promise: Promise.resolve(),
      };
      operation = created;
      this.modelLoadOperations.set(key, created);
      created.promise = this.loadTtsModelForSpeech(
        providerId,
        modelId,
        resolvedEffective,
        created,
      ).finally(() => {
        if (this.modelLoadOperations.get(key) === created) {
          this.modelLoadOperations.delete(key);
        }
      });
    }

    const activeOperation = operation;
    let preparingListener: (() => void) | null = null;
    if (onPreparing) {
      const notify = (): void => {
        if (this.disposed || activeOperation.cancelled) {
          return;
        }
        onPreparing();
      };
      if (activeOperation.preparing) {
        notify();
      } else {
        activeOperation.preparingListeners.add(notify);
        preparingListener = notify;
      }
    }

    try {
      await activeOperation.promise;
    } finally {
      if (preparingListener) {
        activeOperation.preparingListeners.delete(preparingListener);
      }
    }
  }

  private async loadTtsModelForSpeech(
    providerId: string,
    modelId: string,
    effective: EffectiveSpeechSettings,
    operation: ModelLoadOperation,
  ): Promise<void> {
    this.assertModelOperationActive(operation);
    const health = await this.awaitModelOperation(operation, this.deps.workerClient.health());
    this.assertModelOperationActive(operation);
    const slot = health.active_tts;
    const matchesSelected = slot.provider_id === providerId && slot.model_id === modelId;
    if (matchesSelected) {
      if (slot.state === "ready") {
        return;
      }
      if (slot.state === "downloading") {
        throw new TtsModelDownloadingError();
      }
      if (slot.state === "error") {
        throw new Error(slot.error_message ?? "Read-Aloud Model failed to load.");
      }
      if (slot.state === "loading") {
        this.notifyModelPreparing(operation);
        await this.waitForTtsModelReady(providerId, modelId, operation);
        return;
      }
    }

    this.assertModelOperationActive(operation);
    this.notifyModelPreparing(operation);
    const response = await this.awaitModelOperation(
      operation,
      this.deps.workerClient.loadModel({
        kind: "tts",
        provider_id: providerId,
        model_id: modelId,
        config: {
          ...effective.providerConfig,
          ...(effective.supportsExpressiveness && effective.expressiveness !== null
            ? { expressiveness: effective.expressiveness }
            : {}),
        },
      }),
    );
    this.assertModelOperationActive(operation);
    if (response.state === "downloading") {
      throw new TtsModelDownloadingError();
    }
    if (response.state === "error") {
      throw new Error(response.error_message ?? "Read-Aloud Model failed to load.");
    }
    if (response.state === "loading") {
      await this.waitForTtsModelReady(providerId, modelId, operation);
    }
  }

  private waitForTtsModelReady(
    providerId: string,
    modelId: string,
    operation: ModelLoadOperation,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.disposed || operation.cancelled) {
        reject(new TtsModelWaitCancelledError());
        return;
      }
      let settled = false;
      let pollTimer: ReturnType<typeof setTimeout> | null = null;
      let unsubscribe: (() => void) | null = null;
      let cancel: () => void = () => {};

      const cleanup = (): void => {
        if (pollTimer !== null) {
          clearTimeout(pollTimer);
          pollTimer = null;
        }
        unsubscribe?.();
        unsubscribe = null;
        operation.cancelListeners.delete(cancel);
      };
      const finishResolve = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve();
      };
      const finishReject = (error: Error): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(error);
      };
      cancel = (): void => {
        finishReject(new TtsModelWaitCancelledError());
      };
      operation.cancelListeners.add(cancel);

      const inspectSlot = (slot: ActiveSlotStatus): void => {
        if (slot.provider_id !== providerId || slot.model_id !== modelId) {
          if (slot.state === "error") {
            finishReject(new Error(slot.error_message ?? "Read-Aloud Model failed to load."));
          }
          return;
        }
        if (slot.state === "ready") {
          finishResolve();
        } else if (slot.state === "downloading") {
          finishReject(new TtsModelDownloadingError());
        } else if (slot.state === "error") {
          finishReject(new Error(slot.error_message ?? "Read-Aloud Model failed to load."));
        }
      };
      const onModelEvent = (event: ModelEvent): void => {
        if (settled) {
          return;
        }
        if (event.type === "model_state") {
          if (event.kind !== "tts") {
            return;
          }
          if (event.provider_id === null && event.model_id === null) {
            if (event.state === "error") {
              finishReject(new Error(event.error_message ?? "Read-Aloud Model failed to load."));
            } else if (event.state === "unloaded") {
              finishReject(new Error("Read-Aloud Model is not ready."));
            }
            return;
          }
          if (event.provider_id !== providerId || event.model_id !== modelId) {
            return;
          }
          if (event.state === "ready") {
            finishResolve();
          } else if (event.state === "downloading") {
            finishReject(new TtsModelDownloadingError());
          } else if (event.state === "error") {
            finishReject(new Error(event.error_message ?? "Read-Aloud Model failed to load."));
          }
          return;
        }
        if (event.provider_id !== providerId || event.model_id !== modelId) {
          return;
        }
        if (event.state === "downloading") {
          finishReject(new TtsModelDownloadingError());
        } else if (event.state === "error") {
          finishReject(new Error("Read-Aloud Model failed to download."));
        }
      };
      const checkHealth = async (): Promise<void> => {
        if (settled) {
          return;
        }
        try {
          const health = await this.deps.workerClient.health();
          if (!settled) {
            inspectSlot(health.active_tts);
          }
        } catch (error) {
          if (!settled) {
            finishReject(error instanceof Error ? error : new Error(String(error)));
          }
        }
      };
      const schedulePoll = (): void => {
        if (settled) {
          return;
        }
        pollTimer = setTimeout(() => {
          pollTimer = null;
          void checkHealth().then(() => {
            if (!settled) {
              schedulePoll();
            }
          });
        }, TTS_MODEL_READY_POLL_MS);
      };

      if (typeof this.deps.workerClient.subscribeToModelEvents === "function") {
        try {
          unsubscribe = this.deps.workerClient.subscribeToModelEvents(onModelEvent) ?? null;
        } catch (error) {
          finishReject(error instanceof Error ? error : new Error(String(error)));
          return;
        }
      }
      // Model events only cover transitions and can be missed while the SSE stream connects or
      // reconnects, so keep a slow fallback poll even when subscribed to events.
      void checkHealth().then(() => {
        if (!settled) {
          schedulePoll();
        }
      });
    });
  }

  async speakText(
    request: TTSSpeakRequest,
    ownerBookId?: string | null,
    selectionToken?: number,
  ): Promise<TTSSpeakResponse> {
    return this.speakTextRequest(request, ownerBookId ?? null, selectionToken ?? null);
  }

  invalidatePronunciationLexiconCache(): void {
    this.pronunciationLexiconRevision += 1;
    this.pronunciationLexiconCache = null;
    this.pronunciationLexiconPromise = null;
    this.bookPronunciationLexiconCache.clear();
    this.bookPronunciationLexiconPromises.clear();
    this.pronunciationOverlayLexicons.clear();
  }

  private async loadPronunciationLexiconBase(
    ownerBookId: string | null = null,
  ): Promise<PronunciationLexiconCacheEntry> {
    const revision = this.pronunciationLexiconRevision;
    if (ownerBookId !== null) {
      const cachedBook = this.bookPronunciationLexiconCache.get(ownerBookId);
      if (cachedBook?.revision === revision) {
        return cachedBook;
      }
      const pendingBook = this.bookPronunciationLexiconPromises.get(ownerBookId);
      if (pendingBook?.revision === revision) {
        return pendingBook.promise;
      }
      const bookPromise = this.loadPronunciationLexiconBase(null)
        .then(async (globalBase) => {
          const rawBookEntries = await Promise.resolve(
            this.deps.getPronunciationEntries?.(ownerBookId) ?? [],
          );
          const bookEntries = rawBookEntries.filter((entry) => entry.bookId === ownerBookId);
          const overriddenKeys = new Set(
            bookEntries.map((entry) => normalizePronunciationKey(entry.phrase)),
          );
          const effectiveEntries = [
            ...globalBase.entries.filter(
              (entry) => !overriddenKeys.has(normalizePronunciationKey(entry.phrase)),
            ),
            ...bookEntries,
          ];
          const cacheEntry: PronunciationLexiconCacheEntry = Object.freeze({
            revision,
            entries: effectiveEntries,
            lexicon: compilePronunciationLexicon(effectiveEntries),
          });
          if (this.pronunciationLexiconRevision === revision) {
            if (
              !this.bookPronunciationLexiconCache.has(ownerBookId) &&
              this.bookPronunciationLexiconCache.size >= MAX_BOOK_PRONUNCIATION_CACHE_ENTRIES
            ) {
              const oldestKey = this.bookPronunciationLexiconCache.keys().next().value;
              if (oldestKey !== undefined) {
                this.bookPronunciationLexiconCache.delete(oldestKey);
              }
            }
            this.bookPronunciationLexiconCache.set(ownerBookId, cacheEntry);
          }
          if (this.bookPronunciationLexiconPromises.get(ownerBookId)?.revision === revision) {
            this.bookPronunciationLexiconPromises.delete(ownerBookId);
          }
          return cacheEntry;
        })
        .catch((error: unknown) => {
          if (this.bookPronunciationLexiconPromises.get(ownerBookId)?.revision === revision) {
            this.bookPronunciationLexiconPromises.delete(ownerBookId);
          }
          throw error;
        });
      this.bookPronunciationLexiconPromises.set(ownerBookId, {
        revision,
        promise: bookPromise,
      });
      return bookPromise;
    }
    if (this.pronunciationLexiconCache?.revision === revision) {
      return this.pronunciationLexiconCache;
    }
    if (this.pronunciationLexiconPromise?.revision === revision) {
      return this.pronunciationLexiconPromise.promise;
    }
    const promise = Promise.resolve()
      .then(() => this.deps.getPronunciationEntries?.() ?? [])
      .then((entries) => {
        const effectiveEntries = entries.filter((entry) => entry.bookId === null);
        const cacheEntry: PronunciationLexiconCacheEntry = Object.freeze({
          revision,
          entries: effectiveEntries,
          lexicon: compilePronunciationLexicon(effectiveEntries),
        });
        if (this.pronunciationLexiconRevision === revision) {
          this.pronunciationLexiconCache = cacheEntry;
        }
        if (this.pronunciationLexiconPromise?.revision === revision) {
          this.pronunciationLexiconPromise = null;
        }
        return cacheEntry;
      })
      .catch((error: unknown) => {
        if (this.pronunciationLexiconPromise?.revision === revision) {
          this.pronunciationLexiconPromise = null;
        }
        throw error;
      });
    this.pronunciationLexiconPromise = { revision, promise };
    return promise;
  }

  private async resolvePronunciationLexicon(
    ownerBookId: string | null,
    overlayInput?: PronunciationDraft,
  ): Promise<CompiledPronunciationLexicon> {
    const base = await this.loadPronunciationLexiconBase(ownerBookId);
    if (overlayInput === undefined) {
      return base.lexicon;
    }
    const overlay = PronunciationDraftSchema.parse(overlayInput);
    const overlayKey = normalizePronunciationKey(overlay.phrase);
    const scopeKey = ownerBookId === null ? "global" : `book:${ownerBookId}`;
    const cacheKey = `${scopeKey}:${base.revision}:${base.lexicon.version}:${overlayKey}:${overlay.respelling}`;
    const cached = this.pronunciationOverlayLexicons.get(cacheKey);
    if (cached) {
      return cached;
    }
    const effectiveEntries = [
      ...base.entries.filter((entry) => normalizePronunciationKey(entry.phrase) !== overlayKey),
      {
        id: `pronunciation::overlay::${overlayKey}`,
        bookId: ownerBookId,
        phrase: overlay.phrase,
        respelling: overlay.respelling,
        createdAt: "",
        updatedAt: "",
      },
    ];
    const lexicon = compilePronunciationLexicon(effectiveEntries);
    if (this.pronunciationLexiconRevision === base.revision) {
      if (this.pronunciationOverlayLexicons.size >= 16) {
        this.pronunciationOverlayLexicons.clear();
      }
      this.pronunciationOverlayLexicons.set(cacheKey, lexicon);
    }
    return lexicon;
  }

  private speakTextRequest(
    request: TTSSpeakRequest,
    ownerBookId: string | null,
    selectionToken: number | null,
  ): Promise<TTSSpeakResponse> {
    return this.trackReadAloudStart(() =>
      this.speakTextRequestInner(request, ownerBookId, selectionToken),
    );
  }

  private async speakTextRequestInner(
    request: TTSSpeakRequest,
    ownerBookId: string | null,
    selectionToken: number | null,
  ): Promise<TTSSpeakResponse> {
    if (this.disposed) {
      return createCancelledSpeakResponse();
    }
    const previewBookId =
      request.preview_book_id === undefined ? null : request.preview_book_id.trim();
    if (previewBookId !== null) {
      if (previewBookId.length === 0) {
        throw new Error("Preview book id is required.");
      }
      if (ownerBookId !== null) {
        throw new Error(
          "Preview book scope cannot be combined with an owned Reading Room request.",
        );
      }
      if (request.policy === "append") {
        throw new Error("Preview book scope cannot be used with append speech.");
      }
      if (this.deps.previewBookReader) {
        const book = await this.deps.previewBookReader.getBook(previewBookId);
        if (!book) {
          throw new Error(`Preview book not found: ${previewBookId}`);
        }
      }
    }
    if (this.disposed) {
      return createCancelledSpeakResponse();
    }
    const pendingDictationCancel = this.cancelDictationBeforeReadAloud();
    if (pendingDictationCancel) {
      await pendingDictationCancel;
    }
    if (this.disposed) {
      return createCancelledSpeakResponse();
    }
    this.start();
    const isAppend = request.policy === "append";
    const seq = isAppend ? this.speakSeq : ++this.speakSeq;
    if (!isAppend) {
      this.deps.playbackObserver?.onSpeechStart(ownerBookId);
      const hadPreviousOverlayState =
        this.activeSessionId !== null ||
        this.lastErrorSessionId !== null ||
        this.lastSubtitle !== null;
      if (selectionToken === null) {
        this.selectionSeq += 1;
      }
      this.lastOwnerPlayback = null;
      this.clearSessionCache();
      this.pendingOwnerBookId = ownerBookId;
      this.pendingInterruptSeq = seq;
      if (hadPreviousOverlayState) {
        this.updateOverlay(createIdleOverlay());
      }
    }
    const finishPendingInterrupt = (): void => {
      if (!isAppend && this.pendingInterruptSeq === seq) {
        this.pendingInterruptSeq = null;
      }
    };
    const isSuperseded = (): boolean =>
      !isAppend &&
      (seq !== this.speakSeq || (selectionToken !== null && selectionToken !== this.selectionSeq));

    const effectiveOwnerBookId = isAppend ? this.activeOwnerBookId : (ownerBookId ?? null);
    const effectiveSettingsBookId = previewBookId ?? effectiveOwnerBookId;
    let effective: EffectiveSpeechSettings;
    try {
      effective = await this.resolveSpeechSettings(effectiveSettingsBookId);
    } catch {
      effective = this.resolveGlobalTtsSettings(this.deps.settingsStore.get());
    }
    if (this.disposed || isSuperseded()) {
      return createCancelledSpeakResponse();
    }

    try {
      await this.ensureTtsModelReady(() => {
        if (this.disposed || isSuperseded()) {
          return;
        }
        this.updateOverlay({
          phase: "speaking",
          subtitle: PREPARING_SPEECH_SUBTITLE,
          sessionId: null,
          ownerBookId: ownerBookId ?? null,
          sentenceIndex: null,
          totalSentences: null,
          activeWord: null,
          errorMessage: null,
        });
      }, effective);
    } catch (error) {
      finishPendingInterrupt();
      if (!isAppend && seq === this.speakSeq) {
        this.pendingOwnerBookId = null;
      }
      if (this.disposed || isSuperseded() || error instanceof TtsModelWaitCancelledError) {
        return createCancelledSpeakResponse();
      }
      throw error;
    }

    if (this.disposed || isSuperseded()) {
      finishPendingInterrupt();
      return createCancelledSpeakResponse();
    }

    const providerConfig = effective.providerConfig;
    const rawInstruct = providerConfig.instruct;
    const configuredInstruct =
      typeof rawInstruct === "string" && rawInstruct.trim().length > 0
        ? rawInstruct.trim()
        : undefined;
    const instruct = request.instruct ?? configuredInstruct;
    const requestOptions = effective.supportsExpressiveness
      ? { ...(request.options ?? {}) }
      : Object.fromEntries(
          Object.entries(request.options ?? {}).filter(([key]) => key !== "expressiveness"),
        );
    const rawDisplayText = request.display_text ?? request.text;
    const lexicon = await this.resolvePronunciationLexicon(
      previewBookId ?? effectiveOwnerBookId,
      request.pronunciation_overlay,
    );
    const spokenText = lexicon.rewrite(rawDisplayText);
    const {
      pronunciation_overlay: _pronunciationOverlay,
      preview_book_id: _previewBookId,
      ...workerRequestBase
    } = request;
    this.deps.onEffectivePlaybackConfig?.(this.buildPlaybackConfig(effective, ownerBookId ?? null));
    let response: TTSSpeakResponse;
    try {
      response = await this.trackWorkerSpeak({
        ...workerRequestBase,
        text: spokenText,
        display_text: rawDisplayText,
        voice_id: request.voice_id ?? effective.voiceId,
        speed: request.speed ?? effective.speed,
        pitch: request.pitch ?? effective.pitch,
        volume: request.volume ?? effective.volume,
        sentence_pause_ms: request.sentence_pause_ms ?? effective.sentencePauseMs,
        ...(instruct ? { instruct } : {}),
        options: {
          ...providerConfig,
          ...(effective.supportsExpressiveness && effective.expressiveness !== null
            ? { expressiveness: effective.expressiveness }
            : {}),
          ...requestOptions,
        },
      });
    } catch (error) {
      finishPendingInterrupt();
      if (!isAppend && seq === this.speakSeq) {
        this.pendingOwnerBookId = null;
      }
      if (this.disposed || isSuperseded()) {
        return createCancelledSpeakResponse();
      }
      this.notifyPlaybackError();
      throw error;
    }

    if (this.disposed) {
      finishPendingInterrupt();
      this.pendingOwnerBookId = null;
      return createCancelledSpeakResponse();
    }
    if (isSuperseded()) {
      finishPendingInterrupt();
      this.recordSessionState(response.session_id, "terminal");
      this.pendingAudioFrames.delete(response.session_id);
      // Stale or cancelled-while-loading speak: cancel ghost session if it started while no newer session owns it.
      if (this.activeSessionId === null) {
        void this.deps.workerClient
          .controlSpeech({ action: "cancel", session_id: response.session_id })
          .catch(() => {});
      }
      return createCancelledSpeakResponse();
    }

    const resolvedOwner = isAppend ? this.activeOwnerBookId : (ownerBookId ?? null);
    this.registerSessionPlaybackConfig(
      response.session_id,
      this.buildPlaybackConfig(effective, resolvedOwner),
    );
    if (!isAppend) {
      this.pendingOwnerBookId = null;
    }
    finishPendingInterrupt();

    const streamState = this.handledSessions.get(response.session_id);
    if (streamState === "terminal") {
      return response;
    }

    if (streamState !== "active") {
      this.activeSessionId = response.session_id;
      this.setActiveOwnerBookId(resolvedOwner);
      this.lastSubtitle = rawDisplayText;
      this.lastTotalSentences = response.sentence_count;
      this.lastSentenceIndex = 0;
      this.updateOverlay({
        phase: "speaking",
        subtitle: rawDisplayText,
        sessionId: response.session_id,
        ownerBookId: this.activeOwnerBookId,
        sentenceIndex: 0,
        totalSentences: response.sentence_count,
        activeWord: null,
        errorMessage: null,
      });
    } else if (!isAppend && !this.isPaused) {
      this.updateOverlay({
        phase: "speaking",
        subtitle:
          this.lastSubtitle ??
          (this.activeSessionId === response.session_id
            ? PREPARING_SPEECH_SUBTITLE
            : rawDisplayText),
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
      _sessionId: string | null,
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
    let playbackStateChanged = false;
    if (this.pendingOwnerBookId === bookId) {
      this.speakSeq += 1;
      this.pendingOwnerBookId = null;
      owned = true;
      playbackStateChanged = true;
    }
    if (this.lastOwnerPlayback?.ownerBookId === bookId) {
      this.lastOwnerPlayback = null;
      owned = true;
      playbackStateChanged = true;
    }
    if (this.activeOwnerBookId !== bookId) {
      if (playbackStateChanged) {
        this.notifyPlaybackState();
      }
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
    if (this.disposed) {
      return null;
    }
    return this.trackReadAloudStart(() => this.speakSelectionInner());
  }

  private async speakSelectionInner(): Promise<TTSSpeakResponse | null> {
    if (this.disposed) {
      return null;
    }
    const pendingDictationCancel = this.cancelDictationBeforeReadAloud();
    if (pendingDictationCancel) {
      await pendingDictationCancel;
    }
    if (this.disposed) {
      return null;
    }
    const requestSeq = ++this.selectionSeq;
    let selected: string | null;
    try {
      selected = await this.deps.selectionCapture.captureSelectedText();
    } catch (error) {
      if (this.disposed || requestSeq !== this.selectionSeq) {
        return null;
      }
      await this.reportSelectionError(new Error(selectionCaptureErrorMessage(error)), requestSeq);
      return null;
    }
    if (this.disposed || requestSeq !== this.selectionSeq) {
      return null;
    }
    if (!selected || !selected.trim()) {
      this.showTransientError(NO_TEXT_SELECTED_MESSAGE);
      return null;
    }
    try {
      const response = await this.speakTextRequest({ text: selected.trim() }, null, requestSeq);
      return response.session_id === "cancelled" ? null : response;
    } catch (error) {
      if (this.disposed || requestSeq !== this.selectionSeq) {
        return null;
      }
      this.reportError(error);
      return null;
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
    if (request.action === "cancel") {
      this.speakSeq += 1;
      this.selectionSeq += 1;
      this.pendingOwnerBookId = null;
      this.cancelActiveModelOperations();
      if (
        this.lastOwnerPlayback &&
        (request.session_id === undefined ||
          request.session_id === this.lastOwnerPlayback.sessionId)
      ) {
        this.lastOwnerPlayback = null;
      }
    }
    const targetSessionId = request.session_id ?? this.activeSessionId ?? undefined;
    let res: TTSControlResponse;
    try {
      res = await this.deps.workerClient.controlSpeech({
        ...request,
        session_id: targetSessionId,
      });
    } catch (err) {
      if (request.action === "cancel" && this.shouldClearCancelledState(targetSessionId)) {
        this.lastOwnerPlayback = null;
        this.clearSessionCache();
        this.updateOverlay({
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
      this.updateOverlay({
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
      this.updateOverlay({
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
        this.lastOwnerPlayback = null;
        this.clearSessionCache();
        this.updateOverlay(createIdleOverlay());
      }
    }
    return res;
  }

  handleReadAloudCommand(
    command: ReadAloudCommand,
    expectedSessionId?: string,
    requesterBookId?: string,
  ): Promise<void> {
    const sessionId = this.activeSessionId;
    const run = async (): Promise<void> => {
      if (command === "stop" && this.activeSessionId === null) {
        let clearedCompletedOwner = false;
        if (this.lastOwnerPlayback) {
          const matchesSession =
            expectedSessionId === undefined ||
            this.lastOwnerPlayback.sessionId === expectedSessionId;
          const matchesOwner =
            requesterBookId === undefined || this.lastOwnerPlayback.ownerBookId === requesterBookId;
          if (matchesSession && matchesOwner) {
            this.lastOwnerPlayback = null;
            clearedCompletedOwner = true;
          }
        }
        if (
          expectedSessionId !== undefined &&
          expectedSessionId === this.lastErrorSessionId &&
          (requesterBookId === undefined || requesterBookId === this.lastErrorOwnerBookId)
        ) {
          await this.control({ action: "cancel", session_id: expectedSessionId });
          if (clearedCompletedOwner) {
            this.notifyPlaybackState();
          }
          return;
        }
        this.cancelPendingSpeechPreparation(requesterBookId);
        if (clearedCompletedOwner) {
          this.notifyPlaybackState();
        }
        return;
      }
      if (expectedSessionId !== undefined && this.activeSessionId !== expectedSessionId) {
        return;
      }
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
      this.setActiveOwnerBookId(this.pendingOwnerBookId);
      this.activeSessionId = progress.session_id;
      this.isPaused = false;
      this.recordSessionState(progress.session_id, "active");
    }

    const cached = this.sentenceCache.get(progress.session_id);
    const subtitle =
      progress.text ||
      cached?.texts.get(progress.sentence_index) ||
      this.lastSubtitle ||
      PREPARING_SPEECH_SUBTITLE;
    const totalSentences = Math.max(
      progress.total_sentences,
      cached?.totalSentences ?? 0,
      this.lastTotalSentences ?? 0,
    );

    this.lastSubtitle = subtitle;
    this.lastSentenceIndex = progress.sentence_index;
    this.lastTotalSentences = totalSentences;

    this.updateOverlay({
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

  dispose(): Promise<void> {
    if (this.disposePromise) {
      return this.disposePromise;
    }
    this.disposed = true;
    const activeSessionId = this.activeSessionId;
    const inFlightSpeaks = [...this.inFlightSpeaks];
    this.speakSeq += 1;
    this.selectionSeq += 1;
    this.pendingInterruptSeq = null;
    this.pendingOwnerBookId = null;
    this.lastOwnerPlayback = null;
    this.lastErrorSessionId = null;
    this.lastErrorOwnerBookId = null;
    this.activeSessionId = null;
    this.activeOwnerBookId = null;
    this.isPaused = false;
    this.deps.onReadAloudPresentationChanged?.(null);
    this.cancelTransientErrorTimer();
    this.unsubHotkey?.();
    this.unsubHotkey = null;
    this.unsubStream?.();
    this.unsubStream = null;
    this.unsubAudioStream?.();
    this.unsubAudioStream = null;
    this.audioStreamListeners.clear();
    this.sessionPlaybackConfigs.clear();
    this.pendingAudioFrames.clear();
    this.cancelActiveModelOperations();
    this.handledSessions.clear();
    this.sentenceCache.clear();
    const shutdownOperations: Array<Promise<unknown>> = [];
    if (activeSessionId) {
      shutdownOperations.push(this.cancelWorkerSessionForShutdown(activeSessionId));
    }
    for (const operation of inFlightSpeaks) {
      shutdownOperations.push(
        operation.then(
          () => undefined,
          () => undefined,
        ),
      );
    }
    this.disposePromise =
      shutdownOperations.length === 0
        ? Promise.resolve()
        : this.waitForShutdownOperations(shutdownOperations);
    return this.disposePromise;
  }

  private trackWorkerSpeak(request: TTSSpeakRequest): Promise<TTSSpeakResponse> {
    const operation = (async () => {
      const response = await this.deps.workerClient.speak(request);
      if (this.disposed && response.session_id && response.session_id !== "cancelled") {
        await this.cancelWorkerSessionForShutdown(response.session_id);
      }
      return response;
    })();
    this.inFlightSpeaks.add(operation);
    const remove = (): void => {
      this.inFlightSpeaks.delete(operation);
    };
    void operation.then(remove, remove);
    return operation;
  }

  private cancelWorkerSessionForShutdown(sessionId: string): Promise<void> {
    let request: Promise<unknown>;
    try {
      request = Promise.resolve(
        this.deps.workerClient.controlSpeech({
          action: "cancel",
          session_id: sessionId,
        }),
      );
    } catch {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        resolve();
      };
      timer = setTimeout(finish, TTS_SHUTDOWN_CANCEL_TIMEOUT_MS);
      void request.then(finish, finish);
    });
  }

  private waitForShutdownOperations(operations: readonly Promise<unknown>[]): Promise<void> {
    const settled = Promise.allSettled(operations).then(
      () => undefined,
      () => undefined,
    );
    return new Promise<void>((resolve) => {
      let finished = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (): void => {
        if (finished) {
          return;
        }
        finished = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        resolve();
      };
      timer = setTimeout(finish, TTS_SHUTDOWN_CANCEL_TIMEOUT_MS);
      void settled.then(finish);
    });
  }
}
