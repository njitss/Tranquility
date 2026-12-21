import type {
  GoogleDriveConnectErrorReason,
  GoogleDriveConnectPhase,
  GoogleDriveConnectResult,
  SyncConnectErrorReason,
  SyncConnectResult,
} from "@tranquility/shared";
import {
  GoogleDriveApiClient,
  type GoogleDriveApiClientOptions,
  type GoogleDriveClient,
} from "./google-drive-api.js";
import type { GoogleDriveOAuthClient } from "./google-drive-oauth.js";
import type { GoogleDriveTokens } from "./google-drive-token-store.js";
import { GoogleDriveTransport } from "./google-drive-transport.js";
import type { GoogleDriveSyncTransportFactory, SyncTransportContext } from "./sync-engine.js";

export interface GoogleDriveSyncTransportFactoryOptions {
  getAccessToken: (options?: { forceRefresh?: boolean; signal?: AbortSignal }) => Promise<string>;
  client?: GoogleDriveClient;
  fetch?: GoogleDriveApiClientOptions["fetch"];
  baseUrl?: string;
  uploadBaseUrl?: string;
  timeoutMs?: number;
  maxAttempts?: number;
  retryDelayMs?: number;
  sleep?: GoogleDriveApiClientOptions["sleep"];
}

export function createGoogleDriveSyncTransportFactory(
  options: GoogleDriveSyncTransportFactoryOptions,
): GoogleDriveSyncTransportFactory {
  const client =
    options.client ??
    new GoogleDriveApiClient({
      getAccessToken: options.getAccessToken,
      ...(options.fetch ? { fetch: options.fetch } : {}),
      ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
      ...(options.uploadBaseUrl ? { uploadBaseUrl: options.uploadBaseUrl } : {}),
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      ...(options.maxAttempts !== undefined ? { maxAttempts: options.maxAttempts } : {}),
      ...(options.retryDelayMs !== undefined ? { retryDelayMs: options.retryDelayMs } : {}),
      ...(options.sleep ? { sleep: options.sleep } : {}),
    });
  return (context: SyncTransportContext) =>
    new GoogleDriveTransport({ client, signal: context.signal });
}

export interface GoogleDriveConnectionOAuth {
  authorize: GoogleDriveOAuthClient["authorize"];
  revokeAndClearTokens: GoogleDriveOAuthClient["revokeAndClearTokens"];
  discardStoredTokensAndRestore: GoogleDriveOAuthClient["discardStoredTokensAndRestore"];
}

export interface GoogleDriveConnectionServiceOptions {
  oauth: GoogleDriveConnectionOAuth;
  createTransport: GoogleDriveSyncTransportFactory;
  beforeDisconnect?: () => Promise<void> | void;
}

function mapSyncConnectFailure(reason: SyncConnectErrorReason): GoogleDriveConnectErrorReason {
  switch (reason) {
    case "invalid-folder":
    case "folder-unavailable":
    case "provider-timeout":
      return "folder-unavailable";
    case "permission-denied":
      return "permission-denied";
    case "newer-format":
      return "newer-format";
    case "corrupt-remote":
      return "corrupt-remote";
    case "write-failed":
      return "write-failed";
    default:
      return "sync-failed";
  }
}

/**
 * Coordinates the Google Drive OAuth connect lifecycle with SyncEngine's
 * provider-agnostic connect pass and reports connecting/waiting phases.
 */
export class GoogleDriveConnectionService {
  private readonly oauth: GoogleDriveConnectionServiceOptions["oauth"];
  private readonly createTransportFn: GoogleDriveSyncTransportFactory;
  private readonly beforeDisconnect?: () => Promise<void> | void;
  private readonly phaseListeners = new Set<(phase: GoogleDriveConnectPhase) => void>();
  private activeController: AbortController | null = null;
  private activeConnectPromise: Promise<GoogleDriveConnectResult> | null = null;

  constructor(options: GoogleDriveConnectionServiceOptions) {
    this.oauth = options.oauth;
    this.createTransportFn = options.createTransport;
    this.beforeDisconnect = options.beforeDisconnect;
  }

  createTransport = (context: SyncTransportContext) => this.createTransportFn(context);

  onConnectPhaseChanged(listener: (phase: GoogleDriveConnectPhase) => void): () => void {
    this.phaseListeners.add(listener);
    return () => {
      this.phaseListeners.delete(listener);
    };
  }

  private emitPhase(phase: GoogleDriveConnectPhase): void {
    for (const listener of [...this.phaseListeners]) {
      try {
        listener(phase);
      } catch {
        // Phase listeners must not interrupt OAuth lifecycle handling.
      }
    }
  }

  connect(
    connectSync: (signal: AbortSignal) => Promise<SyncConnectResult>,
  ): Promise<GoogleDriveConnectResult> {
    if (this.activeController) {
      return Promise.resolve({ status: "error", reason: "authorization-failed" });
    }
    const controller = new AbortController();
    this.activeController = controller;
    this.emitPhase("connecting");
    const promise = this.runConnect(controller, connectSync).finally(() => {
      if (this.activeController === controller) {
        this.activeController = null;
        this.activeConnectPromise = null;
      }
    });
    this.activeConnectPromise = promise;
    return promise;
  }

  private async runConnect(
    controller: AbortController,
    connectSync: (signal: AbortSignal) => Promise<SyncConnectResult>,
  ): Promise<GoogleDriveConnectResult> {
    let previousTokens: GoogleDriveTokens | null = null;
    const authorization = await this.oauth.authorize({
      signal: controller.signal,
      onWaiting: () => {
        if (!controller.signal.aborted) {
          this.emitPhase("waiting");
        }
      },
      onReplacedTokens: (tokens) => {
        previousTokens = tokens;
      },
    });
    if (authorization.status !== "authorized") {
      if (authorization.status === "error") {
        return { status: "error", reason: authorization.reason };
      }
      return authorization;
    }
    const discardNewTokens = async (): Promise<boolean> => {
      try {
        await this.oauth.discardStoredTokensAndRestore(previousTokens);
        return true;
      } catch {
        return false;
      }
    };
    if (controller.signal.aborted) {
      return (await discardNewTokens())
        ? { status: "cancelled" }
        : { status: "error", reason: "token-storage-failed" };
    }
    let syncResult: SyncConnectResult;
    try {
      syncResult = await connectSync(controller.signal);
    } catch {
      syncResult = { status: "error", reason: "folder-unavailable" };
    }
    if (syncResult.status === "connected") {
      return { status: "connected" };
    }
    const discarded = await discardNewTokens();
    if (!discarded) {
      return { status: "error", reason: "token-storage-failed" };
    }
    if (controller.signal.aborted) {
      return { status: "cancelled" };
    }
    return { status: "error", reason: mapSyncConnectFailure(syncResult.reason) };
  }

  async cancelConnect(): Promise<void> {
    this.activeController?.abort();
  }

  async disconnect(): Promise<void> {
    this.activeController?.abort();
    await this.beforeDisconnect?.();
    const activeConnect = this.activeConnectPromise;
    if (activeConnect) {
      try {
        await activeConnect;
      } catch {
        // Disconnect proceeds after the in-flight connect settles.
      }
    }
    await this.oauth.revokeAndClearTokens();
  }
}
