import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SyncCustomVoiceRecord, SyncRecords } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { createBookBlobPass } from "../src/main/core/book-blob-sync.js";
import type {
  BlobKind,
  BlobReadResult,
  BlobScanResult,
  BlobWriteResult,
  ConnectedFolderValidationResult,
  PutBlobRequest,
  ReadBlobRequest,
  RemoteBlobFile,
  SnapshotScanResult,
  SnapshotWriteResult,
  TransportOperationFailure,
} from "../src/main/core/connected-folder-transport.js";
import type { SyncBlobPassContext, SyncTransport } from "../src/main/core/sync-engine.js";
import type { SyncStoragePort } from "../src/main/core/sync-storage-port.js";
import { createTestVoiceWav } from "./helpers/custom-voice-fixtures.js";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const makeVoice = (
  id: string,
  audioSha256: string,
  overrides: Partial<SyncCustomVoiceRecord> = {},
): SyncCustomVoiceRecord => ({
  id,
  name: `Voice ${id}`,
  language: "en",
  source: "designed",
  description: "Warm voice",
  refText: "Good evening.",
  orbPalette: "sage",
  orbSeed: 4.2,
  durationSec: 4,
  createdAt: "2026-12-17T10:00:00.000Z",
  createdWith: {
    providerId: "qwen3-tts-voice-design",
    modelId: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
  },
  playbackEngine: "qwen3-tts-base",
  audioSha256,
  updatedAt: "2026-12-17T10:00:00.000Z",
  deletedAt: null,
  deviceId: "device-local",
  ...overrides,
});

const emptyRecords = (): SyncRecords => ({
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
  voices: [],
});

function createFakeStorage(voices: SyncCustomVoiceRecord[]): SyncStoragePort {
  const records: SyncRecords = { ...emptyRecords(), voices };
  return {
    deviceId: "device-local",
    exportSyncRecords: () => structuredClone(records),
    writeSyncMerge: () => {
      throw new Error("Voice blob propagation must not write sync records.");
    },
  };
}

class FakeVoiceBlobTransport implements SyncTransport {
  readonly remoteVoices = new Map<string, Uint8Array>();
  readonly scanCalls: BlobKind[] = [];
  readonly putCalls: PutBlobRequest[] = [];
  readonly readCalls: ReadBlobRequest[] = [];
  readonly putFailures = new Map<string, TransportOperationFailure>();
  readOverride: ((request: ReadBlobRequest) => BlobReadResult) | null = null;
  putOverride: ((request: PutBlobRequest) => BlobWriteResult) | null = null;
  onPut: ((request: PutBlobRequest) => void) | null = null;
  scanFailure: TransportOperationFailure | null = null;

  async validateFolder(): Promise<ConnectedFolderValidationResult> {
    throw new Error("Not used by blob propagation.");
  }

  async scanSnapshots(): Promise<SnapshotScanResult> {
    throw new Error("Not used by blob propagation.");
  }

  async readSnapshot(): Promise<never> {
    throw new Error("Not used by blob propagation.");
  }

  async writeSnapshot(): Promise<SnapshotWriteResult> {
    throw new Error("Not used by blob propagation.");
  }

  async scanBlobs(kind: BlobKind): Promise<BlobScanResult> {
    this.scanCalls.push(kind);
    if (this.scanFailure) {
      return this.scanFailure;
    }
    if (kind !== "voice") {
      return { ok: true, kind, blobs: [], ignored: [] };
    }
    const blobs: RemoteBlobFile[] = [...this.remoteVoices.keys()].sort().map((sha) => ({
      kind,
      sha256: sha,
      ext: "wav",
      filename: `${sha}.wav`,
      path: `/sync/Tranquility/blobs/voices/${sha}.wav`,
    }));
    return { ok: true, kind, blobs, ignored: [] };
  }

  async putBlob(request: PutBlobRequest): Promise<BlobWriteResult> {
    this.putCalls.push(request);
    this.onPut?.(request);
    if (request.kind !== "voice") {
      throw new Error(`Unexpected blob kind ${request.kind}`);
    }
    const failure = this.putFailures.get(request.sha256);
    if (failure) {
      return failure;
    }
    if (this.putOverride) {
      return this.putOverride(request);
    }
    const actualHash = sha256(request.bytes);
    if (actualHash !== request.sha256) {
      return { ok: false, error: { kind: "corrupt", code: "EHASHMISMATCH" } };
    }
    const filename = `${request.sha256}.wav`;
    const path = `/sync/Tranquility/blobs/voices/${filename}`;
    if (this.remoteVoices.has(request.sha256)) {
      return {
        ok: true,
        status: "skipped",
        reason: "already-exists",
        durableLocally: true,
        cloudUploadConfirmed: false,
        kind: "voice",
        sha256: request.sha256,
        ext: "wav",
        filename,
        path,
      };
    }
    this.remoteVoices.set(request.sha256, new Uint8Array(request.bytes));
    return {
      ok: true,
      status: "written",
      durableLocally: true,
      cloudUploadConfirmed: false,
      kind: "voice",
      sha256: request.sha256,
      ext: "wav",
      filename,
      path,
    };
  }

