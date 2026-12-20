import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface OAuthLoopbackCallback {
  code: string | null;
  state: string | null;
  error: string | null;
  errorDescription: string | null;
}

export interface OAuthLoopbackSession {
  redirectUri: string;
  waitForCallback(): Promise<OAuthLoopbackCallback>;
  close(): Promise<void>;
}

export interface OAuthLoopbackServerOptions {
  expectedState?: string;
}

export type StartOAuthLoopbackServer = (
  options?: OAuthLoopbackServerOptions,
) => Promise<OAuthLoopbackSession>;

const CALLBACK_PATH = "/oauth2callback";
const RESPONSE_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Tranquility</title></head>
<body><p>You can close this tab and return to Tranquility.</p></body>
</html>`;

/**
 * Starts a one-shot loopback HTTP listener on an ephemeral 127.0.0.1 port for
 * the Google OAuth Authorization Code redirect.
 */
export function createLoopbackOAuthSession(
  options: OAuthLoopbackServerOptions = {},
): Promise<OAuthLoopbackSession> {
  return new Promise<OAuthLoopbackSession>((resolveSession, rejectSession) => {
    let resolveCallback: ((callback: OAuthLoopbackCallback) => void) | null = null;
    const callbackPromise = new Promise<OAuthLoopbackCallback>((resolve) => {
      resolveCallback = resolve;
    });
    let closed = false;
    let callbackReceived = false;
    let expectedHost = "";
    const server = createServer((request, response) => {
      if (request.headers.host !== expectedHost) {
        response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("Bad request");
        return;
      }
      let requestUrl: URL;
      try {
        requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");
      } catch {
        response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("Bad request");
        return;
      }
      if (request.method !== "GET" || requestUrl.pathname !== CALLBACK_PATH) {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("Not found");
        return;
      }
      if (callbackReceived) {
        response.writeHead(409, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("Sign-in already received");
        return;
      }
      const callbackState = requestUrl.searchParams.get("state");
      const callback: OAuthLoopbackCallback = {
        code: requestUrl.searchParams.get("code"),
        state: callbackState,
        error: requestUrl.searchParams.get("error"),
        errorDescription: requestUrl.searchParams.get("error_description"),
      };
      if (options.expectedState !== undefined && callbackState !== options.expectedState) {
        callbackReceived = true;
        response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("Invalid sign-in state");
        resolveCallback?.(callback);
        return;
      }
      callbackReceived = true;
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "close",
      });
      response.end(RESPONSE_HTML);
      resolveCallback?.(callback);
    });
    server.on("error", (error) => {
      rejectSession(error);
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        rejectSession(new Error("Loopback OAuth server did not bind a TCP port."));
        return;
      }
      const port = (address as AddressInfo).port;
      expectedHost = `127.0.0.1:${port}`;
      const close = (): Promise<void> => {
        if (closed) {
          return Promise.resolve();
        }
        closed = true;
        return new Promise<void>((resolveClose) => {
          server.close(() => resolveClose());
          server.closeAllConnections?.();
        });
      };
      resolveSession({
        redirectUri: `http://${expectedHost}${CALLBACK_PATH}`,
        waitForCallback: () => callbackPromise,
        close,
      });
    });
  });
}
