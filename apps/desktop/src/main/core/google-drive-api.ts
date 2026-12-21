import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { FetchLike } from "./google-drive-oauth.js";
import { GoogleDriveAccessTokenError } from "./google-drive-oauth.js";

export const GOOGLE_DRIVE_FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";
export const DEFAULT_GOOGLE_DRIVE_BASE_URL = "https://www.googleapis.com";
export const DEFAULT_GOOGLE_DRIVE_UPLOAD_BASE_URL = "https://www.googleapis.com";

export interface GoogleDriveFile {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  trashed?: boolean;
}

export interface GoogleDriveRequestOptions {
  signal?: AbortSignal;
}

export interface GoogleDriveListOptions extends GoogleDriveRequestOptions {
  name?: string;
  mimeType?: string;
}

export interface GoogleDriveUploadRequest extends GoogleDriveRequestOptions {
  parentId: string;
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface GoogleDriveUpdateRequest extends GoogleDriveRequestOptions {
  fileId: string;
  name?: string;
  mimeType: string;
  bytes: Uint8Array;
}

/**
 * Minimal Drive v3 surface scoped to the appDataFolder remote layout. Deletion
 * of remote Tranquility data is intentionally absent.
 */
export interface GoogleDriveClient {
  listChildren(parentId: string, options?: GoogleDriveListOptions): Promise<GoogleDriveFile[]>;
  createFolder(
    parentId: string,
    name: string,
    options?: GoogleDriveRequestOptions,
  ): Promise<GoogleDriveFile>;
  uploadFile(request: GoogleDriveUploadRequest): Promise<GoogleDriveFile>;
  updateFile(request: GoogleDriveUpdateRequest): Promise<GoogleDriveFile>;
  downloadFile(fileId: string, options?: GoogleDriveRequestOptions): Promise<Uint8Array>;
}

export type GoogleDriveApiErrorKind =
  | "auth"
  | "permission"
  | "timeout"
  | "unavailable"
  | "rate-limit"
  | "not-found"
  | "invalid"
  | "write-failed";

export class GoogleDriveApiError extends Error {
  readonly kind: GoogleDriveApiErrorKind;
  readonly code: string;
  readonly status?: number;

  constructor(kind: GoogleDriveApiErrorKind, code: string, message: string, status?: number) {
    super(message);
    this.name = "GoogleDriveApiError";
    this.kind = kind;
    this.code = code;
    if (status !== undefined) {
      this.status = status;
    }
  }
}

export interface GoogleDriveApiClientOptions {
  getAccessToken: (options?: { forceRefresh?: boolean; signal?: AbortSignal }) => Promise<string>;
  fetch?: FetchLike;
  baseUrl?: string;
  uploadBaseUrl?: string;
  timeoutMs?: number;
  maxAttempts?: number;
  retryDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  resumableThresholdBytes?: number;
}

const DriveFileSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  mimeType: z.string().min(1),
  parents: z.array(z.string()).optional(),
  trashed: z.boolean().optional(),
});

const DriveFileResponseSchema = DriveFileSchema;

const DriveListResponseSchema = z.object({
  files: z.array(DriveFileSchema).optional().default([]),
  nextPageToken: z.string().min(1).optional(),
});

class UnauthorizedRetrySignal extends Error {}

type AttemptOutcome<T> =
  | { kind: "value"; value: T }
  | { kind: "retry"; error: GoogleDriveApiError; delayMs: number }
  | { kind: "throw"; error: unknown };

type ResponseConsumer<T> = (
  response: Response,
  context: { resetTimeout: () => void },
) => Promise<T>;

type ResponseAcceptor = (response: Response) => boolean;

const DEFAULT_RESPONSE_ACCEPTOR: ResponseAcceptor = (response) => response.ok;
const RESUMABLE_UPLOAD_CHUNK_BYTES = 256 * 1024;

async function readResponseBytes(response: Response, onProgress: () => void): Promise<Uint8Array> {
  const body = response.body;
  if (!body || typeof body.getReader !== "function") {
    const buffer = await response.arrayBuffer();
    onProgress();
    return new Uint8Array(buffer);
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value) {
        chunks.push(value);
        onProgress();
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Releasing a cancelled or errored reader is best-effort.
    }
  }
  return concatBytes(chunks);
}

