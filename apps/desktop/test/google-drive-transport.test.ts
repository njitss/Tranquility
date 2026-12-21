import { describe, expect, it } from "vitest";
import { GoogleDriveApiError } from "../src/main/core/google-drive-api.js";
import {
  GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
  GOOGLE_DRIVE_CANONICAL_ROOT,
  GOOGLE_DRIVE_COVERS_FOLDER_NAME,
  GOOGLE_DRIVE_DEVICES_FOLDER_NAME,
  GOOGLE_DRIVE_EPUBS_FOLDER_NAME,
  GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
  GOOGLE_DRIVE_VOICES_FOLDER_NAME,
  GoogleDriveTransport,
} from "../src/main/core/google-drive-transport.js";
import { FakeGoogleDriveClient, sha256Of } from "./helpers/fake-google-drive.js";

const DEVICES_PATH = [GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME, GOOGLE_DRIVE_DEVICES_FOLDER_NAME];
const EPUBS_PATH = [
  GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
  GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
  GOOGLE_DRIVE_EPUBS_FOLDER_NAME,
];
const COVERS_PATH = [
  GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
  GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
  GOOGLE_DRIVE_COVERS_FOLDER_NAME,
];
const VOICES_PATH = [
  GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
  GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
  GOOGLE_DRIVE_VOICES_FOLDER_NAME,
];

