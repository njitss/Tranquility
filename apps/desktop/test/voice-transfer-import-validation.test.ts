import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CustomVoiceStore } from "../src/main/core/custom-voice-store.js";
import {
  MAX_CUSTOM_VOICE_ARCHIVE_BYTES,
  importCustomVoiceArchivePaths,
  importCustomVoiceArchives,
  writeCustomVoiceArchive,
} from "../src/main/core/voice-transfer.js";
import { createTestVoiceWav } from "./helpers/custom-voice-fixtures.js";
import { createSqliteRepositoryHarness } from "./helpers/sqlite-library-repository-fixtures.js";
import { createTestCustomVoice } from "./helpers/voice-design-fixtures.js";
import { type RawZipEntry, buildRawZip } from "./helpers/zip-test-helper.js";

const validMetadata = (overrides: Record<string, unknown> = {}) => ({
  formatVersion: 1,
  ...createTestCustomVoice({
    id: "valid-voice",
    name: "Valid Voice",
  }),
  ...overrides,
});

const voiceEntries = (
  metadata: unknown,
  wavBytes: Uint8Array = createTestVoiceWav({ durationSec: 4 }),
): [RawZipEntry, RawZipEntry] => [
  {
    name: "voice.json",
    data: Buffer.from(typeof metadata === "string" ? metadata : JSON.stringify(metadata), "utf8"),
  },
  { name: "reference.wav", data: Buffer.from(wavBytes) },
];

