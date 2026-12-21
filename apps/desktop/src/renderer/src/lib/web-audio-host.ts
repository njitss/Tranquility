import {
  READ_ALOUD_NOW_PLAYING_ARTIST,
  READ_ALOUD_NOW_PLAYING_FALLBACK_TITLE,
  type TTSAudioStreamFrame,
  type TTSControlRequest,
  type TTSPlaybackConfig,
  type TTSPlaybackProgress,
  type TTSStreamAck,
} from "@tranquility/shared";

export interface AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  readonly duration: number;
  copyToChannel(source: Float32Array, channelNumber: number): void;
}

export interface AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null;
  readonly playbackRate: { value: number };
  onended: (() => void) | null;
  connect(destination: unknown): void;
  disconnect(): void;
  start(when?: number, offset?: number): void;
  stop(): void;
}

export interface GainNodeLike {
  readonly gain: { value: number };
  connect(destination: unknown): void;
  disconnect(): void;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly state: string;
  readonly destination: unknown;
  onstatechange: (() => void) | null;
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  createGain(): GainNodeLike;
  resume(): Promise<void>;
  close(): Promise<void>;
}

export interface MediaSessionLike {
  metadata: MediaMetadata | null;
  playbackState: MediaSessionPlaybackState;
  setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null): void;
}

export interface WebAudioPlaybackConfig {
  speed: number;
  volume: number;
  nativeSpeed: boolean;
  ownerBookId?: string | null;
}

export interface WebAudioHostOptions {
  createAudioContext?: () => AudioContextLike;
  onAck: (ack: TTSStreamAck) => void;
  onControl: (request: TTSControlRequest) => void;
  onStop?: (expectedSessionId?: string) => void;
  onSentenceStart?: (progress: TTSPlaybackProgress) => void;
  mediaSession?: MediaSessionLike | null;
  mediaSessionFallbackEnabled?: boolean;
  createMediaMetadata?: (init: MediaMetadataInit) => MediaMetadata;
}

interface QueuedSentence {
  sessionId: string;
  sentenceIndex: number;
  totalSentences: number;
  text: string;
  sampleRate: number;
  samples: Float32Array;
  durationSec: number;
  synthesizedSpeed: number;
  nativeSpeed: boolean;
  chunkIndex: number;
  isFinalChunk: boolean;
}

const MEDIA_SESSION_ACTIONS: readonly MediaSessionAction[] = [
  "play",
  "pause",
  "stop",
  "nexttrack",
  "previoustrack",
];

function clampSpeed(speed: number): number {
  return Math.min(4.0, Math.max(0.25, speed));
}

export function decodeF32leMono(pcmBytes: Uint8Array): Float32Array {
  const sampleCount = Math.floor(pcmBytes.byteLength / 4);
  const out = new Float32Array(sampleCount);
  const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, sampleCount * 4);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = view.getFloat32(i * 4, true);
  }
  return out;
}

/**
 * Pitch-preserving mono WSOLA time-stretcher using a 50%-overlap Hann window.
 * Output length is `Math.round(samples.length / speed)` while preserving fundamental pitch.
 */
