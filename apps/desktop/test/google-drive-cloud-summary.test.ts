import {
  type CloudSummaryResult,
  type SyncBookRecord,
  type SyncCustomVoiceRecord,
  type SyncRecords,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import {
  GOOGLE_DRIVE_FOLDER_MIME_TYPE,
  GoogleDriveApiClient,
  GoogleDriveApiError,
} from "../src/main/core/google-drive-api.js";
import { GoogleDriveCloudSummaryReader } from "../src/main/core/google-drive-cloud-summary.js";
import {
  GoogleDriveAccessTokenError,
  type GoogleDriveAccessTokenErrorCode,
} from "../src/main/core/google-drive-oauth.js";
import { serializeSyncSnapshot } from "../src/main/core/sync-snapshot.js";
import { FakeGoogleDriveClient } from "./helpers/fake-google-drive.js";
import { legacyV5SnapshotRecords, makeVoice } from "./helpers/sync-snapshot-fixtures.js";

const DEVICES_PATH = ["Tranquility", "devices"];
const EPUBS_PATH = ["Tranquility", "blobs", "epubs"];
const VOICES_PATH = ["Tranquility", "blobs", "voices"];

function emptyRecords(): SyncRecords {
  return {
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
  };
}

function makeBook(
  id: string,
  title: string,
  author: string,
  overrides: Partial<SyncBookRecord> = {},
): SyncBookRecord {
  return {
    id,
    title,
    author,
    category: "Essays",
    coverTone: "sage",
    epubSha256: "a".repeat(64),
    coverSha256: null,
    coverExt: null,
    totalPages: 60,
    currentPage: 12,
    progressPercent: 20,
    currentChapterId: "ch-1",
    currentCfi: "epubcfi(/6/4!/4/2/1:0)",
    chapters: [
      {
        id: "ch-1",
        title: "I. Morning",
        order: 0,
        startPage: 1,
        endPage: 60,
        parentChapterId: null,
        pages: [
          {
            pageNumber: 1,
            cfi: "epubcfi(/6/2!/4/2/1:0)",
            paragraphs: ["Early light enters the room."],
          },
        ],
      },
    ],
    addedAt: "2026-11-16T08:00:00.000Z",
    lastOpenedAt: "2026-12-10T09:30:00.000Z",
    updatedAt: "2026-12-15T00:00:00.000Z",
    deletedAt: null,
    deviceId: "device-a",
    ...overrides,
  };
}

function snapshotText(
  deviceId: string,
  books: SyncBookRecord[],
  voices: SyncCustomVoiceRecord[] = [],
): string {
  const records = { ...emptyRecords(), books, voices };
  return serializeSyncSnapshot({
    writerDeviceId: deviceId,
    appVersion: "0.1.0",
    exportedAt: "2026-12-20T04:00:00.000Z",
    records,
  });
}

describe("GoogleDriveCloudSummaryReader", () => {
  it("merges active book and voice totals across remote snapshots without writes or internal details", async () => {
    const client = new FakeGoogleDriveClient();
    client.seedFile(
      DEVICES_PATH,
      "device-a.json",
      snapshotText(
        "device-a",
        [
          makeBook("book-1", "Middlemarch", "George Eliot", {
            updatedAt: "2026-12-10T00:00:00.000Z",
          }),
          makeBook("book-2", "Emma", "Jane Austen", { deviceId: "device-a" }),
          makeBook("book-3", "Deleted Book", "Someone", {
            deviceId: "device-a",
            updatedAt: "2026-12-11T00:00:00.000Z",
            deletedAt: "2026-12-11T00:00:00.000Z",
          }),
        ],
        [
          makeVoice({
            id: "voice-1",
            deviceId: "device-a",
            updatedAt: "2026-12-10T00:00:00.000Z",
          }),
          makeVoice({
            id: "voice-2",
            deviceId: "device-a",
            updatedAt: "2026-12-11T00:00:00.000Z",
            deletedAt: "2026-12-11T00:00:00.000Z",
          }),
        ],
      ),
    );
    client.seedFile(
      DEVICES_PATH,
      "device-b.json",
      snapshotText(
        "device-b",
        [
          makeBook("book-1", "Middlemarch: A Study", "George Eliot", {
            deviceId: "device-b",
            updatedAt: "2026-12-15T00:00:00.000Z",
          }),
        ],
        [
          makeVoice({
            id: "voice-1",
            name: "Updated Voice",
            deviceId: "device-b",
            updatedAt: "2026-12-15T00:00:00.000Z",
          }),
          makeVoice({ id: "voice-3", deviceId: "device-b" }),
        ],
      ),
    );
    client.seedFile(EPUBS_PATH, `${"b".repeat(64)}.epub`, "orphan book blob");
    client.seedFile(VOICES_PATH, `${"c".repeat(64)}.wav`, "orphan voice blob");
    client.seedFile(DEVICES_PATH, "notes.txt", "unrelated");
    client.seedFile(DEVICES_PATH, "device-bad.json", "not json");
    const lister = new GoogleDriveCloudSummaryReader({
      client,
      isConnected: () => true,
    });

    const result = await lister.getSummary();

    expect(result).toEqual({
      status: "ready",
      summary: { books: 2, voices: 2 },
    });
    const serialized = JSON.stringify(result);
    for (const hidden of [
      "device-a",
      "device-b",
      "Tranquility/devices",
      ".json",
      "epub",
      "wav",
      "b".repeat(64),
      "c".repeat(64),
    ]) {
      expect(serialized).not.toContain(hidden);
    }
    expect(client.count("createFolder")).toBe(0);
    expect(client.count("upload")).toBe(0);
    expect(client.count("update")).toBe(0);
    expect(client.count("list")).toBeGreaterThan(0);
    expect(client.count("download")).toBe(3);
  });

  it("counts distinct active records and ignores malformed snapshots and records", async () => {
    const client = new FakeGoogleDriveClient();
    const validBooks = [
      makeBook("book-1", "Emma", "Jane Austen", { deviceId: "device-a" }),
      makeBook("book-2", "Emma", "Jane Austen", { deviceId: "device-a" }),
    ];
    const malformedSnapshot = JSON.stringify({
      formatVersion: 5,
      writerDeviceId: "device-a",
      appVersion: "0.1.0",
      exportedAt: "2026-12-20T04:00:00.000Z",
      records: {
        ...legacyV5SnapshotRecords(),
        books: [...validBooks, { id: "broken", title: "Broken" }],
      },
    });
    client.seedFile(DEVICES_PATH, "device-a.json", malformedSnapshot);
    const deviceBSnapshot = JSON.parse(
      snapshotText(
        "device-b",
        [makeBook("book-3", "Persuasion", "Jane Austen", { deviceId: "device-b" })],
        [makeVoice({ id: "voice-1", deviceId: "device-b" })],
      ),
    ) as { records: { voices: unknown[] } };
    deviceBSnapshot.records.voices.push({ id: "broken-voice" });
    client.seedFile(DEVICES_PATH, "device-b.json", JSON.stringify(deviceBSnapshot));
    const wrongWriter = JSON.parse(snapshotText("device-b", [])) as {
      records: SyncRecords;
    };
    wrongWriter.records.books = [
      makeBook("book-wrong", "Wrong Device", "No One", {
        deviceId: "device-b",
        updatedAt: "2026-12-20T00:00:00.000Z",
      }),
    ];
    client.seedFile(DEVICES_PATH, "device-c.json", JSON.stringify(wrongWriter));
    const futureSnapshot = JSON.parse(snapshotText("device-future", [])) as Record<string, unknown>;
    futureSnapshot.formatVersion = 99;
    client.seedFile(DEVICES_PATH, "device-future.json", JSON.stringify(futureSnapshot));
    const lister = new GoogleDriveCloudSummaryReader({
      client,
      isConnected: () => true,
    });

    await expect(lister.getSummary()).resolves.toEqual({
      status: "ready",
      summary: { books: 3, voices: 1 },
    });
    expect(client.count("createFolder")).toBe(0);
    expect(client.count("upload")).toBe(0);
    expect(client.count("update")).toBe(0);

    const onlyCorrupt = new FakeGoogleDriveClient();
    onlyCorrupt.seedFile(DEVICES_PATH, "device-bad.json", "{not-valid-json");
    onlyCorrupt.seedFile(DEVICES_PATH, "device-empty.json", "{}");
    const onlyCorruptFuture = JSON.parse(snapshotText("device-future", [])) as Record<
      string,
      unknown
    >;
    onlyCorruptFuture.formatVersion = 99;
    onlyCorrupt.seedFile(DEVICES_PATH, "device-future.json", JSON.stringify(onlyCorruptFuture));
    const onlyCorruptLister = new GoogleDriveCloudSummaryReader({
      client: onlyCorrupt,
      isConnected: () => true,
    });
    await expect(onlyCorruptLister.getSummary()).resolves.toEqual({
      status: "error",
      reason: "corrupt",
    });
    expect(onlyCorrupt.count("createFolder")).toBe(0);
    expect(onlyCorrupt.count("upload")).toBe(0);
    expect(onlyCorrupt.count("update")).toBe(0);
  });

  it("returns a calm empty list when Tranquility or devices folders are missing", async () => {
    const missingRoot = new FakeGoogleDriveClient();
    const missingRootLister = new GoogleDriveCloudSummaryReader({
      client: missingRoot,
      isConnected: () => true,
    });
    await expect(missingRootLister.getSummary()).resolves.toEqual({
      status: "ready",
      summary: { books: 0, voices: 0 },
    });
    expect(missingRoot.count("createFolder")).toBe(0);
    expect(missingRoot.count("list")).toBe(1);

    const missingDevices = new FakeGoogleDriveClient();
    missingDevices.seedFolderPath(["Tranquility"]);
    const missingDevicesLister = new GoogleDriveCloudSummaryReader({
      client: missingDevices,
      isConnected: () => true,
    });
    await expect(missingDevicesLister.getSummary()).resolves.toEqual({
      status: "ready",
      summary: { books: 0, voices: 0 },
    });
    expect(missingDevices.count("createFolder")).toBe(0);
    expect(missingDevices.count("list")).toBe(2);
  });

  it("maps auth, permission, offline, timeout, cancelled, disconnected, and generic errors safely", async () => {
    const cases: Array<{ error: unknown; reason: string }> = [
      { error: new GoogleDriveApiError("auth", "REFRESH_FAILED", "auth"), reason: "auth" },
      {
        error: new GoogleDriveApiError("permission", "FORBIDDEN", "denied", 403),
        reason: "permission",
      },
      { error: new GoogleDriveApiError("unavailable", "OFFLINE", "offline"), reason: "offline" },
      { error: new GoogleDriveApiError("unavailable", "NETWORK", "network"), reason: "offline" },
      { error: new GoogleDriveApiError("timeout", "ETIMEDOUT", "timeout"), reason: "timeout" },
      {
        error: new GoogleDriveApiError("unavailable", "ABORTED", "cancelled"),
        reason: "cancelled",
      },
      { error: new Error("boom"), reason: "error" },
    ];
    for (const { error, reason } of cases) {
      const client = new FakeGoogleDriveClient();
      client.failNext("list", error as GoogleDriveApiError);
      const lister = new GoogleDriveCloudSummaryReader({
        client,
        isConnected: () => true,
      });
      await expect(lister.getSummary()).resolves.toEqual({ status: "error", reason });
      expect(client.count("createFolder")).toBe(0);
      expect(client.count("upload")).toBe(0);
      expect(client.count("update")).toBe(0);
    }

    for (const { error, reason } of cases) {
      const client = new FakeGoogleDriveClient();
      client.seedFile(DEVICES_PATH, "device-a.json", snapshotText("device-a", []));
      client.failNext("download", error as GoogleDriveApiError);
      const lister = new GoogleDriveCloudSummaryReader({
        client,
        isConnected: () => true,
      });
      await expect(lister.getSummary()).resolves.toEqual({ status: "error", reason });
    }

    const disconnectedClient = new FakeGoogleDriveClient();
    const disconnected = new GoogleDriveCloudSummaryReader({
      client: disconnectedClient,
      isConnected: () => false,
    });
    await expect(disconnected.getSummary()).resolves.toEqual({
      status: "error",
      reason: "disconnected",
    });
    expect(disconnectedClient.count("list")).toBe(0);
  });

  it("honors cancellation and disconnect while loading safely", async () => {
    const cancelledClient = new FakeGoogleDriveClient();
    const controller = new AbortController();
    controller.abort();
    const cancelled = new GoogleDriveCloudSummaryReader({
      client: cancelledClient,
      isConnected: () => true,
    });
    await expect(cancelled.getSummary({ signal: controller.signal })).resolves.toEqual({
      status: "error",
      reason: "cancelled",
    });
    expect(cancelledClient.count("list")).toBe(0);

    const abortingClient = new FakeGoogleDriveClient();
    abortingClient.seedFile(DEVICES_PATH, "device-a.json", snapshotText("device-a", []));
    const abortController = new AbortController();
    abortingClient.hooks.onDownload = () => {
      abortController.abort();
    };
    const aborting = new GoogleDriveCloudSummaryReader({
      client: abortingClient,
      isConnected: () => true,
    });
    await expect(aborting.getSummary({ signal: abortController.signal })).resolves.toEqual({
      status: "error",
      reason: "cancelled",
    });

    let connected = true;
    const disconnectingClient = new FakeGoogleDriveClient();
    disconnectingClient.seedFile(DEVICES_PATH, "device-a.json", snapshotText("device-a", []));
    disconnectingClient.hooks.onDownload = () => {
      connected = false;
    };
    const disconnecting = new GoogleDriveCloudSummaryReader({
      client: disconnectingClient,
      isConnected: () => connected,
    });
    await expect(disconnecting.getSummary()).resolves.toEqual({
      status: "error",
      reason: "disconnected",
    });
  });

  it("uses the real Drive API client read-only and never exposes access tokens in results", async () => {
    const accessToken = "ya29.secret-access-token-never-exposed";
    const snapshot = snapshotText("device-a", [
      makeBook("book-1", "Middlemarch", "George Eliot", { deviceId: "device-a" }),
    ]);
    const folderIdByQuery = (query: string): Array<Record<string, unknown>> => {
      if (query.includes("'appDataFolder' in parents")) {
        return [
          {
            id: "folder-tranquility",
            name: "Tranquility",
            mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
            parents: ["appDataFolder"],
          },
        ];
      }
      if (query.includes("'folder-tranquility' in parents")) {
        return [
          {
            id: "folder-devices",
            name: "devices",
            mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
            parents: ["folder-tranquility"],
          },
        ];
      }
      if (query.includes("'folder-devices' in parents")) {
        return [
          {
            id: "file-device-a",
            name: "device-a.json",
            mimeType: "application/json",
            parents: ["folder-devices"],
          },
        ];
      }
      return [];
    };
    const requests: Array<{ method: string; url: URL; authorization: string | null }> = [];
    const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url,
      );
      const headers = new Headers(init?.headers);
      requests.push({
        method: init?.method ?? "GET",
        url,
        authorization: headers.get("Authorization"),
      });
      if (url.pathname.endsWith("/drive/v3/files/file-device-a")) {
        return new Response(snapshot, {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      const query = url.searchParams.get("q") ?? "";
      return new Response(JSON.stringify({ files: folderIdByQuery(query) }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const client = new GoogleDriveApiClient({
      getAccessToken: async () => accessToken,
      fetch: fetchFn,
      retryDelayMs: 0,
    });
    const lister = new GoogleDriveCloudSummaryReader({
      client,
      isConnected: () => true,
    });

    const result: CloudSummaryResult = await lister.getSummary();

    expect(result).toEqual({
      status: "ready",
      summary: { books: 1, voices: 0 },
    });
    expect(JSON.stringify(result)).not.toContain(accessToken);
    expect(requests.length).toBe(4);
    for (const request of requests) {
      expect(request.method).toBe("GET");
      expect(request.authorization).toBe(`Bearer ${accessToken}`);
      if (request.url.pathname === "/drive/v3/files") {
        expect(request.url.searchParams.get("spaces")).toBe("appDataFolder");
      }
    }
  });

  it("maps access-token error codes safely without writes", async () => {
    const tokenCases: Array<{ code: GoogleDriveAccessTokenErrorCode; reason: string }> = [
      { code: "not-connected", reason: "disconnected" },
      { code: "offline", reason: "offline" },
      { code: "refresh-failed", reason: "auth" },
      { code: "token-storage", reason: "auth" },
      { code: "invalid-response", reason: "auth" },
    ];
    for (const entry of tokenCases) {
      const client = new FakeGoogleDriveClient();
      client.failNext("list", new GoogleDriveAccessTokenError(entry.code, "token failure"));
      const lister = new GoogleDriveCloudSummaryReader({ client, isConnected: () => true });
      await expect(lister.getSummary()).resolves.toEqual({
        status: "error",
        reason: entry.reason,
      });
      expect(client.count("createFolder")).toBe(0);
      expect(client.count("upload")).toBe(0);
      expect(client.count("update")).toBe(0);
    }
  });

  it("maps real token auth failures without leaking the token", async () => {
    const accessToken = "ya29.auth-failure-token-never-exposed";
    const fetchFn = vi.fn(async () => new Response("{}", { status: 401 }));
    const client = new GoogleDriveApiClient({
      getAccessToken: async () => accessToken,
      fetch: fetchFn,
      retryDelayMs: 0,
    });
    const lister = new GoogleDriveCloudSummaryReader({
      client,
      isConnected: () => true,
    });

    const result = await lister.getSummary();

    expect(result).toEqual({ status: "error", reason: "auth" });
    expect(JSON.stringify(result)).not.toContain(accessToken);
  });
});
