import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type OAuthLoopbackCallback,
  type OAuthLoopbackSession,
  createLoopbackOAuthSession,
} from "../src/main/core/google-drive-oauth-loopback.js";
import {
  DEFAULT_GOOGLE_AUTHORIZATION_ENDPOINT,
  DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_ID,
  DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_SECRET,
  DEFAULT_GOOGLE_REVOKE_ENDPOINT,
  DEFAULT_GOOGLE_TOKEN_ENDPOINT,
  GOOGLE_DRIVE_APPDATA_SCOPE,
  GOOGLE_DRIVE_OAUTH_ENV,
  GoogleDriveAccessTokenError,
  GoogleDriveOAuthClient,
  type GoogleDriveOAuthConfig,
  resolveGoogleDriveOAuthConfig,
} from "../src/main/core/google-drive-oauth.js";
import {
  GoogleDriveTokenStore,
  type GoogleDriveTokens,
  type SafeStorageCipher,
} from "../src/main/core/google-drive-token-store.js";

const CONFIG: GoogleDriveOAuthConfig = {
  clientId: "desktop-client-id.apps.googleusercontent.com",
  clientSecret: "test-desktop-client-secret",
  authorizationEndpoint: "https://accounts.example.test/o/oauth2/v2/auth",
  tokenEndpoint: "https://oauth.example.test/token",
  revokeEndpoint: "https://oauth.example.test/revoke",
  scope: GOOGLE_DRIVE_APPDATA_SCOPE,
};

function createReversibleCipher(options: { failEncrypt?: boolean } = {}) {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plainText: string) => {
      if (options.failEncrypt) {
        throw new Error("keychain locked");
      }
      return Buffer.from(`safe:${Buffer.from(plainText).toString("base64")}`, "utf-8");
    },
    decryptString: (encrypted: Buffer) => {
      const raw = encrypted.toString("utf-8");
      if (!raw.startsWith("safe:")) {
        throw new Error("not ciphertext");
      }
      return Buffer.from(raw.slice("safe:".length), "base64").toString("utf-8");
    },
  } satisfies SafeStorageCipher;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function createFakeSession() {
  const callback = deferred<OAuthLoopbackCallback>();
  const session: OAuthLoopbackSession = {
    redirectUri: "http://127.0.0.1:48123/oauth2callback",
    waitForCallback: () => callback.promise,
    close: vi.fn(async () => undefined),
  };
  return {
    session,
    startLoopback: vi.fn(async () => session),
    resolveCallback: (value: OAuthLoopbackCallback) => callback.resolve(value),
  };
}