export function timeStretchMonoPcm(
  samples: Float32Array,
  sampleRate: number,
  speed: number,
): Float32Array {
  const rate = clampSpeed(speed);
  if (samples.length === 0 || Math.abs(rate - 1.0) < 0.01) {
    return samples;
  }

  const outputLength = Math.max(1, Math.round(samples.length / rate));
  const rawWindow = Math.max(256, Math.min(2048, Math.round(sampleRate * 0.04)));
  const windowSize = rawWindow % 2 === 0 ? rawWindow : rawWindow + 1;

  if (samples.length < windowSize) {
    const out = new Float32Array(outputLength);
    for (let i = 0; i < outputLength; i += 1) {
      const srcIdx = Math.min(samples.length - 1, Math.floor(i * rate));
      out[i] = samples[srcIdx] ?? 0;
    }
    return out;
  }

  const synthesisHop = windowSize >> 1;
  const searchRadius = Math.min(synthesisHop >> 1, Math.max(16, Math.round(sampleRate * 0.008)));

  const hann = new Float32Array(windowSize);
  for (let i = 0; i < windowSize; i += 1) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (windowSize - 1)));
  }

  const output = new Float32Array(outputLength);
  const weightSum = new Float32Array(outputLength);

  let outPos = 0;
  let frameIndex = 0;
  let prevNaturalEnd = 0;

  while (outPos < outputLength) {
    const targetInPos = Math.round(frameIndex * synthesisHop * rate);
    let bestInPos = Math.min(Math.max(0, targetInPos), samples.length - windowSize);

    if (frameIndex > 0 && prevNaturalEnd + synthesisHop <= samples.length) {
      const minPos = Math.max(0, targetInPos - searchRadius);
      const maxPos = Math.min(samples.length - windowSize, targetInPos + searchRadius);
      let bestCorr = Number.NEGATIVE_INFINITY;
      for (let cand = minPos; cand <= maxPos; cand += 2) {
        let corr = 0;
        for (let j = 0; j < synthesisHop; j += 4) {
          corr += (samples[prevNaturalEnd + j] ?? 0) * (samples[cand + j] ?? 0);
        }
        if (corr > bestCorr) {
          bestCorr = corr;
          bestInPos = cand;
        }
      }
    }

    const copyLen = Math.min(windowSize, outputLength - outPos);
    for (let i = 0; i < copyLen; i += 1) {
      const w = hann[i] ?? 0;
      output[outPos + i] = (output[outPos + i] ?? 0) + (samples[bestInPos + i] ?? 0) * w;
      weightSum[outPos + i] = (weightSum[outPos + i] ?? 0) + w;
    }

    prevNaturalEnd = bestInPos + synthesisHop;
    outPos += synthesisHop;
    frameIndex += 1;
  }

  for (let i = 0; i < outputLength; i += 1) {
    const w = weightSum[i] ?? 0;
    if (w > 1e-4) {
      output[i] = (output[i] ?? 0) / w;
    }
  }
  return output;
}

const NATIVE_AUDIO_NODES = new WeakMap<object, AudioNode>();

function unwrapAudioNode(destination: unknown): AudioNode {
  if (typeof destination === "object" && destination !== null) {
    const native = NATIVE_AUDIO_NODES.get(destination);

    if (native !== undefined) return native;
  }

  return destination as AudioNode;
}

function wrapNativeBufferSource(node: AudioBufferSourceNode): AudioBufferSourceNodeLike {
  const wrapper: AudioBufferSourceNodeLike = {
    get buffer() {
      return node.buffer;
    },
    set buffer(value) {
      node.buffer = value as AudioBuffer | null;
    },
    get playbackRate() {
      return node.playbackRate;
    },
    get onended() {
      const handler = node.onended;
      return handler === null ? null : () => handler.call(node, new Event("ended"));
    },
    set onended(handler) {
      node.onended = handler === null ? null : () => handler();
    },
    connect: (destination) => {
      node.connect(unwrapAudioNode(destination));
    },
    disconnect: () => {
      node.disconnect();
    },
    start: (when, offset) => {
      node.start(when, offset);
    },
    stop: () => {
      node.stop();
    },
  };

  NATIVE_AUDIO_NODES.set(wrapper, node);
  return wrapper;
}

function wrapNativeGainNode(node: GainNode): GainNodeLike {
  const wrapper: GainNodeLike = {
    get gain() {
      return node.gain;
    },
    connect: (destination) => {
      node.connect(unwrapAudioNode(destination));
    },
    disconnect: () => {
      node.disconnect();
    },
  };

  NATIVE_AUDIO_NODES.set(wrapper, node);
  return wrapper;
}

function defaultCreateAudioContext(): AudioContextLike {
  const Ctor =
    typeof window !== "undefined" ? window.AudioContext || window.webkitAudioContext : undefined;
  if (!Ctor) {
    throw new Error("Web Audio API is unavailable in this environment.");
  }
  const context = new Ctor();
  return {
    get currentTime() {
      return context.currentTime;
    },
    get state() {
      return context.state;
    },
    get destination() {
      return context.destination;
    },
    get onstatechange() {
      const handler = context.onstatechange;
      return handler === null ? null : () => handler.call(context, new Event("statechange"));
    },
    set onstatechange(handler) {
      context.onstatechange = handler === null ? null : () => handler();
    },
    createBuffer: (channels, length, sampleRate) =>
      context.createBuffer(channels, length, sampleRate),
    createBufferSource: () => wrapNativeBufferSource(context.createBufferSource()),
    createGain: () => wrapNativeGainNode(context.createGain()),
    resume: () => context.resume(),
    close: () => context.close(),
  };
}

function defaultMediaSession(): MediaSessionLike | null {
  if (typeof navigator !== "undefined" && "mediaSession" in navigator && navigator.mediaSession) {
    return navigator.mediaSession;
  }
  return null;
}

