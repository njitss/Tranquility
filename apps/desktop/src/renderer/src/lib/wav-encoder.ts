export const VOICE_SAMPLE_RATE = 24_000;
export const VOICE_MAX_WAV_BYTES = 10 * 1024 * 1024;
export const VOICE_MIN_DURATION_SEC = 3;
export const VOICE_MAX_DURATION_SEC = 30;
const VOICE_MIN_FRAMES = VOICE_SAMPLE_RATE * VOICE_MIN_DURATION_SEC;
const VOICE_MAX_FRAMES = VOICE_SAMPLE_RATE * VOICE_MAX_DURATION_SEC;

export interface EncodedCustomVoiceWav {
  wavBytes: Uint8Array;
  durationSec: number;
}

export interface MicRecorderSession {
  stop: () => Promise<EncodedCustomVoiceWav>;
  cancel: () => void;
}

export interface DecodedAudioLike {
  sampleRate: number;
  numberOfChannels: number;
  length: number;
  getChannelData: (channel: number) => Float32Array;
}

/**
 * Downmixes multi-channel PCM and resamples linearly to 24 kHz mono.
 */
export function resampleChannelsTo24kMono(
  channels: readonly Float32Array[],
  sourceSampleRate: number,
): Float32Array {
  if (sourceSampleRate <= 0 || !Number.isFinite(sourceSampleRate)) {
    throw new Error("Invalid source sample rate.");
  }
  const first = channels[0];
  if (!first || first.length === 0) {
    return new Float32Array(0);
  }

  const frameCount = first.length;
  const mono = new Float32Array(frameCount);
  if (channels.length === 1) {
    mono.set(first);
  } else {
    for (let i = 0; i < frameCount; i += 1) {
      let sum = 0;
      for (const ch of channels) {
        sum += ch[i] ?? 0;
      }
      mono[i] = sum / channels.length;
    }
  }

  if (sourceSampleRate === VOICE_SAMPLE_RATE) {
    return mono;
  }

  const targetLength = Math.max(
    1,
    Math.round((mono.length * VOICE_SAMPLE_RATE) / sourceSampleRate),
  );
  const out = new Float32Array(targetLength);
  if (targetLength === 1 || mono.length === 1) {
    out[0] = mono[0] ?? 0;
    return out;
  }

  const scale = (mono.length - 1) / (targetLength - 1);
  for (let i = 0; i < targetLength; i += 1) {
    const pos = i * scale;
    const lo = Math.floor(pos);
    const hi = Math.min(mono.length - 1, lo + 1);
    const frac = pos - lo;
    out[i] = (mono[lo] ?? 0) * (1 - frac) + (mono[hi] ?? 0) * frac;
  }
  return out;
}

/**
 * Encodes audio samples as validated 24 kHz mono 16-bit PCM RIFF WAV (3-30 s, <= 10 MB).
 */
export function encodeFloat32To24kMonoWav(
  channels: readonly Float32Array[] | Float32Array,
  sourceSampleRate = VOICE_SAMPLE_RATE,
): EncodedCustomVoiceWav {
  const channelList = Array.isArray(channels) ? channels : [channels as Float32Array];
  const mono24k = resampleChannelsTo24kMono(channelList, sourceSampleRate);
  const frameCount = mono24k.length;
  const durationSec = Number((frameCount / VOICE_SAMPLE_RATE).toFixed(4));

  if (frameCount < VOICE_MIN_FRAMES || frameCount > VOICE_MAX_FRAMES) {
    throw new Error(
      `Reference audio duration (${durationSec.toFixed(1)} s) must be between ${VOICE_MIN_DURATION_SEC} and ${VOICE_MAX_DURATION_SEC} seconds.`,
    );
  }

  const dataSize = frameCount * 2;
  const totalBytes = 44 + dataSize;
  if (totalBytes > VOICE_MAX_WAV_BYTES) {
    throw new Error("Encoded reference audio exceeds the 10 MB limit.");
  }

  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const writeAscii = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) {
      bytes[offset + i] = value.charCodeAt(i);
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, totalBytes - 8, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, VOICE_SAMPLE_RATE, true);
  view.setUint32(28, VOICE_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < frameCount; i += 1) {
    const sample = Math.max(-1, Math.min(1, mono24k[i] ?? 0));
    const int16 = sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767);
    view.setInt16(44 + i * 2, int16, true);
  }

  return { wavBytes: bytes, durationSec };
}

