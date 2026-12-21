import { createHash, randomBytes as nodeRandomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  type OAuthLoopbackCallback,
  type OAuthLoopbackSession,
  type StartOAuthLoopbackServer,
  createLoopbackOAuthSession,
} from "./google-drive-oauth-loopback.js";
import type { GoogleDriveTokenStore, GoogleDriveTokens } from "./google-drive-token-store.js";

export const GOOGLE_DRIVE_APPDATA_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
export const DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_ID =
  "267786132556-r3s7b8ap0vcd0hcemd2vdfg2mvs8ivom.apps.googleusercontent.com";
export const DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_SECRET =
  __TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET__.trim();
export const DEFAULT_GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
export const DEFAULT_GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
export const DEFAULT_GOOGLE_REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";

export const GOOGLE_DRIVE_OAUTH_ENV = {
  clientId: "TRANQUILITY_GOOGLE_OAUTH_CLIENT_ID",
  clientSecret: "TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET",
  authorizationEndpoint: "TRANQUILITY_GOOGLE_OAUTH_AUTH_URI",
  tokenEndpoint: "TRANQUILITY_GOOGLE_OAUTH_TOKEN_URI",
  revokeEndpoint: "TRANQUILITY_GOOGLE_OAUTH_REVOKE_URI",
  scope: "TRANQUILITY_GOOGLE_OAUTH_SCOPE",
} as const;

export interface GoogleDriveOAuthConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly revokeEndpoint: string;
  readonly scope: string;
}

function envValue(env: Record<string, string | undefined>, key: string): string | undefined {
  const value = env[key]?.trim();
  return value && value.length > 0 ? value : undefined;
}

export function resolveGoogleDriveOAuthConfig(
  env: Record<string, string | undefined> = process.env,
): GoogleDriveOAuthConfig {
  return {
    clientId:
      envValue(env, GOOGLE_DRIVE_OAUTH_ENV.clientId) ?? DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_ID,
    clientSecret:
      envValue(env, GOOGLE_DRIVE_OAUTH_ENV.clientSecret) ??
      DEFAULT_GOOGLE_DRIVE_OAUTH_CLIENT_SECRET,
    authorizationEndpoint:
      envValue(env, GOOGLE_DRIVE_OAUTH_ENV.authorizationEndpoint) ??
      DEFAULT_GOOGLE_AUTHORIZATION_ENDPOINT,
    tokenEndpoint:
      envValue(env, GOOGLE_DRIVE_OAUTH_ENV.tokenEndpoint) ?? DEFAULT_GOOGLE_TOKEN_ENDPOINT,
    revokeEndpoint:
      envValue(env, GOOGLE_DRIVE_OAUTH_ENV.revokeEndpoint) ?? DEFAULT_GOOGLE_REVOKE_ENDPOINT,
    scope: envValue(env, GOOGLE_DRIVE_OAUTH_ENV.scope) ?? GOOGLE_DRIVE_APPDATA_SCOPE,
  };
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export type GoogleDriveOAuthErrorReason =
  | "browser-open-failed"
  | "state-mismatch"
  | "authorization-failed"
  | "offline"
  | "token-storage-failed";

export type GoogleDriveAuthorizationResult =
  | { status: "authorized" }
  | { status: "cancelled" }
  | { status: "denied" }
  | { status: "timeout" }
  | { status: "error"; reason: GoogleDriveOAuthErrorReason };

export type GoogleDriveAccessTokenErrorCode =
  | "not-connected"
  | "refresh-failed"
  | "offline"
  | "token-storage"
  | "invalid-response";

export class GoogleDriveAccessTokenError extends Error {
  readonly code: GoogleDriveAccessTokenErrorCode;

  constructor(code: GoogleDriveAccessTokenErrorCode, message: string) {
    super(message);
    this.name = "GoogleDriveAccessTokenError";
    this.code = code;
  }
}

export interface GoogleDriveOAuthClientOptions {
  config: GoogleDriveOAuthConfig;
  tokenStore: GoogleDriveTokenStore;
  openExternal: (url: string) => Promise<void>;
  startLoopback?: StartOAuthLoopbackServer;
  fetch?: FetchLike;
  clock?: () => number;
  randomBytes?: (size: number) => Uint8Array;
  timeoutMs?: number;
  requestTimeoutMs?: number;
}

interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token: string;
  token_type: string;
  scope?: string;
}

const AuthorizationTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  refresh_token: z.string().min(1),
  token_type: z.string().min(1),
  scope: z.string().min(1).optional(),
});

const RefreshTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  refresh_token: z.string().min(1).optional(),
  token_type: z.string().min(1),
  scope: z.string().min(1).optional(),
});

const OAuthErrorResponseSchema = z.object({
  error: z.string().optional(),
});

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30 * 1000;
const ACCESS_TOKEN_EXPIRY_SKEW_MS = 60 * 1000;

function base64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function statesMatch(expected: string, actual: string | null): boolean {
  if (actual === null) {
    return false;
  }
  const expectedBytes = Buffer.from(expected, "utf-8");
  const actualBytes = Buffer.from(actual, "utf-8");
  return (
    expectedBytes.byteLength === actualBytes.byteLength &&
    timingSafeEqual(expectedBytes, actualBytes)
  );
}

async function parseJsonBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * Installed-app Google OAuth 2.0 Authorization Code + PKCE client using a
 * loopback redirect. The installed-app client secret is non-confidential app
 * config sent alongside the public client ID on token exchange and refresh.
 */
export class GoogleDriveOAuthClient {
  private readonly options: GoogleDriveOAuthClientOptions;
  private readonly config: GoogleDriveOAuthConfig;
  private readonly tokenStore: GoogleDriveTokenStore;
  private readonly fetchFn: FetchLike;
  private readonly clock: () => number;
  private readonly randomBytes: (size: number) => Uint8Array;
  private readonly startLoopback: StartOAuthLoopbackServer;
  private readonly timeoutMs: number;
  private readonly requestTimeoutMs: number;
  private refreshPromise: Promise<string> | null = null;
  private credentialGeneration = 0;
  private tokenQueue: Promise<void> = Promise.resolve();

  private withTokenLock<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tokenQueue.then(task, task);
    this.tokenQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  constructor(options: GoogleDriveOAuthClientOptions) {
    this.options = options;
    this.config = options.config;
    this.tokenStore = options.tokenStore;
    this.fetchFn = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.clock = options.clock ?? (() => Date.now());
    this.randomBytes = options.randomBytes ?? ((size) => new Uint8Array(nodeRandomBytes(size)));
    this.startLoopback = options.startLoopback ?? createLoopbackOAuthSession;
    this.timeoutMs = Math.max(1, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    this.requestTimeoutMs = Math.max(1, options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
  }

  async authorize(
    options: {
      signal?: AbortSignal;
      onWaiting?: () => void;
      onReplacedTokens?: (previousTokens: GoogleDriveTokens | null) => void;
    } = {},
  ): Promise<GoogleDriveAuthorizationResult> {
    const config = this.config;
    if (options.signal?.aborted) {
      return { status: "cancelled" };
    }

    const verifier = base64Url(this.randomBytes(64));
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const state = base64Url(this.randomBytes(32));
    const flowGeneration = this.credentialGeneration;

    let session: OAuthLoopbackSession;
    try {
      session = await this.startLoopback({ expectedState: state });
    } catch {
      return options.signal?.aborted
        ? { status: "cancelled" }
        : { status: "error", reason: "authorization-failed" };
    }

    try {
      let authorizationUrl: string;
      try {
        const url = new URL(config.authorizationEndpoint);
        url.searchParams.set("client_id", config.clientId);
        url.searchParams.set("redirect_uri", session.redirectUri);
        url.searchParams.set("response_type", "code");
        url.searchParams.set("scope", config.scope);
        url.searchParams.set("state", state);
        url.searchParams.set("code_challenge", challenge);
        url.searchParams.set("code_challenge_method", "S256");
        url.searchParams.set("access_type", "offline");
        url.searchParams.set("prompt", "consent");
        url.searchParams.set("include_granted_scopes", "false");
        authorizationUrl = url.toString();
      } catch {
        return { status: "error", reason: "authorization-failed" };
      }

      try {
        await this.options.openExternal(authorizationUrl);
      } catch {
        return { status: "error", reason: "browser-open-failed" };
      }
      options.onWaiting?.();

      const callbackOutcome = await this.waitForCallback(session, options.signal);
      if (callbackOutcome.kind === "cancelled") {
        return { status: "cancelled" };
      }
      if (callbackOutcome.kind === "timeout") {
        return { status: "timeout" };
      }
      if (callbackOutcome.kind === "error") {
        return { status: "error", reason: "authorization-failed" };
      }
      return await this.completeAuthorization(
        callbackOutcome.callback,
        state,
        verifier,
        session.redirectUri,
        config,
        flowGeneration,
        options.signal,
        options.onReplacedTokens,
      );
    } finally {
      try {
        await session.close();
      } catch {
        // The one-shot loopback listener is best-effort closed.
      }
    }
  }

  private waitForCallback(
    session: OAuthLoopbackSession,
    signal?: AbortSignal,
  ): Promise<
    | { kind: "callback"; callback: OAuthLoopbackCallback }
    | { kind: "cancelled" }
    | { kind: "timeout" }
    | { kind: "error" }
  > {
    return new Promise((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        signal?.removeEventListener("abort", onAbort);
      };
      const finish = (
        outcome:
          | { kind: "callback"; callback: OAuthLoopbackCallback }
          | { kind: "cancelled" }
          | { kind: "timeout" }
          | { kind: "error" },
      ) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(outcome);
      };
      const onAbort = () => finish({ kind: "cancelled" });
      signal?.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(() => finish({ kind: "timeout" }), this.timeoutMs);
      void session.waitForCallback().then(
        (callback) => finish({ kind: "callback", callback }),
        () => finish({ kind: "error" }),
      );
      if (signal?.aborted) {
        finish({ kind: "cancelled" });
      }
    });
  }

