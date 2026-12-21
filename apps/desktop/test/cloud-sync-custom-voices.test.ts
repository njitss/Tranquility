import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VOICE_DESIGN_PROVENANCE } from "@tranquility/shared";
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

import { serializeSyncSnapshot } from "../src/main/core/sync-snapshot.js";
import {
  type CloudSyncHarness,
  type CloudSyncProviderKind,
  FIXED_NOW,
  REMOTE_DEVICE,
  createCloudSyncHarness,
} from "./helpers/cloud-sync-harness.js";
import { createTestVoiceWav } from "./helpers/custom-voice-fixtures.js";
import { FakeGoogleDriveClient } from "./helpers/fake-google-drive.js";

const PROVIDERS: readonly CloudSyncProviderKind[] = ["icloud-folder", "google-drive"];

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

async function untouchedInvokeLibrary(): Promise<unknown> {
  return undefined;
}

describe("Cloud Sync Custom Voices", () => {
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
      const root = mkdtempSync(join(tmpdir(), "tranquility-voice-sync-shared-"));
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
    it(`propagates created, updated, and tombstoned Custom Voices with audio through ${kind}`, async () => {
      const shared = sharedLocationFor(kind);
      const deviceA = await openHarness(kind, shared);
      const deviceB = await openHarness(kind, shared);
      const wavBytes = createTestVoiceWav({ durationSec: 4 });
      const audioSha = sha256(wavBytes);

      const created = deviceA.voiceStore.create(
        {
          name: "Traveling Voice",
          language: "en",
          source: "designed",
          description: "Warm studio voice",
          refText: "Good evening.",
          orbPalette: "sage",
          wavBytes,
        },
        { createdWith: VOICE_DESIGN_PROVENANCE },
      );
      expect(created.createdWith).toEqual(VOICE_DESIGN_PROVENANCE);
      expect(created.playbackEngine).toBe("qwen3-tts-base");

      await syncMutation(deviceA);

      const remoteSnapshot = deviceA.readOwnSnapshot();
      expect(remoteSnapshot.voices).toEqual([
        {
          id: created.id,
          name: "Traveling Voice",
          language: "en",
          source: "designed",
          description: "Warm studio voice",
          refText: "Good evening.",
          orbPalette: "sage",
          orbSeed: created.orbSeed,
          durationSec: 4,
          createdAt: created.createdAt,
          createdWith: VOICE_DESIGN_PROVENANCE,
          playbackEngine: "qwen3-tts-base",
          audioSha256: audioSha,
          updatedAt: created.updatedAt,
          deletedAt: null,
          deviceId: deviceA.repo.deviceId,
        },
      ]);
      expect(deviceA.remoteVoiceBytes(audioSha)).toEqual(new Uint8Array(wavBytes));

      const firstSync = await deviceB.engine.syncNow();
      expect(firstSync).toMatchObject({ phase: "synced", pendingCount: 0, errorReason: null });
      expect(deviceB.voiceStore.list()).toEqual([
        {
          id: created.id,
          name: "Traveling Voice",
          language: "en",
          source: "designed",
          description: "Warm studio voice",
          refText: "Good evening.",
          orbPalette: "sage",
          orbSeed: created.orbSeed,
          durationSec: 4,
          createdAt: created.createdAt,
          updatedAt: created.updatedAt,
          createdWith: VOICE_DESIGN_PROVENANCE,
          playbackEngine: "qwen3-tts-base",
        },
      ]);
      expect(deviceB.localVoiceBytes(audioSha)).toEqual(new Uint8Array(wavBytes));
      expect(
        JSON.parse(readFileSync(join(deviceB.voicesDir, created.id, "voice.json"), "utf-8")),
      ).toEqual(deviceB.voiceStore.list()[0]);
      expect(readFileSync(join(deviceB.voicesDir, created.id, "reference.wav"))).toEqual(
        Buffer.from(wavBytes),
      );

      const updated = deviceA.voiceStore.update({
        id: created.id,
        name: "Renamed Voice",
        language: "de",
        description: "Updated description",
        refText: "Guten Abend.",
        orbPalette: "plum",
        orbSeed: 8.5,
      });
      expect(updated.createdWith).toEqual(VOICE_DESIGN_PROVENANCE);
      expect(updated.playbackEngine).toBe("qwen3-tts-base");
      expect(updated.updatedAt > created.updatedAt).toBe(true);
      await syncMutation(deviceA);

      const afterUpdate = await deviceB.engine.syncNow();
      expect(afterUpdate).toMatchObject({ phase: "synced", pendingCount: 0 });
      expect(deviceB.voiceStore.list()).toEqual([
        {
          id: created.id,
          name: "Renamed Voice",
          language: "de",
          source: "designed",
          description: "Updated description",
          refText: "Guten Abend.",
          orbPalette: "plum",
          orbSeed: 8.5,
          durationSec: 4,
          createdAt: created.createdAt,
          updatedAt: updated.updatedAt,
          createdWith: VOICE_DESIGN_PROVENANCE,
          playbackEngine: "qwen3-tts-base",
        },
      ]);
      expect(
        JSON.parse(readFileSync(join(deviceB.voicesDir, created.id, "voice.json"), "utf-8")),
      ).toEqual(deviceB.voiceStore.list()[0]);
      expect(deviceB.localVoiceBytes(audioSha)).toEqual(new Uint8Array(wavBytes));

      expect(deviceA.voiceStore.delete(created.id)).toBe(true);
      await syncMutation(deviceA);
      const deletedRecord = deviceA
        .readOwnSnapshot()
        .voices.find((voice) => voice.id === created.id);
      expect(deletedRecord).toMatchObject({
        id: created.id,
        name: "Renamed Voice",
        createdWith: VOICE_DESIGN_PROVENANCE,
        playbackEngine: "qwen3-tts-base",
        audioSha256: audioSha,
        deletedAt: expect.any(String),
      });

      const afterDelete = await deviceB.engine.syncNow();
      expect(afterDelete).toMatchObject({ phase: "synced", pendingCount: 0 });
      expect(deviceB.voiceStore.list()).toEqual([]);
      expect(
        deviceB.repo.exportSyncRecords().voices.find((voice) => voice.id === created.id),
      ).toMatchObject({
        id: created.id,
        name: "Renamed Voice",
        createdWith: VOICE_DESIGN_PROVENANCE,
        playbackEngine: "qwen3-tts-base",
        audioSha256: audioSha,
        deletedAt: deletedRecord?.deletedAt,
        deviceId: deviceA.repo.deviceId,
      });
      expect(deviceB.remoteVoiceBytes(audioSha)).toEqual(new Uint8Array(wavBytes));
    });

    it(`keeps metadata-only Custom Voices pending and retries audio download independently through ${kind}`, async () => {
      const source = await createCloudSyncHarness({
        kind,
        invokeLibrary: untouchedInvokeLibrary,
      });
      harnesses.push(source);
      const shared = sharedLocationFor(kind);
      const deviceB = await openHarness(kind, shared);
      const firstWav = createTestVoiceWav({ durationSec: 3.5 });
      const secondWav = createTestVoiceWav({ durationSec: 5 });
      const firstSha = sha256(firstWav);
      const secondSha = sha256(secondWav);
      const firstVoice = source.voiceStore.create({
        name: "First Remote Voice",
        language: "en",
        source: "cloned",
        wavBytes: firstWav,
      });
      const secondVoice = source.voiceStore.create(
        {
          name: "Second Remote Voice",
          language: "en",
          source: "designed",
          wavBytes: secondWav,
        },
        { createdWith: VOICE_DESIGN_PROVENANCE },
      );
      const sourceRecords = source.repo.exportSyncRecords();
      const remoteRecords = {
        books: [],
        collections: [],
        bookCollections: [],
        highlights: [],
        notes: [],
        bookmarks: [],
        highlightPalette: [],
        pronunciationEntries: [],
        narrationSettings: [],
        spokenPlaces: [],
        voices: sourceRecords.voices.map((voice) => ({ ...voice, deviceId: REMOTE_DEVICE })),
      };
      deviceB.writeRemoteSnapshot(
        REMOTE_DEVICE,
        serializeSyncSnapshot({
          writerDeviceId: REMOTE_DEVICE,
          appVersion: "0.1.0",
          exportedAt: FIXED_NOW,
          records: remoteRecords,
        }),
      );
      deviceB.writeRemoteVoice(firstSha, firstWav);

      const firstSync = await deviceB.engine.syncNow();
      expect(firstSync).toMatchObject({ phase: "synced", pendingCount: 1, errorReason: null });
      expect(deviceB.voiceStore.list().map((voice) => voice.name)).toEqual([
        "First Remote Voice",
        "Second Remote Voice",
      ]);
      expect(deviceB.localVoiceBytes(firstSha)).toEqual(new Uint8Array(firstWav));
      expect(deviceB.localVoiceBytes(secondSha)).toBeNull();
      expect(existsSync(join(deviceB.voicesDir, firstVoice.id, "voice.json"))).toBe(true);
      expect(existsSync(join(deviceB.voicesDir, secondVoice.id))).toBe(false);

      deviceB.writeRemoteVoice(secondSha, secondWav);
      const retrySync = await deviceB.engine.syncNow();
      expect(retrySync).toMatchObject({ phase: "synced", pendingCount: 0, errorReason: null });
      expect(deviceB.localVoiceBytes(secondSha)).toEqual(new Uint8Array(secondWav));
      expect(readFileSync(join(deviceB.voicesDir, secondVoice.id, "reference.wav"))).toEqual(
        Buffer.from(secondWav),
      );
      expect(
        JSON.parse(readFileSync(join(deviceB.voicesDir, secondVoice.id, "voice.json"), "utf-8")),
      ).toEqual(deviceB.voiceStore.list().find((voice) => voice.id === secondVoice.id));
    });
  }
});
