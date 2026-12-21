import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VOICE_DESIGN_PROVENANCE, resolveEffectiveNarrationSettings } from "@tranquility/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electronMocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      electronMocks.handlers.set(channel, handler);
    },
    removeHandler: (channel: string) => {
      electronMocks.handlers.delete(channel);
    },
  },
  BrowserWindow: {
    getAllWindows: () => [],
  },
}));

import {
  type CloudSyncHarness,
  type CloudSyncProviderKind,
  DEFAULT_BOOK_ID,
  createCloudSyncHarness,
} from "./helpers/cloud-sync-harness.js";
import { createTestVoiceWav } from "./helpers/custom-voice-fixtures.js";
import { FakeGoogleDriveClient } from "./helpers/fake-google-drive.js";
import { createTestProviders } from "./helpers/provider-fixtures.js";
import { createTestWorkerHealth } from "./helpers/voice-design-fixtures.js";

const PROVIDERS: readonly CloudSyncProviderKind[] = ["icloud-folder", "google-drive"];

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

async function untouchedInvokeLibrary(): Promise<unknown> {
  return undefined;
}

describe("Cloud Sync Custom Voice deletions", () => {
  const harnesses: CloudSyncHarness[] = [];
  const tempDirs: string[] = [];

  beforeEach(() => {
    electronMocks.handlers.clear();
  });

  afterEach(async () => {
    for (const harness of harnesses.splice(0)) {
      await harness.dispose();
      rmSync(harness.rootDir, { recursive: true, force: true });
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const openHarness = async (
    kind: CloudSyncProviderKind,
    shared?: { folderPath?: string; driveClient?: FakeGoogleDriveClient },
  ): Promise<CloudSyncHarness> => {
    const harness = await createCloudSyncHarness({
      kind,
      invokeLibrary: untouchedInvokeLibrary,
      ...(shared?.folderPath ? { sharedFolderPath: shared.folderPath } : {}),
      ...(shared?.driveClient ? { sharedDriveClient: shared.driveClient } : {}),
    });
    harnesses.push(harness);
    await harness.connect();
    return harness;
  };

  const sharedLocationFor = (kind: CloudSyncProviderKind) => {
    if (kind === "icloud-folder") {
      const root = mkdtempSync(join(tmpdir(), "tranquility-voice-deletion-sync-shared-"));
      tempDirs.push(root);
      return { folderPath: join(root, "SharedDrive") };
    }
    return { driveClient: new FakeGoogleDriveClient() };
  };

  const syncMutation = async (harness: CloudSyncHarness): Promise<void> => {
    harness.engine.notifyLibraryChanged();
    expect(harness.timers.scheduled.size).toBe(1);
    await harness.fireDebouncedSync();
  };

  for (const kind of PROVIDERS) {
    it(`removes the worker projection and unreferenced local audio when a tombstone arrives through ${kind}`, async () => {
      const shared = sharedLocationFor(kind);
      const deviceA = await openHarness(kind, shared);
      const deviceB = await openHarness(kind, shared);
      const wavBytes = createTestVoiceWav({ durationSec: 4 });
      const audioSha = sha256(wavBytes);
      const unreferencedWav = createTestVoiceWav({ durationSec: 5 });
      const unreferencedSha = sha256(unreferencedWav);

      const created = deviceA.voiceStore.create(
        {
          name: "Doomed Voice",
          language: "en",
          source: "designed",
          description: "Warm studio voice",
          refText: "Good evening.",
          orbPalette: "sage",
          wavBytes,
        },
        { createdWith: VOICE_DESIGN_PROVENANCE },
      );
      await syncMutation(deviceA);
      const firstSync = await deviceB.engine.syncNow();
      expect(firstSync).toMatchObject({ phase: "synced", pendingCount: 0, errorReason: null });
      expect(existsSync(join(deviceB.voicesDir, created.id, "voice.json"))).toBe(true);
      expect(deviceB.localVoiceBytes(audioSha)).toEqual(new Uint8Array(wavBytes));

      deviceB.writeRemoteVoice(unreferencedSha, unreferencedWav);
      deviceB.workerRefreshes.mockClear();
      deviceA.voiceStore.delete(created.id);
      await syncMutation(deviceA);

      const afterDelete = await deviceB.engine.syncNow();
      expect(afterDelete).toMatchObject({ phase: "synced", pendingCount: 0, errorReason: null });
      expect(deviceB.workerRefreshes).toHaveBeenCalled();
      expect(deviceB.voiceStore.list()).toEqual([]);
      expect(existsSync(join(deviceB.voicesDir, created.id))).toBe(false);
      expect(deviceB.localVoiceBytes(audioSha)).toBeNull();
      expect(deviceB.remoteVoiceBytes(audioSha)).toEqual(new Uint8Array(wavBytes));
      expect(deviceB.remoteVoiceBytes(unreferencedSha)).toEqual(new Uint8Array(unreferencedWav));
    });

    it(`retains shared local audio until the last active Custom Voice referencing it is tombstoned through ${kind}`, async () => {
      const shared = sharedLocationFor(kind);
      const deviceA = await openHarness(kind, shared);
      const deviceB = await openHarness(kind, shared);
      const wavBytes = createTestVoiceWav({ durationSec: 4 });
      const audioSha = sha256(wavBytes);

      const first = deviceA.voiceStore.create(
        {
          name: "Shared Audio One",
          language: "en",
          source: "designed",
          wavBytes,
        },
        { createdWith: VOICE_DESIGN_PROVENANCE },
      );
      const second = deviceA.voiceStore.create(
        {
          name: "Shared Audio Two",
          language: "en",
          source: "cloned",
          wavBytes,
        },
        { createdWith: null },
      );
      await syncMutation(deviceA);
      const firstSync = await deviceB.engine.syncNow();
      expect(firstSync).toMatchObject({ phase: "synced", pendingCount: 0, errorReason: null });
      expect(deviceB.voiceStore.list().map((voice) => voice.id)).toEqual([first.id, second.id]);
      expect(deviceB.localVoiceBytes(audioSha)).toEqual(new Uint8Array(wavBytes));

      deviceA.voiceStore.delete(first.id);
      await syncMutation(deviceA);
      const afterFirstDelete = await deviceB.engine.syncNow();
      expect(afterFirstDelete).toMatchObject({ phase: "synced", pendingCount: 0 });
      expect(deviceB.voiceStore.list().map((voice) => voice.id)).toEqual([second.id]);
      expect(existsSync(join(deviceB.voicesDir, first.id))).toBe(false);
      expect(existsSync(join(deviceB.voicesDir, second.id, "voice.json"))).toBe(true);
      expect(deviceB.localVoiceBytes(audioSha)).toEqual(new Uint8Array(wavBytes));
      expect(deviceB.remoteVoiceBytes(audioSha)).toEqual(new Uint8Array(wavBytes));

      deviceA.voiceStore.delete(second.id);
      await syncMutation(deviceA);
      const afterSecondDelete = await deviceB.engine.syncNow();
      expect(afterSecondDelete).toMatchObject({ phase: "synced", pendingCount: 0 });
      expect(deviceB.voiceStore.list()).toEqual([]);
      expect(existsSync(join(deviceB.voicesDir, second.id))).toBe(false);
      expect(deviceB.localVoiceBytes(audioSha)).toBeNull();
      expect(deviceB.remoteVoiceBytes(audioSha)).toEqual(new Uint8Array(wavBytes));
    });

    it(`applies the active Read-Aloud fallback and leaves Narration Settings stored untouched through ${kind}`, async () => {
      const shared = sharedLocationFor(kind);
      const deviceA = await openHarness(kind, shared);
      const deviceB = await openHarness(kind, shared);
      const wavBytes = createTestVoiceWav({ durationSec: 4 });
      const audioSha = sha256(wavBytes);

      const created = deviceA.voiceStore.create(
        {
          name: "Active Voice",
          language: "en",
          source: "designed",
          description: "Warm studio voice",
          refText: "Good evening.",
          orbPalette: "sage",
          wavBytes,
        },
        { createdWith: VOICE_DESIGN_PROVENANCE },
      );
      await syncMutation(deviceA);
      await deviceB.engine.syncNow();

      deviceB.settings.store.update({
        tts: {
          providerId: "qwen3-tts-base",
          modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
          voiceId: created.id,
        },
      });
      await deviceB.repo.updateNarrationSettings(DEFAULT_BOOK_ID, {
        providerId: "mock-tts",
        modelId: "mock-tts-qwen-warm",
        voiceId: created.id,
        speed: 1.25,
      });
      const narrationBefore = await deviceB.repo.getNarrationSettings(DEFAULT_BOOK_ID);
      if (!narrationBefore) {
        throw new Error("Expected Narration Settings to be stored.");
      }
      deviceB.libraryChanged.mockClear();
      deviceB.workerRefreshes.mockClear();

      deviceA.voiceStore.delete(created.id);
      await syncMutation(deviceA);

      const afterDelete = await deviceB.engine.syncNow();
      expect(afterDelete).toMatchObject({ phase: "synced", pendingCount: 0, errorReason: null });
      expect(deviceB.workerRefreshes).toHaveBeenCalled();
      expect(deviceB.settings.get().tts).toMatchObject({
        providerId: "kokoro-tts",
        modelId: "mlx-community/Kokoro-82M-bf16",
        voiceId: "af_heart",
      });
      expect(deviceB.libraryChanged).toHaveBeenCalled();

      const narrationAfter = await deviceB.repo.getNarrationSettings(DEFAULT_BOOK_ID);
      expect(narrationAfter).toEqual(narrationBefore);
      const resolved = resolveEffectiveNarrationSettings({
        override: narrationAfter,
        global: deviceB.settings.get().tts,
        providers: createTestProviders().tts,
      });
      expect(resolved).toMatchObject({
        providerId: "mock-tts",
        modelId: "mock-tts-qwen-warm",
        voiceId: "alba-en",
        speed: 1.25,
        fallback: {
          kind: "voice",
          requested: created.id,
          resolved: "alba-en",
          resolvedLabel: "Alba (English)",
        },
      });

      const storedTombstone = deviceB.repo.getStoredCustomVoice(created.id);
      if (!storedTombstone) {
        throw new Error("Expected the synced tombstone to be stored.");
      }
      const settingsSnapshot = deviceB.settings.get();
      const ttsUpdatesBeforeRepeat = deviceB.settings.updates.filter(
        (update) => update.tts !== undefined,
      ).length;
      deviceB.libraryChanged.mockClear();
      deviceB.workerRefreshes.mockClear();

      const repeatSync = await deviceB.engine.syncNow();
      expect(repeatSync).toMatchObject({ phase: "synced", pendingCount: 0, errorReason: null });
      expect(deviceB.repo.getStoredCustomVoice(created.id)).toEqual(storedTombstone);
      expect(deviceB.settings.get()).toEqual(settingsSnapshot);
      expect(deviceB.settings.updates.filter((update) => update.tts !== undefined)).toHaveLength(
        ttsUpdatesBeforeRepeat,
      );
      expect(deviceB.libraryChanged).not.toHaveBeenCalled();
      expect(deviceB.workerRefreshes).not.toHaveBeenCalled();
      expect(existsSync(join(deviceB.voicesDir, created.id))).toBe(false);
      expect(deviceB.localVoiceBytes(audioSha)).toBeNull();
      expect(deviceB.remoteVoiceBytes(audioSha)).toEqual(new Uint8Array(wavBytes));
    });

    it(`applies the mock-mode active Read-Aloud fallback through ${kind}`, async () => {
      const shared = sharedLocationFor(kind);
      const deviceA = await openHarness(kind, shared);
      const deviceB = await openHarness(kind, shared);
      const wavBytes = createTestVoiceWav({ durationSec: 4 });

      const created = deviceA.voiceStore.create(
        {
          name: "Mock Active Voice",
          language: "en",
          source: "designed",
          wavBytes,
        },
        { createdWith: VOICE_DESIGN_PROVENANCE },
      );
      await syncMutation(deviceA);
      await deviceB.engine.syncNow();

      deviceB.fallbackRuntimeState = {
        workerHealth: createTestWorkerHealth({ mock_mode: true }),
        providers: createTestProviders(),
      };
      deviceB.settings.store.update({
        tts: {
          providerId: "qwen3-tts-base",
          modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
          voiceId: created.id,
        },
      });

      deviceA.voiceStore.delete(created.id);
      await syncMutation(deviceA);

      const afterDelete = await deviceB.engine.syncNow();
      expect(afterDelete).toMatchObject({ phase: "synced", pendingCount: 0, errorReason: null });
      expect(deviceB.settings.get().tts).toMatchObject({
        providerId: "mock-tts",
        modelId: "mock-tts-qwen-warm",
        voiceId: "alba-en",
      });
    });
  }
});
