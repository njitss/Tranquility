import { describe, expect, it, vi } from "vitest";
import {
  GOOGLE_DRIVE_FOLDER_MIME_TYPE,
  GoogleDriveApiClient,
  GoogleDriveApiError,
} from "../src/main/core/google-drive-api.js";
import { GoogleDriveAccessTokenError } from "../src/main/core/google-drive-oauth.js";

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  let resolveDelay!: () => void;
  let rejectDelay!: (error: unknown) => void;
  const promise = new Promise<void>((resolve, reject) => {
    resolveDelay = resolve;
    rejectDelay = reject;
  });
  let timer: ReturnType<typeof setTimeout> | null = null;
  const onAbort = () => {
    if (timer !== null) clearTimeout(timer);
    rejectDelay(new DOMException("Aborted", "AbortError"));
  };
  if (signal?.aborted) {
    onAbort();
    return promise;
  }
  timer = setTimeout(() => {
    signal?.removeEventListener("abort", onAbort);
    resolveDelay();
  }, ms);
  signal?.addEventListener("abort", onAbort, { once: true });
  return promise;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const FILE_RESPONSE = {
  id: "file-1",
  name: "Tranquility",
  mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
  parents: ["appDataFolder"],
};

describe("GoogleDriveApiClient", () => {
  it("lists non-trashed children with escaped queries, appDataFolder scope, and pagination", async () => {
    const urls: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      urls.push(url.toString());
      if (!url.searchParams.get("pageToken")) {
        return jsonResponse({
          files: [
            FILE_RESPONSE,
            { id: "trashed", name: "Old", mimeType: "text/plain", trashed: true },
          ],
          nextPageToken: "page-2",
        });
      }
      return jsonResponse({
        files: [{ id: "file-2", name: "Second", mimeType: "text/plain", parents: ["folder"] }],
      });
    });
    const client = new GoogleDriveApiClient({
      getAccessToken: async () => "access-token",
      fetch: fetchMock,
    });

    const files = await client.listChildren("appDataFolder", {
      name: "O'Reilly\\file",
      mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
    });

    expect(files.map((file) => file.id)).toEqual(["file-1", "file-2"]);
    expect(urls).toHaveLength(2);
    const first = new URL(urls[0] ?? "");
    expect(first.pathname).toBe("/drive/v3/files");
    expect(first.searchParams.get("spaces")).toBe("appDataFolder");
    expect(first.searchParams.get("q")).toContain("'appDataFolder' in parents");
    expect(first.searchParams.get("q")).toContain("trashed = false");
    expect(first.searchParams.get("q")).toContain("name = 'O\\'Reilly\\\\file'");
    expect(first.searchParams.get("q")).toContain(`mimeType = '${GOOGLE_DRIVE_FOLDER_MIME_TYPE}'`);
    expect(first.searchParams.get("supportsAllDrives")).toBe("false");
    expect(first.searchParams.get("fields")).toContain("files(id,name,mimeType,parents,trashed)");
    expect(new URL(urls[1] ?? "").searchParams.get("pageToken")).toBe("page-2");
  });

  it("creates folders, uploads and updates multipart files, and downloads bytes", async () => {
    const requests: Array<{ url: URL; method: string; headers: Headers; body: unknown }> = [];
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      const method = init?.method ?? "GET";
      requests.push({ url, method, headers, body: init?.body });
      if (method === "POST" && url.pathname === "/drive/v3/files") {
        return jsonResponse(FILE_RESPONSE);
      }
      if (method === "POST" && url.pathname === "/upload/drive/v3/files") {
        return jsonResponse({ ...FILE_RESPONSE, id: "uploaded-1", name: "snapshot.json" });
      }
      if (method === "PATCH" && url.pathname === "/upload/drive/v3/files/file-1") {
        return jsonResponse({ ...FILE_RESPONSE, id: "file-1", name: "snapshot.json" });
      }
      if (method === "GET" && url.pathname === "/drive/v3/files/blob-1") {
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
      }
      return jsonResponse({ error: { code: 404 } }, 404);
    });
    const client = new GoogleDriveApiClient({
      getAccessToken: async () => "access-token",
      fetch: fetchMock,
      baseUrl: "https://drive.example.test/",
      uploadBaseUrl: "https://upload.example.test/",
    });

    const folder = await client.createFolder("appDataFolder", "Tranquility");
    expect(folder.id).toBe("file-1");
    const createRequest = requests[0];
    expect(createRequest?.url.toString()).toContain("https://drive.example.test/drive/v3/files");
    expect(createRequest?.method).toBe("POST");
    expect(createRequest?.headers.get("Authorization")).toBe("Bearer access-token");
    expect(createRequest?.headers.get("Content-Type")).toContain("application/json");
    expect(JSON.parse(String(createRequest?.body))).toEqual({
      name: "Tranquility",
      mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
      parents: ["appDataFolder"],
    });

    const uploaded = await client.uploadFile({
      parentId: "devices-folder",
      name: "snapshot.json",
      mimeType: "application/json",
      bytes: new TextEncoder().encode('{"ok":true}'),
    });
    expect(uploaded.id).toBe("uploaded-1");
    const uploadRequest = requests[1];
    expect(uploadRequest?.url.origin).toBe("https://upload.example.test");
    expect(uploadRequest?.url.searchParams.get("uploadType")).toBe("multipart");
    expect(uploadRequest?.headers.get("Content-Type")).toMatch(/^multipart\/related; boundary=/);
    const uploadText = new TextDecoder().decode(uploadRequest?.body as Uint8Array);
    expect(uploadText).toContain('"name":"snapshot.json"');
    expect(uploadText).toContain('"parents":["devices-folder"]');
    expect(uploadText).toContain('{"ok":true}');

    const updated = await client.updateFile({
      fileId: "file-1",
      name: "snapshot.json",
      mimeType: "application/json",
      bytes: new TextEncoder().encode('{"version":2}'),
    });
    expect(updated.id).toBe("file-1");
    const updateRequest = requests[2];
    expect(updateRequest?.method).toBe("PATCH");
    expect(updateRequest?.url.pathname).toBe("/upload/drive/v3/files/file-1");
    const updateText = new TextDecoder().decode(updateRequest?.body as Uint8Array);
    expect(updateText).toContain('{"mimeType":"application/json","name":"snapshot.json"}');
    expect(updateText).toContain('{"version":2}');
    expect(updateText).not.toContain("parents");

    const bytes = await client.downloadFile("blob-1");
    expect([...bytes]).toEqual([1, 2, 3, 4]);
    const downloadRequest = requests[3];
    expect(downloadRequest?.url.searchParams.get("alt")).toBe("media");

    await expect(client.downloadFile("missing")).rejects.toMatchObject({
      name: "GoogleDriveApiError",
      kind: "not-found",
      code: "NOT_FOUND",
    });
  });

  it("uses resumable upload sessions for files above the configured threshold", async () => {
    const requests: Array<{ url: string; method: string; headers: Headers; body: unknown }> = [];
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const method = init?.method ?? "GET";
      requests.push({ url, method, headers, body: init?.body });
      if (method === "POST" && url.includes("uploadType=resumable")) {
        return new Response(null, {
          status: 200,
          headers: { Location: "https://upload.example.test/session-1" },
        });
      }
      if (method === "PATCH" && url.includes("uploadType=resumable")) {
        return new Response(null, {
          status: 200,
          headers: { Location: "https://upload.example.test/session-2" },
        });
      }
      if (method === "PUT" && url.endsWith("/session-1")) {
        return jsonResponse({ ...FILE_RESPONSE, id: "large-1", name: "large.epub" });
      }
      if (method === "PUT" && url.endsWith("/session-2")) {
        return jsonResponse({ ...FILE_RESPONSE, id: "file-1", name: "large.epub" });
      }
      return jsonResponse({ error: { code: 404 } }, 404);
    });
    const client = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: fetchMock,
      resumableThresholdBytes: 2,
      baseUrl: "https://drive.example.test",
      uploadBaseUrl: "https://upload.example.test",
    });

    const bytes = new TextEncoder().encode("large-payload");
    await expect(
      client.uploadFile({
        parentId: "blobs-folder",
        name: "large.epub",
        mimeType: "application/epub+zip",
        bytes,
      }),
    ).resolves.toMatchObject({ id: "large-1" });
    expect(requests[0]?.method).toBe("POST");
    expect(requests[0]?.url).toContain("/upload/drive/v3/files?");
    expect(requests[0]?.url).toContain("uploadType=resumable");
    expect(requests[0]?.headers.get("X-Upload-Content-Type")).toBe("application/epub+zip");
    expect(requests[0]?.headers.get("X-Upload-Content-Length")).toBe(String(bytes.byteLength));
    expect(JSON.parse(String(requests[0]?.body))).toEqual({
      name: "large.epub",
      mimeType: "application/epub+zip",
      parents: ["blobs-folder"],
    });
    expect(requests[1]?.method).toBe("PUT");
    expect(requests[1]?.url).toBe("https://upload.example.test/session-1");
    expect(requests[1]?.headers.get("Authorization")).toBe("Bearer token");
    expect(requests[1]?.body).toEqual(bytes);

    await expect(
      client.updateFile({
        fileId: "file-1",
        name: "large.epub",
        mimeType: "application/epub+zip",
        bytes,
      }),
    ).resolves.toMatchObject({ id: "file-1" });
    expect(requests[2]?.method).toBe("PATCH");
    expect(requests[2]?.url).toContain("/upload/drive/v3/files/file-1?");
    expect(requests[2]?.url).toContain("uploadType=resumable");
    expect(requests[3]?.method).toBe("PUT");
    expect(requests[3]?.url).toBe("https://upload.example.test/session-2");
  });

  it("uploads resumable files in 256 KiB chunks with per-chunk progress timeouts", async () => {
    const chunkSize = 256 * 1024;
    const bytes = new Uint8Array(chunkSize + 10).fill(65);
    let putCalls = 0;
    const contentRanges: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("uploadType=resumable") && init?.method === "POST") {
        return new Response(null, {
          status: 200,
          headers: { Location: "https://upload.example.test/session-chunks" },
        });
      }
      if (url.endsWith("/session-chunks") && init?.method === "PUT") {
        putCalls += 1;
        contentRanges.push(new Headers(init.headers).get("Content-Range") ?? "");
        const signal = init?.signal;
        await abortableDelay(30, signal);
        if (putCalls === 1) {
          return new Response(null, {
            status: 308,
            headers: { Range: `bytes=0-${chunkSize - 1}` },
          });
        }
        return jsonResponse({ ...FILE_RESPONSE, id: "chunked-file", name: "large.epub" });
      }
      return jsonResponse({ error: { code: 404 } }, 404);
    });
    const client = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: fetchMock,
      timeoutMs: 50,
      maxAttempts: 1,
      resumableThresholdBytes: 0,
      uploadBaseUrl: "https://upload.example.test",
    });
    vi.useFakeTimers();
    try {
      const upload = client.uploadFile({
        parentId: "parent",
        name: "large.epub",
        mimeType: "application/epub+zip",
        bytes,
      });
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(30);
      await vi.advanceTimersByTimeAsync(30);
      await expect(upload).resolves.toMatchObject({ id: "chunked-file" });
    } finally {
      vi.useRealTimers();
    }
    expect(putCalls).toBe(2);
    expect(contentRanges).toEqual([
      `bytes 0-${chunkSize - 1}/${bytes.byteLength}`,
      `bytes ${chunkSize}-${bytes.byteLength - 1}/${bytes.byteLength}`,
    ]);
  });

  it("resumes from server-confirmed Range bytes when a chunk is only partially accepted", async () => {
    const chunkSize = 256 * 1024;
    const totalBytes = chunkSize + 44 * 1024;
    const bytes = new Uint8Array(totalBytes);
    for (let index = 0; index < totalBytes; index += 1) {
      bytes[index] = index % 251;
    }
    const partialConfirmedEnd = chunkSize / 2 - 1;
    const requestRanges: string[] = [];
    const requestBodies: Uint8Array[] = [];
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("uploadType=resumable") && init?.method === "POST") {
        return new Response(null, {
          status: 200,
          headers: { Location: "https://upload.example.test/session-partial" },
        });
      }
      if (url.endsWith("/session-partial") && init?.method === "PUT") {
        const headers = new Headers(init.headers);
        requestRanges.push(headers.get("Content-Range") ?? "");
        const body = init.body as Uint8Array;
        requestBodies.push(new Uint8Array(body));
        if (requestRanges.length === 1) {
          return new Response(null, {
            status: 308,
            headers: { Range: `bytes=0-${partialConfirmedEnd}` },
          });
        }
        return jsonResponse({ ...FILE_RESPONSE, id: "resumed-file", name: "large.epub" });
      }
      return jsonResponse({ error: { code: 404 } }, 404);
    });
    const client = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: fetchMock,
      maxAttempts: 1,
      resumableThresholdBytes: 0,
      uploadBaseUrl: "https://upload.example.test",
    });

    await expect(
      client.uploadFile({
        parentId: "parent",
        name: "large.epub",
        mimeType: "application/epub+zip",
        bytes,
      }),
    ).resolves.toMatchObject({ id: "resumed-file" });
    expect(requestRanges).toEqual([
      `bytes 0-${chunkSize - 1}/${totalBytes}`,
      `bytes ${partialConfirmedEnd + 1}-${totalBytes - 1}/${totalBytes}`,
    ]);
    expect(Buffer.from(requestBodies[0]).equals(Buffer.from(bytes.subarray(0, chunkSize)))).toBe(
      true,
    );
    expect(
      Buffer.from(requestBodies[1]).equals(Buffer.from(bytes.subarray(partialConfirmedEnd + 1))),
    ).toBe(true);
    const confirmed = new Uint8Array(partialConfirmedEnd + 1 + requestBodies[1].length);
    confirmed.set(requestBodies[0].subarray(0, partialConfirmedEnd + 1), 0);
    confirmed.set(requestBodies[1], partialConfirmedEnd + 1);
    expect(Buffer.from(confirmed).equals(Buffer.from(bytes))).toBe(true);
  });

  it("queries final resumable upload status after a 308 Range confirms all bytes", async () => {
    const bytes = new TextEncoder().encode("complete");
    const uploadRequests: Array<{ range: string; bodyLength: number }> = [];
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("uploadType=resumable") && init?.method === "POST") {
        return new Response(null, {
          status: 200,
          headers: { Location: "https://upload.example.test/session-final-query" },
        });
      }
      if (url.endsWith("/session-final-query") && init?.method === "PUT") {
        const headers = new Headers(init.headers);
        const body = init.body as Uint8Array;
        uploadRequests.push({
          range: headers.get("Content-Range") ?? "",
          bodyLength: body?.byteLength ?? 0,
        });
        if (uploadRequests.length === 1) {
          return new Response(null, {
            status: 308,
            headers: { Range: `bytes=0-${bytes.byteLength - 1}` },
          });
        }
        return jsonResponse({ ...FILE_RESPONSE, id: "final-query-file", name: "large.epub" });
      }
      return jsonResponse({ error: { code: 404 } }, 404);
    });
    const client = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: fetchMock,
      maxAttempts: 1,
      resumableThresholdBytes: 0,
      uploadBaseUrl: "https://upload.example.test",
    });

    await expect(
      client.uploadFile({
        parentId: "parent",
        name: "large.epub",
        mimeType: "application/epub+zip",
        bytes,
      }),
    ).resolves.toMatchObject({ id: "final-query-file" });
    expect(uploadRequests).toEqual([
      {
        range: `bytes 0-${bytes.byteLength - 1}/${bytes.byteLength}`,
        bodyLength: bytes.byteLength,
      },
      { range: `bytes */${bytes.byteLength}`, bodyLength: 0 },
    ]);
  });

  it("fails safely when resumable 308 responses never confirm Range progress", async () => {
    let putCalls = 0;
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("uploadType=resumable") && init?.method === "POST") {
        return new Response(null, {
          status: 200,
          headers: { Location: "https://upload.example.test/session-stalled" },
        });
      }
      if (url.endsWith("/session-stalled") && init?.method === "PUT") {
        putCalls += 1;
        return new Response(null, { status: 308 });
      }
      return jsonResponse({ error: { code: 404 } }, 404);
    });
    const client = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: fetchMock,
      maxAttempts: 2,
      resumableThresholdBytes: 0,
      uploadBaseUrl: "https://upload.example.test",
    });

    await expect(
      client.uploadFile({
        parentId: "parent",
        name: "large.epub",
        mimeType: "application/epub+zip",
        bytes: new TextEncoder().encode("stalled"),
      }),
    ).rejects.toMatchObject({
      name: "GoogleDriveApiError",
      kind: "invalid",
      code: "UPLOAD_STALLED",
    });
    expect(putCalls).toBe(2);
  });

  it("rejects malformed resumable upload Range headers", async () => {
    let putCalls = 0;
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("uploadType=resumable") && init?.method === "POST") {
        return new Response(null, {
          status: 200,
          headers: { Location: "https://upload.example.test/session-invalid-range" },
        });
      }
      if (url.endsWith("/session-invalid-range") && init?.method === "PUT") {
        putCalls += 1;
        return new Response(null, {
          status: 308,
          headers: { Range: "bytes=0-1,2-3" },
        });
      }
      return jsonResponse({ error: { code: 404 } }, 404);
    });
    const client = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: fetchMock,
      maxAttempts: 1,
      resumableThresholdBytes: 0,
      uploadBaseUrl: "https://upload.example.test",
    });

    await expect(
      client.uploadFile({
        parentId: "parent",
        name: "large.epub",
        mimeType: "application/epub+zip",
        bytes: new TextEncoder().encode("invalid-range"),
      }),
    ).rejects.toMatchObject({
      name: "GoogleDriveApiError",
      kind: "invalid",
      code: "INVALID_UPLOAD_RANGE",
    });
    expect(putCalls).toBe(1);
  });

  it("refreshes the access token once on 401 and retries throttled/5xx responses", async () => {
    const tokens = vi.fn().mockResolvedValueOnce("token-1").mockResolvedValueOnce("token-2");
    const authHeaders: string[] = [];
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async (_input: string | URL, init?: RequestInit) => {
        authHeaders.push(new Headers(init?.headers).get("Authorization") ?? "");
        return jsonResponse({ error: { code: 401 } }, 401);
      })
      .mockImplementationOnce(async (_input: string | URL, init?: RequestInit) => {
        authHeaders.push(new Headers(init?.headers).get("Authorization") ?? "");
        return jsonResponse({ files: [] });
      });
    const client = new GoogleDriveApiClient({
      getAccessToken: tokens,
      fetch: fetchMock,
      sleep: async () => undefined,
    });

    await expect(client.listChildren("appDataFolder")).resolves.toEqual([]);
    expect(tokens).toHaveBeenCalledTimes(2);
    expect(tokens).toHaveBeenNthCalledWith(2, { forceRefresh: true });
    expect(authHeaders).toEqual(["Bearer token-1", "Bearer token-2"]);

    const secondFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(jsonResponse({ files: [FILE_RESPONSE] }));
    const sleeps: number[] = [];
    const retryingClient = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: secondFetch,
      maxAttempts: 3,
      retryDelayMs: 50,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    await expect(retryingClient.listChildren("appDataFolder")).resolves.toHaveLength(1);
    expect(sleeps).toEqual([50, 100]);

    const alwaysThrottled = vi.fn(async () => new Response("", { status: 429 }));
    const throttledClient = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: alwaysThrottled,
      maxAttempts: 2,
      retryDelayMs: 0,
      sleep: async () => undefined,
    });
    await expect(throttledClient.listChildren("appDataFolder")).rejects.toMatchObject({
      kind: "rate-limit",
      code: "RATE_LIMITED",
    });
    expect(alwaysThrottled).toHaveBeenCalledTimes(2);
  });

  it("maps timeout, network, and token failures into safe Drive errors", async () => {
    const hangingFetch = vi.fn(
      (_input: string | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );
    const timeoutClient = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: hangingFetch,
      timeoutMs: 5,
      maxAttempts: 1,
    });
    await expect(timeoutClient.listChildren("appDataFolder")).rejects.toMatchObject({
      kind: "timeout",
      code: "ETIMEDOUT",
    });

    const networkClient = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: vi.fn(async () => {
        throw new TypeError("offline");
      }),
      maxAttempts: 1,
    });
    await expect(networkClient.listChildren("appDataFolder")).rejects.toMatchObject({
      kind: "unavailable",
      code: "NETWORK",
    });

    const offlineTokenClient = new GoogleDriveApiClient({
      getAccessToken: async () => {
        throw new GoogleDriveAccessTokenError("offline", "offline");
      },
      fetch: vi.fn(),
    });
    await expect(offlineTokenClient.listChildren("appDataFolder")).rejects.toMatchObject({
      kind: "unavailable",
      code: "OFFLINE",
    });

    const refreshFailedClient = new GoogleDriveApiClient({
      getAccessToken: async () => {
        throw new GoogleDriveAccessTokenError("refresh-failed", "refresh failed");
      },
      fetch: vi.fn(),
    });
    await expect(refreshFailedClient.listChildren("appDataFolder")).rejects.toMatchObject({
      kind: "auth",
      code: "REFRESH-FAILED",
    });
  });

  it("throws when a 401 persists after forced refresh without looping", async () => {
    const tokens = vi.fn(async () => "token");
    const fetchMock = vi.fn(async () => new Response("", { status: 401 }));
    const client = new GoogleDriveApiClient({
      getAccessToken: tokens,
      fetch: fetchMock,
    });
    await expect(client.listChildren("appDataFolder")).rejects.toBeInstanceOf(GoogleDriveApiError);
    expect(tokens).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries Drive 403 rate limits but treats other 403 responses as permission failures", async () => {
    for (const reason of ["userRateLimitExceeded", "rate_limit_exceeded", "dailyLimitExceeded"]) {
      const sleeps: number[] = [];
      let calls = 0;
      const rateLimitedFetch = vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          return jsonResponse(
            {
              error: {
                code: 403,
                errors: [{ reason, message: "Slow down" }],
              },
            },
            403,
          );
        }
        return jsonResponse({ files: [FILE_RESPONSE] });
      });
      const retryingClient = new GoogleDriveApiClient({
        getAccessToken: async () => "token",
        fetch: rateLimitedFetch,
        maxAttempts: 2,
        retryDelayMs: 10,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      });
      await expect(retryingClient.listChildren("appDataFolder")).resolves.toHaveLength(1);
      expect(rateLimitedFetch).toHaveBeenCalledTimes(2);
      expect(sleeps).toEqual([10]);
    }

    const forbiddenFetch = vi.fn(async () =>
      jsonResponse(
        {
          error: {
            code: 403,
            errors: [{ reason: "forbidden", message: "No access" }],
          },
        },
        403,
      ),
    );
    const forbiddenClient = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: forbiddenFetch,
      maxAttempts: 2,
    });
    await expect(forbiddenClient.listChildren("appDataFolder")).rejects.toMatchObject({
      name: "GoogleDriveApiError",
      kind: "permission",
      code: "FORBIDDEN",
    });
    expect(forbiddenFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects resumable upload session locations from another origin or plaintext HTTP", async () => {
    for (const location of [
      "https://evil.example.test/session-1",
      "http://upload.example.test/session-1",
    ]) {
      const fetchMock = vi.fn(async () => {
        return new Response(null, { status: 200, headers: { Location: location } });
      });
      const client = new GoogleDriveApiClient({
        getAccessToken: async () => "token",
        fetch: fetchMock,
        resumableThresholdBytes: 0,
        baseUrl: "https://drive.example.test",
        uploadBaseUrl: "https://upload.example.test",
      });
      await expect(
        client.uploadFile({
          parentId: "parent",
          name: "large.epub",
          mimeType: "application/epub+zip",
          bytes: new TextEncoder().encode("bytes"),
        }),
      ).rejects.toMatchObject({
        name: "GoogleDriveApiError",
        kind: "invalid",
        code: "INVALID_UPLOAD_SESSION",
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it("bounds response body reads with timeout and external abort", async () => {
    const hangingBodyFetch = vi.fn(async (_input: string | URL, init?: RequestInit) => {
      const signal = init?.signal;
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        arrayBuffer: () =>
          new Promise<ArrayBuffer>((_resolve, reject) => {
            if (signal?.aborted) {
              reject(new DOMException("Aborted", "AbortError"));
              return;
            }
            signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          }),
      } as unknown as Response;
    });
    const timeoutClient = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: hangingBodyFetch,
      timeoutMs: 5,
      maxAttempts: 1,
    });
    await expect(timeoutClient.downloadFile("file-1")).rejects.toMatchObject({
      name: "GoogleDriveApiError",
      kind: "timeout",
      code: "ETIMEDOUT",
    });

    let bodyFetchStarted!: () => void;
    const bodyFetchStartedPromise = new Promise<void>((resolve) => {
      bodyFetchStarted = resolve;
    });
    const abortableBodyFetch = vi.fn(async (_input: string | URL, init?: RequestInit) => {
      const signal = init?.signal;
      bodyFetchStarted();
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        arrayBuffer: () =>
          new Promise<ArrayBuffer>((_resolve, reject) => {
            if (signal?.aborted) {
              reject(new DOMException("Aborted", "AbortError"));
              return;
            }
            signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          }),
      } as unknown as Response;
    });
    const abortableClient = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: abortableBodyFetch,
      timeoutMs: 5_000,
      maxAttempts: 1,
    });
    const controller = new AbortController();
    const download = abortableClient.downloadFile("file-1", { signal: controller.signal });
    await bodyFetchStartedPromise;
    controller.abort();
    await expect(download).rejects.toMatchObject({
      name: "GoogleDriveApiError",
      kind: "unavailable",
      code: "ABORTED",
    });
  });

  it("uses an inactivity timeout so slow but progressing response bodies complete", async () => {
    const chunkCount = 5;
    const slowBodyFetch = vi.fn(async (_input: string | URL, init?: RequestInit) => {
      const signal = init?.signal;
      let chunksRead = 0;
      const encoder = new TextEncoder();
      const reader = {
        read: () =>
          abortableDelay(40, signal).then(() => {
            if (chunksRead < chunkCount) {
              chunksRead += 1;
              return { done: false, value: encoder.encode("chunk") };
            }
            return { done: true, value: undefined };
          }),
        releaseLock: () => undefined,
      };
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        body: { getReader: () => reader },
      } as unknown as Response;
    });
    const client = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: slowBodyFetch,
      timeoutMs: 150,
      maxAttempts: 1,
    });
    vi.useFakeTimers();
    try {
      const download = client.downloadFile("file-1");
      await vi.advanceTimersByTimeAsync(0);
      for (let i = 0; i < chunkCount + 1; i += 1) {
        await vi.advanceTimersByTimeAsync(40);
      }
      const bytes = await download;
      expect(new TextDecoder().decode(bytes)).toBe("chunk".repeat(chunkCount));
    } finally {
      vi.useRealTimers();
    }
  });

  it("aborts retry backoff waits when the request signal aborts", async () => {
    let sleepStarted!: () => void;
    const sleepStartedPromise = new Promise<void>((resolve) => {
      sleepStarted = resolve;
    });
    const fetchMock = vi.fn(async () => new Response("", { status: 429 }));
    const client = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: fetchMock,
      maxAttempts: 2,
      retryDelayMs: 50,
      sleep: async () => {
        sleepStarted();
        await new Promise<void>(() => {});
      },
    });
    const controller = new AbortController();
    const pending = client.listChildren("appDataFolder", { signal: controller.signal });
    await sleepStartedPromise;
    controller.abort();
    await expect(pending).rejects.toMatchObject({
      name: "GoogleDriveApiError",
      kind: "unavailable",
      code: "ABORTED",
    });
  });
  it("maps nonstandard statuses, malformed bodies, pagination loops, token errors, Retry-After dates, and error-reason variants", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("bad request", { status: 400 }))
      .mockResolvedValueOnce(new Response("teapot", { status: 418 }))
      .mockResolvedValueOnce(new Response("not-json", { status: 200 }))
      .mockResolvedValueOnce(jsonResponse({ files: "invalid-shape" }, 200));
    const client = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: fetchMock,
      maxAttempts: 1,
    });
    await expect(client.listChildren("appDataFolder")).rejects.toMatchObject({
      kind: "invalid",
      code: "BAD_REQUEST",
    });
    await expect(client.listChildren("appDataFolder")).rejects.toMatchObject({
      kind: "unavailable",
      code: "HTTP_418",
    });
    await expect(client.listChildren("appDataFolder")).rejects.toMatchObject({
      kind: "invalid",
      code: "INVALID_JSON",
    });
    await expect(client.listChildren("appDataFolder")).rejects.toMatchObject({
      kind: "invalid",
      code: "INVALID_RESPONSE",
    });

    const bodylessBytes = new TextEncoder().encode(JSON.stringify({ files: [FILE_RESPONSE] }));
    const bodylessResponse = {
      ok: true,
      status: 200,
      headers: new Headers(),
      body: null,
      arrayBuffer: async () => bodylessBytes.buffer,
    } as unknown as Response;
    const bodylessClient = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: vi.fn<typeof fetch>(async () => bodylessResponse),
      maxAttempts: 1,
    });
    await expect(bodylessClient.listChildren("appDataFolder")).resolves.toEqual([FILE_RESPONSE]);

    const loopFetch = vi.fn<typeof fetch>(async () =>
      jsonResponse({ files: [], nextPageToken: "repeated-token" }),
    );
    const loopClient = new GoogleDriveApiClient({
      getAccessToken: async () => "token",
      fetch: loopFetch,
      maxAttempts: 1,
    });
    await expect(loopClient.listChildren("appDataFolder")).rejects.toMatchObject({
      kind: "invalid",
      code: "PAGINATION_LOOP",
    });

    const genericTokenClient = new GoogleDriveApiClient({
      getAccessToken: async () => {
        throw new Error("token subsystem exploded");
      },
      fetch: vi.fn(),
    });
    await expect(genericTokenClient.listChildren("appDataFolder")).rejects.toMatchObject({
      kind: "auth",
      code: "TOKEN_UNAVAILABLE",
    });

    const futureRetryDate = new Date(Date.now() + 5 * 60_000).toUTCString();
    const retryCases: Array<{ header: string; expectedDelays: number[] }> = [
      { header: futureRetryDate, expectedDelays: [60_000] },
      { header: "5", expectedDelays: [5_000] },
      { header: "not-a-date", expectedDelays: [] },
    ];
    for (const retryCase of retryCases) {
      const sleeps: number[] = [];
      const retryFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          new Response("", { status: 429, headers: { "Retry-After": retryCase.header } }),
        )
        .mockResolvedValueOnce(jsonResponse({ files: [] }));
      const retryClient = new GoogleDriveApiClient({
        getAccessToken: async () => "token",
        fetch: retryFetch,
        maxAttempts: 2,
        retryDelayMs: 0,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      });
      await expect(retryClient.listChildren("appDataFolder")).resolves.toEqual([]);
      expect(sleeps).toEqual(retryCase.expectedDelays);
    }

    const forbiddenCases: Array<{ body: string; kind: string }> = [
      { body: "not-json", kind: "permission" },
      {
        body: JSON.stringify({ error: { details: [null, { reason: "rateLimitExceeded" }] } }),
        kind: "rate-limit",
      },
      { body: JSON.stringify({ error: { status: "resourceExhausted" } }), kind: "rate-limit" },
      {
        body: JSON.stringify({ error: { reason: "insufficientPermissions" } }),
        kind: "permission",
      },
      { body: JSON.stringify(null), kind: "permission" },
    ];
    for (const entry of forbiddenCases) {
      const forbiddenFetch = vi.fn<typeof fetch>(
        async () =>
          new Response(entry.body, {
            status: 403,
            headers: { "Content-Type": "application/json" },
          }),
      );
      const forbiddenClient = new GoogleDriveApiClient({
        getAccessToken: async () => "token",
        fetch: forbiddenFetch,
        maxAttempts: 1,
      });
      await expect(forbiddenClient.listChildren("appDataFolder")).rejects.toMatchObject({
        kind: entry.kind,
      });
    }
  });
});
