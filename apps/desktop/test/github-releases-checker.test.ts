import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubReleasesChecker } from "../src/main/adapters/github-releases.js";

const FALLBACK_RELEASE_URL = "https://github.com/njitss/Tranquility/releases";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function release(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tag_name: "v0.2.0",
    name: "Tranquility v0.2.0",
    body: "Release notes",
    html_url: "https://github.com/njitss/Tranquility/releases/tag/v0.2.0",
    published_at: "2026-12-20T12:00:00Z",
    draft: false,
    prerelease: false,
    ...overrides,
  };
}

describe("GitHubReleasesChecker", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("requests the public releases list anonymously with pinned headers and no cache", async () => {
    const fetchFn = vi.fn(async () => jsonResponse([]));
    const checker = new GitHubReleasesChecker({ fetchFn: fetchFn as unknown as typeof fetch });
    const controller = new AbortController();

    const outcome = await checker.check("0.1.0", controller.signal);

    expect(outcome).toEqual({ status: "up-to-date" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.github.com/repos/njitss/Tranquility/releases?per_page=30");
    expect(init.method).toBe("GET");
    expect(init.headers).toEqual({
      "User-Agent": "Tranquility/0.1.0",
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2026-03-10",
    });
    expect(init.headers).not.toHaveProperty("Authorization");
    expect(init.headers).not.toHaveProperty("If-None-Match");
    expect(init.cache).toBe("no-store");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.signal?.aborted).toBe(false);
  });

  it("maps network failures without retrying", async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const checker = new GitHubReleasesChecker({ fetchFn: fetchFn as unknown as typeof fetch });

    const outcome = await checker.check("0.1.0", new AbortController().signal);

    expect(outcome).toEqual({ status: "unavailable", reason: "network" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it.each([403, 429])("maps HTTP %s to rate-limited", async (status) => {
    const fetchFn = vi.fn(async () => jsonResponse({ message: "rate limit" }, status));
    const checker = new GitHubReleasesChecker({ fetchFn: fetchFn as unknown as typeof fetch });

    const outcome = await checker.check("0.1.0", new AbortController().signal);

    expect(outcome).toEqual({ status: "unavailable", reason: "rate-limited" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it.each([404, 500, 503])("maps HTTP %s to http-error", async (status) => {
    const fetchFn = vi.fn(async () => jsonResponse({ message: "error" }, status));
    const checker = new GitHubReleasesChecker({ fetchFn: fetchFn as unknown as typeof fetch });

    const outcome = await checker.check("0.1.0", new AbortController().signal);

    expect(outcome).toEqual({ status: "unavailable", reason: "http-error" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("maps malformed JSON and non-array JSON to malformed-response", async () => {
    const badJson = vi.fn(async () => new Response("not json", { status: 200 }));
    const nonArray = vi.fn(async () => jsonResponse({ message: "not an array" }));
    const checkerBadJson = new GitHubReleasesChecker({
      fetchFn: badJson as unknown as typeof fetch,
    });
    const checkerNonArray = new GitHubReleasesChecker({
      fetchFn: nonArray as unknown as typeof fetch,
    });

    expect(await checkerBadJson.check("0.1.0", new AbortController().signal)).toEqual({
      status: "unavailable",
      reason: "malformed-response",
    });
    expect(await checkerNonArray.check("0.1.0", new AbortController().signal)).toEqual({
      status: "unavailable",
      reason: "malformed-response",
    });
    expect(badJson).toHaveBeenCalledTimes(1);
    expect(nonArray).toHaveBeenCalledTimes(1);
  });

  it("aborts the request after the 5-second timeout and maps timeout", async () => {
    vi.useFakeTimers();
    let requestSignal: AbortSignal | undefined;
    const fetchFn = vi.fn((_url: string, init: RequestInit) => {
      requestSignal = init.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
      });
    });
    const checker = new GitHubReleasesChecker({ fetchFn: fetchFn as unknown as typeof fetch });

    const pending = checker.check("0.1.0", new AbortController().signal);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(requestSignal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(await pending).toEqual({ status: "unavailable", reason: "timeout" });
    expect(requestSignal?.aborted).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("maps a timeout while reading the response body to timeout", async () => {
    vi.useFakeTimers();
    let requestSignal: AbortSignal | undefined;
    const fetchFn = vi.fn((_url: string, init: RequestInit) => {
      requestSignal = init.signal ?? undefined;
      const stream = new ReadableStream({
        start(controller) {
          init.signal?.addEventListener("abort", () => {
            controller.error(new DOMException("The operation was aborted.", "AbortError"));
          });
        },
      });
      return Promise.resolve(
        new Response(stream, {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });
    const checker = new GitHubReleasesChecker({ fetchFn: fetchFn as unknown as typeof fetch });

    const pending = checker.check("0.1.0", new AbortController().signal);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(requestSignal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(await pending).toEqual({ status: "unavailable", reason: "timeout" });
    expect(requestSignal?.aborted).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("maps an external abort while reading the response body to network", async () => {
    let requestSignal: AbortSignal | undefined;
    const fetchFn = vi.fn((_url: string, init: RequestInit) => {
      requestSignal = init.signal ?? undefined;
      const stream = new ReadableStream({
        start(controller) {
          init.signal?.addEventListener("abort", () => {
            controller.error(new DOMException("The operation was aborted.", "AbortError"));
          });
        },
      });
      return Promise.resolve(
        new Response(stream, {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });
    const checker = new GitHubReleasesChecker({ fetchFn: fetchFn as unknown as typeof fetch });
    const controller = new AbortController();

    const pending = checker.check("0.1.0", controller.signal);
    await Promise.resolve();
    await Promise.resolve();
    controller.abort();

    expect(await pending).toEqual({ status: "unavailable", reason: "network" });
    expect(requestSignal?.aborted).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("aborts the request when the supplied signal aborts", async () => {
    let requestSignal: AbortSignal | undefined;
    const fetchFn = vi.fn((_url: string, init: RequestInit) => {
      requestSignal = init.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
      });
    });
    const checker = new GitHubReleasesChecker({ fetchFn: fetchFn as unknown as typeof fetch });
    const controller = new AbortController();

    const pending = checker.check("0.1.0", controller.signal);
    controller.abort();

    expect(await pending).toEqual({ status: "unavailable", reason: "network" });
    expect(requestSignal?.aborted).toBe(true);
  });

  describe("release selection", () => {
    const checkReleases = async (currentVersion: string, releases: unknown[]) => {
      const fetchFn = vi.fn(async () => jsonResponse(releases));
      const checker = new GitHubReleasesChecker({
        fetchFn: fetchFn as unknown as typeof fetch,
      });
      return {
        outcome: await checker.check(currentVersion, new AbortController().signal),
        fetchFn,
      };
    };

    it("selects the highest stable SemVer with numeric ordering and normalized metadata", async () => {
      const { outcome } = await checkReleases("0.1.0", [
        release({ tag_name: "v0.2.0" }),
        release({
          tag_name: "  V0.10.0  ",
          name: "Tranquility 0.10",
          body: "Big release",
          html_url: "https://github.com/njitss/Tranquility/releases/tag/v0.10.0",
          published_at: "2026-12-21T08:30:00Z",
        }),
        release({ tag_name: "0.9.0" }),
      ]);

      expect(outcome).toEqual({
        status: "update-available",
        release: {
          version: "0.10.0",
          tag: "V0.10.0",
          title: "Tranquility 0.10",
          notes: "Big release",
          releaseUrl: "https://github.com/njitss/Tranquility/releases/tag/v0.10.0",
          publishedAt: "2026-12-21T08:30:00Z",
        },
      });
    });

    it("skips drafts, prerelease flags, prefixed prerelease tags, and malformed tags", async () => {
      const { outcome } = await checkReleases("0.1.0", [
        release({ tag_name: "v9.0.0", draft: true }),
        release({ tag_name: "v8.0.0", prerelease: true }),
        release({ tag_name: "v7.0.0-beta.1" }),
        release({ tag_name: "v06.0.0" }),
        release({ tag_name: "v6.0" }),
        release({ tag_name: "not-a-version" }),
        release({ tag_name: null }),
        release({ tag_name: "v0.3.0" }),
      ]);

      expect(outcome).toMatchObject({
        status: "update-available",
        release: { version: "0.3.0", tag: "v0.3.0" },
      });
    });

    it("returns up-to-date for equal and older releases and ignores build metadata", async () => {
      expect((await checkReleases("0.2.0", [release({ tag_name: "v0.2.0" })])).outcome).toEqual({
        status: "up-to-date",
      });
      expect(
        (await checkReleases("0.2.0", [release({ tag_name: "v0.2.0+build.5" })])).outcome,
      ).toEqual({ status: "up-to-date" });
      expect(
        (
          await checkReleases("2.0.0", [
            release({ tag_name: "v1.9.9" }),
            release({ tag_name: "v0.1.0" }),
          ])
        ).outcome,
      ).toEqual({ status: "up-to-date" });
    });

    it("returns malformed-response when non-empty releases contain no parseable stable release", async () => {
      expect(
        (
          await checkReleases("0.1.0", [
            release({ tag_name: "v1.0.0", draft: true }),
            release({ tag_name: "v1.0.0-rc.1" }),
            release({ tag_name: "bad" }),
          ])
        ).outcome,
      ).toEqual({ status: "unavailable", reason: "malformed-response" });
    });

    it("returns malformed-response for a malformed current version without fetching", async () => {
      const { outcome, fetchFn } = await checkReleases("not-semver", [
        release({ tag_name: "v0.2.0" }),
      ]);

      expect(outcome).toEqual({ status: "unavailable", reason: "malformed-response" });
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it("breaks equal precedence by later valid publish date then earlier index", async () => {
      const later = await checkReleases("0.1.0", [
        release({
          tag_name: "v0.2.0",
          name: "Earlier in array",
          published_at: "2026-12-19T00:00:00Z",
        }),
        release({
          tag_name: "0.2.0+build.2",
          name: "Later publish date",
          published_at: "2026-12-20T00:00:00Z",
        }),
      ]);
      expect(later.outcome).toMatchObject({
        status: "update-available",
        release: { title: "Later publish date", version: "0.2.0+build.2" },
      });

      const earlier = await checkReleases("0.1.0", [
        release({
          tag_name: "v0.2.0",
          name: "First in array",
          published_at: "2026-12-20T00:00:00Z",
        }),
        release({
          tag_name: "0.2.0",
          name: "Second in array",
          published_at: "2026-12-20T00:00:00Z",
        }),
      ]);
      expect(earlier.outcome).toMatchObject({
        status: "update-available",
        release: { title: "First in array" },
      });

      const missingDates = await checkReleases("0.1.0", [
        release({ tag_name: "0.2.0", name: "First", published_at: null }),
        release({ tag_name: "0.2.0", name: "Second", published_at: "not-a-date" }),
      ]);
      expect(missingDates.outcome).toMatchObject({
        status: "update-available",
        release: { title: "First", publishedAt: null },
      });

      const validOverMissing = await checkReleases("0.1.0", [
        release({ tag_name: "0.2.0", name: "Missing", published_at: null }),
        release({
          tag_name: "0.2.0",
          name: "Valid",
          published_at: "2026-12-20T00:00:00Z",
        }),
      ]);
      expect(validOverMissing.outcome).toMatchObject({
        status: "update-available",
        release: { title: "Valid" },
      });
    });

    it("tolerates null or missing title, body, date, and URL fields", async () => {
      const { outcome } = await checkReleases("0.1.0", [
        release({
          tag_name: "v0.2.0",
          name: null,
          body: null,
          published_at: null,
          html_url: null,
        }),
      ]);

      expect(outcome).toEqual({
        status: "update-available",
        release: {
          version: "0.2.0",
          tag: "v0.2.0",
          title: "v0.2.0",
          notes: "",
          releaseUrl: FALLBACK_RELEASE_URL,
          publishedAt: null,
        },
      });
    });
  });

  describe("release notes normalization", () => {
    const notesFor = async (body: unknown) => {
      const fetchFn = vi.fn(async () => jsonResponse([release({ body })]));
      const checker = new GitHubReleasesChecker({
        fetchFn: fetchFn as unknown as typeof fetch,
      });
      const outcome = await checker.check("0.1.0", new AbortController().signal);
      if (outcome.status !== "update-available") {
        throw new Error(`Expected update-available, got ${outcome.status}`);
      }
      return outcome.release.notes;
    };

    it("normalizes line endings, strips C0 controls, collapses blank lines, and trims", async () => {
      const notes = await notesFor(
        "\n\n  First\u0000 line\r\n\r\n\r\n\r\nSecond\tline\u0007\rThird\b\u000b\u000c\u001f\n\n  ",
      );

      expect(notes).toBe("First line\n\nSecond\tline\nThird");
    });

    it("allows empty or missing notes", async () => {
      expect(await notesFor(null)).toBe("");
      expect(await notesFor(undefined)).toBe("");
      expect(await notesFor(" \r\n\t ")).toBe("");
    });

    it("keeps Markdown and HTML as plain text without rendering or stripping", async () => {
      const content = '<script>alert("x")</script>\n\n**bold** [link](https://example.com)';
      expect(await notesFor(content)).toBe(content);
    });

    it("truncates long notes by code point with an ellipsis and no broken surrogates", async () => {
      const exact = "a".repeat(2_000);
      expect(await notesFor(exact)).toBe(exact);

      const longAscii = "a".repeat(2_500);
      const truncatedAscii = await notesFor(longAscii);
      expect(truncatedAscii.endsWith("…")).toBe(true);
      expect(Array.from(truncatedAscii).length).toBeLessThanOrEqual(2_000);

      const emoji = "😀".repeat(2_500);
      const truncatedEmoji = await notesFor(emoji);
      expect(truncatedEmoji.endsWith("…")).toBe(true);
      expect(truncatedEmoji.startsWith("😀")).toBe(true);
      expect(Array.from(truncatedEmoji).length).toBeLessThanOrEqual(2_000);
      expect(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
          truncatedEmoji,
        ),
      ).toBe(false);
    });
  });

  describe("release URL validation", () => {
    const urlFor = async (htmlUrl: unknown) => {
      const fetchFn = vi.fn(async () => jsonResponse([release({ html_url: htmlUrl })]));
      const checker = new GitHubReleasesChecker({
        fetchFn: fetchFn as unknown as typeof fetch,
      });
      const outcome = await checker.check("0.1.0", new AbortController().signal);
      if (outcome.status !== "update-available") {
        throw new Error(`Expected update-available, got ${outcome.status}`);
      }
      return outcome.release.releaseUrl;
    };

    it.each([
      "https://github.com/njitss/Tranquility/releases/tag/v0.2.0",
      "https://github.com/njitss/Tranquility/releases/download/v0.2.0/Tranquility-0.2.0-arm64.dmg",
    ])("allows %s", async (url) => {
      expect(await urlFor(url)).toBe(url);
    });

    it.each([
      "http://github.com/njitss/Tranquility/releases/tag/v0.2.0",
      "https://evil.com/njitss/Tranquility/releases/tag/v0.2.0",
      "https://github.com.evil.com/njitss/Tranquility/releases/tag/v0.2.0",
      "https://sub.github.com/njitss/Tranquility/releases/tag/v0.2.0",
      "https://github.com:8443/njitss/Tranquility/releases/tag/v0.2.0",
      "https://github.com:443/njitss/Tranquility/releases/tag/v0.2.0",
      "https://user:pass@github.com/njitss/Tranquility/releases/tag/v0.2.0",
      "https://user@github.com/njitss/Tranquility/releases/tag/v0.2.0",
      "https://github.com/njitss/Other/releases/tag/v0.2.0",
      "https://github.com/njitss/Tranquility/releases",
      "https://github.com/njitss/Tranquility/issues/1",
      "https://github.com/njitss/Tranquility/releases/../../other",
      "javascript:alert(1)",
      "not a url",
      "",
      null,
      123,
    ])("rejects %s with the fixed fallback", async (url) => {
      expect(await urlFor(url)).toBe(FALLBACK_RELEASE_URL);
    });
  });
});