export class WebAudioPlaybackHost {
  private readonly createAudioContext: () => AudioContextLike;
  private readonly onAck: (ack: TTSStreamAck) => void;
  private readonly onControl: (request: TTSControlRequest) => void;
  private readonly onStop?: (expectedSessionId?: string) => void;
  private readonly onSentenceStart?: (progress: TTSPlaybackProgress) => void;
  private mediaSession: MediaSessionLike | null;
  private readonly allowDefaultMediaSession: boolean;
  private readonly createMediaMetadata?: (init: MediaMetadataInit) => MediaMetadata;

  private audioContext: AudioContextLike | null = null;
  private gainNode: GainNodeLike | null = null;
  private activeSource: AudioBufferSourceNodeLike | null = null;
  private activeSessionId: string | null = null;
  private currentSentence: QueuedSentence | null = null;
  private lastSentenceIndex = 0;
  private lastTotalSentences: number | null = null;
  private awaitingFreshChunk = false;
  private expectedFlushSentenceIndex: number | null = null;
  private readonly queue: QueuedSentence[] = [];
  private playbackState: "idle" | "playing" | "paused" = "idle";
  private sourceOffsetSec = 0;
  private segmentStartContextTime = 0;
  private activeEffectiveSpeed = 1.0;
  private sessionSynthesizedSpeed: number | null = null;
  private sessionNativeSpeed: boolean | null = null;
  private config: WebAudioPlaybackConfig = {
    speed: 1.0,
    volume: 1.0,
    nativeSpeed: true,
  };
  private disposed = false;

  constructor(options: WebAudioHostOptions) {
    this.createAudioContext = options.createAudioContext ?? defaultCreateAudioContext;
    this.onAck = options.onAck;
    this.onControl = options.onControl;
    this.onStop = options.onStop;
    this.onSentenceStart = options.onSentenceStart;
    this.allowDefaultMediaSession = options.mediaSession === undefined;
    this.mediaSession =
      options.mediaSession !== undefined
        ? options.mediaSession
        : options.mediaSessionFallbackEnabled === false
          ? null
          : defaultMediaSession();
    this.createMediaMetadata =
      options.createMediaMetadata ??
      (typeof MediaMetadata !== "undefined" ? (init) => new MediaMetadata(init) : undefined);

    this.registerMediaSessionHandlers();
  }

  getPlaybackState(): "idle" | "playing" | "paused" {
    return this.playbackState;
  }

  setMediaSessionFallbackEnabled(enabled: boolean): void {
    if (!this.allowDefaultMediaSession || this.disposed) {
      return;
    }
    const next = enabled ? defaultMediaSession() : null;
    if (next === this.mediaSession) {
      return;
    }
    this.unregisterMediaSessionHandlers();
    this.mediaSession = next;
    if (!next) {
      return;
    }
    this.registerMediaSessionHandlers();
    next.playbackState =
      this.playbackState === "playing"
        ? "playing"
        : this.playbackState === "paused"
          ? "paused"
          : "none";
    if (this.currentSentence) {
      this.syncMediaSessionMetadata();
    }
  }

  setPlaybackConfig(next: WebAudioPlaybackConfig): void {
    const prevSpeed = this.config.speed;
    const prevNative = this.config.nativeSpeed;
    this.config = {
      speed: clampSpeed(next.speed),
      volume: Math.max(0, Math.min(1.5, next.volume)),
      nativeSpeed: next.nativeSpeed,
      ...(next.ownerBookId !== undefined
        ? { ownerBookId: next.ownerBookId }
        : this.config.ownerBookId !== undefined
          ? { ownerBookId: this.config.ownerBookId }
          : {}),
    };

    if (this.gainNode) {
      this.gainNode.gain.value = this.config.volume;
    }

    if (
      this.playbackState === "playing" &&
      this.currentSentence !== null &&
      (Math.abs(this.config.speed - prevSpeed) >= 0.005 || this.config.nativeSpeed !== prevNative)
    ) {
      const nextEffective = this.computeEffectiveSpeed(this.currentSentence);
      if (Math.abs(nextEffective - this.activeEffectiveSpeed) >= 0.005) {
        this.captureElapsedOffset();
        this.stopActiveSource();
        this.startCurrentSentence();
      }
    }
  }