function normalizeBaseUrl(value: string): string {
  return value.replace(/\/+$/, "");
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

function buildMultipartRelatedBody(
  metadata: Record<string, unknown>,
  mimeType: string,
  bytes: Uint8Array,
  boundary: string,
): Uint8Array {
  const encoder = new TextEncoder();
  const prefix = encoder.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
  );
  const suffix = encoder.encode(`\r\n--${boundary}--`);
  return concatBytes([prefix, bytes, suffix]);
}

function mapTokenError(error: unknown): GoogleDriveApiError {
  if (error instanceof GoogleDriveAccessTokenError) {
    if (error.code === "offline") {
      return new GoogleDriveApiError("unavailable", "OFFLINE", "Google Drive is unreachable.");
    }
    return new GoogleDriveApiError(
      "auth",
      error.code.toUpperCase(),
      "Google Drive sign-in failed.",
    );
  }
  return new GoogleDriveApiError("auth", "TOKEN_UNAVAILABLE", "Google Drive sign-in failed.");
}

function retryAfterMs(response: Response, fallbackMs: number): number {
  const header = response.headers.get("Retry-After");
  if (!header) {
    return fallbackMs;
  }
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.max(fallbackMs, Math.min(seconds * 1000, 60_000));
  }
  const dateMs = Date.parse(header);
  if (Number.isFinite(dateMs)) {
    return Math.max(fallbackMs, Math.min(Math.max(0, dateMs - Date.now()), 60_000));
  }
  return fallbackMs;
}

function errorFromStatus(status: number): GoogleDriveApiError {
  if (status === 401) {
    return new GoogleDriveApiError(
      "auth",
      "UNAUTHORIZED",
      "Google Drive sign-in is no longer valid.",
      status,
    );
  }
  if (status === 403) {
    return new GoogleDriveApiError(
      "permission",
      "FORBIDDEN",
      "Google Drive access was denied.",
      status,
    );
  }
  if (status === 404) {
    return new GoogleDriveApiError(
      "not-found",
      "NOT_FOUND",
      "Google Drive item was not found.",
      status,
    );
  }
  if (status === 429) {
    return new GoogleDriveApiError(
      "rate-limit",
      "RATE_LIMITED",
      "Google Drive rate limit reached.",
      status,
    );
  }
  if (status >= 500) {
    return new GoogleDriveApiError(
      "unavailable",
      `HTTP_${status}`,
      "Google Drive is temporarily unavailable.",
      status,
    );
  }
  if (status === 400) {
    return new GoogleDriveApiError(
      "invalid",
      "BAD_REQUEST",
      "Google Drive rejected the request.",
      status,
    );
  }
  return new GoogleDriveApiError(
    "unavailable",
    `HTTP_${status}`,
    "Google Drive request failed.",
    status,
  );
}

function extractDriveErrorReason(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const error = (payload as { error?: unknown }).error;
  if (typeof error !== "object" || error === null) {
    return null;
  }
  const record = error as {
    status?: unknown;
    reason?: unknown;
    errors?: unknown;
    details?: unknown;
  };
  if (typeof record.reason === "string" && record.reason.length > 0) {
    return record.reason;
  }
  for (const collection of [record.errors, record.details]) {
    if (!Array.isArray(collection)) {
      continue;
    }
    for (const entry of collection) {
      if (typeof entry !== "object" || entry === null) {
        continue;
      }
      const reason = (entry as { reason?: unknown }).reason;
      if (typeof reason === "string" && reason.length > 0) {
        return reason;
      }
    }
  }
  return typeof record.status === "string" && record.status.length > 0 ? record.status : null;
}

function isDriveRateLimitReason(reason: string): boolean {
  const normalized = reason.toLowerCase().replace(/[^a-z0-9]/g, "");
  return (
    normalized.includes("ratelimit") ||
    normalized.includes("quota") ||
    normalized.includes("limitexceeded") ||
    normalized === "resourceexhausted" ||
    normalized === "backenderror" ||
    normalized === "internalerror"
  );
}

/**
 * Drive v3 API client for appDataFolder sync. Uses bearer access tokens from the
 * injected OAuth token provider and retries throttling/5xx responses safely.
 */
