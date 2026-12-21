import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_CUSTOM_VOICE_WAV_BYTES } from "../src/main/core/custom-voice-store.js";
import { validateLibraryBackupArchive } from "../src/main/core/library-backup-archive.js";
import { makeArchiveVoice, sha256 } from "./helpers/library-backup-restore-fixtures.js";
import {
  buildRawZip,
  entriesWithManifest,
  makeParts,
  makeRecords,
} from "./helpers/library-backup-validation-fixtures.js";

describe("Library backup Custom Voice audio limits", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects a voice audio entry above the 10 MB voice cap as limit-exceeded", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-backup-voice-limits-"));
    tempDirs.push(dir);
    const dummyBytes = Buffer.from([1]);
    const voiceSha = sha256(dummyBytes);
    const declaredBytes = MAX_CUSTOM_VOICE_WAV_BYTES + 1;
    const parts = makeParts({
      records: makeRecords({
        voices: [makeArchiveVoice("voice-oversized", voiceSha)],
      }),
    });
    const manifest = {
      ...parts.manifest,
      blobs: [
        ...parts.manifest.blobs,
        {
          kind: "voice",
          path: `blobs/voices/${voiceSha}.wav`,
          sha256: voiceSha,
          bytes: declaredBytes,
        },
      ],
    };
    const archivePath = join(dir, "oversized-voice.zip");
    writeFileSync(
      archivePath,
      buildRawZip(
        entriesWithManifest(parts, manifest, [
          {
            name: `blobs/voices/${voiceSha}.wav`,
            data: dummyBytes,
            compressionMethod: 8,
            declaredUncompressedSize: declaredBytes,
          },
        ]),
      ),
    );

    await expect(validateLibraryBackupArchive(archivePath)).resolves.toMatchObject({
      status: "invalid",
      reason: "limit-exceeded",
    });
  });
});
