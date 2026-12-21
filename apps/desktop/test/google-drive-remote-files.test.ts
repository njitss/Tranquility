import { describe, expect, it, vi } from "vitest";
import {
  GOOGLE_DRIVE_FOLDER_MIME_TYPE,
  GoogleDriveApiClient,
  GoogleDriveApiError,
} from "../src/main/core/google-drive-api.js";
import {
  GoogleDriveAccessTokenError,
  type GoogleDriveAccessTokenErrorCode,
} from "../src/main/core/google-drive-oauth.js";
import { GoogleDriveRemoteFilesLister } from "../src/main/core/google-drive-remote-files.js";
import { FakeGoogleDriveClient } from "./helpers/fake-google-drive.js";

const DEVICES_PATH = ["Tranquility", "devices"];
const EPUBS_PATH = ["Tranquility", "blobs", "epubs"];
const COVERS_PATH = ["Tranquility", "blobs", "covers"];

describe("GoogleDriveRemoteFilesLister", () => {
  it("lists the canonical appDataFolder layout deterministically without remote writes", async () => {
    const client = new FakeGoogleDriveClient();
    client.seedFile(DEVICES_PATH, "device-b.json", "{}");
    client.seedFile(DEVICES_PATH, "device-a.json", "{}");
    client.seedFile(EPUBS_PATH, `${"a".repeat(64)}.epub`, "epub");
    client.seedFile(COVERS_PATH, `${"b".repeat(64)}.png`, "cover");
    const lister = new GoogleDriveRemoteFilesLister({
      client,
      isConnected: () => true,
    });

    const result = await lister.listFiles();

    expect(result).toEqual({
      status: "listed",
      files: [
        { path: `Tranquility/blobs/covers/${"b".repeat(64)}.png` },
        { path: `Tranquility/blobs/epubs/${"a".repeat(64)}.epub` },
        { path: "Tranquility/devices/device-a.json" },
        { path: "Tranquility/devices/device-b.json" },
      ],
    });
    expect(client.count("createFolder")).toBe(0);
    expect(client.count("upload")).toBe(0);
    expect(client.count("update")).toBe(0);
    expect(client.count("download")).toBe(0);
    expect(client.count("list")).toBeGreaterThan(0);
  });

  it("lists nested folders and ignores trashed items without creating missing layout folders", async () => {
    const client = new FakeGoogleDriveClient();
    client.seedFile([...DEVICES_PATH, "archive"], "old.json", "{}");
    client.seedFile(DEVICES_PATH, "trashed.json", "{}", { trashed: true });
    client.seedFile([...COVERS_PATH, "trashed-folder"], "hidden.png", "x", {
      trashed: true,
    });
    client.items.set("trashed-folder-placeholder", {
      id: "trashed-folder-placeholder",
      parentId: "appDataFolder",
      name: "Deleted",
      mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
      bytes: new Uint8Array(),
      trashed: true,
    });
    const missing = new FakeGoogleDriveClient();
    const lister = new GoogleDriveRemoteFilesLister({
      client,
      isConnected: () => true,
    });

    await expect(lister.listFiles()).resolves.toEqual({
      status: "listed",
      files: [{ path: "Tranquility/devices/archive/old.json" }],
    });
    expect(client.count("createFolder")).toBe(0);

    const missingLister = new GoogleDriveRemoteFilesLister({
      client: missing,
      isConnected: () => true,
    });
    await expect(missingLister.listFiles()).resolves.toEqual({
      status: "listed",
      files: [],
    });
    expect(missing.count("createFolder")).toBe(0);
    expect(missing.count("list")).toBe(1);
  });

  it("returns a calm empty list when Tranquility subfolders are missing", async () => {
    const client = new FakeGoogleDriveClient();
    client.seedFolderPath(["Tranquility"]);
    const lister = new GoogleDriveRemoteFilesLister({
      client,
      isConnected: () => true,
    });

    await expect(lister.listFiles()).resolves.toEqual({ status: "listed", files: [] });
    expect(client.count("createFolder")).toBe(0);
  });

  it("maps auth, permission, offline, timeout, cancelled, disconnected, and generic errors safely", async () => {
    const cases: Array<{
      error: unknown;
      reason: string;
    }> = [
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
      const lister = new GoogleDriveRemoteFilesLister({
        client,
        isConnected: () => true,
      });
      await expect(lister.listFiles()).resolves.toEqual({ status: "error", reason });
      expect(client.count("createFolder")).toBe(0);
      expect(client.count("upload")).toBe(0);
      expect(client.count("update")).toBe(0);
      expect(client.count("download")).toBe(0);
    }

    const disconnectedClient = new FakeGoogleDriveClient();
    const disconnected = new GoogleDriveRemoteFilesLister({
      client: disconnectedClient,
      isConnected: () => false,
    });
    await expect(disconnected.listFiles()).resolves.toEqual({
      status: "error",
      reason: "disconnected",
    });
    expect(disconnectedClient.count("list")).toBe(0);
  });

  it("honors cancellation and disconnect while listing safely", async () => {
    const cancelledClient = new FakeGoogleDriveClient();
    const controller = new AbortController();
    controller.abort();
    const cancelled = new GoogleDriveRemoteFilesLister({
      client: cancelledClient,
      isConnected: () => true,
    });
    await expect(cancelled.listFiles({ signal: controller.signal })).resolves.toEqual({
      status: "error",
      reason: "cancelled",
    });
    expect(cancelledClient.count("list")).toBe(0);

    const abortingClient = new FakeGoogleDriveClient();
    const abortController = new AbortController();
    abortingClient.hooks.onList = () => {
      abortController.abort();
    };
    const aborting = new GoogleDriveRemoteFilesLister({
      client: abortingClient,
      isConnected: () => true,
    });
    await expect(aborting.listFiles({ signal: abortController.signal })).resolves.toEqual({
      status: "error",
      reason: "cancelled",
    });

    let connected = true;
    const disconnectingClient = new FakeGoogleDriveClient();
    disconnectingClient.hooks.onList = () => {
      connected = false;
    };
    const disconnecting = new GoogleDriveRemoteFilesLister({
      client: disconnectingClient,
      isConnected: () => connected,
    });
    await expect(disconnecting.listFiles()).resolves.toEqual({
      status: "error",
      reason: "disconnected",
    });
  });

  it("uses the real Drive API client read-only and never exposes access tokens in results", async () => {
    const accessToken = "ya29.secret-access-token-never-exposed";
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
    const lister = new GoogleDriveRemoteFilesLister({
      client,
      isConnected: () => true,
    });

    const result = await lister.listFiles();

    expect(result).toEqual({
      status: "listed",
      files: [{ path: "Tranquility/devices/device-a.json" }],
    });
    expect(JSON.stringify(result)).not.toContain(accessToken);
    expect(requests.length).toBe(3);
    for (const request of requests) {
      expect(request.method).toBe("GET");
      expect(request.url.pathname).toBe("/drive/v3/files");
      expect(request.url.searchParams.get("spaces")).toBe("appDataFolder");
      expect(request.authorization).toBe(`Bearer ${accessToken}`);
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
    const lister = new GoogleDriveRemoteFilesLister({
      client,
      isConnected: () => true,
    });

    const result = await lister.listFiles();

    expect(result).toEqual({ status: "error", reason: "auth" });
    expect(JSON.stringify(result)).not.toContain(accessToken);
  });
  it("maps access-token error codes, deduplicates weird remote entries, and handles post-scan cancellation or disconnect", async () => {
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
      const lister = new GoogleDriveRemoteFilesLister({ client, isConnected: () => true });
      await expect(lister.listFiles()).resolves.toEqual({ status: "error", reason: entry.reason });
    }

    const client = new FakeGoogleDriveClient();
    const root = client.seedFolderPath(["Tranquility"]);
    client.items.set("dup-file-a", {
      id: "dup-file-a",
      parentId: root.id,
      name: "same.txt",
      mimeType: "text/plain",
      bytes: new Uint8Array(),
      trashed: false,
    });
    client.items.set("dup-file-b", {
      id: "dup-file-b",
      parentId: root.id,
      name: "same.txt",
      mimeType: "text/plain",
      bytes: new Uint8Array(),
      trashed: false,
    });
    client.items.set("empty-name", {
      id: "empty-name",
      parentId: root.id,
      name: "",
      mimeType: "text/plain",
      bytes: new Uint8Array(),
      trashed: false,
    });
    client.items.set("dup-folder-a", {
      id: "dup-folder-a",
      parentId: root.id,
      name: "Repeat",
      mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
      bytes: new Uint8Array(),
      trashed: false,
    });
    client.items.set("dup-folder-b", {
      id: "dup-folder-b",
      parentId: root.id,
      name: "Repeat",
      mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
      bytes: new Uint8Array(),
      trashed: false,
    });
    client.items.set("cycle-child", {
      id: root.id,
      parentId: root.id,
      name: "Cycle",
      mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
      bytes: new Uint8Array(),
      trashed: false,
    });
    await expect(
      new GoogleDriveRemoteFilesLister({ client, isConnected: () => true }).listFiles(),
    ).resolves.toEqual({
      status: "listed",
      files: [{ path: "Tranquility/same.txt" }],
    });

    const inner = new FakeGoogleDriveClient();
    inner.items.set("root-file", {
      id: "root-file",
      parentId: "appDataFolder",
      name: "file.txt",
      mimeType: "text/plain",
      bytes: new Uint8Array(),
      trashed: false,
    });
    const abortController = new AbortController();
    let listCalls = 0;
    const abortingClient = {
      listChildren: async (...args: Parameters<FakeGoogleDriveClient["listChildren"]>) => {
        listCalls += 1;
        const result = await inner.listChildren(...args);
        abortController.abort();
        return result;
      },
    } as unknown as FakeGoogleDriveClient;
    await expect(
      new GoogleDriveRemoteFilesLister({
        client: abortingClient,
        isConnected: () => true,
      }).listFiles({ signal: abortController.signal }),
    ).resolves.toEqual({ status: "error", reason: "cancelled" });
    expect(listCalls).toBe(1);

    let connected = true;
    const disconnectingClient = {
      listChildren: async () => {
        connected = false;
        throw new Error("lost connection");
      },
    } as unknown as FakeGoogleDriveClient;
    await expect(
      new GoogleDriveRemoteFilesLister({
        client: disconnectingClient,
        isConnected: () => connected,
      }).listFiles(),
    ).resolves.toEqual({ status: "error", reason: "disconnected" });
  });
});