export class GoogleDriveApiClient implements GoogleDriveClient {
  private readonly getAccessToken: GoogleDriveApiClientOptions["getAccessToken"];
  private readonly fetchFn: FetchLike;
  private readonly baseUrl: string;
  private readonly uploadBaseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;
  private readonly retryDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly resumableThresholdBytes: number;

  constructor(options: GoogleDriveApiClientOptions) {
    this.getAccessToken = options.getAccessToken;
    this.fetchFn = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.baseUrl = normalizeBaseUrl(options.baseUrl ?? DEFAULT_GOOGLE_DRIVE_BASE_URL);
    this.uploadBaseUrl = normalizeBaseUrl(
      options.uploadBaseUrl ?? DEFAULT_GOOGLE_DRIVE_UPLOAD_BASE_URL,
    );
    this.timeoutMs = Math.max(1, options.timeoutMs ?? 30_000);
    this.maxAttempts = Math.max(1, options.maxAttempts ?? 3);
    this.retryDelayMs = Math.max(0, options.retryDelayMs ?? 250);
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.resumableThresholdBytes = Math.max(0, options.resumableThresholdBytes ?? 5 * 1024 * 1024);
  }

  async listChildren(
    parentId: string,
    options: GoogleDriveListOptions = {},
  ): Promise<GoogleDriveFile[]> {
    const queryParts = [`'${escapeDriveQueryValue(parentId)}' in parents`, "trashed = false"];
    if (options.name !== undefined) {
      queryParts.push(`name = '${escapeDriveQueryValue(options.name)}'`);
    }
    if (options.mimeType !== undefined) {
      queryParts.push(`mimeType = '${escapeDriveQueryValue(options.mimeType)}'`);
    }
    const files: GoogleDriveFile[] = [];
    let pageToken: string | undefined;
    const seenTokens = new Set<string>();
    for (let page = 0; page < 100; page += 1) {
      const url = new URL(`${this.baseUrl}/drive/v3/files`);
      url.searchParams.set("q", queryParts.join(" and "));
      url.searchParams.set("spaces", "appDataFolder");
      url.searchParams.set("supportsAllDrives", "false");
      url.searchParams.set("includeItemsFromAllDrives", "false");
      url.searchParams.set("pageSize", "1000");
      url.searchParams.set("fields", "nextPageToken,files(id,name,mimeType,parents,trashed)");
      if (pageToken) {
        url.searchParams.set("pageToken", pageToken);
      }
      const parsed = await this.authedRequest(
        url.toString(),
        { method: "GET" },
        options.signal,
        (response, context) =>
          this.parseJsonBody(response, DriveListResponseSchema, context.resetTimeout),
      );
      for (const file of parsed.files ?? []) {
        if (file.trashed !== true) {
          files.push(file);
        }
      }
      if (!parsed.nextPageToken) {
        return files;
      }
      if (seenTokens.has(parsed.nextPageToken)) {
        throw new GoogleDriveApiError(
          "invalid",
          "PAGINATION_LOOP",
          "Google Drive returned a repeated page token.",
        );
      }
      seenTokens.add(parsed.nextPageToken);
      pageToken = parsed.nextPageToken;
    }
    throw new GoogleDriveApiError(
      "invalid",
      "PAGINATION_LIMIT",
      "Google Drive listing exceeded the page limit.",
    );
  }

  async createFolder(
    parentId: string,
    name: string,
    options: GoogleDriveRequestOptions = {},
  ): Promise<GoogleDriveFile> {
    const url = new URL(`${this.baseUrl}/drive/v3/files`);
    url.searchParams.set("fields", "id,name,mimeType,parents");
    url.searchParams.set("supportsAllDrives", "false");
    return this.authedRequest(
      url.toString(),
      {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=UTF-8" },
        body: JSON.stringify({
          name,
          mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
          parents: [parentId],
        }),
      },
      options.signal,
      (response, context) =>
        this.parseJsonBody(response, DriveFileResponseSchema, context.resetTimeout),
    );
  }

