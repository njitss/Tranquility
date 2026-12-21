import { type Mock, vi } from "vitest";

export interface FakeAudioElement {
  pause: Mock;
  onended: (() => void) | null;
  onerror: (() => void) | null;
  play: Mock;
}

export interface ScriptProcessorMock {
  onaudioprocess: ((event: { inputBuffer: { getChannelData: () => Float32Array } }) => void) | null;
  connect: Mock;
  disconnect: Mock;
}

export interface AudioContextMockOptions {
  state?: "suspended" | "running";
  sampleRate?: number;
  resumeError?: Error;
  decodeAudioData?: Mock;
  close?: Mock;
}

const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
const originalAudioContext = Object.getOwnPropertyDescriptor(window, "AudioContext");
const originalWebkitAudioContext = Object.getOwnPropertyDescriptor(window, "webkitAudioContext");

function restoreProperty(
  target: object,
  key: string,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor);
    return;
  }
  Reflect.deleteProperty(target, key);
}

export function restoreAudioEnvironment(): void {
  vi.unstubAllGlobals();
  restoreProperty(navigator, "mediaDevices", originalMediaDevices);
  restoreProperty(window, "AudioContext", originalAudioContext);
  restoreProperty(window, "webkitAudioContext", originalWebkitAudioContext);
}

export function stubPlaybackAudio(blobUrl = "blob:voice-preview"): {
  fakeAudio: FakeAudioElement;
  createObjectURL: Mock;
  revokeObjectURL: Mock;
} {
  const createObjectURL = vi.fn(() => blobUrl);
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
  const fakeAudio: FakeAudioElement = {
    pause: vi.fn(),
    onended: null,
    onerror: null,
    play: vi.fn().mockResolvedValue(undefined),
  };
  vi.stubGlobal(
    "Audio",
    vi.fn(() => fakeAudio),
  );
  return { fakeAudio, createObjectURL, revokeObjectURL };
}

export function stubMediaDevices(mediaDevices: { getUserMedia: Mock } | undefined): void {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: mediaDevices,
  });
}

export function stubAudioContext(options: AudioContextMockOptions = {}): {
  context: Record<string, unknown>;
  AudioContextMock: Mock;
  close: Mock;
  resume: Mock;
  getProcessor: () => ScriptProcessorMock | null;
} {
  let processor: ScriptProcessorMock | null = null;
  const close = options.close ?? vi.fn().mockResolvedValue(undefined);
  const resume = options.resumeError
    ? vi.fn().mockRejectedValue(options.resumeError)
    : vi.fn().mockResolvedValue(undefined);
  const context: Record<string, unknown> = {
    state: options.state ?? "suspended",
    sampleRate: options.sampleRate ?? 24_000,
    destination: {},
    resume,
    close,
    createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
    createScriptProcessor: () => {
      processor = { onaudioprocess: null, connect: vi.fn(), disconnect: vi.fn() };
      return processor;
    },
    createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }),
  };
  if (options.decodeAudioData) {
    context.decodeAudioData = options.decodeAudioData;
  }
  const AudioContextMock = vi.fn(() => context);
  Object.defineProperty(window, "AudioContext", {
    configurable: true,
    value: AudioContextMock,
  });
  return {
    context,
    AudioContextMock,
    close,
    resume,
    getProcessor: () => processor,
  };
}