describe("GoogleDriveTransport", () => {
  it("validates and reuses the appDataFolder Tranquility layout", async () => {
    const client = new FakeGoogleDriveClient();
    const transport = new GoogleDriveTransport({ client });

    const first = await transport.validateFolder();
    expect(first).toMatchObject({
      ok: true,
      canonicalPath: GOOGLE_DRIVE_CANONICAL_ROOT,
    });
    // Validation is read-only so newer-format refusal never mutates Drive.
    expect(client.count("createFolder")).toBe(0);
    expect(client.filesUnder([GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME])).toHaveLength(0);

    await expect(transport.writeSnapshot("device-a", "{}")).resolves.toMatchObject({
      ok: true,
      status: "written",
    });
    expect(client.count("createFolder")).toBe(6);
    expect(client.filesUnder([GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME])).toHaveLength(2);

    client.resetRequests();
    const second = await new GoogleDriveTransport({ client }).validateFolder();
    expect(second).toEqual(first);
    expect(client.count("createFolder")).toBe(0);

    const seeded = client.seedFolderPath([GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME]);
    expect(seeded.name).toBe(GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME);
  });

  it("propagates per-device snapshots using update-on-write and ignores ignored/trashed files", async () => {
    const client = new FakeGoogleDriveClient();
    const transport = new GoogleDriveTransport({ client });
    await transport.validateFolder();

    const firstWrite = await transport.writeSnapshot("device-a", '{"formatVersion":4}');
    expect(firstWrite).toMatchObject({
      ok: true,
      status: "written",
      filename: "device-a.json",
      path: `${GOOGLE_DRIVE_CANONICAL_ROOT}/Tranquility/devices/device-a.json`,
      durableLocally: true,
      cloudUploadConfirmed: false,
    });
    expect(client.count("upload")).toBe(1);
    expect(client.count("update")).toBe(0);

    const secondWrite = await transport.writeSnapshot("device-a", '{"formatVersion":4,"n":2}');
    expect(secondWrite.ok).toBe(true);
    expect(client.count("upload")).toBe(1);
    expect(client.count("update")).toBe(1);
    expect(client.filesUnder(DEVICES_PATH).filter((f) => f.name === "device-a.json")).toHaveLength(
      1,
    );

    client.seedFile(DEVICES_PATH, "device-b.json", '{"formatVersion":4}', {
      mimeType: "application/json",
    });
    client.seedFile(DEVICES_PATH, "notes.txt", "ignored");
    client.seedFile(DEVICES_PATH, "device-trashed.json", "{}", { trashed: true });
    client.seedFile(DEVICES_PATH, "folder.json", "", {
      mimeType: "application/vnd.google-apps.folder",
    });

    const scan = await transport.scanSnapshots();
    expect(scan.ok).toBe(true);
    if (!scan.ok) {
      throw new Error("scan failed");
    }
    expect(scan.snapshots.map((s) => s.deviceId)).toEqual(["device-a", "device-b"]);
    expect(scan.ignored).toEqual(["folder.json", "notes.txt"]);
    expect(scan.snapshots[0]?.path).toBe(
      `${GOOGLE_DRIVE_CANONICAL_ROOT}/Tranquility/devices/device-a.json`,
    );

    const read = await transport.readSnapshot("device-a");
    expect(read.ok).toBe(true);
    if (!read.ok) {
      throw new Error("read failed");
    }
    expect(new TextDecoder().decode(read.bytes)).toBe('{"formatVersion":4,"n":2}');
    await expect(transport.readSnapshot("missing")).resolves.toMatchObject({
      ok: false,
      error: { kind: "pending", code: "ENOENT" },
    });
  });

  it("propagates immutable content-addressed epub and cover blobs with skip/hash/missing behavior", async () => {
    const client = new FakeGoogleDriveClient();
    const transport = new GoogleDriveTransport({ client });
    await transport.validateFolder();

    const epubBytes = new TextEncoder().encode("epub-content");
    const epubSha = sha256Of(epubBytes);
    const written = await transport.putBlob({
      kind: "epub",
      sha256: epubSha,
      bytes: epubBytes,
    });
    expect(written).toMatchObject({
      ok: true,
      status: "written",
      kind: "epub",
      sha256: epubSha,
      filename: `${epubSha}.epub`,
      path: `${GOOGLE_DRIVE_CANONICAL_ROOT}/Tranquility/blobs/epubs/${epubSha}.epub`,
    });

    const skipped = await transport.putBlob({
      kind: "epub",
      sha256: epubSha,
      bytes: epubBytes,
    });
    expect(skipped).toMatchObject({
      ok: true,
      status: "skipped",
      reason: "already-exists",
    });
    expect(client.filesUnder(EPUBS_PATH)).toHaveLength(1);

    const coverBytes = new TextEncoder().encode("cover-content");
    const coverSha = sha256Of(coverBytes);
    const writtenCover = await transport.putBlob({
      kind: "cover",
      sha256: coverSha,
      ext: "png",
      bytes: coverBytes,
    });
    expect(writtenCover).toMatchObject({
      ok: true,
      status: "written",
      kind: "cover",
      filename: `${coverSha}.png`,
      path: `${GOOGLE_DRIVE_CANONICAL_ROOT}/Tranquility/blobs/covers/${coverSha}.png`,
    });
    expect(client.filesUnder(COVERS_PATH)).toHaveLength(1);

    const voiceBytes = new TextEncoder().encode("voice-wav-content");
    const voiceSha = sha256Of(voiceBytes);
    const writtenVoice = await transport.putBlob({
      kind: "voice",
      sha256: voiceSha,
      bytes: voiceBytes,
    });
    expect(writtenVoice).toMatchObject({
      ok: true,
      status: "written",
      kind: "voice",
      sha256: voiceSha,
      ext: "wav",
      filename: `${voiceSha}.wav`,
      path: `${GOOGLE_DRIVE_CANONICAL_ROOT}/Tranquility/blobs/voices/${voiceSha}.wav`,
    });
    expect(client.filesUnder(VOICES_PATH)).toHaveLength(1);

    const epubScan = await transport.scanBlobs("epub");
    expect(epubScan).toMatchObject({
      ok: true,
      kind: "epub",
      blobs: [{ kind: "epub", sha256: epubSha, ext: "epub", filename: `${epubSha}.epub` }],
    });
    const coverScan = await transport.scanBlobs("cover");
    expect(coverScan).toMatchObject({
      ok: true,
      kind: "cover",
      blobs: [{ kind: "cover", sha256: coverSha, ext: "png", filename: `${coverSha}.png` }],
    });
    const voiceScan = await transport.scanBlobs("voice");
    expect(voiceScan).toMatchObject({
      ok: true,
      kind: "voice",
      blobs: [{ kind: "voice", sha256: voiceSha, ext: "wav", filename: `${voiceSha}.wav` }],
    });
    const voiceRead = await transport.readBlob({ kind: "voice", sha256: voiceSha });
    expect(voiceRead).toMatchObject({
      ok: true,
      kind: "voice",
      ext: "wav",
      filename: `${voiceSha}.wav`,
      bytes: voiceBytes,
    });

    const read = await transport.readBlob({ kind: "epub", sha256: epubSha });
    expect(read.ok).toBe(true);
    if (!read.ok) {
      throw new Error("read blob failed");
    }
    expect(read.bytes).toEqual(epubBytes);
    expect(read.path).toBe(
      `${GOOGLE_DRIVE_CANONICAL_ROOT}/Tranquility/blobs/epubs/${epubSha}.epub`,
    );

    await expect(
      transport.putBlob({
        kind: "epub",
        sha256: "0".repeat(64),
        bytes: epubBytes,
      }),
    ).resolves.toMatchObject({ ok: false, error: { kind: "corrupt", code: "EHASHMISMATCH" } });
    await expect(
      transport.readBlob({ kind: "cover", sha256: "1".repeat(64), ext: "png" }),
    ).resolves.toMatchObject({ ok: false, error: { kind: "pending", code: "ENOENT" } });

    const corruptBytes = new TextEncoder().encode("wrong-bytes");
    const corruptSha = sha256Of(corruptBytes);
    client.seedFile(EPUBS_PATH, `${corruptSha}.epub`, "tampered");
    await expect(transport.readBlob({ kind: "epub", sha256: corruptSha })).resolves.toMatchObject({
      ok: false,
      error: { kind: "corrupt", code: "EHASHMISMATCH" },
    });
  });

  it("maps Drive failures into validation, read, pending, and write outcomes", async () => {
    const client = new FakeGoogleDriveClient();
    client.failNext("list", new GoogleDriveApiError("permission", "FORBIDDEN", "denied", 403));
    const permission = await new GoogleDriveTransport({ client }).validateFolder();
    expect(permission).toMatchObject({ ok: false, reason: "permission-denied" });

    client.failNext("list", new GoogleDriveApiError("timeout", "ETIMEDOUT", "timeout"));
    const timeout = await new GoogleDriveTransport({ client }).validateFolder();
    expect(timeout).toMatchObject({ ok: false, reason: "timeout" });

    client.seedFolderPath([GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME, GOOGLE_DRIVE_DEVICES_FOLDER_NAME]);
    const transport = new GoogleDriveTransport({ client });
    await transport.validateFolder();
    client.failNext("list", new GoogleDriveApiError("unavailable", "NETWORK", "down"));
    await expect(transport.scanSnapshots()).resolves.toEqual({
      ok: false,
      error: { kind: "unavailable", code: "NETWORK" },
    });
    client.failNext("upload", new GoogleDriveApiError("permission", "FORBIDDEN", "denied", 403));
    await expect(transport.writeSnapshot("device-a", "{}")).resolves.toEqual({
      ok: false,
      error: { kind: "permission", code: "FORBIDDEN" },
    });
    client.seedFile(DEVICES_PATH, "device-a.json", "{}");
    client.failNext("download", new GoogleDriveApiError("not-found", "NOT_FOUND", "gone", 404));
    await expect(transport.readSnapshot("device-a")).resolves.toEqual({
      ok: false,
      error: { kind: "pending", code: "NOT_FOUND" },
    });

    const disposed = new GoogleDriveTransport({ client });
    await disposed.validateFolder();
    await disposed.dispose();
    await expect(disposed.scanSnapshots()).resolves.toMatchObject({
      ok: false,
      error: { kind: "unavailable", code: "EINVAL" },
    });
  });

  it("passes the abort signal to Drive calls", async () => {
    const client = new FakeGoogleDriveClient();
    const controller = new AbortController();
    const transport = new GoogleDriveTransport({ client, signal: controller.signal });
    await transport.validateFolder();
    await transport.writeSnapshot("device-a", "{}");
    controller.abort();
    await expect(transport.writeSnapshot("device-a", "{}")).resolves.toMatchObject({
      ok: false,
      error: { kind: "unavailable" },
    });
    await expect(
      new GoogleDriveTransport({ client, signal: controller.signal }).validateFolder(),
    ).resolves.toMatchObject({
      ok: false,
      reason: "unavailable",
    });
  });
  it("maps additional validation and read/write error kinds deterministically", async () => {
    const validationCases: Array<{
      error: GoogleDriveApiError;
      reason: string;
      detail: string;
      code: string;
    }> = [
      {
        error: new GoogleDriveApiError("invalid", "INVALID", "invalid layout"),
        reason: "invalid-layout",
        detail: "google-drive-invalid-layout",
        code: "INVALID",
      },
      {
        error: new GoogleDriveApiError("write-failed", "EWRITE", "write failed"),
        reason: "write-failed",
        detail: "google-drive-write-failed",
        code: "EWRITE",
      },
      {
        error: new GoogleDriveApiError("rate-limit", "RATE", "limited"),
        reason: "unavailable",
        detail: "google-drive-unavailable",
        code: "RATE",
      },
    ];
    for (const entry of validationCases) {
      const client = new FakeGoogleDriveClient();
      client.failNext("list", entry.error);
      await expect(new GoogleDriveTransport({ client }).validateFolder()).resolves.toMatchObject({
        ok: false,
        reason: entry.reason,
        detail: entry.detail,
        code: entry.code,
      });
    }

    const client = new FakeGoogleDriveClient();
    const transport = new GoogleDriveTransport({ client });
    await transport.validateFolder();
    client.failNext("upload", new GoogleDriveApiError("timeout", "ETIMEDOUT", "timeout"));
    await expect(transport.writeSnapshot("device-timeout", "{}")).resolves.toMatchObject({
      ok: false,
      error: { kind: "timeout", code: "ETIMEDOUT" },
    });
    client.failNext("upload", new GoogleDriveApiError("invalid", "EINVAL", "invalid"));
    await expect(transport.writeSnapshot("device-invalid", "{}")).resolves.toMatchObject({
      ok: false,
      error: { kind: "write-failed", code: "EINVAL" },
    });
    client.failNext("list", new GoogleDriveApiError("not-found", "NOT_FOUND", "missing", 404));
    await expect(transport.scanSnapshots()).resolves.toMatchObject({
      ok: false,
      error: { kind: "pending", code: "NOT_FOUND" },
    });
  });
});