  async uploadFile(request: GoogleDriveUploadRequest): Promise<GoogleDriveFile> {
    const metadata = {
      name: request.name,
      mimeType: request.mimeType,
      parents: [request.parentId],
    };
    if (request.bytes.byteLength > this.resumableThresholdBytes) {
      const url = new URL(`${this.uploadBaseUrl}/upload/drive/v3/files`);
      return this.resumableUpload({
        url,
        method: "POST",
        metadata,
        mimeType: request.mimeType,
        bytes: request.bytes,
        ...(request.signal ? { signal: request.signal } : {}),
      });
    }
    const url = new URL(`${this.uploadBaseUrl}/upload/drive/v3/files`);
    url.searchParams.set("uploadType", "multipart");
    url.searchParams.set("fields", "id,name,mimeType,parents");
    url.searchParams.set("supportsAllDrives", "false");
    const boundary = `tranquility-${randomUUID()}`;
    const body = buildMultipartRelatedBody(metadata, request.mimeType, request.bytes, boundary);
    return this.authedRequest(
      url.toString(),
      {
        method: "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body,
      },
      request.signal,
      (response, context) =>
        this.parseJsonBody(response, DriveFileResponseSchema, context.resetTimeout),
    );
  }

  async updateFile(request: GoogleDriveUpdateRequest): Promise<GoogleDriveFile> {
    const metadata: Record<string, unknown> = { mimeType: request.mimeType };
    if (request.name !== undefined) {
      metadata.name = request.name;
    }
    if (request.bytes.byteLength > this.resumableThresholdBytes) {
      const url = new URL(
        `${this.uploadBaseUrl}/upload/drive/v3/files/${encodeURIComponent(request.fileId)}`,
      );
      return this.resumableUpload({
        url,
        method: "PATCH",
        metadata,
        mimeType: request.mimeType,
        bytes: request.bytes,
        ...(request.signal ? { signal: request.signal } : {}),
      });
    }
    const url = new URL(
      `${this.uploadBaseUrl}/upload/drive/v3/files/${encodeURIComponent(request.fileId)}`,
    );
    url.searchParams.set("uploadType", "multipart");
    url.searchParams.set("fields", "id,name,mimeType,parents");
    url.searchParams.set("supportsAllDrives", "false");
    const boundary = `tranquility-${randomUUID()}`;
    const body = buildMultipartRelatedBody(metadata, request.mimeType, request.bytes, boundary);
    return this.authedRequest(
      url.toString(),
      {
        method: "PATCH",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body,
      },
      request.signal,
      (response, context) =>
        this.parseJsonBody(response, DriveFileResponseSchema, context.resetTimeout),
    );
  }

