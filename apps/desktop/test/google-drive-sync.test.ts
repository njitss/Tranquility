import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AppSettings,
  AppSettingsSchema,
  PartialAppSettingsSchema,
  type SyncBookRecord,
  type SyncCollectionRecord,
  type SyncConnectResult,
  type SyncRecords,
  type SyncStateSnapshot,
} from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookBlobStore } from "../src/main/core/book-blob-store.js";
import { createBookBlobPass } from "../src/main/core/book-blob-sync.js";
import { GoogleDriveApiError } from "../src/main/core/google-drive-api.js";
import type {
  OAuthLoopbackCallback,
  OAuthLoopbackSession,
} from "../src/main/core/google-drive-oauth-loopback.js";
import {
  GOOGLE_DRIVE_APPDATA_SCOPE,
  GoogleDriveOAuthClient,
  type GoogleDriveOAuthConfig,
} from "../src/main/core/google-drive-oauth.js";
import {
  GoogleDriveConnectionService,
  createGoogleDriveSyncTransportFactory,
} from "../src/main/core/google-drive-sync-controller.js";
import {
  GoogleDriveTokenStore,
  type GoogleDriveTokens,
  type SafeStorageCipher,
} from "../src/main/core/google-drive-token-store.js";
import {
  GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
  GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
} from "../src/main/core/google-drive-transport.js";
import type { SettingsStore } from "../src/main/core/settings-store.js";
import { SyncEngine, type SyncTransportContext } from "../src/main/core/sync-engine.js";
import { mergeSyncRecords } from "../src/main/core/sync-merge.js";
import { serializeSyncSnapshot } from "../src/main/core/sync-snapshot.js";
import type { SyncStoragePort } from "../src/main/core/sync-storage-port.js";
import { FakeGoogleDriveClient, sha256Of } from "./helpers/fake-google-drive.js";

const FIXED_NOW = "2026-12-20T05:00:00.000Z";
const DEVICE_ID = "device-local";
const REMOTE_DEVICE = "device-remote";
const serviceTempDirs: string[] = [];

function makeServiceTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  serviceTempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of serviceTempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});
const DEVICES_PATH = [GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME, "devices"];
const EPUBS_PATH = [GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME, GOOGLE_DRIVE_BLOBS_FOLDER_NAME, "epubs"];
const COVERS_PATH = [
  GOOGLE_DRIVE_TRANQUILITY_FOLDER_NAME,
  GOOGLE_DRIVE_BLOBS_FOLDER_NAME,
  "covers",
];

const OAUTH_CONFIG: GoogleDriveOAuthConfig = {
  clientId: "desktop-client-id.apps.googleusercontent.com",
  authorizationEndpoint: "https://accounts.example.test/o/oauth2/v2/auth",
  tokenEndpoint: "https://oauth.example.test/token",
  revokeEndpoint: "https://oauth.example.test/revoke",
  scope: GOOGLE_DRIVE_APPDATA_SCOPE,
};

function createReversibleCipher(): SafeStorageCipher {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plainText) =>
      Buffer.from(`safe:${Buffer.from(plainText).toString("base64")}`, "utf-8"),
    decryptString: (encrypted) => {
      const raw = encrypted.toString("utf-8");
      return Buffer.from(raw.slice("safe:".length), "base64").toString("utf-8");
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function createFakeSettingsStore(initial: Partial<AppSettings["storage"]> = {}) {
  let settings = AppSettingsSchema.parse({
    storage: {
      syncFolderPath: null,
      syncPaused: false,
      lastSyncedAt: null,
      ...initial,
    },
  });
  const updates: unknown[] = [];
  const store: Pick<SettingsStore, "get" | "update"> = {
    get: () => structuredClone(settings),
    update: (patch) => {
      const parsed = PartialAppSettingsSchema.parse(patch);
      updates.push(parsed);
      settings = AppSettingsSchema.parse({
        ...settings,
        storage: { ...settings.storage, ...(parsed.storage ?? {}) },
      });
      return structuredClone(settings);
    },
  };
  return { store, get: () => structuredClone(settings), updates };
}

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
});

const makeCollection = (
  id: string,
  name: string,
  overrides: Partial<SyncCollectionRecord> = {},
): SyncCollectionRecord => ({
  id,
  name,
  parentId: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-15T00:00:00.000Z",
  deletedAt: null,
  deviceId: REMOTE_DEVICE,
  ...overrides,
});