  private async completeAuthorization(
    callback: OAuthLoopbackCallback,
    expectedState: string,
    verifier: string,
    redirectUri: string,
    config: GoogleDriveOAuthConfig,
    flowGeneration: number,
    signal?: AbortSignal,
    onReplacedTokens?: (previousTokens: GoogleDriveTokens | null) => void,
  ): Promise<GoogleDriveAuthorizationResult> {
    if (!statesMatch(expectedState, callback.state)) {
      return { status: "error", reason: "state-mismatch" };
    }
    if (callback.error) {
      return callback.error === "access_denied"
        ? { status: "denied" }
        : { status: "error", reason: "authorization-failed" };
    }
    const code = callback.code;
    if (!code) {
      return { status: "error", reason: "authorization-failed" };
    }

    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    type ExchangeOutcome =
      | { kind: "ok"; parsed: TokenResponse }
      | { kind: "http-error"; retryable: boolean }
      | { kind: "invalid" };
    let outcome: ExchangeOutcome;
    try {
      outcome = await this.withRequestTimeout(async (requestSignal) => {
        const response = await this.fetchFn(config.tokenEndpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          body: body.toString(),
          signal: requestSignal,
        });
        if (!response.ok) {
          return {
            kind: "http-error" as const,
            retryable: response.status >= 500 || response.status === 429,
          };
        }
        try {
          const parsed = AuthorizationTokenResponseSchema.parse(await parseJsonBody(response));
          if (parsed.token_type.toLowerCase() !== "bearer") {
            return { kind: "invalid" as const };
          }
          return { kind: "ok" as const, parsed };
        } catch {
          return { kind: "invalid" as const };
        }
      }, signal);
    } catch {
      if (signal?.aborted) {
        return { status: "cancelled" };
      }
      return { status: "error", reason: "offline" };
    }
    if (outcome.kind === "http-error") {
      return { status: "error", reason: outcome.retryable ? "offline" : "authorization-failed" };
    }
    if (outcome.kind === "invalid") {
      return { status: "error", reason: "authorization-failed" };
    }
    const parsed = outcome.parsed;