  async downloadFile(fileId: string, options: GoogleDriveRequestOptions = {}): Promise<Uint8Array> {
    const url = new URL(`${this.baseUrl}/drive/v3/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set("alt", "media");
    url.searchParams.set("supportsAllDrives", "false");
    return this.authedRequest(
      url.toString(),
      { method: "GET" },
      options.signal,
      async (response, context) => {
        try {
          return await readResponseBytes(response, context.resetTimeout);
        } catch {
          throw new GoogleDriveApiError(
            "unavailable",
            "READ_FAILED",
            "Could not read Google Drive file.",
          );
        }
      },
    );
  }

  private async resumableUpload(options: {
    url: URL;
    method: "POST" | "PATCH";
    metadata: Record<string, unknown>;
    mimeType: string;
    bytes: Uint8Array;
    signal?: AbortSignal;
  }): Promise<GoogleDriveFile> {
    const { url, method, metadata, mimeType, bytes, signal } = options;
    url.searchParams.set("uploadType", "resumable");
    url.searchParams.set("fields", "id,name,mimeType,parents");
    url.searchParams.set("supportsAllDrives", "false");
    const sessionLocation = await this.authedRequest(
      url.toString(),
      {
        method,
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": mimeType,
          "X-Upload-Content-Length": String(bytes.byteLength),
        },
        body: JSON.stringify(metadata),
      },
      signal,
      async (response) => {
        const location = response.headers.get("Location");
        if (!location) {
          throw new GoogleDriveApiError(
            "invalid",
            "MISSING_UPLOAD_SESSION",
            "Google Drive did not return an upload session.",
          );
        }
        return this.validateUploadSessionLocation(location);
      },
    );
    if (bytes.byteLength === 0) {
      return this.authedRequest(
        sessionLocation,
        {
          method: "PUT",
          headers: { "Content-Type": mimeType, "Content-Range": "bytes */0" },
          body: bytes,
        },
        signal,
        (response, context) =>
          this.parseJsonBody(response, DriveFileResponseSchema, context.resetTimeout),
      );
    }
    const totalBytes = bytes.byteLength;
    let offset = 0;
    let uploadedFile: GoogleDriveFile | null = null;
    let stalledAttempts = 0;
    while (offset < totalBytes && !uploadedFile) {
      const end = Math.min(offset + RESUMABLE_UPLOAD_CHUNK_BYTES, totalBytes) - 1;
      const chunk = bytes.subarray(offset, end + 1);
      const chunkOutcome = await this.authedRequest(
        sessionLocation,
        {
          method: "PUT",
          headers: {
            "Content-Type": mimeType,
            "Content-Range": `bytes ${offset}-${end}/${totalBytes}`,
          },
          body: chunk,
        },
        signal,
        async (
          response,
          context,
        ): Promise<
          { kind: "complete"; file: GoogleDriveFile } | { kind: "incomplete"; nextOffset: number }
        > => {
          if (response.status === 308) {
            const rangeHeader = response.headers.get("Range")?.trim();
            if (!rangeHeader) {
              return { kind: "incomplete", nextOffset: offset };
            }
            const match = /^bytes=0-(\d+)$/.exec(rangeHeader);
            if (!match) {
              throw new GoogleDriveApiError(
                "invalid",
                "INVALID_UPLOAD_RANGE",
                "Google Drive returned an invalid upload progress range.",
              );
            }
            const confirmedEnd = Number(match[1]);
            if (
              !Number.isInteger(confirmedEnd) ||
              confirmedEnd < offset - 1 ||
              confirmedEnd >= totalBytes
            ) {
              throw new GoogleDriveApiError(
                "invalid",
                "INVALID_UPLOAD_RANGE",
                "Google Drive returned an invalid upload progress range.",
              );
            }
            return { kind: "incomplete", nextOffset: confirmedEnd + 1 };
          }
          const file = await this.parseJsonBody(
            response,
            DriveFileResponseSchema,
            context.resetTimeout,
          );
          return { kind: "complete", file };
        },
        (response) => response.ok || response.status === 308,
      );
      if (chunkOutcome.kind === "complete") {
        uploadedFile = chunkOutcome.file;
        break;
      }
      if (chunkOutcome.nextOffset <= offset || chunkOutcome.nextOffset > totalBytes) {
        stalledAttempts += 1;
        if (stalledAttempts >= this.maxAttempts) {
          throw new GoogleDriveApiError(
            "invalid",
            "UPLOAD_STALLED",
            "Google Drive did not confirm resumable upload progress.",
          );
        }
        continue;
      }
      stalledAttempts = 0;
      offset = chunkOutcome.nextOffset;
    }
    if (uploadedFile) {
      return uploadedFile;
    }
    const finalFile = await this.authedRequest(
      sessionLocation,
      {
        method: "PUT",
        headers: { "Content-Type": mimeType, "Content-Range": `bytes */${totalBytes}` },
        body: new Uint8Array(0),
      },
      signal,
      async (response, context) => {
        if (response.status === 308) {
          throw new GoogleDriveApiError(
            "invalid",
            "INCOMPLETE_UPLOAD",
            "Google Drive did not confirm the resumable upload.",
          );
        }
        return this.parseJsonBody(response, DriveFileResponseSchema, context.resetTimeout);
      },
      (response) => response.ok || response.status === 308,
    );
    return finalFile;
  }

  private validateUploadSessionLocation(location: string): string {
    let parsed: URL;
    try {
      parsed = new URL(location);
    } catch {
      throw new GoogleDriveApiError(
        "invalid",
        "INVALID_UPLOAD_SESSION",
        "Google Drive returned an invalid upload session.",
      );
    }
    const uploadBase = new URL(this.uploadBaseUrl);
    const isLoopbackHttp =
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
    if (parsed.origin !== uploadBase.origin || (parsed.protocol !== "https:" && !isLoopbackHttp)) {
      throw new GoogleDriveApiError(
        "invalid",
        "INVALID_UPLOAD_SESSION",
        "Google Drive returned an invalid upload session.",
      );
    }
    return parsed.toString();
  }

  private async parseJsonBody<T>(
    response: Response,
    schema: z.ZodType<T>,
    onProgress: () => void,
  ): Promise<T> {
    let bytes: Uint8Array;
    try {
      bytes = await readResponseBytes(response, onProgress);
    } catch {
      throw new GoogleDriveApiError(
        "unavailable",
        "READ_FAILED",
        "Could not read Google Drive response.",
      );
    }
    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new GoogleDriveApiError(
        "invalid",
        "INVALID_JSON",
        "Google Drive returned an invalid response.",
      );
    }
    try {
      return schema.parse(payload);
    } catch {
      throw new GoogleDriveApiError(
        "invalid",
        "INVALID_RESPONSE",
        "Google Drive returned an invalid response.",
      );
    }
  }

  private async authedRequest<T>(
    url: string,
    init: RequestInit,
    externalSignal: AbortSignal | undefined,
    consume: ResponseConsumer<T>,
    acceptResponse: ResponseAcceptor = DEFAULT_RESPONSE_ACCEPTOR,
  ): Promise<T> {
    for (let authAttempt = 0; authAttempt < 2; authAttempt += 1) {
      let accessToken: string;
      try {
        accessToken = await this.getAccessToken({
          ...(authAttempt === 1 ? { forceRefresh: true } : {}),
          ...(externalSignal ? { signal: externalSignal } : {}),
        });
      } catch (error) {
        throw mapTokenError(error);
      }
      try {
        return await this.fetchWithRetryConsume(
          url,
          init,
          externalSignal,
          accessToken,
          authAttempt === 1,
          consume,
          acceptResponse,
        );
      } catch (error) {
        if (error instanceof UnauthorizedRetrySignal) {
          continue;
        }
        throw error;
      }
    }
    throw new GoogleDriveApiError(
      "auth",
      "UNAUTHORIZED",
      "Google Drive sign-in is no longer valid.",
    );
  }

  private async fetchWithRetryConsume<T>(
    url: string,
    init: RequestInit,
    externalSignal: AbortSignal | undefined,
    accessToken: string,
    refreshedAfterUnauthorized: boolean,
    consume: ResponseConsumer<T>,
    acceptResponse: ResponseAcceptor,
  ): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${accessToken}`);
    headers.set("Accept", "application/json");
    let lastError: GoogleDriveApiError | null = null;
    for (let attempt = 0; attempt < this.maxAttempts; attempt += 1) {
      if (externalSignal?.aborted) {
        throw new GoogleDriveApiError(
          "unavailable",
          "ABORTED",
          "Google Drive request was cancelled.",
        );
      }
      const baseDelayMs = this.retryDelayMs * 2 ** attempt;
      const outcome = await this.runAttempt(
        url,
        init,
        headers,
        externalSignal,
        baseDelayMs,
        refreshedAfterUnauthorized,
        consume,
        acceptResponse,
      );
      if (outcome.kind === "value") {
        return outcome.value;
      }
      if (outcome.kind === "throw") {
        throw outcome.error;
      }
      lastError = outcome.error;
      if (attempt < this.maxAttempts - 1) {
        await this.waitForRetry(outcome.delayMs, externalSignal);
      } else {
        throw outcome.error;
      }
    }
    throw (
      lastError ?? new GoogleDriveApiError("unavailable", "NETWORK", "Google Drive is unreachable.")
    );
  }

