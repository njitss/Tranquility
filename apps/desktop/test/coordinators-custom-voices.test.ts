import { createHash } from "node:crypto";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cleanupControllerHarnessDirs,
  createControllerHarness,
} from "./helpers/coordinators-fixtures.js";
import { createTestVoiceWav, writeLegacyVoiceBundle } from "./helpers/custom-voice-fixtures.js";

const buildCustomVoiceWav = (durationSec = 3.5): Uint8Array => createTestVoiceWav({ durationSec });

afterEach(cleanupControllerHarnessDirs);

describe("Custom Voices coordination", () => {
  it("refreshes worker health when a Voice Design model download progress event completes", async () => {
    const { controller, workerClient } = await createControllerHarness({
      configureWorker: (worker) => {
        worker.mockMode = false;
      },
    });
    const downloadKey = "qwen3-tts-voice-design:mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit";
    expect(controller.getState().workerHealth?.mock_mode).toBe(false);
    expect(controller.getState().workerHealth?.voice_design_model_installed).toBe(false);
    const healthCallsBefore = workerClient.healthCalls;
    const listProvidersBefore = workerClient.listProvidersCalls;

    workerClient.voiceDesignModelInstalled = true;
    workerClient.emitModelEvent({
      type: "model_download_progress",
      provider_id: "qwen3-tts-voice-design",
      model_id: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
      downloaded_bytes: 100,
      total_bytes: 100,
      percent: 100,
      state: "ready",
    });

    await vi.waitFor(() => {
      expect(controller.getState().workerHealth?.voice_design_model_installed).toBe(true);
    });
    expect(controller.getState().modelDownloads?.[downloadKey]).toBeUndefined();
    expect(workerClient.healthCalls).toBe(healthCallsBefore + 1);
    expect(workerClient.listProvidersCalls).toBe(listProvidersBefore + 1);
    await controller.dispose();
  });

  it("records Custom Voice provenance from the active Speech Engine and keeps it immutable on update", async () => {
    const { controller, workerClient } = await createControllerHarness({
      configureWorker: (worker) => {
        worker.mockMode = false;
        worker.voiceDesignModelInstalled = true;
      },
    });
    expect(controller.getState().workerHealth?.mock_mode).toBe(false);
    expect(controller.getState().workerHealth?.voice_design_model_installed).toBe(true);
    workerClient.voiceDesignModelInstalled = false;
    await controller.refreshWorker();
    expect(controller.getState().workerHealth?.voice_design_model_installed).toBe(false);
    const wav = buildCustomVoiceWav();

    const designed = await controller.createCustomVoice({
      name: "Designed Voice",
      language: "en",
      source: "designed",
      refText: "Preview sentence.",
      wavBytes: wav,
    });
    expect(designed.createdWith).toEqual({
      providerId: "qwen3-tts-voice-design",
      modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
    });
    expect(designed.playbackEngine).toBe("qwen3-tts-base");

    const updatedDesigned = await controller.updateCustomVoice({
      id: designed.id,
      name: "Designed Voice Updated",
      language: "de",
      description: "Updated description",
      refText: "Updated transcript",
      orbPalette: "plum",
    });
    expect(updatedDesigned.createdWith).toEqual(designed.createdWith);
    expect(updatedDesigned.playbackEngine).toBe("qwen3-tts-base");

    await controller.updateSettings({
      tts: {
        providerId: "kokoro-tts",
        modelId: "mlx-community/Kokoro-82M-bf16",
        voiceId: "af_heart",
      },
    });
    const clonedWithoutBase = await controller.createCustomVoice({
      name: "Cloned Without Base",
      language: "en",
      source: "cloned",
      wavBytes: wav,
    });
    expect(clonedWithoutBase.createdWith).toBeNull();
    expect(clonedWithoutBase.playbackEngine).toBe("qwen3-tts-base");

    await controller.updateSettings({
      tts: {
        providerId: "qwen3-tts-base",
        modelId: "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit",
        voiceId: designed.id,
      },
    });
    const clonedWithBase = await controller.createCustomVoice({
      name: "Cloned With Base",
      language: "en",
      source: "cloned",
      wavBytes: wav,
    });
    expect(clonedWithBase.createdWith).toEqual({
      providerId: "qwen3-tts-base",
      modelId: "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit",
    });
    expect(clonedWithBase.playbackEngine).toBe("qwen3-tts-base");

    const persisted = controller.listCustomVoices();
    expect(persisted.find((voice) => voice.id === designed.id)?.createdWith).toEqual(
      designed.createdWith,
    );
    expect(persisted.find((voice) => voice.id === clonedWithBase.id)?.createdWith).toEqual(
      clonedWithBase.createdWith,
    );
  });

  it("backfills legacy voices on startup, materializes worker projections, and tombstones deletes while retaining shared audio", async () => {
    const legacyWav = createTestVoiceWav({ durationSec: 3.5 });
    const { controller, voicesDir, blobStore } = await createControllerHarness({
      seedLegacyVoices: (dir) => {
        writeLegacyVoiceBundle(dir, {
          id: "legacy-voice",
          wavBytes: legacyWav,
          overrides: { name: "Legacy Voice" },
        });
        writeLegacyVoiceBundle(dir, {
          id: "broken-voice",
          wavBytes: new Uint8Array([1, 2, 3]),
        });
      },
      configureSettings: (store) => {
        store.update({
          tts: {
            providerId: "qwen3-tts-base",
            modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
            voiceId: "legacy-voice",
          },
        });
      },
    });

    expect(controller.getSettings().tts.voiceId).toBe("legacy-voice");
    expect(controller.listCustomVoices()).toMatchObject([
      {
        id: "legacy-voice",
        name: "Legacy Voice",
        createdWith: {
          providerId: "qwen3-tts-voice-design",
          modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
        },
        playbackEngine: "qwen3-tts-base",
      },
    ]);
    expect(Buffer.from(controller.getCustomVoiceAudio("legacy-voice"))).toEqual(
      Buffer.from(legacyWav),
    );
    expect(
      JSON.parse(readFileSync(join(voicesDir, "legacy-voice", "voice.json"), "utf-8")),
    ).toEqual(controller.listCustomVoices()[0]);

    const wavBytes = buildCustomVoiceWav(4);
    const createdA = await controller.createCustomVoice({
      name: "Voice A",
      language: "en",
      source: "designed",
      wavBytes,
    });
    const createdB = await controller.createCustomVoice({
      name: "Voice B",
      language: "en",
      source: "cloned",
      wavBytes,
    });
    const audioSha = createHash("sha256").update(wavBytes).digest("hex");
    expect(blobStore.hasVoice(audioSha)).toBe(true);
    expect(JSON.parse(readFileSync(join(voicesDir, createdA.id, "voice.json"), "utf-8"))).toEqual(
      createdA,
    );
    expect(readFileSync(join(voicesDir, createdA.id, "reference.wav"))).toEqual(
      Buffer.from(wavBytes),
    );

    await expect(controller.deleteCustomVoice(createdA.id)).resolves.toBe(true);
    expect(existsSync(join(voicesDir, createdA.id))).toBe(false);
    expect(existsSync(join(voicesDir, createdB.id))).toBe(true);
    expect(blobStore.hasVoice(audioSha)).toBe(true);

    await expect(controller.deleteCustomVoice(createdB.id)).resolves.toBe(true);
    expect(existsSync(join(voicesDir, createdB.id))).toBe(false);
    expect(blobStore.hasVoice(audioSha)).toBe(false);
    expect(controller.listCustomVoices().map((voice) => voice.id)).toEqual(["legacy-voice"]);
    await controller.dispose();
  });

  it("reconciles a synced Custom Voice tombstone through the shared cleanup and fallback path", async () => {
    const { controller, voicesDir, blobStore, libraryRepository, workerClient } =
      await createControllerHarness();
    const wavBytes = buildCustomVoiceWav(4);
    const created = await controller.createCustomVoice({
      name: "Synced Delete",
      language: "en",
      source: "designed",
      wavBytes,
    });
    const audioSha = createHash("sha256").update(wavBytes).digest("hex");
    await controller.updateSettings({
      tts: {
        providerId: "qwen3-tts-base",
        modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
        voiceId: created.id,
      },
    });
    const records = libraryRepository.exportSyncRecords();
    const voice = records.voices.find((record) => record.id === created.id);
    if (!voice) {
      throw new Error("Expected the created Custom Voice to be exported.");
    }
    const tombstoneAt = new Date(Date.parse(voice.updatedAt) + 1000).toISOString();
    expect(
      libraryRepository.writeSyncMerge({
        ...records,
        voices: [
          {
            ...voice,
            updatedAt: tombstoneAt,
            deletedAt: tombstoneAt,
            deviceId: "remote-device",
          },
        ],
      }),
    ).toBe(true);
    expect(existsSync(join(voicesDir, created.id, "voice.json"))).toBe(true);

    const listCallsBefore = workerClient.listProvidersCalls;
    await controller.handleSyncedCustomVoiceChanges();

    expect(existsSync(join(voicesDir, created.id))).toBe(false);
    expect(blobStore.hasVoice(audioSha)).toBe(false);
    expect(controller.listCustomVoices()).toEqual([]);
    expect(controller.getSettings().tts).toMatchObject({
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
    });
    expect(workerClient.listProvidersCalls).toBe(listCallsBefore + 1);
    await controller.dispose();
  });

  it("completes active-voice deletion and settings fallback when post-commit blob cleanup fails", async () => {
    const { controller, blobStore } = await createControllerHarness();
    const wavBytes = buildCustomVoiceWav(4);
    const created = await controller.createCustomVoice({
      name: "Sticky Audio",
      language: "en",
      source: "cloned",
      wavBytes,
    });
    const audioSha = createHash("sha256").update(wavBytes).digest("hex");
    await controller.updateSettings({
      tts: {
        providerId: "qwen3-tts-base",
        modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
        voiceId: created.id,
      },
    });

    chmodSync(blobStore.voicesDir, 0o500);
    try {
      await expect(controller.deleteCustomVoice(created.id)).resolves.toBe(true);
    } finally {
      chmodSync(blobStore.voicesDir, 0o700);
    }

    expect(controller.listCustomVoices()).toEqual([]);
    expect(controller.getSettings().tts).toMatchObject({
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
    });
    expect(blobStore.hasVoice(audioSha)).toBe(true);
    await controller.dispose();
  });

  it("manages Custom Voices, refreshes worker providers, falls back to Kokoro on active deletion, and requests mic permission", async () => {
    const { controller, workerClient, adapters } = await createControllerHarness();
    const initialListCalls = workerClient.listProvidersCalls;

    const preview = await controller.previewVoiceDesign({
      text: "Testing preview.",
      instruct: "Warm voice",
      language: "en",
      expressiveness: 0.35,
    });
    expect(preview.sample_rate).toBe(24000);
    expect(workerClient.previewCalls).toHaveLength(1);

    const wav = buildCustomVoiceWav();
    const createdA = await controller.createCustomVoice({
      name: "Voice A",
      language: "en",
      source: "designed",
      refText: "Testing preview.",
      wavBytes: wav,
    });
    const createdB = await controller.createCustomVoice({
      name: "Voice B",
      language: "en",
      source: "cloned",
      wavBytes: wav,
    });
    expect(workerClient.listProvidersCalls).toBe(initialListCalls + 2);
    expect(controller.listCustomVoices().map((v) => v.id)).toEqual([createdA.id, createdB.id]);
    expect(Buffer.from(controller.getCustomVoiceAudio(createdA.id))).toEqual(Buffer.from(wav));

    const updatedA = await controller.updateCustomVoice({
      id: createdA.id,
      name: "Voice A Updated",
    });
    expect(updatedA.name).toBe("Voice A Updated");
    expect(workerClient.listProvidersCalls).toBe(initialListCalls + 3);

    // Select Voice A on qwen3-tts-base; deleting Voice B keeps settings intact
    await controller.updateSettings({
      tts: {
        providerId: "qwen3-tts-base",
        modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
        voiceId: createdA.id,
      },
    });
    await expect(controller.deleteCustomVoice(createdB.id)).resolves.toBe(true);
    expect(controller.getSettings().tts.voiceId).toBe(createdA.id);
    expect(controller.getSettings().tts.providerId).toBe("qwen3-tts-base");

    // Deleting active Voice A under qwen3-tts-base falls back to Kokoro
    await expect(controller.deleteCustomVoice(createdA.id)).resolves.toBe(true);
    expect(controller.getSettings().tts).toMatchObject({
      providerId: "kokoro-tts",
      modelId: "mlx-community/Kokoro-82M-bf16",
      voiceId: "af_heart",
    });
    expect(workerClient.listProvidersCalls).toBe(initialListCalls + 5);

    // Deleting active Custom Voice under mock-tts falls back to mock-tts built-in voice (not kokoro)
    const createdC = await controller.createCustomVoice({
      name: "Voice C",
      language: "en",
      source: "cloned",
      wavBytes: wav,
    });
    await controller.updateSettings({
      tts: {
        providerId: "mock-tts",
        modelId: "mock-tts-qwen-warm",
        voiceId: createdC.id,
      },
    });
    await expect(controller.deleteCustomVoice(createdC.id)).resolves.toBe(true);
    expect(controller.getSettings().tts).toMatchObject({
      providerId: "mock-tts",
      modelId: "mock-tts-qwen-warm",
      voiceId: "alba-en",
    });

    // Stale listProviders response must not overwrite newer state.providers
    let resolveStale!: (value: Awaited<ReturnType<typeof workerClient.listProviders>>) => void;
    const stalePromise = new Promise<Awaited<ReturnType<typeof workerClient.listProviders>>>(
      (resolve) => {
        resolveStale = resolve;
      },
    );
    const origListProviders = workerClient.listProviders.bind(workerClient);
    let call = 0;
    workerClient.listProviders = () => {
      call += 1;
      if (call === 1) {
        return stalePromise;
      }
      return Promise.resolve({ stt: [], tts: [] });
    };
    const p1 = controller.listProviders();
    const p2 = controller.listProviders();
    await p2;
    resolveStale({
      stt: [],
      tts: [
        {
          id: "stale-engine",
          name: "Stale Engine",
          kind: "tts",
          installed: true,
          capabilities: {
            streaming_input: false,
            streaming_output: true,
            native_speed: true,
            native_pitch: false,
            expressiveness: false,
            voice_cloning: false,
            offline: true,
          },
          supported_languages: ["en"],
          voices: [],
          models: [],
        },
      ],
    });
    await p1;
    workerClient.listProviders = origListProviders;
    expect(controller.getState().providers.tts).toEqual([]);

    // Microphone permission request updates AppController state
    adapters.permissions.microphone = "prompt";
    adapters.permissions.nextRequestedMicrophone = "granted";
    const micStatus = await controller.requestMicrophonePermission();
    expect(micStatus).toBe("granted");
    expect(controller.getState().permissions.microphone).toBe("granted");

    await controller.dispose();
  });
});
