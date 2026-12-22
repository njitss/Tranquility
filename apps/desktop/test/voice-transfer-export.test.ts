import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CUSTOM_VOICE_EXPORT_FAILED_MESSAGE,
  CustomVoiceArchiveMetadataSchema,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CustomVoiceStore } from "../src/main/core/custom-voice-store.js";
import {
  type CustomVoiceExportSource,
  createCustomVoiceExportSource,
  exportCustomVoiceArchive,
  sanitizeCustomVoiceExportFilename,
} from "../src/main/core/voice-transfer.js";
import { createTestVoiceWav } from "./helpers/custom-voice-fixtures.js";
import { createSqliteRepositoryHarness } from "./helpers/sqlite-library-repository-fixtures.js";
import { createTestCustomVoice } from "./helpers/voice-design-fixtures.js";
import { readZipEntries } from "./helpers/zip-test-helper.js";

describe("Custom Voice export flow", () => {
  const tempDirs: string[] = [];
  const { openRepository, cleanup } = createSqliteRepositoryHarness("tranquility-voice-export-");

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-voice-export-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    cleanup();
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const makeSource = (
    voice = createTestCustomVoice(),
    wavBytes = createTestVoiceWav({ durationSec: 4 }),
  ): CustomVoiceExportSource => ({
    readCustomVoice: (voiceId) =>
      voiceId === voice.id ? { voice, audio: { kind: "bytes", bytes: wavBytes } } : null,
  });

  it("sanitizes voice names into safe .zip filenames", () => {
    const hasLoneSurrogate = (value: string): boolean => {
      for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = value.charCodeAt(index + 1);
          if (next >= 0xdc00 && next <= 0xdfff) {
            index += 1;
            continue;
          }
          return true;
        }
        if (code >= 0xdc00 && code <= 0xdfff) {
          return true;
        }
      }
      return false;
    };

    expect(sanitizeCustomVoiceExportFilename("Calm Clara")).toBe("Calm Clara.zip");
    expect(sanitizeCustomVoiceExportFilename("../../etc/passwd")).toBe("etc passwd.zip");
    expect(sanitizeCustomVoiceExportFilename("  ..  ")).toBe("custom-voice.zip");
    expect(sanitizeCustomVoiceExportFilename("Line\nBreak\u0000Name")).toBe("Line Break Name.zip");
    expect(sanitizeCustomVoiceExportFilename("Voice\u0085\u009f\u202Ename")).toBe("Voice name.zip");
    expect(sanitizeCustomVoiceExportFilename("Voice\uD800Name")).toBe("Voice Name.zip");
    expect(sanitizeCustomVoiceExportFilename("My Voice...  ")).toBe("My Voice.zip");
    expect(sanitizeCustomVoiceExportFilename("Mädchen Stimme")).toBe("Mädchen Stimme.zip");
    expect(sanitizeCustomVoiceExportFilename("a".repeat(150))).toBe(`${"a".repeat(120)}.zip`);

    for (const name of ["語".repeat(100), "😀".repeat(100)]) {
      const filename = sanitizeCustomVoiceExportFilename(name);
      expect(filename.endsWith(".zip")).toBe(true);
      expect(Buffer.byteLength(filename, "utf8")).toBeLessThanOrEqual(124);
      expect(hasLoneSurrogate(filename)).toBe(false);
    }
    expect([...sanitizeCustomVoiceExportFilename("😀".repeat(100)).slice(0, -4)]).toHaveLength(30);
  });

  it("offers a sanitized default filename and writes nothing when the save dialog is cancelled", async () => {
    const root = createTempDir();
    const documentsDir = join(root, "Documents");
    const exportDir = join(root, "exports");
    const voice = createTestCustomVoice({ name: "../../Calm Clara" });
    const source = makeSource(voice);
    const sourceRead = vi.spyOn(source, "readCustomVoice");
    let pickerOptions:
      | Parameters<Parameters<typeof exportCustomVoiceArchive>[0]["pickSavePath"]>[0]
      | null = null;

    const result = await exportCustomVoiceArchive({
      voiceId: voice.id,
      source,
      documentsDir,
      pickSavePath: async (options) => {
        pickerOptions = options;
        return null;
      },
    });

    expect(result).toEqual({ status: "cancelled" });
    expect(sourceRead).toHaveBeenCalledWith(voice.id);
    expect(pickerOptions).toEqual({
      defaultPath: join(documentsDir, "Calm Clara.zip"),
      title: "Export Custom Voice",
      filters: [{ name: "Tranquility Custom Voice", extensions: ["zip"] }],
    });
    expect(existsSync(exportDir)).toBe(false);
    expect(existsSync(documentsDir)).toBe(false);
  });

  it("writes the chosen archive path, appends .zip when missing, and preserves a supplied .ZIP path", async () => {
    const root = createTempDir();
    const exportDir = join(root, "exports");
    mkdirSync(exportDir);
    const documentsDir = join(root, "Documents");
    const voice = createTestCustomVoice();
    const source = makeSource(voice);

    const chosenPath = join(exportDir, "chosen-without-extension");
    const first = await exportCustomVoiceArchive({
      voiceId: voice.id,
      source,
      documentsDir,
      pickSavePath: async () => chosenPath,
    });
    expect(first).toEqual({ status: "exported" });
    expect(existsSync(`${chosenPath}.zip`)).toBe(true);
    expect(existsSync(chosenPath)).toBe(false);

    const upperPath = join(exportDir, "UPPER.ZIP");
    const second = await exportCustomVoiceArchive({
      voiceId: voice.id,
      source,
      documentsDir,
      pickSavePath: async () => upperPath,
    });
    expect(second).toEqual({ status: "exported" });
    expect(existsSync(upperPath)).toBe(true);
    expect(existsSync(`${upperPath}.zip`)).toBe(false);
    expect((await readZipEntries(readFileSync(upperPath))).map((entry) => entry.name)).toEqual([
      "voice.json",
      "reference.wav",
    ]);
  });

  it("reports calm failures for invalid, missing, throwing, cancelled picker, and write errors", async () => {
    const root = createTempDir();
    const exportDir = join(root, "exports");
    mkdirSync(exportDir);
    const documentsDir = join(root, "Documents");
    const voice = createTestCustomVoice();
    const picker = vi.fn(async () => join(exportDir, "out.zip"));
    const failing = { status: "error", message: CUSTOM_VOICE_EXPORT_FAILED_MESSAGE };

    await expect(
      exportCustomVoiceArchive({
        voiceId: "../bad",
        source: makeSource(voice),
        documentsDir,
        pickSavePath: picker,
      }),
    ).resolves.toEqual(failing);
    expect(picker).not.toHaveBeenCalled();

    const missingSource = { readCustomVoice: vi.fn(() => null) };
    await expect(
      exportCustomVoiceArchive({
        voiceId: "missing-voice",
        source: missingSource,
        documentsDir,
        pickSavePath: picker,
      }),
    ).resolves.toEqual(failing);
    expect(missingSource.readCustomVoice).toHaveBeenCalledWith("missing-voice");
    expect(picker).not.toHaveBeenCalled();

    const throwingSource = {
      readCustomVoice: vi.fn(() => {
        throw new Error("storage offline");
      }),
    };
    await expect(
      exportCustomVoiceArchive({
        voiceId: "voice-1",
        source: throwingSource,
        documentsDir,
        pickSavePath: picker,
      }),
    ).resolves.toEqual(failing);
    expect(picker).not.toHaveBeenCalled();

    const throwingPicker = vi.fn(async () => {
      throw new Error("dialog failed");
    });
    await expect(
      exportCustomVoiceArchive({
        voiceId: voice.id,
        source: makeSource(voice),
        documentsDir,
        pickSavePath: throwingPicker,
      }),
    ).resolves.toEqual(failing);
    expect(throwingPicker).toHaveBeenCalledTimes(1);

    await expect(
      exportCustomVoiceArchive({
        voiceId: voice.id,
        source: makeSource(voice),
        documentsDir,
        pickSavePath: async () => join(exportDir, "missing-dir", "out.zip"),
      }),
    ).resolves.toEqual(failing);
    expect(existsSync(join(exportDir, "missing-dir"))).toBe(false);

    const missingAudioSource: CustomVoiceExportSource = {
      readCustomVoice: () => ({
        voice,
        audio: { kind: "path", path: join(root, "missing.wav") },
      }),
    };
    await expect(
      exportCustomVoiceArchive({
        voiceId: voice.id,
        source: missingAudioSource,
        documentsDir,
        pickSavePath: picker,
      }),
    ).resolves.toEqual(failing);
    expect(existsSync(join(exportDir, "out.zip"))).toBe(false);
    expect(readdirSync(exportDir)).toEqual([]);
  });

  it("reads authoritative SQLite metadata and voice blobs rather than the derived projection", async () => {
    const root = createTempDir();
    const { repo, blobStore, userDataDir } = await openRepository();
    const voicesDir = join(userDataDir, "voices");
    const store = new CustomVoiceStore({ voicesDir, repository: repo });
    const wavBytes = createTestVoiceWav({ durationSec: 5 });
    const created = store.create({
      name: "Authoritative Voice",
      language: "en",
      source: "designed",
      description: "Original description",
      refText: "Original transcript.",
      wavBytes,
    });

    // Decoy projection data must never leak into the exported archive.
    writeFileSync(
      join(voicesDir, created.id, "voice.json"),
      JSON.stringify({ ...created, name: "Projection Decoy" }),
    );
    writeFileSync(join(voicesDir, created.id, "reference.wav"), Buffer.from("decoy-audio"));

    const source = createCustomVoiceExportSource({ repository: repo, blobStore });
    const record = source.readCustomVoice(created.id);
    expect(record?.voice).toEqual(created);
    expect(record?.audio.kind).toBe("path");

    const exportDir = join(root, "exports");
    mkdirSync(exportDir);
    const targetPath = join(exportDir, "authoritative.zip");
    const result = await exportCustomVoiceArchive({
      voiceId: created.id,
      source,
      documentsDir: join(root, "Documents"),
      pickSavePath: async () => targetPath,
    });
    expect(result).toEqual({ status: "exported" });

    const entries = await readZipEntries(readFileSync(targetPath));
    const voiceEntry = entries.find((entry) => entry.name === "voice.json");
    const audioEntry = entries.find((entry) => entry.name === "reference.wav");
    const metadata = CustomVoiceArchiveMetadataSchema.parse(
      JSON.parse(voiceEntry?.data.toString("utf8") ?? "{}"),
    );
    expect(metadata.name).toBe("Authoritative Voice");
    expect(metadata.description).toBe("Original description");
    expect(metadata.createdWith).toEqual(created.createdWith);
    expect(audioEntry?.data).toEqual(Buffer.from(wavBytes));

    await store.delete(created.id);
    expect(source.readCustomVoice(created.id)).toBeNull();
    expect(source.readCustomVoice("missing-voice")).toBeNull();
    const picker = vi.fn(async () => join(exportDir, "deleted.zip"));
    await expect(
      exportCustomVoiceArchive({
        voiceId: created.id,
        source,
        documentsDir: join(root, "Documents"),
        pickSavePath: picker,
      }),
    ).resolves.toEqual({ status: "error", message: CUSTOM_VOICE_EXPORT_FAILED_MESSAGE });
    expect(picker).not.toHaveBeenCalled();
  });
});
