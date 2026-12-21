import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import { dirname, join } from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { SpeechServicePort } from "@tranquility/mcp-bridge/client";
import { createMcpBridgeServer } from "@tranquility/mcp-bridge/server";
import { type McpServerStatus, STOPPED_MCP_SERVER_STATUS } from "@tranquility/shared";

export const MCP_SERVER_HOST = "127.0.0.1";
export const MCP_SERVER_DEFAULT_PORT = 38471;
export const MCP_SERVER_DISCOVERY_FILENAME = "mcp-server.json";
export const MCP_SERVER_TOKEN_FILENAME = "mcp-server-token.json";
const MCP_SERVER_PATH = "/mcp";
const DEFAULT_CLOSE_TIMEOUT_MS = 1_000;

export interface McpDiscoveryFile {
  version: 1;
  url: string;
  token: string;
  pid: number;
  started_at: string;
}

export interface McpSpeechPort extends SpeechServicePort {
  cancelOwnedSessions?(): Promise<void> | void;
}

export interface McpHttpServerControllerOptions {
  userDataDir: string;
  speechPort: McpSpeechPort;
  preferredPort?: number;
  discoveryPath?: string;
  tokenFilePath?: string;
  pid?: number;
  closeTimeoutMs?: number;
}

export function resolveMcpDiscoveryPath(userDataDir: string): string {
  return (
    process.env.TRANQUILITY_MCP_DISCOVERY_FILE || join(userDataDir, MCP_SERVER_DISCOVERY_FILENAME)
  );
}

function writeFileAtomically(filePath: string, contents: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tmpPath, contents, { encoding: "utf-8", mode: 0o600 });
    if (process.platform !== "win32") {
      chmodSync(tmpPath, 0o600);
    }
    renameSync(tmpPath, filePath);
  } catch (error) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // Ignore cleanup failure for the temporary file.
    }
    throw error;
  }
}

export function writeMcpDiscoveryFile(filePath: string, payload: McpDiscoveryFile): void {
  writeFileAtomically(filePath, `${JSON.stringify(payload, null, 2)}\n`);
}

export function removeMcpDiscoveryFile(filePath: string): void {
  try {
    rmSync(filePath, { force: true });
  } catch {
    // Ignore cleanup errors if the discovery file is already gone.
  }
}

function readPersistedToken(filePath: string): string | null {
  try {
    if (!existsSync(filePath)) {
      return null;
    }
    const parsed = JSON.parse(readFileSync(filePath, "utf-8")) as { token?: unknown };
    if (typeof parsed.token === "string" && parsed.token.length >= 32) {
      return parsed.token;
    }
  } catch {
    // Corrupt or unreadable token files are replaced on the next successful start.
  }
  return null;
}

function writeBearerTokenFile(tokenFilePath: string, token: string): void {
  writeFileAtomically(tokenFilePath, `${JSON.stringify({ version: 1, token }, null, 2)}\n`);
}

function ensureBearerToken(tokenFilePath: string): string {
  const existing = readPersistedToken(tokenFilePath);
  if (existing) {
    return existing;
  }
  const token = randomBytes(32).toString("hex");
  writeBearerTokenFile(tokenFilePath, token);
  return token;
}

function sanitizeError(error: unknown, token: string | null): string {
  const raw = error instanceof Error ? error.message : String(error);
  return token ? raw.split(token).join("[redacted]") : raw;
}

function writeJson(
  req: IncomingMessage,
  res: ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  if (res.headersSent) {
    if (!res.writableEnded) {
      res.end();
    }
    return;
  }
  req.resume();
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function isAuthorized(req: IncomingMessage, expectedToken: string): boolean {
  const authorization = req.headers.authorization;
  if (typeof authorization !== "string") {
    return false;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  if (!match) {
    return false;
  }
  const provided = match[1] ?? "";
  const providedBytes = Buffer.from(provided, "utf-8");
  const expectedBytes = Buffer.from(expectedToken, "utf-8");
  if (providedBytes.length !== expectedBytes.length) {
    return false;
  }
  return timingSafeEqual(providedBytes, expectedBytes);
}

function settleWithin(promise: Promise<unknown> | undefined, timeoutMs: number): Promise<void> {
  const pending = Promise.resolve(promise).then(
    () => undefined,
    () => undefined,
  );
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    void pending.then(finish);
  });
}