const makeBook = (
  id: string,
  epubSha256: string,
  cover: { sha256: string; ext: string } | null = null,
  overrides: Partial<SyncBookRecord> = {},
): SyncBookRecord => ({
  id,
  title: `Book ${id}`,
  author: "Clara Vance",
  category: "Essays",
  coverTone: "sage",
  epubSha256,
  coverSha256: cover?.sha256 ?? null,
  coverExt: cover?.ext ?? null,
  totalPages: 60,
  currentPage: 12,
  progressPercent: 20,
  currentChapterId: "chapter-1",
  currentCfi: "epubcfi(/6/4!/4/2/1:0)",
  chapters: [
    {
      id: "chapter-1",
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
  deviceId: DEVICE_ID,
  ...overrides,
});

function createFakeStorage(initial: SyncRecords = emptyRecords()) {
  let records = structuredClone(initial);
  let writes = 0;
  const mergeWrites: SyncRecords[] = [];
  const storage: SyncStoragePort = {
    deviceId: DEVICE_ID,
    exportSyncRecords: () => structuredClone(records),
    writeSyncMerge: (incoming) => {
      mergeWrites.push(structuredClone(incoming));
      const merged = mergeSyncRecords([records, incoming]);
      const changed = JSON.stringify(merged) !== JSON.stringify(records);
      if (changed) {
        records = merged;
        writes += 1;
      }
      return changed;
    },
  };
  return {
    storage,
    snapshot: () => structuredClone(records),
    mergeWrites,
    writeCount: () => writes,
  };
}

function waitForState(
  engine: SyncEngine,
  predicate: (state: SyncStateSnapshot) => boolean,
): Promise<SyncStateSnapshot> {
  if (predicate(engine.getSyncState())) {
    return Promise.resolve(engine.getSyncState());
  }
  return new Promise((resolve) => {
    const unsubscribe = engine.onSyncStateChanged((state) => {
      if (predicate(state)) {
        unsubscribe();
        resolve(state);
      }
    });
  });
}

function createFakeSession() {
  const callback = deferred<OAuthLoopbackCallback>();
  const session: OAuthLoopbackSession = {
    redirectUri: "http://127.0.0.1:45678/oauth2callback",
    waitForCallback: () => callback.promise,
    close: vi.fn(async () => undefined),
  };
  return {
    session,
    startLoopback: vi.fn(async () => session),
    resolveCallback: (callbackValue: OAuthLoopbackCallback) => callback.resolve(callbackValue),
  };
}

describe("GoogleDriveConnectionService", () => {
  it("emits connecting/waiting phases, runs SyncEngine connect, and exposes the transport factory", async () => {
    const fakeSession = createFakeSession();
    const tokenStore = new GoogleDriveTokenStore({
      storageDir: makeServiceTempDir("tranquility-gd-service-"),
      cipher: createReversibleCipher(),
    });
    const oauth = new GoogleDriveOAuthClient({
      config: OAUTH_CONFIG,
      tokenStore,
      startLoopback: fakeSession.startLoopback,
      openExternal: async (url) => {
        fakeSession.resolveCallback({
          code: "code-1",
          state: new URL(url).searchParams.get("state"),
          error: null,
          errorDescription: null,
        });
      },
      fetch: vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              access_token: "access-1",
              refresh_token: "refresh-1",
              expires_in: 3600,
              token_type: "Bearer",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      ),
      clock: () => 1_000_000,
    });
    const transportFactory = createGoogleDriveSyncTransportFactory({
      getAccessToken: (options) => oauth.getAccessToken(options),
      client: new FakeGoogleDriveClient(),
    });
    const service = new GoogleDriveConnectionService({
      oauth,
      createTransport: transportFactory,
    });
    const phases: string[] = [];
    service.onConnectPhaseChanged((phase) => phases.push(phase));
    const connectSync = vi.fn(async (): Promise<SyncConnectResult> => ({ status: "connected" }));

    await expect(service.connect(connectSync)).resolves.toEqual({ status: "connected" });
    expect(phases).toEqual(["connecting", "waiting"]);
    expect(connectSync).toHaveBeenCalledTimes(1);

    const fakeSession2 = createFakeSession();
    const oauth2 = new GoogleDriveOAuthClient({
      config: OAUTH_CONFIG,
      tokenStore,
      startLoopback: fakeSession2.startLoopback,
      openExternal: async (url) => {
        fakeSession2.resolveCallback({
          code: "code-2",
          state: new URL(url).searchParams.get("state"),
          error: null,
          errorDescription: null,
        });
      },
      fetch: vi.fn(),
    });
    const service2 = new GoogleDriveConnectionService({
      oauth: oauth2,
      createTransport: createGoogleDriveSyncTransportFactory({
        getAccessToken: (options) => oauth2.getAccessToken(options),
        client: new FakeGoogleDriveClient(),
      }),
    });
    const transport = service2.createTransport({
      signal: new AbortController().signal,
    } as SyncTransportContext);
    expect(transport).toBeDefined();
  });

  it("maps denied, timeout, error, cancel, and sync-failure outcomes safely", async () => {
    const makeOAuth = () =>
      new GoogleDriveOAuthClient({
        config: OAUTH_CONFIG,
        tokenStore: new GoogleDriveTokenStore({
          storageDir: makeServiceTempDir("tranquility-gd-service-outcomes-"),
          cipher: createReversibleCipher(),
        }),
        startLoopback: vi.fn(async () => ({
          redirectUri: "http://127.0.0.1:1/oauth2callback",
          waitForCallback: () => new Promise(() => {}),
          close: async () => undefined,
        })),
        openExternal: vi.fn(async () => undefined),
        fetch: vi.fn(
          async () =>
            new Response(
              JSON.stringify({
                access_token: "access",
                refresh_token: "refresh",
                expires_in: 3600,
                token_type: "Bearer",
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            ),
        ),
      });

    const baseOAuthStub = (authorize: GoogleDriveOAuthClient["authorize"]) => ({
      authorize,
      captureStoredTokens: vi.fn(async () => null),
      discardStoredTokensAndRestore: vi.fn(async () => undefined),
      revokeAndClearTokens: vi.fn(async () => undefined),
    });

    const deniedService = new GoogleDriveConnectionService({
      oauth: baseOAuthStub(vi.fn(async () => ({ status: "denied" as const }))),
      createTransport: () => {
        throw new Error("transport unused");
      },
    });
    await expect(deniedService.connect(vi.fn())).resolves.toEqual({ status: "denied" });

    for (const outcome of [
      { status: "timeout" as const },
      { status: "cancelled" as const },
      { status: "error" as const, reason: "offline" as const },
      { status: "error" as const, reason: "state-mismatch" as const },
      { status: "error" as const, reason: "token-storage-failed" as const },
    ]) {
      const service = new GoogleDriveConnectionService({
        oauth: baseOAuthStub(vi.fn(async () => outcome)),
        createTransport: () => {
          throw new Error("transport unused");
        },
      });
      await expect(service.connect(vi.fn())).resolves.toEqual(outcome);
    }

    for (const [syncReason, connectReason] of [
      ["invalid-folder", "folder-unavailable"],
      ["folder-unavailable", "folder-unavailable"],
      ["provider-timeout", "folder-unavailable"],
      ["permission-denied", "permission-denied"],
      ["newer-format", "newer-format"],
      ["corrupt-remote", "corrupt-remote"],
      ["write-failed", "write-failed"],
    ] as const) {
      const discard = vi.fn(async () => undefined);
      const oauth = {
        ...baseOAuthStub(vi.fn(async () => ({ status: "authorized" as const }))),
        discardStoredTokensAndRestore: discard,
      };
      const syncFailureService = new GoogleDriveConnectionService({
        oauth,
        createTransport: () => {
          throw new Error("transport unused");
        },
      });
      await expect(
        syncFailureService.connect(async () => ({ status: "error", reason: syncReason })),
      ).resolves.toEqual({ status: "error", reason: connectReason });
      expect(discard).toHaveBeenCalledWith(null);
    }

    const cancellable = new GoogleDriveConnectionService({
      oauth: makeOAuth(),
      createTransport: () => {
        throw new Error("transport unused");
      },
    });
    const connectPromise = cancellable.connect(vi.fn());
    await cancellable.cancelConnect();
    await expect(connectPromise).resolves.toEqual({ status: "cancelled" });

    const disconnectOAuth = {
      authorize: vi.fn(),
      captureStoredTokens: vi.fn(async () => null),
      discardStoredTokensAndRestore: vi.fn(async () => undefined),
      revokeAndClearTokens: vi.fn(async () => undefined),
    };
    const disconnectService = new GoogleDriveConnectionService({
      oauth: disconnectOAuth,
      createTransport: () => {
        throw new Error("transport unused");
      },
    });
    await disconnectService.disconnect();
    expect(disconnectOAuth.revokeAndClearTokens).toHaveBeenCalledTimes(1);
  });

  it("cancels during the post-authorization sync phase and discards new tokens", async () => {
    const connectStarted = deferred<void>();
    const discard = vi.fn(async () => undefined);
    let observedSignal: AbortSignal | null = null;
    const oauth = {
      authorize: vi.fn(async () => ({ status: "authorized" as const })),
      captureStoredTokens: vi.fn(async () => null),
      discardStoredTokensAndRestore: discard,
      revokeAndClearTokens: vi.fn(async () => undefined),
    };
    const service = new GoogleDriveConnectionService({
      oauth,
      createTransport: () => {
        throw new Error("transport unused");
      },
    });
    const connectPromise = service.connect((signal) => {
      observedSignal = signal;
      connectStarted.resolve();
      return new Promise<SyncConnectResult>((resolve) => {
        signal.addEventListener("abort", () => {
          resolve({ status: "error", reason: "folder-unavailable" });
        });
      });
    });
    await connectStarted.promise;
    expect(observedSignal?.aborted).toBe(false);
    await service.cancelConnect();
    await expect(connectPromise).resolves.toEqual({ status: "cancelled" });
    expect(observedSignal?.aborted).toBe(true);
    expect(discard).toHaveBeenCalledWith(null);
  });

  it("restores previous tokens when reconnecting an already-connected Google Drive fails", async () => {
    const tokenDir = makeServiceTempDir("tranquility-gd-reconnect-");
    const tokenStore = new GoogleDriveTokenStore({
      storageDir: tokenDir,
      cipher: createReversibleCipher(),
    });
    const previousTokens: GoogleDriveTokens = {
      accessToken: "previous-access",
      refreshToken: "previous-refresh",
      expiresAt: 1_000_000 + 3_600_000,
      tokenType: "Bearer",
    };
    await tokenStore.saveTokens(previousTokens);
    const fakeSession = createFakeSession();
    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url) === OAUTH_CONFIG.tokenEndpoint) {
        return new Response(
          JSON.stringify({
            access_token: "replacement-access",
            refresh_token: "replacement-refresh",
            expires_in: 3600,
            token_type: "Bearer",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("", { status: 200 });
    });
    const oauth = new GoogleDriveOAuthClient({
      config: OAUTH_CONFIG,
      tokenStore,
      startLoopback: fakeSession.startLoopback,
      openExternal: async (url) => {
        fakeSession.resolveCallback({
          code: "reconnect-code",
          state: new URL(url).searchParams.get("state"),
          error: null,
          errorDescription: null,
        });
      },
      fetch: fetchMock,
      clock: () => 1_000_000,
    });
    const service = new GoogleDriveConnectionService({
      oauth,
      createTransport: createGoogleDriveSyncTransportFactory({
        getAccessToken: (options) => oauth.getAccessToken(options),
        client: new FakeGoogleDriveClient(),
      }),
    });

    await expect(
      service.connect(async () => ({ status: "error", reason: "newer-format" })),
    ).resolves.toEqual({ status: "error", reason: "newer-format" });
    await expect(tokenStore.loadTokens()).resolves.toEqual(previousTokens);
    const revokeCall = fetchMock.mock.calls.find(
      ([url]) => String(url) === OAUTH_CONFIG.revokeEndpoint,
    );
    expect(revokeCall).toBeDefined();
    expect(
      new URLSearchParams(String((revokeCall?.[1] as RequestInit | undefined)?.body)).get("token"),
    ).toBe("replacement-refresh");
  });

  it("restores the latest rotated tokens when a refresh completes during the pending reconnect", async () => {
    const tokenDir = makeServiceTempDir("tranquility-gd-refresh-wait-");
    const tokenStore = new GoogleDriveTokenStore({
      storageDir: tokenDir,
      cipher: createReversibleCipher(),
    });
    await tokenStore.saveTokens({
      accessToken: "initial-access",
      refreshToken: "initial-refresh",
      expiresAt: 1_000_000 + 3_600_000,
      tokenType: "Bearer",
    });
    const callback = deferred<OAuthLoopbackCallback>();
    const waiting = deferred<void>();
    let capturedState = "";
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      if (String(url) === OAUTH_CONFIG.revokeEndpoint) {
        return new Response("", { status: 200 });
      }
      const body = new URLSearchParams(String(init?.body ?? ""));
      const grantType = body.get("grant_type");
      return new Response(
        JSON.stringify({
          access_token: grantType === "refresh_token" ? "refreshed-access" : "replacement-access",
          refresh_token:
            grantType === "refresh_token" ? "refreshed-refresh" : "replacement-refresh",
          expires_in: 3600,
          token_type: "Bearer",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const oauth = new GoogleDriveOAuthClient({
      config: OAUTH_CONFIG,
      tokenStore,
      startLoopback: async () => ({
        redirectUri: "http://127.0.0.1:1/oauth2callback",
        waitForCallback: () => callback.promise,
        close: async () => undefined,
      }),
      openExternal: async (url) => {
        capturedState = new URL(url).searchParams.get("state") ?? "";
        waiting.resolve();
      },
      fetch: fetchMock,
      clock: () => 1_000_000,
    });
    const service = new GoogleDriveConnectionService({
      oauth,
      createTransport: createGoogleDriveSyncTransportFactory({
        getAccessToken: (options) => oauth.getAccessToken(options),
        client: new FakeGoogleDriveClient(),
      }),
    });
    const connectPromise = service.connect(async () => ({
      status: "error" as const,
      reason: "newer-format" as const,
    }));
    await waiting.promise;
    await expect(oauth.getAccessToken({ forceRefresh: true })).resolves.toBe("refreshed-access");
    callback.resolve({
      code: "reconnect-code",
      state: capturedState,
      error: null,
      errorDescription: null,
    });
    await expect(connectPromise).resolves.toEqual({ status: "error", reason: "newer-format" });
    await expect(tokenStore.loadTokens()).resolves.toEqual({
      accessToken: "refreshed-access",
      refreshToken: "refreshed-refresh",
      expiresAt: 1_000_000 + 3_600_000,
      tokenType: "Bearer",
    });
  });

  it("aborts SyncEngine work before revoking tokens on disconnect", async () => {
    const order: string[] = [];
    const abortGate = deferred<void>();
    const abortStarted = deferred<void>();
    const oauth = {
      authorize: vi.fn(),
      captureStoredTokens: vi.fn(async () => null),
      discardStoredTokensAndRestore: vi.fn(async () => undefined),
      revokeAndClearTokens: vi.fn(async () => {
        order.push("revoke");
      }),
    };
    const service = new GoogleDriveConnectionService({
      oauth,
      createTransport: () => {
        throw new Error("transport unused");
      },
      beforeDisconnect: async () => {
        order.push("abort-start");
        abortStarted.resolve();
        await abortGate.promise;
        order.push("abort-complete");
      },
    });
    const disconnectPromise = service.disconnect();
    await abortStarted.promise;
    expect(order).toEqual(["abort-start"]);
    expect(oauth.revokeAndClearTokens).not.toHaveBeenCalled();
    abortGate.resolve();
    await disconnectPromise;
    expect(order).toEqual(["abort-start", "abort-complete", "revoke"]);
  });

  it("waits for an in-flight reconnect rollback to settle before disconnect revokes and clears tokens", async () => {
    const order: string[] = [];
    const syncStarted = deferred<void>();
    const discardStarted = deferred<void>();
    const discardGate = deferred<void>();
    const oauth = {
      authorize: vi.fn(async (options: { onReplacedTokens?: (tokens: null) => void }) => {
        options.onReplacedTokens?.(null);
        return { status: "authorized" as const };
      }),
      captureStoredTokens: vi.fn(async () => null),
      discardStoredTokensAndRestore: vi.fn(async () => {
        order.push("discard-start");
        discardStarted.resolve();
        await discardGate.promise;
        order.push("discard-done");
      }),
      revokeAndClearTokens: vi.fn(async () => {
        order.push("revoke-clear");
      }),
    };
    const service = new GoogleDriveConnectionService({
      oauth,
      createTransport: () => {
        throw new Error("transport unused");
      },
    });
    const connectPromise = service.connect((signal) => {
      syncStarted.resolve();
      return new Promise<SyncConnectResult>((resolve) => {
        signal.addEventListener("abort", () => {
          resolve({ status: "error", reason: "folder-unavailable" });
        });
      });
    });
    await syncStarted.promise;
    const disconnectPromise = service.disconnect();
    await discardStarted.promise;
    expect(oauth.revokeAndClearTokens).not.toHaveBeenCalled();
    discardGate.resolve();
    await expect(connectPromise).resolves.toEqual({ status: "cancelled" });
    await disconnectPromise;
    expect(order).toEqual(["discard-start", "discard-done", "revoke-clear"]);
  });

  it("returns token-storage-failed when restoring or clearing tokens fails, and keeps committed connects connected", async () => {
    const failingDiscardService = new GoogleDriveConnectionService({
      oauth: {
        authorize: vi.fn(async () => ({ status: "authorized" as const })),
        captureStoredTokens: vi.fn(async () => null),
        discardStoredTokensAndRestore: vi.fn(async () => {
          throw new Error("restore failed");
        }),
        revokeAndClearTokens: vi.fn(async () => undefined),
      },
      createTransport: () => {
        throw new Error("transport unused");
      },
    });
    await expect(
      failingDiscardService.connect(async () => ({ status: "error", reason: "newer-format" })),
    ).resolves.toEqual({ status: "error", reason: "token-storage-failed" });

    const discard = vi.fn(async () => undefined);
    const lateCancelRef: { service: GoogleDriveConnectionService | null } = { service: null };
    const lateCancel = new GoogleDriveConnectionService({
      oauth: {
        authorize: vi.fn(async () => ({ status: "authorized" as const })),
        captureStoredTokens: vi.fn(async () => null),
        discardStoredTokensAndRestore: discard,
        revokeAndClearTokens: vi.fn(async () => undefined),
      },
      createTransport: () => {
        throw new Error("transport unused");
      },
    });
    lateCancelRef.service = lateCancel;
    await expect(
      lateCancel.connect(async () => {
        await lateCancelRef.service?.cancelConnect();
        return { status: "connected" };
      }),
    ).resolves.toEqual({ status: "connected" });
    expect(discard).not.toHaveBeenCalled();
  });

  it("handles cancelled connect during waiting by aborting OAuth without starting sync", async () => {
    const callback = deferred<OAuthLoopbackCallback>();
    let closed = false;
    const tokenStore = new GoogleDriveTokenStore({
      storageDir: makeServiceTempDir("tranquility-gd-cancel-"),
      cipher: createReversibleCipher(),
    });
    const oauth = new GoogleDriveOAuthClient({
      config: OAUTH_CONFIG,
      tokenStore,
      startLoopback: async () => ({
        redirectUri: "http://127.0.0.1:1/oauth2callback",
        waitForCallback: () => callback.promise,
        close: async () => {
          closed = true;
        },
      }),
      openExternal: async () => undefined,
      fetch: vi.fn(),
      clock: () => 1_000_000,
    });
    const service = new GoogleDriveConnectionService({
      oauth,
      createTransport: createGoogleDriveSyncTransportFactory({
        getAccessToken: (options) => oauth.getAccessToken(options),
        client: new FakeGoogleDriveClient(),
      }),
    });
    const connectSync = vi.fn(async (): Promise<SyncConnectResult> => ({ status: "connected" }));
    const waiting = deferred<void>();
    service.onConnectPhaseChanged((phase) => {
      if (phase === "waiting") {
        waiting.resolve();
      }
    });
    const connectPromise = service.connect(connectSync);
    await waiting.promise;
    await service.cancelConnect();
    await expect(connectPromise).resolves.toEqual({ status: "cancelled" });
    expect(connectSync).not.toHaveBeenCalled();
    expect(closed).toBe(true);
  });

  it("requires a configured client ID and returns not-configured without starting loopback", async () => {
    const tokenStore = new GoogleDriveTokenStore({
      storageDir: makeServiceTempDir("tranquility-gd-not-configured-"),
      cipher: createReversibleCipher(),
    });
    const startLoopback = vi.fn();
    const oauth = new GoogleDriveOAuthClient({
      config: null,
      tokenStore,
      startLoopback,
      openExternal: vi.fn(),
      fetch: vi.fn(),
    });
    const service = new GoogleDriveConnectionService({
      oauth,
      createTransport: createGoogleDriveSyncTransportFactory({
        getAccessToken: (options) => oauth.getAccessToken(options),
        client: new FakeGoogleDriveClient(),
      }),
    });
    await expect(service.connect(vi.fn())).resolves.toEqual({
      status: "error",
      reason: "not-configured",
    });
    expect(startLoopback).not.toHaveBeenCalled();
  });
});

describe("SyncEngine Google Drive appDataFolder integration", () => {
  const tempDirs: string[] = [];
  const makeTempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-gd-sync-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function createGoogleHarness(options: {
    driveClient: FakeGoogleDriveClient;
    settings: ReturnType<typeof createFakeSettingsStore>;
    storage: ReturnType<typeof createFakeStorage>;
    blobStore?: BookBlobStore;
    oauth?: GoogleDriveOAuthClient;
    connectedAt?: boolean;
  }) {
    const tokenDir = makeTempDir();
    const tokenStore = new GoogleDriveTokenStore({
      storageDir: tokenDir,
      cipher: createReversibleCipher(),
    });
    const oauth =
      options.oauth ??
      new GoogleDriveOAuthClient({
        config: OAUTH_CONFIG,
        tokenStore,
        openExternal: vi.fn(),
        fetch: vi.fn(
          async () =>
            new Response(
              JSON.stringify({
                access_token: "fresh-access",
                refresh_token: "refresh",
                expires_in: 3600,
                token_type: "Bearer",
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            ),
        ),
        clock: () => 10_000_000,
      });
    const transportFactory = createGoogleDriveSyncTransportFactory({
      getAccessToken: (authOptions) => oauth.getAccessToken(authOptions),
      client: options.driveClient,
    });
    const service = new GoogleDriveConnectionService({
      oauth,
      createTransport: transportFactory,
    });
    const engine = new SyncEngine({
      settingsStore: options.settings.store,
      storage: options.storage.storage,
      appVersion: "0.1.0",
      createTransport: () => {
        throw new Error("local folder transport must not be used for Google Drive");
      },
      createGoogleDriveTransport: service.createTransport,
      ...(options.blobStore ? { runBlobPass: createBookBlobPass(options.blobStore) } : {}),
      clock: () => new Date(FIXED_NOW),
    });
    return { engine, service, oauth, tokenStore };
  }

  it("connects through OAuth, merges snapshots, propagates blobs, and persists provider metadata", async () => {
    const driveClient = new FakeGoogleDriveClient();
    const settings = createFakeSettingsStore();
    const root = makeTempDir();
    const blobStore = new BookBlobStore(root);
    const epubBytes = new TextEncoder().encode("local-epub");
    const coverBytes = new TextEncoder().encode("local-cover");
    const epub = blobStore.putEpubBytes(epubBytes);
    const cover = blobStore.putCover(coverBytes, "png");
    const local = emptyRecords();
    local.books = [makeBook("book-local", epub.sha256, { sha256: cover.sha256, ext: "png" })];
    local.collections = [makeCollection("col-local", "Local", { deviceId: DEVICE_ID })];
    const storage = createFakeStorage(local);

    const remote = emptyRecords();
    remote.collections = [makeCollection("col-remote", "Remote")];
    const remoteBookBytes = new TextEncoder().encode("remote-epub");
    const remoteBook = makeBook(
      "book-remote",
      sha256Of(remoteBookBytes),
      { sha256: sha256Of("remote-cover"), ext: "jpg" },
      { deviceId: REMOTE_DEVICE },
    );
    // Seed a remote snapshot before connecting so connect merges then writes its own snapshot.
    const snapshot = serializeSyncSnapshot({
      writerDeviceId: REMOTE_DEVICE,
      appVersion: "0.1.0",
      exportedAt: "2026-12-19T00:00:00.000Z",
      records: { ...remote, books: [remoteBook] },
    });
    const fakeSession = createFakeSession();
    const oauth = new GoogleDriveOAuthClient({
      config: OAUTH_CONFIG,
      tokenStore: new GoogleDriveTokenStore({
        storageDir: makeTempDir(),
        cipher: createReversibleCipher(),
      }),
      startLoopback: fakeSession.startLoopback,
      openExternal: async (url) => {
        fakeSession.resolveCallback({
          code: "auth-code",
          state: new URL(url).searchParams.get("state"),
          error: null,
          errorDescription: null,
        });
      },
      fetch: vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              access_token: "access-1",
              refresh_token: "refresh-1",
              expires_in: 3600,
              token_type: "Bearer",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      ),
      clock: () => 1_000_000,
    });
    // Pre-seed existing Tranquility layout with remote snapshot for merge; validation reuses it.
    driveClient.seedFile(DEVICES_PATH, `${REMOTE_DEVICE}.json`, snapshot, {
      mimeType: "application/json",
    });

    const { service, engine } = createGoogleHarness({
      driveClient,
      settings,
      storage,
      blobStore,
      oauth,
    });
    const phases: string[] = [];
    service.onConnectPhaseChanged((phase) => phases.push(phase));

    await expect(service.connect(() => engine.connectGoogleDrive())).resolves.toEqual({
      status: "connected",
    });
    expect(phases).toEqual(["connecting", "waiting"]);
    expect(engine.getSyncState()).toEqual({
      phase: "synced",
      connectedFolderPath: null,
      connectedProvider: "google-drive",
      lastSyncedAt: FIXED_NOW,
      pendingCount: 1,
      errorReason: null,
    });
    // The remote book's blobs are missing on this Mac, so that book remains pending.
    expect(settings.get().storage).toEqual({
      syncFolderPath: null,
      syncPaused: false,
      lastSyncedAt: FIXED_NOW,
      syncProvider: "google-drive",
      googleDriveConnection: { connectedAt: FIXED_NOW },
    });
    expect(
      storage
        .snapshot()
        .collections.map((collection) => collection.id)
        .sort(),
    ).toEqual(["col-local", "col-remote"]);
    const ownSnapshot = driveClient.findFileByPath(DEVICES_PATH, `${DEVICE_ID}.json`);
    expect(ownSnapshot).not.toBeNull();
    expect(new TextDecoder().decode(ownSnapshot?.bytes)).toContain("book-local");
    expect(driveClient.findFileByPath(EPUBS_PATH, `${epub.sha256}.epub`)?.bytes).toEqual(epubBytes);
    expect(driveClient.findFileByPath(COVERS_PATH, `${cover.sha256}.png`)?.bytes).toEqual(
      coverBytes,
    );
    expect(driveClient.filesUnder(DEVICES_PATH).some((f) => f.name.endsWith(".sqlite"))).toBe(
      false,
    );
  });

  it("resumes a persisted Google Drive connection across restart, downloads pending blobs, and supports pause/sync-now", async () => {
    const driveClient = new FakeGoogleDriveClient();
    const root = makeTempDir();
    const blobStore = new BookBlobStore(root);
    const remoteEpubBytes = new TextEncoder().encode("remote-epub");
    const remoteEpubSha = sha256Of(remoteEpubBytes);
    const remote = emptyRecords();
    remote.collections = [makeCollection("col-remote", "Remote")];
    remote.books = [makeBook("book-remote", remoteEpubSha, null, { deviceId: REMOTE_DEVICE })];
    driveClient.seedFile(
      DEVICES_PATH,
      `${REMOTE_DEVICE}.json`,
      serializeSyncSnapshot({
        writerDeviceId: REMOTE_DEVICE,
        appVersion: "0.1.0",
        exportedAt: FIXED_NOW,
        records: remote,
      }),
      { mimeType: "application/json" },
    );
    driveClient.seedFile(EPUBS_PATH, `${remoteEpubSha}.epub`, remoteEpubBytes);

    const settings = createFakeSettingsStore({
      syncFolderPath: null,
      syncPaused: false,
      lastSyncedAt: "2026-12-19T00:00:00.000Z",
      syncProvider: "google-drive",
      googleDriveConnection: { connectedAt: "2026-12-19T00:00:00.000Z" },
    });
    const storage = createFakeStorage();
    const tokenDir = makeTempDir();
    const tokenStore = new GoogleDriveTokenStore({
      storageDir: tokenDir,
      cipher: createReversibleCipher(),
    });
    const tokens: GoogleDriveTokens = {
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: 20_000_000,
      tokenType: "Bearer",
    };
    await tokenStore.saveTokens(tokens);
    const oauth = new GoogleDriveOAuthClient({
      config: OAUTH_CONFIG,
      tokenStore,
      openExternal: vi.fn(),
      fetch: vi.fn(),
      clock: () => 10_000_000,
    });
    const first = createGoogleHarness({
      driveClient,
      settings,
      storage,
      blobStore,
      oauth,
    });
    expect(first.engine.getSyncState()).toEqual({
      phase: "synced",
      connectedFolderPath: null,
      connectedProvider: "google-drive",
      lastSyncedAt: "2026-12-19T00:00:00.000Z",
      pendingCount: 0,
      errorReason: null,
    });

    const synced = waitForState(
      first.engine,
      (state) => state.phase === "synced" && state.lastSyncedAt === FIXED_NOW,
    );
    first.engine.start();
    await synced;
    expect(storage.snapshot().collections.map((collection) => collection.id)).toEqual([
      "col-remote",
    ]);
    expect(blobStore.hasEpub(remoteEpubSha)).toBe(true);
    expect(first.engine.getSyncState().pendingCount).toBe(0);

    await expect(first.engine.setSyncPaused(true)).resolves.toMatchObject({
      phase: "paused",
      connectedFolderPath: null,
      connectedProvider: "google-drive",
    });
    await expect(first.engine.syncNow()).resolves.toMatchObject({ phase: "paused" });
    await expect(first.engine.setSyncPaused(false)).resolves.toMatchObject({
      phase: "synced",
      connectedProvider: "google-drive",
    });
    await first.engine.dispose();

    const restarted = createGoogleHarness({
      driveClient,
      settings,
      storage: createFakeStorage(storage.snapshot()),
      blobStore,
      oauth,
    });
    expect(restarted.engine.getSyncState()).toMatchObject({
      phase: "synced",
      connectedFolderPath: null,
      connectedProvider: "google-drive",
    });
    await restarted.engine.dispose();
  });

  it("refuses newer remote formats without writes and preserves connection settings", async () => {
    const driveClient = new FakeGoogleDriveClient();
    const settings = createFakeSettingsStore({
      syncProvider: "google-drive",
      googleDriveConnection: { connectedAt: "2026-12-19T00:00:00.000Z" },
      lastSyncedAt: "2026-12-19T00:00:00.000Z",
    });
    const storage = createFakeStorage();
    const freshSnapshot = serializeSyncSnapshot({
      writerDeviceId: REMOTE_DEVICE,
      appVersion: "0.1.0",
      exportedAt: FIXED_NOW,
      records: emptyRecords(),
    });
    driveClient.seedFile(DEVICES_PATH, `${REMOTE_DEVICE}.json`, freshSnapshot, {
      mimeType: "application/json",
    });

    const retry = createGoogleHarness({
      driveClient,
      settings,
      storage,
    });
    await expect(retry.engine.syncNow()).resolves.toMatchObject({
      phase: "synced",
      connectedProvider: "google-drive",
      errorReason: null,
    });
    await retry.engine.dispose();

    const newerText = JSON.stringify({
      formatVersion: 5,
      writerDeviceId: REMOTE_DEVICE,
      appVersion: "0.2.0",
      exportedAt: FIXED_NOW,
      records: emptyRecords(),
    });
    const remoteFile = driveClient.findFileByPath(DEVICES_PATH, `${REMOTE_DEVICE}.json`);
    const remoteItem = remoteFile ? driveClient.items.get(remoteFile.id) : undefined;
    if (remoteItem) {
      remoteItem.bytes = new TextEncoder().encode(newerText);
    }
    const beforeOwnWrites = driveClient.filesUnder(DEVICES_PATH).length;
    const newer = createGoogleHarness({
      driveClient,
      settings,
      storage: createFakeStorage(storage.snapshot()),
    });
    await expect(newer.engine.syncNow()).resolves.toMatchObject({
      phase: "error",
      connectedProvider: "google-drive",
      errorReason: "newer-format",
    });
    expect(driveClient.filesUnder(DEVICES_PATH)).toHaveLength(beforeOwnWrites);
    expect(settings.get().storage.googleDriveConnection).toEqual({
      connectedAt: "2026-12-19T00:00:00.000Z",
    });
    await newer.engine.dispose();
  });

  it("refuses a first Google Drive connect on a newer remote snapshot without persisting metadata or writing", async () => {
    const driveClient = new FakeGoogleDriveClient();
    driveClient.seedFile(
      DEVICES_PATH,
      `${REMOTE_DEVICE}.json`,
      JSON.stringify({
        formatVersion: 5,
        writerDeviceId: REMOTE_DEVICE,
        appVersion: "0.2.0",
        exportedAt: FIXED_NOW,
        records: emptyRecords(),
      }),
      { mimeType: "application/json" },
    );
    const settings = createFakeSettingsStore();
    const storage = createFakeStorage();
    const harness = createGoogleHarness({ driveClient, settings, storage });
    await expect(harness.engine.connectGoogleDrive()).resolves.toEqual({
      status: "error",
      reason: "newer-format",
    });
    expect(harness.engine.getSyncState()).toEqual({
      phase: "not-connected",
      connectedFolderPath: null,
      lastSyncedAt: null,
      pendingCount: 0,
      errorReason: null,
    });
    expect(settings.get().storage).toEqual({
      syncFolderPath: null,
      syncPaused: false,
      lastSyncedAt: null,
    });
    expect(driveClient.filesUnder(DEVICES_PATH).map((file) => file.name)).toEqual([
      `${REMOTE_DEVICE}.json`,
    ]);
    expect(driveClient.count("createFolder")).toBe(0);
    expect(driveClient.count("upload")).toBe(0);
    expect(driveClient.count("update")).toBe(0);
    await harness.engine.dispose();
  });

  it("aborts an external-signal Google Drive connect without persisting metadata", async () => {
    const driveClient = new FakeGoogleDriveClient();
    const validateStarted = deferred<void>();
    const validateRelease = deferred<void>();
    driveClient.hooks.onList = async () => {
      validateStarted.resolve();
      await validateRelease.promise;
    };
    const settings = createFakeSettingsStore();
    const storage = createFakeStorage();
    const harness = createGoogleHarness({ driveClient, settings, storage });
    const controller = new AbortController();
    const connectPromise = harness.engine.connectGoogleDrive({ signal: controller.signal });
    await validateStarted.promise;
    controller.abort();
    validateRelease.resolve();
    await expect(connectPromise).resolves.toEqual({
      status: "error",
      reason: "folder-unavailable",
    });
    expect(harness.engine.getSyncState()).toEqual({
      phase: "not-connected",
      connectedFolderPath: null,
      lastSyncedAt: null,
      pendingCount: 0,
      errorReason: null,
    });
    expect(settings.get().storage).toEqual({
      syncFolderPath: null,
      syncPaused: false,
      lastSyncedAt: null,
    });
    await harness.engine.dispose();
  });

  it("disconnects Google Drive by clearing provider metadata without deleting remote Drive data", async () => {
    const driveClient = new FakeGoogleDriveClient();
    const remote = driveClient.seedFile(DEVICES_PATH, `${REMOTE_DEVICE}.json`, "{}", {
      mimeType: "application/json",
    });
    const settings = createFakeSettingsStore({
      syncProvider: "google-drive",
      googleDriveConnection: { connectedAt: "2026-12-19T00:00:00.000Z" },
      lastSyncedAt: "2026-12-19T00:00:00.000Z",
    });
    const storage = createFakeStorage();
    const harness = createGoogleHarness({ driveClient, settings, storage });
    await harness.engine.disconnectSyncFolder();
    expect(harness.engine.getSyncState()).toEqual({
      phase: "not-connected",
      connectedFolderPath: null,
      lastSyncedAt: null,
      pendingCount: 0,
      errorReason: null,
    });
    expect("connectedProvider" in harness.engine.getSyncState()).toBe(false);
    expect(settings.get().storage).toEqual({
      syncFolderPath: null,
      syncPaused: false,
      lastSyncedAt: null,
      syncProvider: null,
      googleDriveConnection: null,
    });
    expect(driveClient.items.has(remote.id)).toBe(true);
    expect(driveClient.count("download")).toBe(0);
  });

  it("maps Drive API auth and unavailable errors during sync and validation", async () => {
    const driveClient = new FakeGoogleDriveClient();
    driveClient.failNext(
      "list",
      new GoogleDriveApiError("auth", "REFRESH-FAILED", "auth failed", 401),
    );
    const settings = createFakeSettingsStore();
    const storage = createFakeStorage();
    const harness = createGoogleHarness({ driveClient, settings, storage });
    await expect(harness.engine.connectGoogleDrive()).resolves.toEqual({
      status: "error",
      reason: "permission-denied",
    });

    settings.store.update({
      storage: {
        syncProvider: "google-drive",
        googleDriveConnection: { connectedAt: "2026-12-19T00:00:00.000Z" },
      },
    });
    driveClient.failNext(
      "list",
      new GoogleDriveApiError("auth", "REFRESH-FAILED", "auth failed", 401),
    );
    await expect(harness.engine.syncNow()).resolves.toMatchObject({
      phase: "error",
      connectedProvider: "google-drive",
      errorReason: "permission-denied",
    });
    await expect(harness.engine.syncNow()).resolves.toMatchObject({
      phase: "synced",
      connectedProvider: "google-drive",
      errorReason: null,
    });
    await harness.engine.dispose();
  });
});
