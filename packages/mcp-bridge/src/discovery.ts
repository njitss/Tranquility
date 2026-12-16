import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type HealthResponse, HealthResponseSchema } from "@tranquility/shared";
import { z } from "zod";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const DEFAULT_HEALTH_TIMEOUT_MS = 5_000;

const DiscoveryFileSchema = z.object({
  url: z.string().min(1),
  token: z.string(),
  pid: z.number().int().positive().nullable().optional(),
  started_at: z.string().optional(),
});

export interface ParsedLoopbackUrl {
  baseUrl: string;
  wsBaseUrl: string;
}

export interface ResolveDiscoveryPathOptions {
  platform?: NodeJS.Platform;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
}

export interface DiscoverWorkerOptions extends ResolveDiscoveryPathOptions {
  discoveryPath?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export interface DiscoveredWorker {
  baseUrl: string;
  wsBaseUrl: string;
  token: string;
  health: HealthResponse;
  discoveryPath: string;
}

export function resolveDiscoveryPath(options: ResolveDiscoveryPathOptions = {}): string {
  const env = options.env ?? process.env;
  const override = env.TRANQUILITY_DISCOVERY_FILE?.trim();
  if (override) {
    return override;
  }

  const platform = options.platform ?? process.platform;
  const home = options.homeDir ?? homedir();

  if (platform === "darwin") {
    return join(home, "Library", "Application Support", "Tranquility", "inference-worker.json");
  }
  if (platform === "win32") {
    const appData = env.APPDATA?.trim() || join(home, "AppData", "Roaming");
    return join(appData, "Tranquility", "inference-worker.json");
  }
  const configHome = env.XDG_CONFIG_HOME?.trim() || join(home, ".config");
  return join(configHome, "Tranquility", "inference-worker.json");
}

export function parseLoopbackUrl(rawUrl: string): ParsedLoopbackUrl {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid Tranquility worker URL: "${rawUrl}".`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Tranquility worker URL must use http: or https: protocol (received "${parsed.protocol}").`,
    );
  }

  if (parsed.username || parsed.password) {
    throw new Error("Tranquility worker URL must not include embedded credentials.");
  }

  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(
      `Tranquility worker URL must target a loopback host (127.0.0.1, localhost, or ::1); received "${parsed.hostname}".`,
    );
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const baseUrl = `${parsed.protocol}//${parsed.host}${cleanPath}`;
  const wsProtocol = parsed.protocol === "https:" ? "wss:" : "ws:";
  const wsBaseUrl = `${wsProtocol}//${parsed.host}${cleanPath}`;
  return { baseUrl, wsBaseUrl };
}

export function validateBearerToken(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) {
    throw new Error("Tranquility worker authentication token cannot be blank.");
  }
  return trimmed;
}

export async function discoverWorker(
  options: DiscoverWorkerOptions = {},
): Promise<DiscoveredWorker> {
  const discoveryPath = options.discoveryPath ?? resolveDiscoveryPath(options);
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;

  let rawContent: string;
  try {
    rawContent = readFileSync(discoveryPath, "utf-8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new Error(
        `Tranquility is not running (discovery file not found at ${discoveryPath}). Please open Tranquility and try again.`,
      );
    }
    throw new Error(
      `Could not read Tranquility discovery file at ${discoveryPath}: ${err instanceof Error ? err.message : String(err)}. Please open Tranquility and try again.`,
    );
  }

  let parsedFile: z.infer<typeof DiscoveryFileSchema>;
  try {
    parsedFile = DiscoveryFileSchema.parse(JSON.parse(rawContent));
  } catch (err) {
    throw new Error(
      `Tranquility discovery file at ${discoveryPath} is invalid or stale (${err instanceof Error ? err.message : String(err)}). Please open Tranquility and try again.`,
    );
  }

  const { baseUrl, wsBaseUrl } = parseLoopbackUrl(parsedFile.url);
  const token = validateBearerToken(parsedFile.token);

  let response: Response;
  try {
    response = await fetchFn(`${baseUrl}/health`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new Error(
      `Tranquility inference server at ${baseUrl} is unreachable (discovery file may be stale: ${err instanceof Error ? err.message : String(err)}). Please open Tranquility and try again.`,
    );
  }

  if (!response.ok) {
    throw new Error(
      `Tranquility inference server health check failed with HTTP ${response.status} (discovery file may be stale). Please open Tranquility and try again.`,
    );
  }

  let health: HealthResponse;
  try {
    health = HealthResponseSchema.parse(await response.json());
  } catch (err) {
    throw new Error(
      `Tranquility inference server returned an invalid health response (${err instanceof Error ? err.message : String(err)}). Please open Tranquility and try again.`,
    );
  }

  return {
    baseUrl,
    wsBaseUrl,
    token,
    health,
    discoveryPath,
  };
}