function closeHttpServer(server: Server, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      server.closeAllConnections?.();
      finish();
    }, timeoutMs);
    server.close(() => finish());
    server.closeIdleConnections?.();
  });
}

export class McpHttpServerController {
  private readonly discoveryPath: string;
  private readonly tokenFilePath: string;
  private readonly preferredPort: number;
  private readonly pid: number;
  private readonly closeTimeoutMs: number;
  private readonly statusListeners = new Set<(status: McpServerStatus) => void>();
  private readonly activeTransports = new Set<StreamableHTTPServerTransport>();
  private status: McpServerStatus = { ...STOPPED_MCP_SERVER_STATUS };
  private server: Server | null = null;
  private operationChain: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: McpHttpServerControllerOptions) {
    this.discoveryPath = options.discoveryPath ?? resolveMcpDiscoveryPath(options.userDataDir);
    this.tokenFilePath =
      options.tokenFilePath ?? join(options.userDataDir, MCP_SERVER_TOKEN_FILENAME);
    this.preferredPort = options.preferredPort ?? MCP_SERVER_DEFAULT_PORT;
    this.pid = options.pid ?? process.pid;
    this.closeTimeoutMs = options.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS;
  }

  getStatus(): McpServerStatus {
    return { ...this.status };
  }

  onStatusChanged(listener: (status: McpServerStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private setStatus(next: McpServerStatus): void {
    if (
      this.status.status === next.status &&
      this.status.url === next.url &&
      this.status.token === next.token &&
      this.status.error === next.error
    ) {
      return;
    }
    this.status = { ...next };
    const snapshot = this.getStatus();
    for (const listener of this.statusListeners) {
      listener(snapshot);
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operationChain.then(operation, operation);
    this.operationChain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  start(): Promise<McpServerStatus> {
    return this.enqueue(() => this.startInternal());
  }

  stop(): Promise<McpServerStatus> {
    return this.enqueue(() => this.stopInternal());
  }

  setEnabled(enabled: boolean): Promise<McpServerStatus> {
    return enabled ? this.start() : this.stop();
  }

  retry(): Promise<McpServerStatus> {
    return this.enqueue(async () => {
      if (this.status.status === "running") {
        return this.getStatus();
      }
      await this.stopInternal();
      return this.startInternal();
    });
  }

  regenerateToken(): Promise<McpServerStatus> {
    return this.enqueue(async () => {
      const wasRunning = this.server !== null || this.status.status === "running";
      if (wasRunning) {
        await this.stopInternal();
      }
      const token = randomBytes(32).toString("hex");
      try {
        writeBearerTokenFile(this.tokenFilePath, token);
      } catch (error) {
        this.setStatus({
          status: "error",
          url: null,
          token: null,
          error: sanitizeError(error, token),
        });
        return this.getStatus();
      }
      if (!wasRunning) {
        return this.getStatus();
      }
      return this.startInternal();
    });
  }

  private async listenOnLoopback(
    port: number,
    token: string,
  ): Promise<{ server: Server; port: number }> {
    return new Promise((resolve, reject) => {
      let boundPort = 0;
      const server = createServer((req, res) => {
        void this.handleHttpRequest(req, res, token, boundPort);
      });
      let settled = false;

      const cleanup = (): void => {
        server.off("error", onError);
        server.off("listening", onListening);
      };
      const onError = (error: Error): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(error);
      };
      const onListening = (): void => {
        if (settled) {
          return;
        }
        const address = server.address();
        if (!address || typeof address === "string") {
          settled = true;
          cleanup();
          reject(new Error("Failed to determine MCP server port."));
          return;
        }
        boundPort = address.port;
        settled = true;
        cleanup();
        resolve({ server, port: boundPort });
      };

      server.once("error", onError);
      server.once("listening", onListening);
      try {
        server.listen(port, MCP_SERVER_HOST);
      } catch (error) {
        if (!settled) {
          settled = true;
          cleanup();
          reject(error);
        }
      }
    });
  }

  private async startInternal(): Promise<McpServerStatus> {
    if (this.server && this.status.status === "running") {
      return this.getStatus();
    }

    this.setStatus({ status: "starting", url: null, token: null, error: null });
    let token: string | null = null;

    try {
      this.removeDiscoveryFile();
      const boundToken = ensureBearerToken(this.tokenFilePath);
      token = boundToken;

      let listening: { server: Server; port: number };
      try {
        listening = await this.listenOnLoopback(this.preferredPort, boundToken);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EADDRINUSE" && this.preferredPort !== 0) {
          listening = await this.listenOnLoopback(0, boundToken);
        } else {
          throw error;
        }
      }

      const url = `http://${MCP_SERVER_HOST}:${listening.port}${MCP_SERVER_PATH}`;
      this.server = listening.server;
      listening.server.on("error", (error) => {
        this.handleRuntimeServerError(error, boundToken);
      });

      writeMcpDiscoveryFile(this.discoveryPath, {
        version: 1,
        url,
        token: boundToken,
        pid: this.pid,
        started_at: new Date().toISOString(),
      });

      this.setStatus({ status: "running", url, token: boundToken, error: null });
      return this.getStatus();
    } catch (error) {
      const message = sanitizeError(error, token);
      const server = this.server;
      this.server = null;
      this.removeDiscoveryFile();
      if (server) {
        await closeHttpServer(server, this.closeTimeoutMs).catch(() => undefined);
      }
      this.setStatus({ status: "error", url: null, token: null, error: message });
      return this.getStatus();
    }
  }

  private handleRuntimeServerError(error: Error, token: string): void {
    if (!this.server) {
      return;
    }
    const server = this.server;
    this.server = null;
    this.removeDiscoveryFile();
    const transports = [...this.activeTransports];
    this.activeTransports.clear();
    for (const transport of transports) {
      void transport.close().catch(() => undefined);
    }
    void closeHttpServer(server, this.closeTimeoutMs).catch(() => undefined);
    this.setStatus({
      status: "error",
      url: null,
      token: null,
      error: sanitizeError(error, token),
    });
  }

  private async stopInternal(): Promise<McpServerStatus> {
    this.removeDiscoveryFile();

    const transports = [...this.activeTransports];
    this.activeTransports.clear();
    await Promise.all(
      transports.map((transport) => settleWithin(transport.close(), this.closeTimeoutMs)),
    );

    const server = this.server;
    this.server = null;
    if (server) {
      await closeHttpServer(server, this.closeTimeoutMs).catch(() => undefined);
    }

    await settleWithin(
      Promise.resolve().then(() => this.options.speechPort.cancelOwnedSessions?.()),
      this.closeTimeoutMs,
    );

    this.removeDiscoveryFile();
    this.setStatus({ status: "stopped", url: null, token: null, error: null });
    return this.getStatus();
  }

  private removeDiscoveryFile(): void {
    removeMcpDiscoveryFile(this.discoveryPath);
  }

  private async handleHttpRequest(
    req: IncomingMessage,
    res: ServerResponse,
    token: string,
    port: number,
  ): Promise<void> {
    try {
      const host = req.headers.host;
      if (host !== `${MCP_SERVER_HOST}:${port}`) {
        writeJson(req, res, 403, { error: "Invalid Host header." });
        return;
      }
      if (req.headers.origin !== undefined) {
        writeJson(req, res, 403, { error: "Origin header is not allowed." });
        return;
      }
      if (!isAuthorized(req, token)) {
        writeJson(req, res, 401, { error: "Unauthorized." }, { "WWW-Authenticate": "Bearer" });
        return;
      }

      let pathname: string;
      try {
        pathname = new URL(req.url ?? "/", `http://${MCP_SERVER_HOST}`).pathname;
      } catch {
        writeJson(req, res, 400, { error: "Invalid request URL." });
        return;
      }
      if (pathname !== MCP_SERVER_PATH) {
        writeJson(req, res, 404, { error: "Not found." });
        return;
      }
      if (req.method !== "POST") {
        writeJson(
          req,
          res,
          405,
          { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null },
          { Allow: "POST" },
        );
        return;
      }

      const mcpServer = createMcpBridgeServer(this.options.speechPort);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      this.activeTransports.add(transport);
      try {
        await mcpServer.connect(transport);
        await transport.handleRequest(req, res);
      } catch {
        writeJson(req, res, 500, {
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      } finally {
        this.activeTransports.delete(transport);
        transport.close().catch(() => undefined);
        mcpServer.close().catch(() => undefined);
      }
    } catch {
      writeJson(req, res, 500, {
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal server error" },
        id: null,
      });
    }
  }
}