function tokenResponse(overrides: Record<string, unknown> = {}) {
  return new Response(
    JSON.stringify({
      access_token: "ya29.access-1",
      refresh_token: "1//refresh-1",
      expires_in: 3600,
      token_type: "Bearer",
      scope: GOOGLE_DRIVE_APPDATA_SCOPE,
      ...overrides,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function parseFormBody(init: RequestInit | undefined): URLSearchParams {
  return new URLSearchParams(String(init?.body ?? ""));
}

describe("Google Drive OAuth configuration", () => {
  const __dirname = dirname(fileURLToPath(import.meta.url));

  it("resolves the bundled public client ID, injected installed-app client secret, and default endpoints when env is unset, with optional env overrides", () => {
    expect(DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_ID).toBe(
      "267786132556-r3s7b8ap0vcd0hcemd2vdfg2mvs8ivom.apps.googleusercontent.com",
    );
    expect(DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_SECRET).toBe("test-installed-app-client-secret");

    const defaults = {
      clientId: DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_ID,
      clientSecret: DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_SECRET,
      authorizationEndpoint: DEFAULT_GOOGLE_AUTHORIZATION_ENDPOINT,
      tokenEndpoint: DEFAULT_GOOGLE_TOKEN_ENDPOINT,
      revokeEndpoint: DEFAULT_GOOGLE_REVOKE_ENDPOINT,
      scope: GOOGLE_DRIVE_APPDATA_SCOPE,
    };
    expect(resolveGoogleDriveOAuthConfig({})).toEqual(defaults);
    expect(resolveGoogleDriveOAuthConfig({ TRANQUILITY_GOOGLE_OAUTH_CLIENT_ID: "   " })).toEqual(
      defaults,
    );
    expect(
      resolveGoogleDriveOAuthConfig({ TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET: "   " }),
    ).toEqual(defaults);

    expect(
      resolveGoogleDriveOAuthConfig({
        TRANQUILITY_GOOGLE_OAUTH_CLIENT_ID: "client-id",
      }),
    ).toEqual({
      ...defaults,
      clientId: "client-id",
    });

    expect(
      resolveGoogleDriveOAuthConfig({
        TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET: "client-secret-override",
      }),
    ).toEqual({
      ...defaults,
      clientSecret: "client-secret-override",
    });

    expect(
      resolveGoogleDriveOAuthConfig({
        TRANQUILITY_GOOGLE_OAUTH_CLIENT_ID: "client-id",
        TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET: "client-secret",
        TRANQUILITY_GOOGLE_OAUTH_AUTH_URI: "https://auth.test/authorize",
        TRANQUILITY_GOOGLE_OAUTH_TOKEN_URI: "https://token.test/token",
        TRANQUILITY_GOOGLE_OAUTH_REVOKE_URI: "https://revoke.test/revoke",
        TRANQUILITY_GOOGLE_OAUTH_SCOPE: "scope-custom",
      }),
    ).toEqual({
      clientId: "client-id",
      clientSecret: "client-secret",
      authorizationEndpoint: "https://auth.test/authorize",
      tokenEndpoint: "https://token.test/token",
      revokeEndpoint: "https://revoke.test/revoke",
      scope: "scope-custom",
    });
  });

  it("injects the installed-app client secret as non-confidential app config at build time without committing a real secret", () => {
    const defaults = resolveGoogleDriveOAuthConfig({});
    expect(Object.keys(defaults).sort()).toEqual([
      "authorizationEndpoint",
      "clientId",
      "clientSecret",
      "revokeEndpoint",
      "scope",
      "tokenEndpoint",
    ]);
    expect(Object.keys(GOOGLE_DRIVE_OAUTH_ENV).sort()).toEqual([
      "authorizationEndpoint",
      "clientId",
      "clientSecret",
      "revokeEndpoint",
      "scope",
      "tokenEndpoint",
    ]);
    expect(GOOGLE_DRIVE_OAUTH_ENV.clientSecret).toBe("TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET");
    expect(defaults.clientSecret).toBe(DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_SECRET);
    expect(defaults.clientSecret).toBe("test-installed-app-client-secret");

    const oauthSource = readFileSync(
      join(__dirname, "../src/main/core/google-drive-oauth.ts"),
      "utf-8",
    );
    expect(oauthSource).toMatch(/client_secret/);
    expect(oauthSource).toMatch(/__TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET__/);
    expect(oauthSource).not.toMatch(/GOCSPX/);
  });
});

describe("GoogleDriveOAuthClient authorization code + PKCE", () => {
  const dirs: string[] = [];
  const makeStore = (cipher = createReversibleCipher()) => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-google-oauth-"));
    dirs.push(dir);
    return new GoogleDriveTokenStore({ storageDir: dir, cipher });
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("authorizes through loopback PKCE, validates state, sends the installed-app client secret in the exchange, and stores tokens", async () => {
    const tokenStore = makeStore();
    const fakeSession = createFakeSession();
    const events: string[] = [];
    let authorizationUrl = "";
    let tokenRequest: { url: string; init?: RequestInit } | null = null;
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      tokenRequest = { url: String(input), init };
      return tokenResponse();
    });
    const client = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore,
      startLoopback: fakeSession.startLoopback,
      openExternal: vi.fn(async (url: string) => {
        authorizationUrl = url;
        events.push("open-browser");
        const parsed = new URL(url);
        fakeSession.resolveCallback({
          code: "auth-code-1",
          state: parsed.searchParams.get("state"),
          error: null,
          errorDescription: null,
        });
      }),
      fetch: fetchMock,
      clock: () => 1_000_000,
      randomBytes: (size) => new Uint8Array(size).fill(7),
    });

    const result = await client.authorize({
      onWaiting: () => events.push("waiting"),
    });
    expect(result).toEqual({ status: "authorized" });
    expect(events).toEqual(["open-browser", "waiting"]);
    expect(fakeSession.session.close).toHaveBeenCalledTimes(1);

    const authUrl = new URL(authorizationUrl);
    expect(`${authUrl.origin}${authUrl.pathname}`).toBe(CONFIG.authorizationEndpoint);
    expect(authUrl.searchParams.get("client_id")).toBe(CONFIG.clientId);
    expect(authUrl.searchParams.get("redirect_uri")).toBe(fakeSession.session.redirectUri);
    expect(authUrl.searchParams.get("response_type")).toBe("code");
    expect(authUrl.searchParams.get("scope")).toBe(GOOGLE_DRIVE_APPDATA_SCOPE);
    expect(authUrl.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authUrl.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(authUrl.searchParams.get("access_type")).toBe("offline");
    expect(authUrl.searchParams.get("prompt")).toBe("consent");
    expect(authUrl.search).not.toContain("client_secret");

    expect(tokenRequest?.url).toBe(CONFIG.tokenEndpoint);
    const exchangeBody = parseFormBody(tokenRequest?.init);
    expect(exchangeBody.get("grant_type")).toBe("authorization_code");
    expect(exchangeBody.get("code")).toBe("auth-code-1");
    expect(exchangeBody.get("client_id")).toBe(CONFIG.clientId);
    expect(exchangeBody.get("redirect_uri")).toBe(fakeSession.session.redirectUri);
    const verifier = exchangeBody.get("code_verifier") ?? "";
    expect(verifier.length).toBeGreaterThan(40);
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
      authUrl.searchParams.get("code_challenge"),
    );
    expect(exchangeBody.get("client_secret")).toBe(CONFIG.clientSecret);

    await expect(tokenStore.loadTokens()).resolves.toEqual({
      accessToken: "ya29.access-1",
      refreshToken: "1//refresh-1",
      expiresAt: 1_000_000 + 3_600_000,
      tokenType: "Bearer",
      scope: GOOGLE_DRIVE_APPDATA_SCOPE,
    });
  });

  it("reports denied, cancelled, timeout, state mismatch, browser failure, and offline outcomes safely", async () => {
    const tokenStore = makeStore();

    const deniedSession = createFakeSession();
    const denied = await new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore,
      startLoopback: deniedSession.startLoopback,
      openExternal: async (url) => {
        deniedSession.resolveCallback({
          code: null,
          state: new URL(url).searchParams.get("state"),
          error: "access_denied",
          errorDescription: "User denied access",
        });
      },
      fetch: vi.fn(),
    }).authorize();
    expect(denied).toEqual({ status: "denied" });
    expect(deniedSession.session.close).toHaveBeenCalled();

    const mismatchedErrorSession = createFakeSession();
    const mismatchedErrorFetch = vi.fn();
    const mismatchedError = await new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore,
      startLoopback: mismatchedErrorSession.startLoopback,
      openExternal: async () => {
        mismatchedErrorSession.resolveCallback({
          code: null,
          state: "wrong-state",
          error: "access_denied",
          errorDescription: "User denied access",
        });
      },
      fetch: mismatchedErrorFetch,
    }).authorize();
    expect(mismatchedError).toEqual({ status: "error", reason: "state-mismatch" });
    expect(mismatchedErrorFetch).not.toHaveBeenCalled();

    const cancelSession = createFakeSession();
    const abortController = new AbortController();
    const pendingCancel = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore,
      startLoopback: cancelSession.startLoopback,
      openExternal: async () => {
        abortController.abort();
      },
      fetch: vi.fn(),
    }).authorize({ signal: abortController.signal });
    await expect(pendingCancel).resolves.toEqual({ status: "cancelled" });
    expect(cancelSession.session.close).toHaveBeenCalled();

    const timeoutSession = createFakeSession();
    const timedOut = await new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore,
      timeoutMs: 5,
      startLoopback: timeoutSession.startLoopback,
      openExternal: async () => undefined,
      fetch: vi.fn(),
    }).authorize();
    expect(timedOut).toEqual({ status: "timeout" });
    expect(timeoutSession.session.close).toHaveBeenCalled();

    const mismatchSession = createFakeSession();
    const fetchOnMismatch = vi.fn();
    const mismatch = await new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore,
      startLoopback: mismatchSession.startLoopback,
      openExternal: async (url) => {
        expect(new URL(url).searchParams.get("state")).toBeTruthy();
        mismatchSession.resolveCallback({
          code: "auth-code",
          state: "wrong-state",
          error: null,
          errorDescription: null,
        });
      },
      fetch: fetchOnMismatch,
    }).authorize();
    expect(mismatch).toEqual({ status: "error", reason: "state-mismatch" });
    expect(fetchOnMismatch).not.toHaveBeenCalled();

    const browserSession = createFakeSession();
    const browserFailed = await new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore,
      startLoopback: browserSession.startLoopback,
      openExternal: async () => {
        throw new Error("no browser");
      },
      fetch: vi.fn(),
    }).authorize();
    expect(browserFailed).toEqual({ status: "error", reason: "browser-open-failed" });

    const offlineSession = createFakeSession();
    const offline = await new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore,
      startLoopback: offlineSession.startLoopback,
      openExternal: async (url) => {
        offlineSession.resolveCallback({
          code: "auth-code",
          state: new URL(url).searchParams.get("state"),
          error: null,
          errorDescription: null,
        });
      },
      fetch: vi.fn(async () => {
        throw new TypeError("network down");
      }),
    }).authorize();
    expect(offline).toEqual({ status: "error", reason: "offline" });
    await expect(tokenStore.loadTokens()).resolves.toBeNull();
  });

  it("starts the bundled default OAuth client flow without environment configuration", async () => {
    const tokenStore = makeStore();
    const fakeSession = createFakeSession();
    let authorizationUrl = "";
    const result = await new GoogleDriveOAuthClient({
      config: resolveGoogleDriveOAuthConfig({}),
      tokenStore,
      startLoopback: fakeSession.startLoopback,
      openExternal: async (url) => {
        authorizationUrl = url;
        const parsed = new URL(url);
        fakeSession.resolveCallback({
          code: "auth-code-default",
          state: parsed.searchParams.get("state"),
          error: null,
          errorDescription: null,
        });
      },
      fetch: vi.fn(async (_input: string | URL, init?: RequestInit) => {
        const body = parseFormBody(init);
        expect(body.get("client_id")).toBe(DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_ID);
        expect(body.get("client_secret")).toBe(DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_SECRET);
        return tokenResponse();
      }),
    }).authorize();

    expect(result).toEqual({ status: "authorized" });
    const authUrl = new URL(authorizationUrl);
    expect(`${authUrl.origin}${authUrl.pathname}`).toBe(DEFAULT_GOOGLE_AUTHORIZATION_ENDPOINT);
    expect(authUrl.searchParams.get("client_id")).toBe(DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_ID);
    expect(authUrl.searchParams.get("scope")).toBe(GOOGLE_DRIVE_APPDATA_SCOPE);
    expect(authUrl.search).not.toContain("client_secret");
  });

  it("reports token-storage failure after a successful exchange without falling back to plaintext", async () => {
    const failingStore = makeStore(createReversibleCipher({ failEncrypt: true }));
    const fakeSession = createFakeSession();
    const result = await new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore: failingStore,
      startLoopback: fakeSession.startLoopback,
      openExternal: async (url) => {
        fakeSession.resolveCallback({
          code: "auth-code",
          state: new URL(url).searchParams.get("state"),
          error: null,
          errorDescription: null,
        });
      },
      fetch: vi.fn(async () => tokenResponse()),
    }).authorize();
    expect(result).toEqual({ status: "error", reason: "token-storage-failed" });
  });

  it("refreshes expired access tokens, reuses fresh tokens, rotates refresh tokens, and coalesces concurrent refreshes", async () => {
    const tokenStore = makeStore();
    const now = 1_000_000;
    const expiredTokens: GoogleDriveTokens = {
      accessToken: "old-access",
      refreshToken: "old-refresh",
      expiresAt: now + 1_000,
      tokenType: "Bearer",
    };
    await tokenStore.saveTokens(expiredTokens);
    const refreshGate = deferred<void>();
    let tokenCalls = 0;
    const fetchMock = vi.fn(async (_input: string | URL, init?: RequestInit) => {
      tokenCalls += 1;
      const body = parseFormBody(init);
      expect(body.get("grant_type")).toBe("refresh_token");
      expect(body.get("refresh_token")).toBe(tokenCalls === 1 ? "old-refresh" : "new-refresh");
      expect(body.get("client_id")).toBe(CONFIG.clientId);
      expect(body.get("client_secret")).toBe(CONFIG.clientSecret);
      if (tokenCalls === 1) {
        await refreshGate.promise;
      }
      return tokenResponse({
        access_token: "new-access",
        refresh_token: "new-refresh",
        expires_in: 1800,
      });
    });
    const client = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore,
      openExternal: vi.fn(),
      fetch: fetchMock,
      clock: () => now,
    });

    const first = client.getAccessToken();
    const second = client.getAccessToken();
    refreshGate.resolve();
    await expect(Promise.all([first, second])).resolves.toEqual(["new-access", "new-access"]);
    expect(tokenCalls).toBe(1);
    await expect(tokenStore.loadTokens()).resolves.toEqual({
      accessToken: "new-access",
      refreshToken: "new-refresh",
      expiresAt: now + 1_800_000,
      tokenType: "Bearer",
      scope: GOOGLE_DRIVE_APPDATA_SCOPE,
    });

    await expect(client.getAccessToken()).resolves.toBe("new-access");
    expect(tokenCalls).toBe(1);

    await expect(client.getAccessToken({ forceRefresh: true })).resolves.toBe("new-access");
    expect(tokenCalls).toBe(2);
  });

  it("maps refresh failure, offline refresh, storage failure, and missing tokens to explicit errors", async () => {
    const now = 1_000_000;
    const expiredTokens: GoogleDriveTokens = {
      accessToken: "old-access",
      refreshToken: "old-refresh",
      expiresAt: now,
      tokenType: "Bearer",
    };

    const store = makeStore();
    await store.saveTokens(expiredTokens);
    const invalidGrantClient = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore: store,
      openExternal: vi.fn(),
      clock: () => now,
      fetch: vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "invalid_grant" }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    });
    await expect(invalidGrantClient.getAccessToken()).rejects.toMatchObject({
      name: "GoogleDriveAccessTokenError",
      code: "refresh-failed",
    });

    const offlineClient = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore: store,
      openExternal: vi.fn(),
      clock: () => now,
      fetch: vi.fn(async () => {
        throw new TypeError("offline");
      }),
    });
    await expect(offlineClient.getAccessToken()).rejects.toBeInstanceOf(
      GoogleDriveAccessTokenError,
    );
    await expect(offlineClient.getAccessToken()).rejects.toMatchObject({ code: "offline" });

    const unavailableFetch = vi.fn();
    const unavailableDir = mkdtempSync(join(tmpdir(), "tranquility-gd-unavailable-"));
    dirs.push(unavailableDir);
    const availableCipher = createReversibleCipher();
    await new GoogleDriveTokenStore({
      storageDir: unavailableDir,
      cipher: availableCipher,
    }).saveTokens(expiredTokens);
    const unavailableStore = new GoogleDriveTokenStore({
      storageDir: unavailableDir,
      cipher: { ...availableCipher, isEncryptionAvailable: () => false },
    });
    const storageClient = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore: unavailableStore,
      openExternal: vi.fn(),
      clock: () => now,
      fetch: unavailableFetch,
    });
    await expect(storageClient.getAccessToken()).rejects.toMatchObject({
      code: "token-storage",
    });
    expect(unavailableFetch).not.toHaveBeenCalled();

    const preAbortedFetch = vi.fn();
    const preAbortedClient = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore: store,
      openExternal: vi.fn(),
      clock: () => now,
      fetch: preAbortedFetch,
    });
    const preAbortedController = new AbortController();
    preAbortedController.abort();
    await expect(
      preAbortedClient.getAccessToken({ signal: preAbortedController.signal }),
    ).rejects.toMatchObject({ code: "offline" });
    expect(preAbortedFetch).not.toHaveBeenCalled();

    const emptyStore = makeStore();
    const missingClient = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore: emptyStore,
      openExternal: vi.fn(),
      clock: () => now,
      fetch: vi.fn(),
    });
    await expect(missingClient.getAccessToken()).rejects.toMatchObject({ code: "not-connected" });
  });

  it("serializes revoke/clear against an in-flight refresh save and restores previous tokens on discard", async () => {
    const now = 1_000_000;
    const dir = mkdtempSync(join(tmpdir(), "tranquility-gd-token-race-"));
    dirs.push(dir);
    const store = new GoogleDriveTokenStore({
      storageDir: dir,
      cipher: createReversibleCipher(),
    });
    const expiredTokens: GoogleDriveTokens = {
      accessToken: "old-access",
      refreshToken: "old-refresh",
      expiresAt: now,
      tokenType: "Bearer",
    };
    await store.saveTokens(expiredTokens);
    const originalSave = store.saveTokens.bind(store);
    let releaseSave!: () => void;
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    let markSaveStarted!: () => void;
    const saveStarted = new Promise<void>((resolve) => {
      markSaveStarted = resolve;
    });
    store.saveTokens = async (tokens) => {
      markSaveStarted();
      await saveGate;
      await originalSave(tokens);
    };
    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url) === CONFIG.tokenEndpoint) {
        return tokenResponse({
          access_token: "new-access",
          refresh_token: "new-refresh",
        });
      }
      return new Response("", { status: 200 });
    });
    const client = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore: store,
      openExternal: vi.fn(),
      fetch: fetchMock,
      clock: () => now,
    });

    const refreshPromise = client.getAccessToken();
    await saveStarted;
    const revokePromise = client.revokeAndClearTokens();
    releaseSave();
    await expect(refreshPromise).resolves.toBe("new-access");
    await revokePromise;
    await expect(store.loadTokens()).resolves.toBeNull();

    await store.saveTokens(expiredTokens);
    store.saveTokens = originalSave;
    const previous = await store.loadTokens();
    expect(previous).toEqual(expiredTokens);
    await store.saveTokens({
      accessToken: "replacement-access",
      refreshToken: "replacement-refresh",
      expiresAt: now + 3_600_000,
      tokenType: "Bearer",
    });
    fetchMock.mockClear();
    await client.discardStoredTokensAndRestore(previous);
    const [revokeUrl, revokeInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(revokeUrl).toBe(CONFIG.revokeEndpoint);
    expect(parseFormBody(revokeInit).get("token")).toBe("replacement-refresh");
    await expect(store.loadTokens()).resolves.toEqual(expiredTokens);

    await client.discardStoredTokensAndRestore(null);
    await expect(store.loadTokens()).resolves.toBeNull();
  });

  it("revokes tokens best-effort on disconnect and always clears local credentials", async () => {
    const now = 1_000_000;
    const tokens: GoogleDriveTokens = {
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: now + 10_000_000,
      tokenType: "Bearer",
    };
    const store = makeStore();
    await store.saveTokens(tokens);
    const fetchMock = vi.fn(async () => new Response("", { status: 200 }));
    const client = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore: store,
      openExternal: vi.fn(),
      fetch: fetchMock,
      clock: () => now,
    });
    await client.revokeAndClearTokens();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(CONFIG.revokeEndpoint);
    expect(parseFormBody(init).get("token")).toBe("refresh");
    await expect(store.loadTokens()).resolves.toBeNull();

    await store.saveTokens(tokens);
    const failingClient = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore: store,
      openExternal: vi.fn(),
      fetch: vi.fn(async () => {
        throw new TypeError("offline");
      }),
      clock: () => now,
    });
    await expect(failingClient.revokeAndClearTokens()).resolves.toBeUndefined();
    await expect(store.loadTokens()).resolves.toBeNull();
  });

  it("bounds token endpoint response bodies with timeout and external abort", async () => {
    const tokenStore = makeStore();
    const tokenDir = mkdtempSync(join(tmpdir(), "tranquility-gd-body-"));
    dirs.push(tokenDir);
    const storeForRefresh = new GoogleDriveTokenStore({
      storageDir: tokenDir,
      cipher: createReversibleCipher(),
    });
    await storeForRefresh.saveTokens({
      accessToken: "old-access",
      refreshToken: "old-refresh",
      expiresAt: 1_000_000,
      tokenType: "Bearer",
    });

    const hangingJsonResponse = (
      markStarted: () => void,
      signal: AbortSignal | undefined,
    ): Response =>
      ({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: () => {
          markStarted();
          return new Promise((_resolve, reject) => {
            if (signal?.aborted) {
              reject(new DOMException("Aborted", "AbortError"));
              return;
            }
            signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          });
        },
      }) as unknown as Response;

    const timeoutSession = createFakeSession();
    const tokenBodyTimeout = await new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore,
      requestTimeoutMs: 5,
      startLoopback: timeoutSession.startLoopback,
      openExternal: async (url) => {
        timeoutSession.resolveCallback({
          code: "code",
          state: new URL(url).searchParams.get("state"),
          error: null,
          errorDescription: null,
        });
      },
      fetch: vi.fn(async (_input: string | URL, init?: RequestInit) =>
        hangingJsonResponse(() => {}, init?.signal),
      ),
      clock: () => 1_000_000,
    }).authorize();
    expect(tokenBodyTimeout).toEqual({ status: "error", reason: "offline" });

    const abortSession = createFakeSession();
    const abortController = new AbortController();
    let bodyStarted!: () => void;
    const bodyStartedPromise = new Promise<void>((resolve) => {
      bodyStarted = resolve;
    });
    const abortPromise = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore,
      requestTimeoutMs: 1_000,
      startLoopback: abortSession.startLoopback,
      openExternal: async (url) => {
        abortSession.resolveCallback({
          code: "code",
          state: new URL(url).searchParams.get("state"),
          error: null,
          errorDescription: null,
        });
      },
      fetch: vi.fn(async (_input: string | URL, init?: RequestInit) =>
        hangingJsonResponse(bodyStarted, init?.signal),
      ),
      clock: () => 1_000_000,
    }).authorize({ signal: abortController.signal });
    await bodyStartedPromise;
    abortController.abort();
    await expect(abortPromise).resolves.toEqual({ status: "cancelled" });

    const refreshTimeoutFetch = vi.fn(async (_input: string | URL, init?: RequestInit) =>
      hangingJsonResponse(() => {}, init?.signal),
    );
    const refreshClient = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore: storeForRefresh,
      requestTimeoutMs: 5,
      openExternal: vi.fn(),
      fetch: refreshTimeoutFetch,
      clock: () => 1_000_000,
    });
    await expect(refreshClient.getAccessToken()).rejects.toMatchObject({ code: "offline" });
    expect(refreshTimeoutFetch).toHaveBeenCalledTimes(1);
  });

  it("updates local token storage before best-effort revocation and preserves tokens on storage failures", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tranquility-gd-clear-order-"));
    dirs.push(dir);
    const store = new GoogleDriveTokenStore({
      storageDir: dir,
      cipher: createReversibleCipher(),
    });
    const tokens: GoogleDriveTokens = {
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: 2_000_000,
      tokenType: "Bearer",
    };
    await store.saveTokens(tokens);
    const fetchMock = vi.fn(async () => new Response("", { status: 200 }));
    const client = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore: store,
      openExternal: vi.fn(),
      fetch: fetchMock,
      clock: () => 1_000_000,
    });

    const clearSpy = vi
      .spyOn(store, "clearTokens")
      .mockRejectedValueOnce(new Error("clear failed"));
    await expect(client.revokeAndClearTokens()).rejects.toThrow("clear failed");
    expect(fetchMock).not.toHaveBeenCalled();
    clearSpy.mockRestore();
    await expect(store.loadTokens()).resolves.toEqual(tokens);

    const replacement: GoogleDriveTokens = {
      accessToken: "replacement-access",
      refreshToken: "replacement-refresh",
      expiresAt: 2_000_000,
      tokenType: "Bearer",
    };
    await store.saveTokens(replacement);
    const saveSpy = vi
      .spyOn(store, "saveTokens")
      .mockRejectedValueOnce(new Error("restore failed"));
    fetchMock.mockClear();
    await expect(client.discardStoredTokensAndRestore(tokens)).rejects.toThrow("restore failed");
    expect(fetchMock).not.toHaveBeenCalled();
    saveSpy.mockRestore();
    await expect(store.loadTokens()).resolves.toBeNull();
  });

  it("rejects an aborted getAccessToken promptly while a coalesced refresh continues", async () => {
    const now = 1_000_000;
    const dir = mkdtempSync(join(tmpdir(), "tranquility-gd-refresh-abort-"));
    dirs.push(dir);
    const store = new GoogleDriveTokenStore({
      storageDir: dir,
      cipher: createReversibleCipher(),
    });
    await store.saveTokens({
      accessToken: "old-access",
      refreshToken: "old-refresh",
      expiresAt: now,
      tokenType: "Bearer",
    });
    const gate = deferred<void>();
    let markFetchStarted!: () => void;
    const fetchStarted = new Promise<void>((resolve) => {
      markFetchStarted = resolve;
    });
    const fetchMock = vi.fn(async () => {
      markFetchStarted();
      await gate.promise;
      return tokenResponse({
        access_token: "new-access",
        refresh_token: "new-refresh",
        expires_in: 1800,
      });
    });
    const client = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore: store,
      openExternal: vi.fn(),
      fetch: fetchMock,
      clock: () => now,
    });
    const controller = new AbortController();
    const abortedRefresh = client.getAccessToken({ signal: controller.signal });
    const healthyRefresh = client.getAccessToken();
    await fetchStarted;
    controller.abort();
    await expect(abortedRefresh).rejects.toMatchObject({ code: "offline" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    gate.resolve();
    await expect(healthyRefresh).resolves.toBe("new-access");
    await expect(store.loadTokens()).resolves.toMatchObject({ accessToken: "new-access" });
  });

  it("does not start a refresh when disconnect clears tokens while loading stored credentials", async () => {
    const now = 1_000_000;
    const dir = mkdtempSync(join(tmpdir(), "tranquility-gd-load-disconnect-"));
    dirs.push(dir);
    const store = new GoogleDriveTokenStore({
      storageDir: dir,
      cipher: createReversibleCipher(),
    });
    await store.saveTokens({
      accessToken: "old-access",
      refreshToken: "old-refresh",
      expiresAt: now,
      tokenType: "Bearer",
    });
    const originalLoad = store.loadTokens.bind(store);
    let releaseLoad!: () => void;
    const loadGate = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });
    let markLoadStarted!: () => void;
    const loadStarted = new Promise<void>((resolve) => {
      markLoadStarted = resolve;
    });
    let loadCalls = 0;
    store.loadTokens = async () => {
      loadCalls += 1;
      if (loadCalls === 1) {
        markLoadStarted();
        await loadGate;
      }
      return originalLoad();
    };
    const fetchMock = vi.fn();
    const client = new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore: store,
      openExternal: vi.fn(),
      fetch: fetchMock,
      clock: () => now,
    });

    const pendingAccessToken = client.getAccessToken();
    await loadStarted;
    const disconnectPromise = client.revokeAndClearTokens();
    releaseLoad();
    await expect(pendingAccessToken).rejects.toMatchObject({
      name: "GoogleDriveAccessTokenError",
      code: "not-connected",
    });
    await disconnectPromise;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [revokeUrl, revokeInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(revokeUrl).toBe(CONFIG.revokeEndpoint);
    expect(new URLSearchParams(String(revokeInit.body)).get("token")).toBe("old-refresh");
    await expect(store.loadTokens()).resolves.toBeNull();
  });

  it("uses a real one-shot loopback HTTP listener without external network access", async () => {
    const session = await createLoopbackOAuthSession();
    const callbackPromise = session.waitForCallback();
    const response = await fetch(`${session.redirectUri}?code=abc&state=state-1`);
    expect(response.status).toBe(200);
    await expect(callbackPromise).resolves.toEqual({
      code: "abc",
      state: "state-1",
      error: null,
      errorDescription: null,
    });
    await session.close();

    const mismatchSession = await createLoopbackOAuthSession({ expectedState: "expected-state" });
    const mismatchCallback = mismatchSession.waitForCallback();
    const wrongStateResponse = await fetch(
      `${mismatchSession.redirectUri}?code=bad&state=wrong-state`,
    );
    expect(wrongStateResponse.status).toBe(400);
    await expect(mismatchCallback).resolves.toMatchObject({
      code: "bad",
      state: "wrong-state",
    });
    await mismatchSession.close();

    const stateSession = await createLoopbackOAuthSession({ expectedState: "expected-state" });
    const stateCallback = stateSession.waitForCallback();
    const wrongHostStatus = await new Promise<number>((resolve, reject) => {
      const request = httpRequest(
        `${stateSession.redirectUri}?code=abc&state=expected-state`,
        { headers: { Host: "evil.example.test" } },
        (response) => {
          response.resume();
          resolve(response.statusCode ?? 0);
        },
      );
      request.on("error", reject);
      request.end();
    });
    expect(wrongHostStatus).toBe(400);
    const validResponse = await fetch(`${stateSession.redirectUri}?code=good&state=expected-state`);
    expect(validResponse.status).toBe(200);
    await expect(stateCallback).resolves.toMatchObject({
      code: "good",
      state: "expected-state",
    });
    await stateSession.close();

    const tokenStore = makeStore();
    const mismatchFetch = vi.fn();
    const mismatchResult = await new GoogleDriveOAuthClient({
      config: CONFIG,
      tokenStore,
      startLoopback: createLoopbackOAuthSession,
      timeoutMs: 60_000,
      openExternal: async (authorizationUrl) => {
        const redirectUri = new URL(authorizationUrl).searchParams.get("redirect_uri");
        expect(redirectUri).toBeTruthy();
        const callbackResponse = await fetch(`${redirectUri}?code=bad&state=wrong-state`);
        expect(callbackResponse.status).toBe(400);
      },
      fetch: mismatchFetch,
    }).authorize();
    expect(mismatchResult).toEqual({ status: "error", reason: "state-mismatch" });
    expect(mismatchFetch).not.toHaveBeenCalled();

    const secondSession = await createLoopbackOAuthSession();
    const notFound = await new Promise<number>((resolve, reject) => {
      const request = httpRequest(
        `${secondSession.redirectUri.replace("/oauth2callback", "/other")}`,
        (response) => {
          response.resume();
          resolve(response.statusCode ?? 0);
        },
      );
      request.on("error", reject);
      request.end();
    });
    expect(notFound).toBe(404);
    await secondSession.close();
  });
  it("rejects duplicate loopback callbacks and allows repeated session close", async () => {
    const session = await createLoopbackOAuthSession();
    const callbackPromise = session.waitForCallback();
    const first = await fetch(`${session.redirectUri}?code=one&state=s1`);
    expect(first.status).toBe(200);
    const duplicate = await fetch(`${session.redirectUri}?code=two&state=s2`);
    expect(duplicate.status).toBe(409);
    await expect(callbackPromise).resolves.toMatchObject({ code: "one", state: "s1" });
    await session.close();
    await expect(session.close()).resolves.toBeUndefined();
  });
});