  private applySessionPlaybackMetadata(config: TTSPlaybackConfig): void {
    if (this.config.ownerBookId === config.ownerBookId) {
      return;
    }
    this.config = {
      speed: clampSpeed(config.speed),
      volume: Math.max(0, Math.min(1.5, config.volume)),
      nativeSpeed: config.nativeSpeed,
      ownerBookId: config.ownerBookId,
    };
    if (this.gainNode) {
      this.gainNode.gain.value = this.config.volume;
    }
  }

  handleFrame(frame: TTSAudioStreamFrame): void {
    if (this.disposed) {
      return;
    }
    const { event, pcmBytes, playbackConfig } = frame;
    if (playbackConfig) {
      this.applySessionPlaybackMetadata(playbackConfig);
    }

    switch (event.type) {
      case "started":
        if (this.activeSessionId !== event.session_id) {
          this.resetPlayback();
          this.activeSessionId = event.session_id;
          this.sessionSynthesizedSpeed = playbackConfig?.speed ?? this.config.speed;
          this.sessionNativeSpeed = playbackConfig?.nativeSpeed ?? this.config.nativeSpeed;
        } else if (playbackConfig) {
          this.sessionSynthesizedSpeed = playbackConfig.speed;
          this.sessionNativeSpeed = playbackConfig.nativeSpeed;
        }
        if (event.total_sentences > 0) {
          this.lastTotalSentences = Math.max(this.lastTotalSentences ?? 0, event.total_sentences);
        }
        break;

      case "sentence": {
        if (this.activeSessionId && this.activeSessionId !== event.session_id) {
          this.resetPlayback();
        }
        this.activeSessionId = event.session_id;
        if (this.sessionSynthesizedSpeed === null) {
          this.sessionSynthesizedSpeed = playbackConfig?.speed ?? this.config.speed;
        }
        if (this.sessionNativeSpeed === null) {
          this.sessionNativeSpeed = playbackConfig?.nativeSpeed ?? this.config.nativeSpeed;
        }
        this.lastTotalSentences = Math.max(this.lastTotalSentences ?? 0, event.total_sentences);

        const chunkIndex = event.chunk_index ?? 0;
        if (this.awaitingFreshChunk) {
          if (chunkIndex > 0) {
            return;
          }
          if (
            this.expectedFlushSentenceIndex !== null &&
            event.sentence_index !== this.expectedFlushSentenceIndex
          ) {
            return;
          }
          this.awaitingFreshChunk = false;
          this.expectedFlushSentenceIndex = null;
        }

        // Non-sequential sentence index (backwards seek, forward seek, or skip_next) flushes local
        // buffer, except for continuation chunks of the sentence currently being played.
        const lastIndex = this.queue.at(-1)?.sentenceIndex ?? this.currentSentence?.sentenceIndex;
        const isContinuation =
          lastIndex !== undefined && event.sentence_index === lastIndex && chunkIndex > 0;
        if (lastIndex !== undefined && !isContinuation && event.sentence_index !== lastIndex + 1) {
          this.flushPlaybackBuffer();
          this.awaitingFreshChunk = false;
        }

        const samples = pcmBytes ? decodeF32leMono(pcmBytes) : new Float32Array(0);
        const queued: QueuedSentence = {
          sessionId: event.session_id,
          sentenceIndex: event.sentence_index,
          totalSentences: event.total_sentences,
          text: event.text,
          sampleRate: event.sample_rate,
          samples,
          durationSec: samples.length / event.sample_rate,
          synthesizedSpeed: this.sessionSynthesizedSpeed,
          nativeSpeed: this.sessionNativeSpeed ?? this.config.nativeSpeed,
          chunkIndex,
          isFinalChunk: event.is_final_chunk ?? true,
        };
        this.queue.push(queued);

        if (this.currentSentence === null && this.playbackState !== "paused") {
          this.advanceQueue();
        }
        break;
      }

      case "paused":
        if (this.activeSessionId === null || event.session_id === this.activeSessionId) {
          this.pausePlayback();
        }
        break;

      case "resumed":
        if (this.activeSessionId === null || event.session_id === this.activeSessionId) {
          this.resumePlayback();
        }
        break;

      case "cancelled":
      case "error":
        if (this.activeSessionId === null || event.session_id === this.activeSessionId) {
          this.resetPlayback();
        }
        break;

      case "completed":
        // Allow any remaining locally queued sentences to finish naturally.
        if (this.currentSentence === null && this.queue.length === 0) {
          this.activeSessionId = null;
          this.setPlaybackState("idle");
        }
        break;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.resetPlayback();
    this.unregisterMediaSessionHandlers();
    if (this.audioContext) {
      this.audioContext.onstatechange = null;
      void this.audioContext.close().catch(() => {});
      this.audioContext = null;
      this.gainNode = null;
    }
  }

  private ensureAudioContext(): AudioContextLike {
    if (!this.audioContext) {
      const ctx = this.createAudioContext();
      const gain = ctx.createGain();
      gain.gain.value = this.config.volume;
      gain.connect(ctx.destination);
      ctx.onstatechange = () => {
        if (
          this.playbackState === "playing" &&
          (ctx.state === "interrupted" || ctx.state === "suspended")
        ) {
          // External OS/Bluetooth interruption: pause worker and restart sentence from beginning on resume.
          this.stopActiveSource();
          this.sourceOffsetSec = 0;
          this.setPlaybackState("paused");
          this.dispatchControl("pause");
        }
      };
      this.audioContext = ctx;
      this.gainNode = gain;
    }
    return this.audioContext;
  }

  private computeEffectiveSpeed(sentence: QueuedSentence): number {
    if (sentence.nativeSpeed) {
      return clampSpeed(this.config.speed / sentence.synthesizedSpeed);
    }
    return clampSpeed(this.config.speed);
  }

  private advanceQueue(): void {
    while (this.queue.length > 0) {
      const next = this.queue.shift() ?? null;
      if (!next) {
        break;
      }
      this.lastSentenceIndex = next.sentenceIndex;
      if (next.samples.length === 0) {
        if (next.isFinalChunk) {
          if (next.chunkIndex === 0) {
            this.onSentenceStart?.({
              session_id: next.sessionId,
              sentence_index: next.sentenceIndex,
              text: next.text,
              total_sentences: next.totalSentences,
            });
          }
          void this.onAck({
            type: "ack",
            session_id: next.sessionId,
            sentence_index: next.sentenceIndex,
          });
        }
        continue;
      }
      this.currentSentence = next;
      this.sourceOffsetSec = 0;
      this.startCurrentSentence();
      return;
    }

    this.currentSentence = null;
    this.sourceOffsetSec = 0;
    this.setPlaybackState("idle");
  }

  private startCurrentSentence(): void {
    const sentence = this.currentSentence;
    if (!sentence) {
      this.setPlaybackState("idle");
      return;
    }

    const ctx = this.ensureAudioContext();
    if (ctx.state !== "running") {
      void ctx.resume().catch(() => {});
    }

    const effectiveSpeed = this.computeEffectiveSpeed(sentence);
    const renderedSamples = timeStretchMonoPcm(
      sentence.samples,
      sentence.sampleRate,
      effectiveSpeed,
    );
    const audioBuffer = ctx.createBuffer(1, renderedSamples.length, sentence.sampleRate);
    audioBuffer.copyToChannel(renderedSamples, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.playbackRate.value = 1;
    source.connect(this.gainNode ?? ctx.destination);

    const stretchedOffsetSec = Math.min(
      Math.max(0, this.sourceOffsetSec / effectiveSpeed),
      Math.max(0, audioBuffer.duration - 0.001),
    );

    this.activeSource = source;
    this.activeEffectiveSpeed = effectiveSpeed;
    this.segmentStartContextTime = ctx.currentTime;
    this.setPlaybackState("playing");
    if (sentence.chunkIndex === 0) {
      this.syncMediaSessionMetadata();
      this.onSentenceStart?.({
        session_id: sentence.sessionId,
        sentence_index: sentence.sentenceIndex,
        text: sentence.text,
        total_sentences: sentence.totalSentences,
      });
    }

    source.onended = () => {
      if (this.activeSource !== source) {
        return;
      }
      this.activeSource = null;
      const finished = this.currentSentence;
      this.currentSentence = null;
      this.sourceOffsetSec = 0;
      if (finished?.isFinalChunk) {
        void this.onAck({
          type: "ack",
          session_id: finished.sessionId,
          sentence_index: finished.sentenceIndex,
        });
      }
      this.advanceQueue();
    };

    source.start(0, stretchedOffsetSec);
  }

  private captureElapsedOffset(): void {
    if (!this.audioContext || !this.currentSentence) {
      return;
    }
    const elapsedStretched = Math.max(
      0,
      this.audioContext.currentTime - this.segmentStartContextTime,
    );
    this.sourceOffsetSec = Math.min(
      this.currentSentence.durationSec,
      this.sourceOffsetSec + elapsedStretched * this.activeEffectiveSpeed,
    );
  }

  private pausePlayback(): void {
    if (this.playbackState === "playing") {
      this.captureElapsedOffset();
      this.stopActiveSource();
    }
    if (this.currentSentence !== null || this.queue.length > 0) {
      this.setPlaybackState("paused");
    }
  }

  private resumePlayback(): void {
    if (this.playbackState !== "paused") {
      return;
    }
    if (this.currentSentence !== null) {
      this.startCurrentSentence();
    } else if (this.queue.length > 0) {
      this.advanceQueue();
    } else {
      this.setPlaybackState("idle");
    }
  }

  private stopActiveSource(): void {
    if (!this.activeSource) {
      return;
    }
    const source = this.activeSource;
    this.activeSource = null;
    source.onended = null;
    try {
      source.stop();
    } catch {
      // Ignore InvalidStateError if source already ended.
    }
    try {
      source.disconnect();
    } catch {
      // Ignore disconnect errors.
    }
  }

  private flushPlaybackBuffer(): void {
    this.stopActiveSource();
    this.currentSentence = null;
    this.queue.length = 0;
    this.sourceOffsetSec = 0;
    this.awaitingFreshChunk = true;
    this.expectedFlushSentenceIndex = null;
  }

  private resetPlayback(): void {
    this.flushPlaybackBuffer();
    this.activeSessionId = null;
    this.lastTotalSentences = null;
    this.sessionSynthesizedSpeed = null;
    this.sessionNativeSpeed = null;
    this.setPlaybackState("idle");
  }

  private setPlaybackState(next: "idle" | "playing" | "paused"): void {
    this.playbackState = next;
    if (this.mediaSession) {
      this.mediaSession.playbackState =
        next === "playing" ? "playing" : next === "paused" ? "paused" : "none";
    }
  }

  private syncMediaSessionMetadata(): void {
    if (!this.mediaSession || !this.createMediaMetadata) {
      return;
    }
    this.mediaSession.metadata = this.createMediaMetadata({
      title: this.currentSentence?.text || READ_ALOUD_NOW_PLAYING_FALLBACK_TITLE,
      artist: READ_ALOUD_NOW_PLAYING_ARTIST,
    });
  }

  private dispatchControl(action: TTSControlRequest["action"]): void {
    const sessionPart = this.activeSessionId ? { session_id: this.activeSessionId } : {};
    if (action === "seek_sentence") {
      const currentIdx = this.currentSentence?.sentenceIndex ?? this.lastSentenceIndex;
      const targetIndex = Math.max(0, currentIdx - 1);
      this.flushPlaybackBuffer();
      this.expectedFlushSentenceIndex = targetIndex;
      void this.onControl({
        action: "seek_sentence",
        sentence_index: targetIndex,
        ...sessionPart,
      });
      return;
    }
    if (action === "skip_next") {
      const currentIdx = this.currentSentence?.sentenceIndex ?? this.lastSentenceIndex;
      const totalSentences =
        this.lastTotalSentences ?? this.currentSentence?.totalSentences ?? null;
      this.flushPlaybackBuffer();
      if (totalSentences !== null && currentIdx + 1 >= totalSentences) {
        void this.onControl({ action: "skip_next", ...sessionPart });
      } else {
        const targetIndex = currentIdx + 1;
        this.expectedFlushSentenceIndex = targetIndex;
        void this.onControl({
          action: "seek_sentence",
          sentence_index: targetIndex,
          ...sessionPart,
        });
      }
      return;
    }
    void this.onControl({ action, ...sessionPart });
  }

  private registerMediaSessionHandlers(): void {
    if (!this.mediaSession) {
      return;
    }
    this.mediaSession.setActionHandler("play", () => this.dispatchControl("resume"));
    this.mediaSession.setActionHandler("pause", () => this.dispatchControl("pause"));
    this.mediaSession.setActionHandler("stop", () => {
      if (this.onStop) {
        this.onStop(this.activeSessionId ?? undefined);
        return;
      }
      this.dispatchControl("cancel");
    });
    this.mediaSession.setActionHandler("nexttrack", () => this.dispatchControl("skip_next"));
    this.mediaSession.setActionHandler("previoustrack", () =>
      this.dispatchControl("seek_sentence"),
    );
  }

  private unregisterMediaSessionHandlers(): void {
    if (!this.mediaSession) {
      return;
    }
    for (const action of MEDIA_SESSION_ACTIONS) {
      this.mediaSession.setActionHandler(action, null);
    }
    this.mediaSession.playbackState = "none";
    this.mediaSession.metadata = null;
  }
}