describe("Custom Voice archive import validation", () => {
  const tempDirs: string[] = [];
  const { openRepository, cleanup } = createSqliteRepositoryHarness("tranquility-voice-import-");

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-21T12:00:00.000Z"));
  });

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-voice-import-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const openStore = async () => {
    const opened = await openRepository();
    const voicesDir = join(opened.userDataDir, "voices");
    const store = new CustomVoiceStore({ voicesDir, repository: opened.repo });
    return { ...opened, voicesDir, store };
  };

  const writeArchive = (dir: string, fileName: string, entries: readonly RawZipEntry[]): string => {
    return writeArchiveBytes(dir, fileName, buildRawZip(entries));
  };

  const writeArchiveBytes = (dir: string, fileName: string, bytes: Buffer): string => {
    const archivePath = join(dir, fileName);
    writeFileSync(archivePath, bytes);
    return archivePath;
  };

  const corruptFirstLocalHeader = (bytes: Buffer): Buffer => {
    const corrupted = Buffer.from(bytes);
    corrupted[0] = 0x00;
    return corrupted;
  };

  const corruptFirstCompressedData = (bytes: Buffer): Buffer => {
    const corrupted = Buffer.from(bytes);
    const nameLength = corrupted.readUInt16LE(26);
    const extraLength = corrupted.readUInt16LE(28);
    const compressedSize = corrupted.readUInt32LE(18);
    const dataStart = 30 + nameLength + extraLength;
    corrupted.fill(0xff, dataStart, dataStart + compressedSize);
    return corrupted;
  };

  const importSingle = async (
    store: CustomVoiceStore,
    archivePath: string,
  ): Promise<Awaited<ReturnType<typeof importCustomVoiceArchivePaths>>[number]> => {
    const outcomes = await importCustomVoiceArchivePaths({
      archivePaths: [archivePath],
      customVoiceStore: store,
    });
    expect(outcomes).toHaveLength(1);
    const outcome = outcomes[0];
    if (!outcome) {
      throw new Error("Expected an import outcome");
    }
    return outcome;
  };

  const expectRejected = async (
    store: CustomVoiceStore,
    archivePath: string,
    messagePattern: RegExp,
  ): Promise<string> => {
    const outcome = await importSingle(store, archivePath);
    expect(outcome.status).toBe("rejected");
    expect(outcome.fileName).toBe(basename(archivePath));
    if (outcome.status !== "rejected") {
      throw new Error("Expected rejected outcome");
    }
    expect(outcome.message).toMatch(messagePattern);
    return outcome.message;
  };

  it("rejects corrupt, truncated, missing, and non-file archives calmly", async () => {
    const dir = createTempDir();
    const { store } = await openStore();

    const notZip = join(dir, "not-a-zip.zip");
    writeFileSync(notZip, "this is not a zip archive");
    await expectRejected(store, notZip, /isn't a valid Custom Voice archive/i);

    const validArchive = join(dir, "valid.zip");
    await writeCustomVoiceArchive({
      targetPath: validArchive,
      voice: createTestCustomVoice({ id: "truncated-voice", name: "Truncated Voice" }),
      audio: { kind: "bytes", bytes: createTestVoiceWav({ durationSec: 4 }) },
    });
    const truncated = join(dir, "truncated.zip");
    writeFileSync(truncated, readFileSync(validArchive).subarray(0, 40));
    await expectRejected(store, truncated, /isn't a valid Custom Voice archive/i);

    await expectRejected(store, join(dir, "missing.zip"), /couldn't be opened/i);
    await expectRejected(store, dir, /couldn't be opened/i);

    const tooLarge = join(dir, "too-large.zip");
    writeFileSync(tooLarge, "");
    truncateSync(tooLarge, MAX_CUSTOM_VOICE_ARCHIVE_BYTES + 1);
    await expectRejected(store, tooLarge, /too large/i);

    expect(store.list()).toEqual([]);
  });

  it("rejects traversal, absolute, backslash, directory, symlink, encrypted, unsupported, duplicate, extra, and missing entries", async () => {
    const dir = createTempDir();
    const { store, voicesDir } = await openStore();
    const metadata = validMetadata();
    const wavBytes = createTestVoiceWav({ durationSec: 4 });
    const [metadataEntry, audioEntry] = voiceEntries(metadata, wavBytes);
    if (!metadataEntry || !audioEntry) {
      throw new Error("Expected metadata and audio entries");
    }
    const validEntries = [metadataEntry, audioEntry];

    const cases: Array<{ fileName: string; entries: RawZipEntry[]; message: RegExp }> = [
      {
        fileName: "traversal.zip",
        entries: [...validEntries, { name: "../evil.txt", data: Buffer.from("evil") }],
        message: /unsafe file name/i,
      },
      {
        fileName: "absolute.zip",
        entries: [...validEntries, { name: "/absolute.txt", data: Buffer.from("evil") }],
        message: /unsafe file name/i,
      },
      {
        fileName: "backslash.zip",
        entries: [...validEntries, { name: "folder\\evil.txt", data: Buffer.from("evil") }],
        message: /unsafe file name/i,
      },
      {
        fileName: "nul-name.zip",
        entries: [...validEntries, { name: "voice.json\0", data: Buffer.from("evil") }],
        message: /unsafe file name/i,
      },
      {
        fileName: "directory.zip",
        entries: [...validEntries, { name: "voices/", data: Buffer.alloc(0) }],
        message: /unsupported file entry/i,
      },
      {
        fileName: "symlink.zip",
        entries: [
          metadataEntry,
          {
            ...audioEntry,
            externalFileAttributes: (0o120777 << 16) >>> 0,
          },
        ],
        message: /unsupported file entry/i,
      },
      {
        fileName: "encrypted.zip",
        entries: [{ ...metadataEntry, flags: 0x0801, compressionMethod: 8 }, audioEntry],
        message: /encrypted/i,
      },
      {
        fileName: "unsupported-compression.zip",
        entries: [{ ...metadataEntry, compressionMethod: 99 }, audioEntry],
        message: /unsupported compression/i,
      },
      {
        fileName: "duplicate.zip",
        entries: [...validEntries, metadataEntry],
        message: /duplicate/i,
      },
      {
        fileName: "extra.zip",
        entries: [...validEntries, { name: "extra.txt", data: Buffer.from("extra") }],
        message: /unexpected file/i,
      },
      {
        fileName: "nested.zip",
        entries: [{ ...metadataEntry, name: "nested/voice.json" }, audioEntry],
        message: /unexpected file/i,
      },
      {
        fileName: "missing-metadata.zip",
        entries: [audioEntry],
        message: /missing its Custom Voice metadata/i,
      },
      {
        fileName: "missing-audio.zip",
        entries: [metadataEntry],
        message: /missing its reference audio/i,
      },
    ];

    for (const testCase of cases) {
      const archivePath = writeArchive(dir, testCase.fileName, testCase.entries);
      const message = await expectRejected(store, archivePath, testCase.message);
      expect(message, testCase.fileName).not.toContain("evil");
      expect(message, testCase.fileName).not.toContain("../");
    }

    expect(store.list()).toEqual([]);
    expect(existsSync(voicesDir)).toBe(true);
    expect(readdirSync(voicesDir)).toEqual([]);
  });

  it("rejects malformed metadata, unsafe IDs, and newer archive formats without changing existing voices", async () => {
    const dir = createTempDir();
    const { store } = await openStore();
    const existing = store.create({
      name: "Existing Voice",
      language: "en",
      source: "designed",
      wavBytes: createTestVoiceWav({ durationSec: 4 }),
    });
    const baseline = store.list();

    const metadataCases: Array<{
      fileName: string;
      metadata: unknown;
      message: RegExp;
    }> = [
      { fileName: "bad-json.zip", metadata: "{not-json", message: /metadata.*invalid/i },
      { fileName: "array-json.zip", metadata: "[]", message: /metadata.*invalid/i },
      {
        fileName: "unsafe-id.zip",
        metadata: validMetadata({ id: "../escape" }),
        message: /invalid Custom Voice ID/i,
      },
      {
        fileName: "slash-id.zip",
        metadata: validMetadata({ id: "nested/id" }),
        message: /invalid Custom Voice ID/i,
      },
      {
        fileName: "bad-version.zip",
        metadata: validMetadata({ formatVersion: 2 }),
        message: /newer version of Tranquility/i,
      },
      {
        fileName: "zero-version.zip",
        metadata: validMetadata({ formatVersion: 0 }),
        message: /metadata.*invalid/i,
      },
      {
        fileName: "extra-field.zip",
        metadata: validMetadata({ unexpected: true }),
        message: /metadata.*invalid/i,
      },
      {
        fileName: "bad-provenance.zip",
        metadata: validMetadata({ createdWith: { providerId: "only-provider" } }),
        message: /metadata.*invalid/i,
      },
      {
        fileName: "bad-engine.zip",
        metadata: validMetadata({ playbackEngine: "qwen3-tts" }),
        message: /metadata.*invalid/i,
      },
      {
        fileName: "bad-name.zip",
        metadata: validMetadata({ name: "   " }),
        message: /metadata.*invalid/i,
      },
      {
        fileName: "bad-created-at.zip",
        metadata: validMetadata({ createdAt: "not-a-date" }),
        message: /metadata.*invalid/i,
      },
      {
        fileName: "bad-updated-at.zip",
        metadata: validMetadata({ updatedAt: "2026-12-17" }),
        message: /metadata.*invalid/i,
      },
      {
        fileName: "infinite-duration.zip",
        metadata: JSON.stringify(validMetadata()).replace('"durationSec":7', '"durationSec":1e309'),
        message: /metadata.*invalid/i,
      },
      {
        fileName: "far-future-timestamps.zip",
        metadata: validMetadata({
          createdAt: "9999-12-31T23:59:59.000Z",
          updatedAt: "9999-12-31T23:59:59.000Z",
        }),
        message: /too far in the future/i,
      },
      {
        fileName: "bad-palette.zip",
        metadata: validMetadata({ orbPalette: "crimson" }),
        message: /metadata.*invalid/i,
      },
      {
        fileName: "bad-seed.zip",
        metadata: validMetadata({ orbSeed: 13 }),
        message: /metadata.*invalid/i,
      },
    ];

    for (const testCase of metadataCases) {
      const archivePath = writeArchive(dir, testCase.fileName, voiceEntries(testCase.metadata));
      await expectRejected(store, archivePath, testCase.message);
      expect(store.list()).toEqual(baseline);
    }

    const invalidUtf8 = writeArchive(dir, "bad-utf8.zip", [
      { name: "voice.json", data: Buffer.from([0xff, 0xfe, 0xfd]) },
      {
        name: "reference.wav",
        data: Buffer.from(createTestVoiceWav({ durationSec: 4 })),
      },
    ]);
    await expectRejected(store, invalidUtf8, /metadata.*invalid/i);

    const [existingCollisionMetadata] = voiceEntries(
      validMetadata({ id: existing.id, name: "Replacement Voice" }),
    );
    const existingCollisionPath = writeArchive(dir, "existing.zip", [
      existingCollisionMetadata,
      {
        name: "reference.wav",
        data: Buffer.from(createTestVoiceWav({ sampleRate: 16000, durationSec: 4 })),
      },
    ]);
    await expectRejected(store, existingCollisionPath, /24000|24 kHz/i);
    expect(store.list()).toEqual(baseline);

    const tooLargeMetadata = writeArchive(dir, "large-metadata.zip", [
      {
        name: "voice.json",
        data: Buffer.alloc(65 * 1024, 0x20),
      },
      {
        name: "reference.wav",
        data: Buffer.from(createTestVoiceWav({ durationSec: 4 })),
      },
    ]);
    await expectRejected(store, tooLargeMetadata, /metadata.*too large/i);
    expect(store.list()).toEqual(baseline);
  });

  it("rejects far-future timestamps without advancing the Library clock or breaking sync export", async () => {
    const dir = createTempDir();
    const { repo, store } = await openStore();
    const archivePath = writeArchive(
      dir,
      "future.zip",
      voiceEntries(
        validMetadata({
          id: "future-voice",
          createdAt: "9999-12-31T23:59:59.000Z",
          updatedAt: "9999-12-31T23:59:59.000Z",
        }),
      ),
    );

    await expectRejected(store, archivePath, /too far in the future/i);
    expect(store.list()).toEqual([]);

    const created = store.create({
      name: "Local Voice",
      language: "en",
      source: "designed",
      wavBytes: createTestVoiceWav({ durationSec: 4 }),
    });
    expect(created.createdAt).toBe("2026-12-21T12:00:00.001Z");
    expect(created.updatedAt).toBe("2026-12-21T12:00:00.001Z");
    expect(() => repo.exportSyncRecords()).not.toThrow();
  });

  it("accepts timestamps up to 24 hours ahead, rejects one millisecond beyond, and advances the local clock for later edits", async () => {
    const dir = createTempDir();
    const { store } = await openStore();
    const boundaryVoice = createTestCustomVoice({
      id: "boundary-voice",
      name: "Boundary Voice",
      createdAt: "2026-12-22T12:00:00.000Z",
      updatedAt: "2026-12-22T12:00:00.000Z",
    });
    const boundaryPath = writeArchive(
      dir,
      "boundary.zip",
      voiceEntries({ formatVersion: 1, ...boundaryVoice }),
    );

    const outcome = await importSingle(store, boundaryPath);
    expect(outcome).toMatchObject({
      status: "imported",
      voiceId: "boundary-voice",
      voiceName: "Boundary Voice",
    });
    expect(store.get("boundary-voice")?.updatedAt).toBe("2026-12-22T12:00:00.000Z");

    const edited = store.update({ id: "boundary-voice", name: "Edited Later" });
    expect(edited.updatedAt).toBe("2026-12-22T12:00:00.001Z");
    expect(Date.parse(edited.updatedAt)).toBeGreaterThan(Date.parse(boundaryVoice.updatedAt));

    const tooFutureVoice = createTestCustomVoice({
      id: "too-future-voice",
      name: "Too Future Voice",
      createdAt: "2026-12-22T12:00:00.001Z",
      updatedAt: "2026-12-22T12:00:00.001Z",
    });
    const tooFuturePath = writeArchive(
      dir,
      "too-future.zip",
      voiceEntries({ formatVersion: 1, ...tooFutureVoice }),
    );
    await expectRejected(store, tooFuturePath, /too far in the future/i);
    expect(store.get("too-future-voice")).toBeNull();
  });

  it("normalizes Custom Voice duration from the validated reference audio", async () => {
    const dir = createTempDir();
    const { store } = await openStore();
    const metadata = validMetadata({
      id: "duration-voice",
      durationSec: 19.75,
    });
    const archivePath = writeArchive(
      dir,
      "wrong-duration.zip",
      voiceEntries(metadata, createTestVoiceWav({ durationSec: 4 })),
    );

    const outcome = await importSingle(store, archivePath);
    expect(outcome).toMatchObject({
      status: "imported",
      voiceId: "duration-voice",
    });
    expect(store.get("duration-voice")?.durationSec).toBe(4);
  });

  it("normalizes optional metadata text on import", async () => {
    const dir = createTempDir();
    const { store } = await openStore();
    const metadata = validMetadata({
      id: "normalized-voice",
      name: "  Normalized Voice  ",
      description: "   ",
      refText: "  Kept transcript  ",
      createdWith: null,
      source: "cloned",
    });
    const archivePath = writeArchive(dir, "normalized.zip", voiceEntries(metadata));

    const outcome = await importSingle(store, archivePath);
    expect(outcome).toMatchObject({
      status: "imported",
      voiceId: "normalized-voice",
      voiceName: "Normalized Voice",
    });
    const imported = store.get("normalized-voice");
    expect(imported).toMatchObject({
      name: "Normalized Voice",
      refText: "Kept transcript",
      createdWith: null,
    });
    expect(imported?.description).toBeUndefined();
    expect(imported !== null && "description" in imported).toBe(false);
  });

  it("rejects WAV audio outside the 24 kHz mono 16-bit 3-30 second bounds and oversized audio", async () => {
    const dir = createTempDir();
    const { store } = await openStore();
    const metadata = validMetadata();

    const wavCases: Array<{
      fileName: string;
      wavBytes: Uint8Array;
      message: RegExp;
    }> = [
      {
        fileName: "not-wav.zip",
        wavBytes: Buffer.from("not a wav file"),
        message: /RIFF|WAV/i,
      },
      {
        fileName: "rate.zip",
        wavBytes: createTestVoiceWav({ sampleRate: 16000, durationSec: 4 }),
        message: /24000|24 kHz/i,
      },
      {
        fileName: "stereo.zip",
        wavBytes: createTestVoiceWav({ channels: 2, durationSec: 4 }),
        message: /mono/i,
      },
      {
        fileName: "float.zip",
        wavBytes: createTestVoiceWav({
          audioFormat: 3,
          bitsPerSample: 32,
          durationSec: 4,
        }),
        message: /16-bit|PCM/i,
      },
      {
        fileName: "short.zip",
        wavBytes: createTestVoiceWav({ durationSec: 2 }),
        message: /3.*30/i,
      },
      {
        fileName: "long.zip",
        wavBytes: createTestVoiceWav({ durationSec: 31 }),
        message: /3.*30/i,
      },
    ];

    for (const testCase of wavCases) {
      const archivePath = writeArchive(
        dir,
        testCase.fileName,
        voiceEntries(metadata, testCase.wavBytes),
      );
      await expectRejected(store, archivePath, testCase.message);
    }

    const [oversizedMetadata] = voiceEntries(metadata);
    const oversizedAudioPath = writeArchive(dir, "oversized-audio.zip", [
      oversizedMetadata,
      {
        name: "reference.wav",
        data: Buffer.from(createTestVoiceWav({ durationSec: 4 })),
        compressionMethod: 8,
        declaredUncompressedSize: 10 * 1024 * 1024 + 1,
      },
    ]);
    await expectRejected(store, oversizedAudioPath, /exceeds the 10 MB limit/i);

    expect(store.list()).toEqual([]);
  });

  it("rejects stream integrity failures, deflate cap overflows, corrupt local headers, and NUL names without writing storage", async () => {
    const dir = createTempDir();
    const { repo, store, voicesDir, blobStore } = await openStore();
    const metadata = validMetadata();
    const wavBytes = createTestVoiceWav({ durationSec: 4 });
    const [metadataEntry, audioEntry] = voiceEntries(metadata, wavBytes);
    const assertUntouched = () => {
      expect(repo.listCustomVoices()).toEqual([]);
      expect(readdirSync(voicesDir)).toEqual([]);
      expect(readdirSync(blobStore.voicesDir)).toEqual([]);
    };

    const streamTooLong = writeArchive(dir, "stream-too-long.zip", [
      { ...metadataEntry, compressionMethod: 8, declaredUncompressedSize: 10 },
      audioEntry,
    ]);
    const tooLongMessage = await expectRejected(
      store,
      streamTooLong,
      /declared file sizes|isn't a valid Custom Voice archive/i,
    );
    expect(tooLongMessage).not.toMatch(/zlib|inflate|expected|got at least/i);
    assertUntouched();

    const declaredLarger = writeArchive(dir, "declared-larger.zip", [
      {
        ...metadataEntry,
        compressionMethod: 8,
        declaredUncompressedSize: metadataEntry.data.length + 100,
      },
      audioEntry,
    ]);
    await expectRejected(
      store,
      declaredLarger,
      /declared file sizes|isn't a valid Custom Voice archive/i,
    );
    assertUntouched();

    const oversizedMetadata = Buffer.alloc(64 * 1024 + 16, 0x20);
    const deflateOverCap = writeArchive(dir, "deflate-over-cap.zip", [
      {
        ...metadataEntry,
        data: oversizedMetadata,
        compressionMethod: 8,
        declaredUncompressedSize: 64 * 1024,
      },
      audioEntry,
    ]);
    const overCapMessage = await expectRejected(
      store,
      deflateOverCap,
      /too large|declared file sizes|isn't a valid Custom Voice archive/i,
    );
    expect(overCapMessage).not.toMatch(/zlib|inflate/i);
    assertUntouched();

    const validMetadataBytes = buildRawZip([
      { ...metadataEntry, compressionMethod: 8 },
      audioEntry,
    ]);
    const corruptDeflate = writeArchiveBytes(
      dir,
      "corrupt-deflate.zip",
      corruptFirstCompressedData(validMetadataBytes),
    );
    await expectRejected(store, corruptDeflate, /isn't a valid Custom Voice archive/i);
    assertUntouched();

    const corruptLocalHeader = writeArchiveBytes(
      dir,
      "corrupt-local-header.zip",
      corruptFirstLocalHeader(buildRawZip([metadataEntry, audioEntry])),
    );
    await expectRejected(store, corruptLocalHeader, /isn't a valid Custom Voice archive/i);
    assertUntouched();

    const nulName = writeArchive(dir, "nul-name-stream.zip", [
      metadataEntry,
      audioEntry,
      { name: "extra\0.bin", data: Buffer.from("evil") },
    ]);
    await expectRejected(store, nulName, /unsafe file name/i);
    assertUntouched();
  });

  it("imports valid archives and reports invalid archives independently in one batch", async () => {
    const dir = createTempDir();
    const { store } = await openStore();
    const validVoice = createTestCustomVoice({ id: "good-voice", name: "Good Voice" });
    const validPath = join(dir, "Good.zip");
    await writeCustomVoiceArchive({
      targetPath: validPath,
      voice: validVoice,
      audio: { kind: "bytes", bytes: createTestVoiceWav({ durationSec: 4 }) },
    });
    const badPath = writeArchive(
      dir,
      "Bad.zip",
      voiceEntries(validMetadata({ id: "bad-voice" }), new Uint8Array([1, 2, 3])),
    );
    const corruptPath = join(dir, "Corrupt.zip");
    writeFileSync(corruptPath, "corrupt");

    const outcomes = await importCustomVoiceArchivePaths({
      archivePaths: [badPath, validPath, corruptPath],
      customVoiceStore: store,
    });

    expect(outcomes).toHaveLength(3);
    expect(outcomes[0]).toMatchObject({ status: "rejected", fileName: "Bad.zip" });
    expect(outcomes[1]).toEqual({
      status: "imported",
      fileName: "Good.zip",
      voiceId: "good-voice",
      voiceName: "Good Voice",
    });
    expect(outcomes[2]).toMatchObject({ status: "rejected", fileName: "Corrupt.zip" });
    expect(store.list().map((voice) => voice.id)).toEqual(["good-voice"]);
  });

  it("rejects an archive when its projection target would escape through a symlink", async () => {
    const dir = createTempDir();
    const { store, voicesDir, blobStore } = await openStore();
    const outsideDir = join(dir, "outside");
    mkdirSync(outsideDir);
    symlinkSync(outsideDir, join(voicesDir, "symlink-voice"));
    const archivePath = writeArchive(
      dir,
      "symlink-target.zip",
      voiceEntries(validMetadata({ id: "symlink-voice", name: "Symlink Voice" })),
    );

    await expectRejected(store, archivePath, /Couldn't import this Custom Voice/i);

    expect(readdirSync(outsideDir)).toEqual([]);
    expect(store.list()).toEqual([]);
    expect(existsSync(join(voicesDir, "symlink-voice"))).toBe(true);
    const audioSha = createHash("sha256")
      .update(createTestVoiceWav({ durationSec: 4 }))
      .digest("hex");
    expect(blobStore.hasVoice(audioSha)).toBe(false);
  });

  it("passes multi-select picker options, handles cancel and picker failure, and returns completed outcomes", async () => {
    const dir = createTempDir();
    const { store } = await openStore();
    const voice = createTestCustomVoice({ id: "picker-voice", name: "Picker Voice" });
    const archivePath = join(dir, "Picker.zip");
    await writeCustomVoiceArchive({
      targetPath: archivePath,
      voice,
      audio: { kind: "bytes", bytes: createTestVoiceWav({ durationSec: 4 }) },
    });

    const pickerOptions: unknown[] = [];
    const cancelled = await importCustomVoiceArchives({
      customVoiceStore: store,
      pickArchivePaths: async (options) => {
        pickerOptions.push(options);
        return null;
      },
    });
    expect(cancelled).toEqual({ status: "cancelled" });
    expect(pickerOptions).toEqual([
      {
        title: "Import Custom Voices",
        filters: [{ name: "Tranquility Custom Voice", extensions: ["zip"] }],
        properties: ["openFile", "multiSelections"],
      },
    ]);
    expect(
      await importCustomVoiceArchives({
        customVoiceStore: store,
        pickArchivePaths: async () => [],
      }),
    ).toEqual({ status: "cancelled" });

    expect(
      await importCustomVoiceArchives({
        customVoiceStore: store,
        pickArchivePaths: async () => {
          throw new Error("dialog failed");
        },
      }),
    ).toEqual({
      status: "error",
      message: "Couldn't import Custom Voices. Try again.",
    });

    const completed = await importCustomVoiceArchives({
      customVoiceStore: store,
      pickArchivePaths: async () => [archivePath],
    });
    expect(completed).toEqual({
      status: "completed",
      outcomes: [
        {
          status: "imported",
          fileName: "Picker.zip",
          voiceId: "picker-voice",
          voiceName: "Picker Voice",
        },
      ],
    });
    expect(store.list().map((entry) => entry.id)).toEqual(["picker-voice"]);
  });
});