  async readBlob(request: ReadBlobRequest): Promise<BlobReadResult> {
    this.readCalls.push(request);
    if (request.kind !== "voice") {
      throw new Error(`Unexpected blob kind ${request.kind}`);
    }
    if (this.readOverride) {
      return this.readOverride(request);
    }
    const bytes = this.remoteVoices.get(request.sha256);
    if (!bytes) {
      return { ok: false, error: { kind: "pending", code: "ENOENT" } };
    }
    const filename = `${request.sha256}.wav`;
    if (sha256(bytes) !== request.sha256) {
      return { ok: false, error: { kind: "corrupt", code: "EHASHMISMATCH" } };
    }
    return {
      ok: true,
      kind: "voice",
      sha256: request.sha256,
      ext: "wav",
      filename,
      path: `/sync/Tranquility/blobs/voices/${filename}`,
      bytes: new Uint8Array(bytes),
    };
  }
}

describe("Custom Voice audio blob propagation", () => {
  const tempDirs: string[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-voice-blob-sync-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const createPassContext = (
    blobStore: BookBlobStore,
    storage: SyncStoragePort,
    transport: FakeVoiceBlobTransport,
  ) => {
    const onLibraryChanged = vi.fn();
    const context: SyncBlobPassContext = {
      transport,
      storage,
      folderPath: "/sync",
      signal: new AbortController().signal,
      onLibraryChanged,
    };
    return { context, onLibraryChanged };
  };

  it("uploads active voice audio to the content-addressed voice namespace and ignores tombstones", async () => {
    const blobStore = new BookBlobStore(createTempDir());
    const wavBytes = createTestVoiceWav({ durationSec: 4 });
    const stored = blobStore.putVoiceBytes(wavBytes);
    const active = makeVoice("voice-active", stored.sha256);
    const tombstone = makeVoice("voice-tombstone", "d".repeat(64), {
      updatedAt: "2026-12-18T10:00:00.000Z",
      deletedAt: "2026-12-18T10:00:00.000Z",
    });
    const transport = new FakeVoiceBlobTransport();
    const { context, onLibraryChanged } = createPassContext(
      blobStore,
      createFakeStorage([active, tombstone]),
      transport,
    );

    await expect(createBookBlobPass(blobStore)(context)).resolves.toEqual({ pendingCount: 0 });
    expect(transport.scanCalls).toEqual(["voice"]);
    expect(transport.putCalls.map((request) => request.kind)).toEqual(["voice"]);
    expect(transport.remoteVoices.get(stored.sha256)).toEqual(new Uint8Array(wavBytes));
    expect(transport.remoteVoices.has("d".repeat(64))).toBe(false);
    expect(onLibraryChanged).not.toHaveBeenCalled();
  });

  it("keeps metadata-only voices pending, downloads audio into the local blob store, and retries later", async () => {
    const blobStore = new BookBlobStore(createTempDir());
    const wavBytes = createTestVoiceWav({ durationSec: 4.5 });
    const audioSha = sha256(wavBytes);
    const transport = new FakeVoiceBlobTransport();
    const { context, onLibraryChanged } = createPassContext(
      blobStore,
      createFakeStorage([makeVoice("voice-remote", audioSha)]),
      transport,
    );

    await expect(createBookBlobPass(blobStore)(context)).resolves.toEqual({ pendingCount: 1 });
    expect(blobStore.hasVoice(audioSha)).toBe(false);
    expect(onLibraryChanged).not.toHaveBeenCalled();

    transport.remoteVoices.set(audioSha, new Uint8Array(wavBytes));
    await expect(createBookBlobPass(blobStore)(context)).resolves.toEqual({ pendingCount: 0 });
    expect(readFileSync(blobStore.getVoicePath(audioSha))).toEqual(Buffer.from(wavBytes));
    expect(onLibraryChanged).toHaveBeenCalledTimes(1);

    onLibraryChanged.mockClear();
    transport.readCalls.length = 0;
    await expect(createBookBlobPass(blobStore)(context)).resolves.toEqual({ pendingCount: 0 });
    expect(transport.readCalls).toEqual([]);
    expect(onLibraryChanged).not.toHaveBeenCalled();
  });

  it("isolates per-voice upload and download failures while other voices continue and retries", async () => {
    const blobStore = new BookBlobStore(createTempDir());
    const localWav = createTestVoiceWav({ durationSec: 3.5 });
    const localStored = blobStore.putVoiceBytes(localWav);
    const remoteWav = createTestVoiceWav({ durationSec: 5 });
    const remoteSha = sha256(remoteWav);
    const transport = new FakeVoiceBlobTransport();
    transport.putFailures.set(localStored.sha256, {
      ok: false,
      error: { kind: "timeout", code: "ETIMEDOUT" },
    });
    transport.remoteVoices.set(remoteSha, new Uint8Array(remoteWav));
    const { context, onLibraryChanged } = createPassContext(
      blobStore,
      createFakeStorage([
        makeVoice("voice-local-failing", localStored.sha256),
        makeVoice("voice-remote-ok", remoteSha),
      ]),
      transport,
    );

    await expect(createBookBlobPass(blobStore)(context)).resolves.toEqual({ pendingCount: 1 });
    expect(transport.remoteVoices.has(localStored.sha256)).toBe(false);
    expect(readFileSync(blobStore.getVoicePath(remoteSha))).toEqual(Buffer.from(remoteWav));
    expect(onLibraryChanged).toHaveBeenCalledTimes(1);

    transport.putFailures.delete(localStored.sha256);
    await expect(createBookBlobPass(blobStore)(context)).resolves.toEqual({ pendingCount: 0 });
    expect(transport.remoteVoices.get(localStored.sha256)).toEqual(new Uint8Array(localWav));
  });

  it("rejects corrupt or path-mismatched remote voice blobs without poisoning other voices", async () => {
    const blobStore = new BookBlobStore(createTempDir());
    const goodWav = createTestVoiceWav({ durationSec: 4 });
    const goodSha = sha256(goodWav);
    const badWav = createTestVoiceWav({ durationSec: 4.5 });
    const badSha = sha256(badWav);
    const transport = new FakeVoiceBlobTransport();
    transport.remoteVoices.set(goodSha, new Uint8Array(goodWav));
    transport.remoteVoices.set(badSha, new Uint8Array(badWav));
    transport.readOverride = (request) => {
      if (request.sha256 === goodSha) {
        return {
          ok: true,
          kind: "voice",
          sha256: goodSha,
          ext: "wav",
          filename: `${goodSha}.wav`,
          path: `/sync/Tranquility/blobs/voices/${goodSha}.wav`,
          bytes: new Uint8Array(goodWav),
        };
      }
      return {
        ok: true,
        kind: "voice",
        sha256: badSha,
        ext: "wav",
        filename: `${badSha}.wav`,
        path: `/sync/evil/${badSha}.wav`,
        bytes: new Uint8Array(badWav),
      };
    };
    const { context, onLibraryChanged } = createPassContext(
      blobStore,
      createFakeStorage([makeVoice("voice-good", goodSha), makeVoice("voice-bad", badSha)]),
      transport,
    );

    await expect(createBookBlobPass(blobStore)(context)).resolves.toEqual({ pendingCount: 1 });
    expect(blobStore.hasVoice(goodSha)).toBe(true);
    expect(blobStore.hasVoice(badSha)).toBe(false);
    expect(onLibraryChanged).toHaveBeenCalledTimes(1);

    transport.readOverride = null;
    await expect(createBookBlobPass(blobStore)(context)).resolves.toEqual({ pendingCount: 0 });
    expect(blobStore.hasVoice(badSha)).toBe(true);
  });

  it("short-circuits when the transport has no blob methods and counts missing audio pending", async () => {
    const blobStore = new BookBlobStore(createTempDir());
    const wavBytes = createTestVoiceWav({ durationSec: 4 });
    const stored = blobStore.putVoiceBytes(wavBytes);
    const transport = new FakeVoiceBlobTransport();
    const incomplete = {
      ...transport,
      scanBlobs: undefined,
    } as unknown as FakeVoiceBlobTransport;
    const missing = createPassContext(
      blobStore,
      createFakeStorage([makeVoice("voice-pending", "e".repeat(64))]),
      incomplete,
    );
    await expect(createBookBlobPass(blobStore)(missing.context)).resolves.toEqual({
      pendingCount: 1,
    });
    const localOnly = createPassContext(
      blobStore,
      createFakeStorage([makeVoice("voice-local", stored.sha256)]),
      incomplete,
    );
    await expect(createBookBlobPass(blobStore)(localOnly.context)).resolves.toEqual({
      pendingCount: 0,
    });
    const throwingStore = {
      hasVoice: () => {
        throw new Error("voice probe failed");
      },
    } as unknown as BookBlobStore;
    await expect(
      createBookBlobPass(throwingStore)(
        createPassContext(blobStore, missing.context.storage, incomplete).context,
      ),
    ).resolves.toEqual({ pendingCount: 1 });
  });

  it("throws for voice scan failures, isolates thrown upload faults, and stops on abort", async () => {
    const blobStore = new BookBlobStore(createTempDir());
    const scanWav = createTestVoiceWav({ durationSec: 3.5 });
    const scanStored = blobStore.putVoiceBytes(scanWav);
    const failingTransport = new FakeVoiceBlobTransport();
    failingTransport.scanFailure = { ok: false, error: { kind: "permission", code: "EACCES" } };
    const failing = createPassContext(
      blobStore,
      createFakeStorage([makeVoice("voice-scan", scanStored.sha256)]),
      failingTransport,
    );
    await expect(createBookBlobPass(blobStore)(failing.context)).rejects.toMatchObject({
      name: "ProviderFsError",
      code: "EACCES",
    });

    const throwWav = createTestVoiceWav({ durationSec: 4.5 });
    const throwStored = blobStore.putVoiceBytes(throwWav);
    const throwingTransport = new FakeVoiceBlobTransport();
    throwingTransport.putOverride = () => {
      throw new Error("transport exploded");
    };
    const thrown = createPassContext(
      blobStore,
      createFakeStorage([makeVoice("voice-throw", throwStored.sha256)]),
      throwingTransport,
    );
    await expect(createBookBlobPass(blobStore)(thrown.context)).resolves.toEqual({
      pendingCount: 1,
    });

    const firstWav = createTestVoiceWav({ durationSec: 3.75 });
    const secondWav = createTestVoiceWav({ durationSec: 4.25 });
    const firstStored = blobStore.putVoiceBytes(firstWav);
    const secondStored = blobStore.putVoiceBytes(secondWav);
    const controller = new AbortController();
    const abortingTransport = new FakeVoiceBlobTransport();
    abortingTransport.onPut = () => {
      controller.abort();
    };
    const aborting = createPassContext(
      blobStore,
      createFakeStorage([
        makeVoice("voice-first", firstStored.sha256),
        makeVoice("voice-second", secondStored.sha256),
      ]),
      abortingTransport,
    );
    const result = await createBookBlobPass(blobStore)({
      ...aborting.context,
      signal: controller.signal,
    });
    expect(result).toEqual({ pendingCount: 0 });
    expect(abortingTransport.putCalls).toHaveLength(1);
  });

  it("rejects voice read results with mismatched metadata without poisoning valid voices", async () => {
    const blobStore = new BookBlobStore(createTempDir());
    const goodWav = createTestVoiceWav({ durationSec: 4 });
    const wrongFilenameWav = createTestVoiceWav({ durationSec: 4.25 });
    const wrongExtWav = createTestVoiceWav({ durationSec: 4.5 });
    const goodSha = sha256(goodWav);
    const wrongFilenameSha = sha256(wrongFilenameWav);
    const wrongExtSha = sha256(wrongExtWav);
    const transport = new FakeVoiceBlobTransport();
    transport.remoteVoices.set(goodSha, new Uint8Array(goodWav));
    transport.remoteVoices.set(wrongFilenameSha, new Uint8Array(wrongFilenameWav));
    transport.remoteVoices.set(wrongExtSha, new Uint8Array(wrongExtWav));
    transport.readOverride = (request) => {
      if (request.sha256 === goodSha) {
        return {
          ok: true,
          kind: "voice",
          sha256: goodSha,
          ext: "wav",
          filename: `${goodSha}.wav`,
          path: `/sync/Tranquility/blobs/voices/${goodSha}.wav`,
          bytes: new Uint8Array(goodWav),
        };
      }
      if (request.sha256 === wrongFilenameSha) {
        return {
          ok: true,
          kind: "voice",
          sha256: wrongFilenameSha,
          ext: "wav",
          filename: "other.wav",
          path: `/sync/Tranquility/blobs/voices/${wrongFilenameSha}.wav`,
          bytes: new Uint8Array(wrongFilenameWav),
        };
      }
      return {
        ok: true,
        kind: "voice",
        sha256: wrongExtSha,
        ext: "mp3",
        filename: `${wrongExtSha}.wav`,
        path: `/sync/Tranquility/blobs/voices/${wrongExtSha}.wav`,
        bytes: new Uint8Array(wrongExtWav),
      };
    };
    const { context } = createPassContext(
      blobStore,
      createFakeStorage([
        makeVoice("voice-good", goodSha),
        makeVoice("voice-wrong-filename", wrongFilenameSha),
        makeVoice("voice-wrong-ext", wrongExtSha),
      ]),
      transport,
    );

    await expect(createBookBlobPass(blobStore)(context)).resolves.toEqual({ pendingCount: 2 });
    expect(blobStore.hasVoice(goodSha)).toBe(true);
    expect(blobStore.hasVoice(wrongFilenameSha)).toBe(false);
    expect(blobStore.hasVoice(wrongExtSha)).toBe(false);
  });
});