    const tokens: GoogleDriveTokens = {
      accessToken: parsed.access_token,
      refreshToken: parsed.refresh_token,
      expiresAt: this.clock() + parsed.expires_in * 1000,
      tokenType: "Bearer",
      ...(parsed.scope ? { scope: parsed.scope } : {}),
    };
    let saved = false;
    let replacedTokens: GoogleDriveTokens | null = null;
    try {
      await this.withTokenLock(async () => {
        if (signal?.aborted || flowGeneration !== this.credentialGeneration) {
          return;
        }
        try {
          replacedTokens = await this.tokenStore.loadTokens();
        } catch {
          replacedTokens = null;
        }
        this.credentialGeneration += 1;
        await this.tokenStore.saveTokens(tokens);
        saved = true;
      });
    } catch {
      return { status: "error", reason: "token-storage-failed" };
    }
    if (!saved) {
      return signal?.aborted
        ? { status: "cancelled" }
        : { status: "error", reason: "authorization-failed" };
    }
    try {
      onReplacedTokens?.(replacedTokens);
    } catch {
      // Reconnect rollback bookkeeping must not break a successful authorization.
    }
    return { status: "authorized" };
  }

  async getAccessToken(
    options: { forceRefresh?: boolean; signal?: AbortSignal } = {},
  ): Promise<string> {
    if (options.signal?.aborted) {
      throw new GoogleDriveAccessTokenError(
        "offline",
        "Google Drive sign-in request was cancelled.",
      );
    }
    const requestGeneration = this.credentialGeneration;
    let tokens: GoogleDriveTokens | null;
    try {
      tokens = await this.withTokenLock(() => this.tokenStore.loadTokens());
    } catch {
      throw new GoogleDriveAccessTokenError(
        "token-storage",
        "Secure token storage is unavailable.",
      );
    }
    if (options.signal?.aborted) {
      throw new GoogleDriveAccessTokenError(
        "offline",
        "Google Drive sign-in request was cancelled.",
      );
    }
    if (requestGeneration !== this.credentialGeneration) {
      throw new GoogleDriveAccessTokenError("not-connected", "Google Drive was disconnected.");
    }
    if (!tokens) {
      throw new GoogleDriveAccessTokenError("not-connected", "Google Drive is not connected.");
    }
    if (!options.forceRefresh && tokens.expiresAt > this.clock() + ACCESS_TOKEN_EXPIRY_SKEW_MS) {
      return tokens.accessToken;
    }
    if (!this.refreshPromise) {
      this.refreshPromise = this.performRefresh(tokens, requestGeneration).finally(() => {
        this.refreshPromise = null;
      });
    }
    return this.awaitRefresh(this.refreshPromise, options.signal);
  }

  private awaitRefresh(refreshPromise: Promise<string>, signal?: AbortSignal): Promise<string> {
    if (!signal) {
      return refreshPromise;
    }
    const cancelledError = new GoogleDriveAccessTokenError(
      "offline",
      "Google Drive sign-in request was cancelled.",
    );
    if (signal.aborted) {
      void refreshPromise.catch(() => {});
      return Promise.reject(cancelledError);
    }
    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const cleanup = () => signal.removeEventListener("abort", onAbort);
      const onAbort = () => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(cancelledError);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      refreshPromise.then(
        (accessToken) => {
          if (settled) {
            return;
          }
          settled = true;
          cleanup();
          resolve(accessToken);
        },
        (error) => {
          if (settled) {
            return;
          }
          settled = true;
          cleanup();
          reject(error);
        },
      );
      if (signal.aborted) {
        onAbort();
      }
    });
  }

  private async performRefresh(
    tokens: GoogleDriveTokens,
    requestGeneration: number,
  ): Promise<string> {
    const config = this.config;
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokens.refreshToken,
      client_id: config.clientId,
      client_secret: config.clientSecret,
    });
    type RefreshOutcome =
      | { kind: "ok"; parsed: z.infer<typeof RefreshTokenResponseSchema> }
      | { kind: "http-error"; retryable: boolean }
      | { kind: "invalid" };
    let outcome: RefreshOutcome;
    try {
      outcome = await this.withRequestTimeout(async (requestSignal) => {
        const response = await this.fetchFn(config.tokenEndpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          body: body.toString(),
          signal: requestSignal,
        });
        if (!response.ok) {
          let errorCode: string | undefined;
          try {
            const payload = await parseJsonBody(response);
            errorCode = OAuthErrorResponseSchema.safeParse(payload).data?.error;
          } catch {
            errorCode = undefined;
          }
          return {
            kind: "http-error" as const,
            retryable:
              response.status >= 500 ||
              response.status === 429 ||
              errorCode === "temporarily_unavailable",
          };
        }
        try {
          const parsed = RefreshTokenResponseSchema.parse(await parseJsonBody(response));
          if (parsed.token_type.toLowerCase() !== "bearer") {
            return { kind: "invalid" as const };
          }
          return { kind: "ok" as const, parsed };
        } catch {
          return { kind: "invalid" as const };
        }
      });
    } catch {
      throw new GoogleDriveAccessTokenError("offline", "Could not reach Google Drive sign-in.");
    }
    if (outcome.kind === "http-error") {
      throw new GoogleDriveAccessTokenError(
        outcome.retryable ? "offline" : "refresh-failed",
        outcome.retryable
          ? "Could not reach Google Drive sign-in."
          : "Google Drive sign-in needs to be reconnected.",
      );
    }
    if (outcome.kind === "invalid") {
      throw new GoogleDriveAccessTokenError(
        "invalid-response",
        "Google Drive returned invalid tokens.",
      );
    }
    const parsed = outcome.parsed;
    const nextTokens: GoogleDriveTokens = {
      accessToken: parsed.access_token,
      refreshToken: parsed.refresh_token ?? tokens.refreshToken,
      expiresAt: this.clock() + parsed.expires_in * 1000,
      tokenType: "Bearer",
      ...((parsed.scope ?? tokens.scope) ? { scope: parsed.scope ?? tokens.scope } : {}),
    };
    try {
      await this.withTokenLock(async () => {
        if (requestGeneration !== this.credentialGeneration) {
          throw new GoogleDriveAccessTokenError("not-connected", "Google Drive was disconnected.");
        }
        await this.tokenStore.saveTokens(nextTokens);
      });
    } catch (error) {
      if (error instanceof GoogleDriveAccessTokenError) {
        throw error;
      }
      throw new GoogleDriveAccessTokenError(
        "token-storage",
        "Secure token storage is unavailable.",
      );
    }
    return nextTokens.accessToken;
  }

  /**
   * Clears local token storage before best-effort revocation of the captured
   * credentials. Network or revoke failures never block deleting local
   * credentials or remote data.
   */
  async revokeAndClearTokens(options: { signal?: AbortSignal } = {}): Promise<void> {
    const generation = ++this.credentialGeneration;
    const captured = await this.withTokenLock(
      async (): Promise<{
        tokens: GoogleDriveTokens | null;
        cleared: boolean;
      }> => {
        if (generation !== this.credentialGeneration) {
          return { tokens: null, cleared: false };
        }
        let tokens: GoogleDriveTokens | null = null;
        try {
          tokens = await this.tokenStore.loadTokens();
        } catch {
          tokens = null;
        }
        await this.tokenStore.clearTokens();
        return { tokens, cleared: true };
      },
    );
    if (captured.cleared && captured.tokens) {
      await this.revokeTokenBestEffort(
        captured.tokens.refreshToken || captured.tokens.accessToken,
        options.signal,
      );
    }
  }

  /**
   * Discards newly issued tokens after a failed or cancelled reconnect, then
   * restores the previously stored token file when one existed. Local storage
   * is updated before best-effort revocation so a storage failure never revokes
   * a credential the active connection still needs.
   */
  async discardStoredTokensAndRestore(previousTokens: GoogleDriveTokens | null): Promise<void> {
    const generation = ++this.credentialGeneration;
    const captured = await this.withTokenLock(
      async (): Promise<{
        discarded: GoogleDriveTokens | null;
        updated: boolean;
      }> => {
        if (generation !== this.credentialGeneration) {
          return { discarded: null, updated: false };
        }
        let discarded: GoogleDriveTokens | null = null;
        try {
          discarded = await this.tokenStore.loadTokens();
        } catch {
          discarded = null;
        }
        if (previousTokens) {
          try {
            await this.tokenStore.saveTokens(previousTokens);
          } catch (error) {
            try {
              await this.tokenStore.clearTokens();
            } catch {
              // Best-effort removal of replacement credentials on restore failure.
            }
            throw error;
          }
        } else {
          await this.tokenStore.clearTokens();
        }
        return { discarded, updated: true };
      },
    );
    if (captured.updated && captured.discarded) {
      await this.revokeTokenBestEffort(
        captured.discarded.refreshToken || captured.discarded.accessToken,
      );
    }
  }

  private async revokeTokenBestEffort(token: string, signal?: AbortSignal): Promise<void> {
    try {
      await this.fetchWithTimeout(
        this.config.revokeEndpoint,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          body: new URLSearchParams({ token }).toString(),
        },
        signal,
        Math.min(this.requestTimeoutMs, 5_000),
      );
    } catch {
      // Revocation is best-effort; local token cleanup still runs.
    }
  }

  private async withRequestTimeout<T>(
    operation: (signal: AbortSignal) => Promise<T>,
    externalSignal?: AbortSignal,
    timeoutOverrideMs?: number,
  ): Promise<T> {
    if (externalSignal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutOverrideMs ?? this.requestTimeoutMs);
    const onAbort = () => controller.abort();
    externalSignal?.addEventListener("abort", onAbort, { once: true });
    try {
      const result = await operation(controller.signal);
      if (controller.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      return result;
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onAbort);
    }
  }

  private fetchWithTimeout(
    url: string,
    init: RequestInit,
    externalSignal?: AbortSignal,
    timeoutOverrideMs?: number,
  ): Promise<Response> {
    return this.withRequestTimeout(
      (requestSignal) => this.fetchFn(url, { ...init, signal: requestSignal }),
      externalSignal,
      timeoutOverrideMs,
    );
  }
}