  private async runAttempt<T>(
    url: string,
    init: RequestInit,
    headers: Headers,
    externalSignal: AbortSignal | undefined,
    baseDelayMs: number,
    refreshedAfterUnauthorized: boolean,
    consume: ResponseConsumer<T>,
    acceptResponse: ResponseAcceptor,
  ): Promise<AttemptOutcome<T>> {
    if (externalSignal?.aborted) {
      throw new GoogleDriveApiError(
        "unavailable",
        "ABORTED",
        "Google Drive request was cancelled.",
      );
    }
    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const armTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, this.timeoutMs);
    };
    const resetTimeout = () => {
      if (!timedOut) {
        armTimer();
      }
    };
    armTimer();
    const onAbort = () => controller.abort();
    externalSignal?.addEventListener("abort", onAbort, { once: true });
    try {
      let response: Response;
      try {
        response = await this.fetchFn(url, { ...init, headers, signal: controller.signal });
      } catch {
        if (timedOut) {
          return {
            kind: "retry",
            error: new GoogleDriveApiError(
              "timeout",
              "ETIMEDOUT",
              "Google Drive request timed out.",
            ),
            delayMs: baseDelayMs,
          };
        }
        if (externalSignal?.aborted) {
          return {
            kind: "throw",
            error: new GoogleDriveApiError(
              "unavailable",
              "ABORTED",
              "Google Drive request was cancelled.",
            ),
          };
        }
        return {
          kind: "retry",
          error: new GoogleDriveApiError("unavailable", "NETWORK", "Google Drive is unreachable."),
          delayMs: baseDelayMs,
        };
      }
      if (acceptResponse(response)) {
        try {
          return { kind: "value", value: await consume(response, { resetTimeout }) };
        } catch (error) {
          if (timedOut) {
            return {
              kind: "retry",
              error: new GoogleDriveApiError(
                "timeout",
                "ETIMEDOUT",
                "Google Drive request timed out.",
              ),
              delayMs: baseDelayMs,
            };
          }
          if (externalSignal?.aborted) {
            return {
              kind: "throw",
              error: new GoogleDriveApiError(
                "unavailable",
                "ABORTED",
                "Google Drive request was cancelled.",
              ),
            };
          }
          if (error instanceof GoogleDriveApiError) {
            return { kind: "throw", error };
          }
          return {
            kind: "throw",
            error: new GoogleDriveApiError(
              "unavailable",
              "READ_FAILED",
              "Could not read Google Drive response.",
            ),
          };
        }
      }
      if (response.status === 401) {
        if (!refreshedAfterUnauthorized) {
          return { kind: "throw", error: new UnauthorizedRetrySignal() };
        }
        return { kind: "throw", error: errorFromStatus(401) };
      }
      const error = await this.classifyResponseError(response);
      if (timedOut) {
        return {
          kind: "retry",
          error: new GoogleDriveApiError("timeout", "ETIMEDOUT", "Google Drive request timed out."),
          delayMs: baseDelayMs,
        };
      }
      if (externalSignal?.aborted) {
        return {
          kind: "throw",
          error: new GoogleDriveApiError(
            "unavailable",
            "ABORTED",
            "Google Drive request was cancelled.",
          ),
        };
      }
      if (error.kind === "rate-limit" || response.status >= 500) {
        return {
          kind: "retry",
          error,
          delayMs: retryAfterMs(response, baseDelayMs),
        };
      }
      return { kind: "throw", error };
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
      externalSignal?.removeEventListener("abort", onAbort);
    }
  }

  private async classifyResponseError(response: Response): Promise<GoogleDriveApiError> {
    if (response.status !== 403) {
      return errorFromStatus(response.status);
    }
    let reason: string | null = null;
    try {
      reason = extractDriveErrorReason(await response.json());
    } catch {
      reason = null;
    }
    if (reason && isDriveRateLimitReason(reason)) {
      return new GoogleDriveApiError(
        "rate-limit",
        reason.toUpperCase(),
        "Google Drive rate limit reached.",
        403,
      );
    }
    return errorFromStatus(403);
  }

  private async waitForRetry(delayMs: number, externalSignal?: AbortSignal): Promise<void> {
    if (externalSignal?.aborted) {
      throw new GoogleDriveApiError(
        "unavailable",
        "ABORTED",
        "Google Drive request was cancelled.",
      );
    }
    if (delayMs <= 0) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) {
          return;
        }
        settled = true;
        externalSignal?.removeEventListener("abort", onAbort);
        reject(
          new GoogleDriveApiError("unavailable", "ABORTED", "Google Drive request was cancelled."),
        );
      };
      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        externalSignal?.removeEventListener("abort", onAbort);
        resolve();
      };
      externalSignal?.addEventListener("abort", onAbort, { once: true });
      void this.sleep(delayMs).then(finish, finish);
      if (externalSignal?.aborted) {
        onAbort();
      }
    });
  }
}
