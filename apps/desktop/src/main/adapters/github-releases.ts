import type { UpdateCheckOutcome, UpdateReleaseMetadata } from "@tranquility/shared";
import type { UpdateReleaseChecker } from "../core/update-release-checker.js";
import {
  type StableSemVer,
  compareStableSemVer,
  parseStableSemVer,
  validateUpdateReleaseUrl,
} from "../core/update-release-validation.js";

const RELEASES_API_URL = "https://api.github.com/repos/njitss/Tranquility/releases?per_page=30";
const GITHUB_API_VERSION = "2026-03-10";
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_NOTES_CODE_POINTS = 2_000;

interface CandidateRelease {
  semver: StableSemVer;
  publishedAt: string | null;
  publishedTime: number;
  metadata: UpdateReleaseMetadata;
}

export interface GitHubReleasesCheckerOptions {
  fetchFn?: typeof fetch;
}

function stripControlCharacters(text: string): string {
  const kept: string[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    if (code <= 0x1f && code !== 0x09 && code !== 0x0a) {
      continue;
    }
    kept.push(char);
  }
  return kept.join("");
}

function normalizeReleaseNotes(body: unknown): string {
  if (typeof body !== "string") {
    return "";
  }
  const normalized = stripControlCharacters(body.replace(/\r\n?/g, "\n"))
    .replace(/\n(?:[ \t]*\n){2,}/g, "\n\n")
    .trim();
  const codePoints = Array.from(normalized);
  if (codePoints.length <= MAX_NOTES_CODE_POINTS) {
    return normalized;
  }
  return `${codePoints
    .slice(0, MAX_NOTES_CODE_POINTS - 1)
    .join("")
    .trimEnd()}…`;
}

function parsePublishedAt(value: unknown): { publishedAt: string | null; time: number } {
  if (typeof value === "string") {
    const trimmed = value.trim();
    const time = Date.parse(trimmed);
    if (Number.isFinite(time)) {
      return { publishedAt: trimmed, time };
    }
  }
  return { publishedAt: null, time: Number.NEGATIVE_INFINITY };
}

function toCandidateRelease(entry: unknown): CandidateRelease | null {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    return null;
  }
  const record = entry as Record<string, unknown>;
  if (record.draft !== false || record.prerelease !== false) {
    return null;
  }
  if (typeof record.tag_name !== "string") {
    return null;
  }
  const semver = parseStableSemVer(record.tag_name);
  if (!semver) {
    return null;
  }
  const tag = record.tag_name.trim();
  const title =
    typeof record.name === "string" && record.name.trim().length > 0 ? record.name.trim() : tag;
  const { publishedAt, time } = parsePublishedAt(record.published_at);
  return {
    semver,
    publishedAt,
    publishedTime: time,
    metadata: {
      version: semver.normalized,
      tag,
      title,
      notes: normalizeReleaseNotes(record.body),
      releaseUrl: validateUpdateReleaseUrl(record.html_url),
      publishedAt,
    },
  };
}

export class GitHubReleasesChecker implements UpdateReleaseChecker {
  private readonly fetchFn: typeof fetch;

  constructor(options: GitHubReleasesCheckerOptions = {}) {
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async check(currentVersion: string, signal: AbortSignal): Promise<UpdateCheckOutcome> {
    const current = parseStableSemVer(currentVersion);
    if (!current) {
      return { status: "unavailable", reason: "malformed-response" };
    }
    if (signal.aborted) {
      return { status: "unavailable", reason: "network" };
    }

    const controller = new AbortController();
    let timedOut = false;
    const onExternalAbort = () => controller.abort();
    signal.addEventListener("abort", onExternalAbort, { once: true });
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);

    try {
      let response: Response;
      try {
        const init: RequestInit & { cache: "no-store" } = {
          method: "GET",
          headers: {
            "User-Agent": `Tranquility/${currentVersion}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": GITHUB_API_VERSION,
          },
          cache: "no-store",
          signal: controller.signal,
        };
        response = await this.fetchFn(RELEASES_API_URL, init);
      } catch {
        return { status: "unavailable", reason: timedOut ? "timeout" : "network" };
      }

      if (!response.ok) {
        if (response.status === 403 || response.status === 429) {
          return { status: "unavailable", reason: "rate-limited" };
        }
        return { status: "unavailable", reason: "http-error" };
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        if (timedOut) {
          return { status: "unavailable", reason: "timeout" };
        }
        if (signal.aborted) {
          return { status: "unavailable", reason: "network" };
        }
        return { status: "unavailable", reason: "malformed-response" };
      }

      if (!Array.isArray(payload)) {
        return { status: "unavailable", reason: "malformed-response" };
      }
      if (payload.length === 0) {
        return { status: "up-to-date" };
      }

      let best: CandidateRelease | null = null;
      for (const entry of payload) {
        const candidate = toCandidateRelease(entry);
        if (!candidate) {
          continue;
        }
        if (!best) {
          best = candidate;
          continue;
        }
        const comparison = compareStableSemVer(candidate.semver, best.semver);
        if (comparison > 0 || (comparison === 0 && candidate.publishedTime > best.publishedTime)) {
          best = candidate;
        }
      }

      if (!best) {
        return { status: "unavailable", reason: "malformed-response" };
      }
      if (compareStableSemVer(best.semver, current) > 0) {
        return { status: "update-available", release: best.metadata };
      }
      return { status: "up-to-date" };
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", onExternalAbort);
    }
  }
}