/**
 * Decodes an uploaded audio Blob/File in Web Audio and normalizes it to 24 kHz mono RIFF WAV.
 */
export async function decodeAudioBlobTo24kMonoWav(
  file: Pick<Blob, "size" | "arrayBuffer">,
  decodeAudio?: (buffer: ArrayBuffer) => Promise<DecodedAudioLike>,
): Promise<EncodedCustomVoiceWav> {
  if (file.size > VOICE_MAX_WAV_BYTES) {
    throw new Error("Reference audio file exceeds the 10 MB limit.");
  }
  const rawBuffer = await file.arrayBuffer();
  let decoded: DecodedAudioLike;
  if (decodeAudio) {
    decoded = await decodeAudio(rawBuffer);
  } else {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      throw new Error("Web Audio API is unavailable in this environment.");
    }
    const ctx = new AudioCtx();
    try {
      decoded = await ctx.decodeAudioData(rawBuffer.slice(0));
    } finally {
      await ctx.close().catch(() => {});
    }
  }

  const channels: Float32Array[] = [];
  for (let c = 0; c < decoded.numberOfChannels; c += 1) {
    channels.push(decoded.getChannelData(c));
  }
  return encodeFloat32To24kMonoWav(channels, decoded.sampleRate);
}

/**
 * Converts base64-encoded WAV payload from inference preview into Uint8Array bytes.
 */
export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Plays raw RIFF WAV bytes via Web Audio or HTMLAudioElement and returns a stop handle.
 */
export async function playWavBytes(
  wavBytes: Uint8Array,
  onEnded?: () => void,
): Promise<() => void> {
  const blobUrl = URL.createObjectURL(new Blob([new Uint8Array(wavBytes)], { type: "audio/wav" }));
  const audio = new Audio(blobUrl);
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) {
      return;
    }
    cleaned = true;
    audio.onended = null;
    audio.onerror = null;
    audio.pause();
    URL.revokeObjectURL(blobUrl);
  };
  audio.onended = () => {
    cleanup();
    onEnded?.();
  };
  audio.onerror = () => {
    cleanup();
  };
  try {
    await audio.play();
  } catch (err) {
    cleanup();
    throw err;
  }
  return () => {
    cleanup();
  };
}

/**
 * Starts capturing live microphone PCM audio via Web Audio and encodes to 24 kHz mono WAV on stop.
 */
export async function startMicRecording(): Promise<MicRecorderSession> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Microphone capture is unavailable in this environment.");
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    for (const track of stream.getTracks()) {
      track.stop();
    }
    throw new Error("Web Audio API is unavailable in this environment.");
  }

  const ctx = new AudioCtx();
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch (err) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      await ctx.close().catch(() => {});
      throw err;
    }
  }
  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const muteGain = ctx.createGain();
  muteGain.gain.value = 0;
  const chunks: Float32Array[] = [];

  processor.onaudioprocess = (event) => {
    const input = event.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(input));
  };

  source.connect(processor);
  processor.connect(muteGain);
  muteGain.connect(ctx.destination);

  let closed = false;
  const teardown = async () => {
    if (closed) {
      return;
    }
    closed = true;
    processor.onaudioprocess = null;
    source.disconnect();
    processor.disconnect();
    muteGain.disconnect();
    for (const track of stream.getTracks()) {
      track.stop();
    }
    await ctx.close().catch(() => {});
  };

  return {
    stop: async () => {
      const sampleRate = ctx.sampleRate || 48_000;
      await teardown();
      const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      const merged = new Float32Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      return encodeFloat32To24kMonoWav(merged, sampleRate);
    },
    cancel: () => {
      void teardown();
    },
  };
}
