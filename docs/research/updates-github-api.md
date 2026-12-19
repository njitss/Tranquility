# Public GitHub Releases API for Notify-Only Update Checks

Research date: **2026-12-19**. Scope: Phase 0 notify-only `UpdateService` adapter for anonymous update checks of `njitss/Tranquility` from the packaged desktop app.

Primary sources are linked inline. Claims are labelled **Verified** (directly stated by a primary source, or observed in a live probe on 2026-12-19) or **Recommendation** (a design choice for Tranquility derived from those facts).

---

## Summary

- **Use the list endpoint, not `/releases/latest`:** `GET https://api.github.com/repos/njitss/Tranquility/releases?per_page=30` returns all published releases the anonymous caller can see, including prereleases, in one request. Select the highest **stable** SemVer release client-side and notify only when it is strictly greater than the current app version. `/releases/latest` sorts by `created_at` (commit date), not SemVer, so it is not a reliable "highest version" source ([Releases API](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#get-the-latest-release)).
- **No releases exist today:** on 2026-12-19 the live probe of `njitss/Tranquility` returned `200 []` from `/releases` and `404 Not Found` from `/releases/latest`. Both the "repo has no releases yet" state and "no newer version" must be calm no-update states, not errors.
- **Headers:** send `User-Agent: Tranquility/<appVersion>`, `Accept: application/vnd.github+json`, and a pinned supported `X-GitHub-Api-Version` ([Getting started](https://docs.github.com/en/rest/using-the-rest-api/getting-started-with-the-rest-api?apiVersion=2022-11-28#headers)). Missing `User-Agent` is rejected.
- **Anonymous quota is 60 requests/hour per IP** ([Rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api?apiVersion=2022-11-28#primary-rate-limit-for-unauthenticated-users)). One check per launch is comfortably inside it. On 403/429, stop and respect `Retry-After` / `x-ratelimit-reset`; never retry in a tight loop.
- **ETag does not save anonymous quota:** GitHub's docs only exempt `304 Not Modified` from primary rate-limit accounting when the request is authorised with an `Authorization` header ([Best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api?apiVersion=2022-11-28#use-conditional-requests)). Our unauthenticated live probe confirmed a `304` still incremented `x-ratelimit-used` (2 → 3). ETag only saves bandwidth; treat it as optional in Phase 0.
- **Calm failure model:** any timeout, network error, 4xx/5xx, rate limit, or parse failure maps to an internal `unavailable` state with no dialog and no toast; only a strictly newer stable release produces a notification.
- **Release notes are maintainer-authored Markdown source.** Render `body` as plain, truncated text in Settings (no HTML injection, no `dangerouslySetInnerHTML`), and only open an allowlisted `https://github.com/njitss/Tranquility/releases/...` URL via `shell.openExternal`.

---

## 1. Endpoint choice and request contract

### Recommended request (Phase 0 spec)

**Recommendation:** one request, fixed URL and query string:

```http
GET https://api.github.com/repos/njitss/Tranquility/releases?per_page=30 HTTP/1.1
Host: api.github.com
User-Agent: Tranquility/0.1.0
Accept: application/vnd.github+json
X-GitHub-Api-Version: 2026-03-10
```

Optional, only if a cached response is available:

```http
If-None-Match: "<etag value returned by the previous 200 response>"
```

Use `per_page=30` (the API default and well under the documented maximum of 100) and keep the query string stable so conditional requests have a stable representation ([List releases parameters](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#list-releases); [stable polling](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api?apiVersion=2022-11-28#make-requests-that-can-be-cached)). If the repository exceeds 30 published releases and older high-version releases matter, raise `per_page` to at most `100` rather than paginating during a launch check.

### Why `/releases` instead of `/releases/latest`

**Verified:**

- `GET /repos/{owner}/{repo}/releases` "returns a list of releases, which does not include regular Git tags that have not been associated with a release." Published release information is available to everyone; only users with push access receive draft releases ([List releases](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#list-releases)).
- `GET /repos/{owner}/{repo}/releases/latest` returns "the most recent non-prerelease, non-draft release, sorted by the `created_at` attribute. The `created_at` attribute is the date of the commit used for the release, and not the date when the release was drafted or published" ([Get the latest release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#get-the-latest-release)). A repository owner can also override the "latest" designation via `make_latest`, or leave it automatic based on creation date and semantic version ([Create a release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#create-a-release)).
- Live probe on 2026-12-19: `GET /repos/njitss/Tranquility/releases` returned `200` with body `[]` and an `ETag`; `GET /repos/njitss/Tranquility/releases/latest` returned `404` with `{"message":"Not Found","documentation_url":"https://docs.github.com/rest/releases/releases#get-the-latest-release","status":"404"}`.

**Recommendation:** `/releases?per_page=30` gives the client all candidate releases in one request so it can (a) filter prereleases itself, (b) select by SemVer rather than commit date, and (c) distinguish "no releases published" (`200 []`) from "repository missing" (`404`). `/releases/latest` cannot satisfy the stable-highest-SemVer requirement and turns "no releases yet" into an ambiguous `404`.

### Drafts and prereleases

**Verified:**

- Draft releases are only listed for users with push access; anonymous callers do not receive them ([List releases](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#list-releases)).
- Each release has required booleans `draft` and `prerelease`; a release marked prerelease is meant to identify an unstable/pre-release build ([Release schema](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#list-releases)).
- The list endpoint includes published prereleases, which the client must filter out itself if it only notifies stable versions.

**Recommendation:** defensively skip any element where `draft === true || prerelease === true` (require `draft === false && prerelease === false`), **and** reject tags whose SemVer includes a prerelease suffix such as `-rc.1` even when `prerelease` is `false` in the API. Maintainers can forget to tick the "pre-release" checkbox in GitHub's UI, and SemVer pre-release tags are unstable by definition ([SemVer 2.0.0 §9](https://semver.org/#spec-item-9)). Phase 0 notifies only stable versions.

---

## 2. Stable SemVer selection

### Verified SemVer rules

- SemVer version core is `MAJOR.MINOR.PATCH` with non-negative integers and no leading zeroes; each element increases numerically (`1.9.0 -> 1.10.0 -> 1.11.0`) ([SemVer 2.0.0 §2](https://semver.org/#spec-item-2)).
- Pre-release versions have lower precedence than the associated normal version (`1.0.0-alpha < 1.0.0`); pre-release identifiers have their own comparison rules ([SemVer 2.0.0 §9, §11](https://semver.org/#spec-item-11)).
- Build metadata (`+...`) MUST be ignored when determining precedence ([SemVer 2.0.0 §10](https://semver.org/#spec-item-10)).
- `"v1.2.3"` is **not** a semantic version; prefixing a SemVer with `v` is a common tag naming convention ([SemVer FAQ](https://semver.org/#is-v123-a-semantic-version)).
- Git tag/release dates: a tag date may differ from a release date ([About releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)); `created_at` in the API is the commit date, not the publication date ([Get the latest release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#get-the-latest-release)).

### Recommended algorithm (Phase 0)

**Recommendation:**

1. Parse the response as an array of release objects. If the body is not JSON or not an array, return `unavailable` (malformed response).
2. For each element:
   - Skip when `draft !== false` or `prerelease !== false`.
   - Require `typeof tag_name === "string"`.
   - Normalise by trimming surrounding whitespace and stripping **one** optional leading `v`/`V` (tag convention only). Do not strip arbitrary prefixes like `release-`.
   - Parse strictly with the SemVer 2.0.0 grammar/regex, e.g. the ECMAScript-compatible expression from [semver.org](https://semver.org/#is-there-a-suggested-regular-expression-regex-to-check-a-semver-string):
     ```text
     ^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$
     ```
   - Reject if there is a pre-release group (we want stable only). Build metadata may be accepted and ignored for precedence.
   - Skip malformed tags rather than failing the whole check.
3. Select the maximum by **numeric SemVer precedence** (`major`, then `minor`, then `patch`). Never sort by string or `localeCompare`; `0.10.0` must beat `0.9.0`, and `1.0.0` must beat `1.0.0-rc.1`.
4. Parse the current app version the same way (strip leading `v` if present; `apps/desktop/package.json` is currently `0.1.0`). Notify only if `selected.version > currentVersion` under SemVer precedence.
5. Never notify or present a "downgrade": if `selected.version <= currentVersion`, return `up-to-date` and do not expose the release as an update. If no eligible stable release exists:
   - empty `releases` list → `up-to-date` (nothing published yet; no update to offer);
   - non-empty list but no element can be parsed into a stable SemVer (for example all tags are malformed) → `unavailable`, because the client cannot establish the latest version.
6. Deterministic tie-break if two releases have identical SemVer precedence (e.g. duplicate re-publish or build-metadata-only difference): choose the one with the later valid `published_at`, then the earlier array element. This is a recommendation; SemVer treats build metadata variants as equal precedence.

### Ordering caveats

**Verified:**

- `/releases/latest` is sorted by `created_at` (the commit date used for the release), not by version number or publish time ([Get the latest release](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#get-the-latest-release)).
- GitHub's own best-practice guidance says not to rely on manual URL parsing and to keep polling responses stable; it does not promise the releases list is sorted by SemVer ([Best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api?apiVersion=2022-11-28)).
- `created_at` is required and `published_at` is nullable in the release schema ([Releases API schema](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#list-releases)).
- The live probe returned releases list responses with `cache-control: public, max-age=60, s-maxage=60` and an `etag` header on 2026-12-19.

**Recommendation:** never infer "newest" from array index or `created_at`; always run the SemVer comparator over all fetched candidates. Do not paginate on launch in Phase 0; `per_page=30` (or up to 100) covers this project's realistic release count, and a release pushed with an older publish date than 30 later releases is an accepted edge case for a notify-only Phase 0 check.

---

## 3. Response fields and malformed data

**Verified fields** from the [Release schema](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#list-releases) and the 2026-12-19 live probes:

| Field | Type | Meaning / handling |
| :--- | :--- | :--- |
| `tag_name` | required string | Version source. Normalise optional leading `v`/`V`, then strict SemVer parse. |
| `name` | required string \| null | Release title. Fall back to the tag or normalised version when null/blank. |
| `body` | string \| null | Release notes text (Markdown source; see §6). Treat `null`, empty, or whitespace-only as "no notes". |
| `draft` | required boolean | Skip when true (anonymous responses should not include drafts, but filter defensively). |
| `prerelease` | required boolean | Skip when true. Also check SemVer pre-release suffix. |
| `created_at` | required date-time | Commit-ish creation date. Not the publish date; do not display it as a release date. |
| `published_at` | required date-time \| null | Publication date. Render only when present and parseable. |
| `html_url` | required URI string | Release web page. Validate and allowlist before `shell.openExternal` (§6). |
| `body_html`, `body_text` | optional string per docs schema | **Not present in the default `Accept: application/vnd.github+json` response we observed** on 2026-12-19 (checked a public release list response); do not depend on either field. Use `body`. |
| `assets`, `author`, `reactions`, `mentions_count`, etc. | required/optional extras | Not needed for notify-only Phase 0. Parse with a schema that ignores unknown fields. |

**Verified response conventions:**

- All timestamps are UTC ISO 8601 `YYYY-MM-DDTHH:MM:SSZ` ([Using the response](https://docs.github.com/en/rest/using-the-rest-api/getting-started-with-the-rest-api?apiVersion=2022-11-28#about-the-response-body)).
- Blank fields are included as `null` rather than omitted ([Using the response](https://docs.github.com/en/rest/using-the-rest-api/getting-started-with-the-rest-api?apiVersion=2022-11-28#about-the-response-body)).
- The list endpoint's documented success status is `200`; `404` is documented for resource not found ([List releases status codes](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#list-releases)).
- Live probe: missing `User-Agent` returned `403` with an HTML administrative-rule message, not JSON, and without rate-limit headers.
- Live probe: an unsupported `X-GitHub-Api-Version` value (`1999-01-01`) returned `200` with `x-github-api-version-selected: 2026-03-10`, even though the docs state an unsupported/unversioned value may produce `400`/`410` ([API Versions](https://docs.github.com/en/rest/about-the-rest-api/api-versions?apiVersion=2022-11-28); [Troubleshooting](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api?apiVersion=2022-11-28#not-a-supported-version)). Pin a documented version rather than relying on fallback behaviour.

**Recommendation:** define a narrow Zod schema for the fields the adapter consumes (`tag_name`, `name`, `body`, `draft`, `prerelease`, `created_at`, `published_at`, `html_url`) with `.passthrough()`/strip semantics so GitHub can add fields without breaking the app. If `published_at` is null or unparseable, omit the date in UI rather than substituting `created_at`. If `name` is null/blank, display `Tranquility <normalised version>` or the raw `tag_name`. If `html_url` fails validation, omit the link or use the fixed repository releases URL `https://github.com/njitss/Tranquility/releases`.

---

## 4. Headers, rate limits, and conditional requests

### Required and recommended headers

**Verified:**

- Every API request must include a valid `User-Agent`; requests with no `User-Agent` are rejected, and an invalid `User-Agent` receives `403 Forbidden`. GitHub recommends using your username or application name ([Getting started — User-Agent](https://docs.github.com/en/rest/using-the-rest-api/getting-started-with-the-rest-api?apiVersion=2022-11-28#user-agent); [Troubleshooting — User agent required](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api?apiVersion=2022-11-28#user-agent-required)).
- Most endpoints recommend `Accept: application/vnd.github+json` ([Getting started — Accept](https://docs.github.com/en/rest/using-the-rest-api/getting-started-with-the-rest-api?apiVersion=2022-11-28#accept); [List releases headers](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#list-releases)).
- Use `X-GitHub-Api-Version` to pin a REST API version. As of 2026-12-19 the supported versions are `2026-03-10` (no scheduled end) and `2022-11-28` (end of support 2028-03-10); requests without the header default to `2022-11-28` ([API Versions](https://docs.github.com/en/rest/about-the-rest-api/api-versions?apiVersion=2022-11-28#supported-api-versions)). Breaking changes arrive in new versions; additive changes appear in all supported versions.
- The response includes `etag` on `200` (and `304`) for the releases list; `If-None-Match` with the exact saved ETag produces `304 Not Modified` with no body ([Use conditional requests](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api?apiVersion=2022-11-28#use-conditional-requests)).

**Recommendation:**

- `User-Agent: Tranquility/<appVersion>` (for example `Tranquility/0.1.0`), so GitHub can identify the app and contact the maintainers if needed. Never send a generic/empty value.
- `Accept: application/vnd.github+json`.
- Pin `X-GitHub-Api-Version: 2026-03-10` (verified to work with the releases list endpoint on 2026-12-19; response shape matched the documented schema). If the team prefers the older default, pin `2022-11-28` explicitly — it is supported until 2028-03-10 — but pin a version rather than relying on the unversioned default.
- Do not send `Authorization`; Phase 0 is anonymous public data and the app must not ship a token or client secret ([Rate limits note on client secrets](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api?apiVersion=2022-11-28#primary-rate-limit-for-oauth-apps)).

### Anonymous rate limits

**Verified:**

- Unauthenticated requests are allowed for public data and are associated with the **originating IP address**, not the user or application. The primary rate limit is **60 requests per hour** ([Rate limits for unauthenticated users](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api?apiVersion=2022-11-28#primary-rate-limit-for-unauthenticated-users)).
- Secondary rate limits apply to abuse patterns: no more than 100 concurrent requests, no more than 900 points per minute for REST endpoints (most `GET`/`HEAD`/`OPTIONS` are 1 point), and other CPU/content-generation limits; these are subject to change without notice ([Secondary rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api?apiVersion=2022-11-28#about-secondary-rate-limits)).
- Primary-limit status headers are `x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-used`, `x-ratelimit-reset` (UTC epoch seconds), and `x-ratelimit-resource` ([Checking rate limit status](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api?apiVersion=2022-11-28#checking-the-status-of-your-rate-limit)). Values may vary between responses because GitHub processes requests in multiple regions; `x-ratelimit-*` headers are authoritative and code should not depend on an exact remaining count.
- Exceeding the **primary** limit returns `403` or `429` with `x-ratelimit-remaining: 0`; do not retry until `x-ratelimit-reset` ([Exceeding the rate limit](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api?apiVersion=2022-11-28#exceeding-the-rate-limit)).
- Exceeding a **secondary** limit returns `403` or `429` with an error message indicating a secondary rate limit; if `retry-after` is present, wait that many seconds; if `x-ratelimit-remaining` is `0`, wait until `x-ratelimit-reset`; otherwise wait at least one minute, then use exponentially increasing waits and give up after a specific number of retries ([Exceeding the rate limit](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api?apiVersion=2022-11-28#exceeding-the-rate-limit); [Best practices — Handle rate limit errors](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api?apiVersion=2022-11-28#handle-rate-limit-errors)).
- Continuing to make requests while rate limited may result in banning of the integration ([Rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api?apiVersion=2022-11-28#exceeding-the-rate-limit)).
- GitHub changed unauthenticated rate limits in May 2025, so the anonymous 60/hour value is a policy value that can change ([GitHub Changelog, 2025-05-08](https://github.blog/changelog/2025-05-08-updated-rate-limits-for-unauthenticated-requests/)).

### Conditional requests / ETag and quota

**Verified:**

- Most endpoints return `etag`; a subsequent `GET` with `If-None-Match: <saved etag>` returns `304 Not Modified` if unchanged ([Use conditional requests](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api?apiVersion=2022-11-28#use-conditional-requests)).
- GitHub's docs state: "Making a conditional request does not count against your primary rate limit if a `304` response is returned **and the request was made while correctly authorized with an `Authorization` header**." The "Avoid polling" guidance likewise says "Make **authenticated** conditional requests, so that unchanged data does not count against your primary rate limit" ([Use conditional requests](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api?apiVersion=2022-11-28#use-conditional-requests); [Avoid polling](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api?apiVersion=2022-11-28#avoid-polling)).
- Live unauthenticated probe on 2026-12-19: after a `200` list response (`x-ratelimit-used: 2`, `x-ratelimit-remaining: 58`, ETag saved), sending `If-None-Match` returned `304` with an empty body and `x-ratelimit-used: 3`, `x-ratelimit-remaining: 57`. The `304` did **not** save quota for an anonymous request.
- Different query parameters or page sizes produce different ETags; conditional requests for unsafe methods are not supported ([Best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api?apiVersion=2022-11-28#use-conditional-requests)).

**Recommendation:**

- Do not rely on ETag/`304` to stay under the anonymous rate limit. It only reduces bytes transferred.
- Phase 0 may omit `If-None-Match` entirely for simplicity: one `200` request per user-initiated launch/manual check is fine inside 60/hour, and the app has no persistent cache of the release payload.
- If ETag support is added later (for repeated manual checks within a session), persist both the ETag and the last successful parsed payload atomically; send `If-None-Match` with the exact header value (including quotes); on `304`, use the cached payload without re-fetching; on `200`, replace both. Keep the URL and query string identical between requests. Never treat `304` as `up-to-date` without a cached payload.
- Header note: `cache-control: public, max-age=60, s-maxage=60` on observed list responses is a caching hint, not a guarantee; do not use it to infer update state.

---

## 5. Timeout, cancellation, and error-state mapping

### Timeout and cancellation

**Verified:**

- GitHub terminates API requests taking longer than 10 seconds and returns a timeout response / "Server Error" message; the timeout window may change ([Troubleshooting — Timeouts](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api?apiVersion=2022-11-28#timeouts)).

**Recommendation:**

- Run the launch check off the critical startup path (after the main window is ready) so the app opens immediately.
- Use an `AbortController` with an overall timeout of **5–8 seconds** (recommended: **5 seconds**; at most 10 seconds to stay below GitHub's server-side cutoff). Abort the request and treat it as a silent `unavailable`/timeout state.
- Cancel in-flight checks when the app quits or the Settings view unmounts; coalesce concurrent triggers (launch + manual "Check now") into one in-flight request.
- Do not retry automatically on failure, and do not schedule background polling. A single check per app launch plus an explicit manual retry in Settings is enough for notify-only behavior and keeps each user well below 60 requests/hour. If a retry is ever added, only retry after the reset/backoff time from §4, never in a tight loop.
- Handle redirects if the HTTP client exposes them; GitHub may answer with `301`/`302`/`307` and `location` ([Best practices — Follow redirects](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api?apiVersion=2022-11-28#follow-redirects)).

### Calm state mapping (no error dialogs)

**Recommendation:** model the check result explicitly so the UI never needs an error dialog:

```ts
type UpdateCheckResult =
  | { state: "update-available"; currentVersion: string; release: UpdateReleaseInfo }
  | { state: "up-to-date"; currentVersion: string }
  | { state: "unavailable"; reason: UpdateUnavailableReason };

type UpdateUnavailableReason =
  | "rate-limited"
  | "network"
  | "timeout"
  | "http-error"
  | "malformed-response";
```

Mapping:

| Outcome | Result | UI / next action |
| :--- | :--- | :--- |
| `200`, valid JSON array, selected stable version > current | `update-available` | Calm Settings notice / non-modal indicator with version, optional notes, and link to release page. Notify only; no auto-download. |
| `200`, valid array, no eligible stable release newer than current (including `[]`) | `up-to-date` | Calm "You're up to date" or simply last-checked/latest version. |
| `200`, non-empty array but no parseable stable SemVer (or invalid JSON/schema) | `unavailable` (`malformed-response`) | Subtle "Unable to check for updates right now"; no dialog/toast, no retry loop. |
| `304` | cached result if a cached payload exists; otherwise `unavailable` | Use cached snapshot; otherwise calm unavailable. |
| `403`/`429`: rate limit (`x-ratelimit-remaining: 0` or `retry-after` present or secondary-limit message) | `unavailable` (`rate-limited`) | Calm quiet state. Suppress further checks until `x-ratelimit-reset` (epoch seconds) or `retry-after` seconds has elapsed, with at least 60 s default backoff. Never show an error dialog or immediately retry. |
| `403` not rate limited (e.g. missing/invalid `User-Agent`) | `unavailable` (`http-error`) | Should not occur with the required headers; still map calmly. Check headers/body for diagnostics. |
| `404` | `unavailable` (`http-error`) | Calm unavailable/no-release state; do not hammer the endpoint — docs advise waiting much longer before re-checking a 404 ([Best practices — Do not ignore errors](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api?apiVersion=2022-11-28#do-not-ignore-errors)). |
| `400`/`410` (bad/retired API version) | `unavailable` (`http-error`) | Calm unavailable; fix API version pin. No immediate retry. |
| `5xx` | `unavailable` (`http-error`) | Calm unavailable; optional long backoff before manual re-check. |
| DNS/TLS/socket/network failure, offline | `unavailable` (`network`) | Calm unavailable; no dialog. |
| Abort due to timeout/cancellation | `unavailable` (`timeout`) | Calm unavailable; no dialog. |

The UI should preserve the app's calm tone: for example, Settings shows "Updates" status text and a "Check now" button; failures read as "Couldn't check for updates" with no modal, no red error toast, and no auto-retry storm.

---

## 6. Release notes safety, truncation, and link allowlisting

### What `body` actually is

**Verified:**

- The release object's `body` is a string or null described as "Text describing the contents of the tag" ([Release schema](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#list-releases)).
- Manually authored release notes are entered in GitHub's "Describe this release" field, which supports `@mentions` and contributor lists; GitHub's "Generate release notes" endpoint states "The body content will be markdown formatted" ([Managing releases](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository); [Generate release notes](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#generate-release-notes-content-for-a-release)).
- `body_html` and `body_text` are optional schema fields but were absent from the default list response we observed; they should not be assumed present.

**Recommendation:**

- Treat `body` as an untrusted **Markdown source string**, not HTML. Render it as plain text inside a React text node (React escapes text), with CSS `white-space: pre-wrap` (or split lines and render paragraphs) so line breaks survive without interpreting Markdown/HTML.
- Never use `dangerouslySetInnerHTML`, never inject `body_html`, and never load remote images or auto-link arbitrary URLs from release notes in Phase 0.
- Phase 0 does not need a full Markdown renderer; if richer rendering is wanted later, use a sanitising renderer with an explicit URL allowlist and no raw HTML.

### Truncation and sanitisation guidance

**Recommendation:**

- Normalise CRLF/CR to LF, strip C0 control characters except tab/newline, collapse runs of 3+ blank lines to at most one blank line, and trim leading/trailing whitespace.
- Truncate safely in the main/core layer or view model to roughly **1,500–2,000 characters** (recommended: 2,000) or a short line cap, using code-point-safe slicing (`Array.from` or `Intl.Segmenter`) so surrogate pairs are not split. Append an ellipsis when truncated.
- If `body` is null/empty after normalisation, render a calm placeholder ("No release notes provided") or omit the notes block; do not fail the check and do not show an error.
- Always pair the excerpt with the validated release-page link so the user can read the full notes on GitHub.
- Escape/encode any text rendered into HTML attributes; never interpolate release title/body into URLs or HTML strings.

### Link allowlisting for `shell.openExternal`

**Verified:**

- Electron's security guide explicitly warns: "Do not use `shell.openExternal` with untrusted content"; improper use with untrusted content can execute arbitrary commands, and safe examples pass a hard-coded/validated HTTPS URL ([Electron Security — item 15](https://www.electronjs.org/docs/latest/tutorial/security#15-do-not-use-shellopenexternal-with-untrusted-content)).
- Electron recommends using Node's URL parser rather than naive `startsWith` checks, because `https://example.com.attacker.com` would pass a string prefix check ([Electron Security — item 13](https://www.electronjs.org/docs/latest/tutorial/security#13-disable-or-limit-navigation)).
- `shell.openExternal(url[, options])` opens the URL via the OS default application and returns a `Promise<void>`; on Windows the URL is limited to 2081 characters ([Electron shell docs](https://www.electronjs.org/docs/latest/api/shell#shellopenexternalurl-options)). The `shell` module is available in the main process (renderer use is non-sandboxed only) ([Electron shell docs](https://www.electronjs.org/docs/latest/api/shell)).

**Recommendation:** never pass `html_url` or any release-notes URL directly to `shell.openExternal`. In the main process (or shared validator):

```ts
const ALLOWED_RELEASE_PREFIX = "/njitss/Tranquility/releases/";

function isAllowedReleaseUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.hostname === "github.com" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    url.pathname.startsWith(ALLOWED_RELEASE_PREFIX)
  );
}
```

- Allow only `https://github.com/njitss/Tranquility/releases/...` release pages (do not allow `http:`, `file:`, `mailto:`, other hosts, userinfo, ports, or arbitrary paths). Consider comparing the owner/repo path case-insensitively since GitHub owner/repo names are case-insensitive, or stricter: require the path to match `/njitss/Tranquility/releases/tag/<encoded tag>` from the selected release.
- Prefer using the API-provided `html_url` after validation; if it fails validation, fall back to the fixed constant `https://github.com/njitss/Tranquility/releases` or omit the link. Do not manually parse API URLs for other data ([Best practices — Do not manually parse URLs](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api?apiVersion=2022-11-28#do-not-manually-parse-urls)).
- Call `shell.openExternal` only from the main process in response to a user click; await/catch the promise and treat rejection silently. Never auto-open links from release notes.

---

## 7. Test fixtures and contract shapes

**Recommendation:** fixture the minimal stable release contract using the documented JSON media type (`Accept: application/vnd.github+json`). Keep fixtures deterministic and include realistic extra fields in at least one fixture to prove the parser ignores unknown fields. Do not fixture `body_html`/`body_text` as required.

### Suggested fixture set

| Fixture | Purpose | Key contents |
| :--- | :--- | :--- |
| `releases-empty.json` | No releases published (observed live on `njitss/Tranquility`) | `[]` |
| `releases-multiple-stable.json` | Numeric ordering and `v` tolerance | Releases `v0.10.0`, `v0.9.0`, `0.2.0` (all `draft: false`, `prerelease: false`); expect selected `0.10.0` when current `0.1.0` |
| `releases-prerelease-filtered.json` | Draft/prerelease exclusion | One `prerelease: true` with `v1.0.0`; one unflagged tag `v1.1.0-rc.1` with `prerelease: false`; one `draft: true` `v1.2.0`; one stable `v0.2.0`; expect `0.2.0` |
| `releases-malformed-tags.json` | Tolerant parsing | Tags `nightly`, `release-0.3.0`, `v0.4`, `1.02.3`, `v0.2.0`; expect malformed entries skipped and `0.2.0` selected; all-malformed fixture → `unavailable` |
| `releases-never-downgrade.json` | Version comparison guard | Latest stable `v0.1.0` or `v0.0.9` while current is `0.1.0`; expect `up-to-date` and no notification |
| `releases-null-fields.json` | Null/empty UI handling | `name: null`, `body: null`, `published_at: null`, valid `tag_name`/`html_url`; expect safe display fallback, no crash |
| `release-body-truncation.json` | Notes truncation | Very long Markdown `body` containing links/HTML `<script>`, CRLF; expect plain-text truncated output, no HTML execution |
| `http-304.json` headers | Conditional path | Empty body + ETag; expect cached payload use or `unavailable` if no cache |
| `http-403-primary.json` headers | Primary rate limit | `x-ratelimit-remaining: 0`, `x-ratelimit-reset: <epoch>`; expect `unavailable(rate-limited)` and suppressed retry |
| `http-403-secondary.json` headers | Secondary rate limit | `retry-after: 60` / message mention; expect `unavailable(rate-limited)` and honoured backoff |
| `http-429.json` headers | Too Many Requests | `retry-after` / reset headers; expect calm rate-limited state |
| `http-404.json` | Missing/no releases | `{"message":"Not Found", ...}`; expect `unavailable(http-error)` calm state |
| `http-500.txt` / `malformed.json` | Server/parse failure | Non-JSON body or invalid JSON; expect `unavailable` without throw escaping adapter |

### Minimal release JSON shape (mirrors documented schema)

```json
[
  {
    "id": 101,
    "tag_name": "v0.2.0",
    "name": "Tranquility 0.2.0",
    "body": "## Highlights\n\n- Calm update checks\n",
    "draft": false,
    "prerelease": false,
    "created_at": "2026-12-01T10:00:00Z",
    "published_at": "2026-12-02T12:30:00Z",
    "html_url": "https://github.com/njitss/Tranquility/releases/tag/v0.2.0",
    "url": "https://api.github.com/repos/njitss/Tranquility/releases/101"
  }
]
```

Real responses also include required fields such as `node_id`, `assets_url`, `upload_url`, `tarball_url`, `zipball_url`, `target_commitish`, `author`, and `assets` (plus optional `immutable`, `reactions`, `mentions_count`, `discussion_url`) ([Release schema](https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28#list-releases)). The adapter's schema should require the fields it consumes and ignore/strip the rest; fixtures can include the minimal subset above plus one "full-ish" fixture to verify forward compatibility.

### Observed live shapes (2026-12-19)

`GET /repos/njitss/Tranquility/releases?per_page=10` (headers omitted except relevant):

```http
HTTP/2 200
content-type: application/json; charset=utf-8
content-length: 2
cache-control: public, max-age=60, s-maxage=60
etag: "74d1db57f0fec3481bb6b4d9bcdc020d656635ec6c53ee589d27a8831cbbe280"
x-ratelimit-limit: 60
x-ratelimit-remaining: 59
x-ratelimit-used: 1
x-ratelimit-resource: core
x-ratelimit-reset: 1797698560

[]
```

`GET /repos/njitss/Tranquility/releases/latest`:

```http
HTTP/2 404
content-type: application/json; charset=utf-8
x-ratelimit-limit: 60
x-ratelimit-remaining: 58
x-ratelimit-used: 2
x-ratelimit-resource: core

{"message":"Not Found","documentation_url":"https://docs.github.com/rest/releases/releases#get-the-latest-release","status":"404"}
```

A release fetched from a public repo on 2026-12-19 (e.g. `GET /repos/cli/cli/releases?per_page=1`) confirmed the default JSON representation includes `tag_name`, `name`, `body`, `draft`, `prerelease`, `created_at`, `published_at`, `html_url`, `assets`, `author`, `reactions`, and did **not** include `body_html` or `body_text`.

---

## 8. Primary sources

Accessed 2026-12-19:

1. GitHub REST API — Releases endpoints (`GET /repos/{owner}/{repo}/releases`, `GET .../releases/latest`, `GET .../releases/tags/{tag}`, `make_latest`, `generate-notes`): <https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28>
2. GitHub REST API — Rate limits for the REST API (unauthenticated 60/hour per IP, secondary limits, `x-ratelimit-*`, `Retry-After`, 403/429 behavior): <https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api?apiVersion=2022-11-28>
3. GitHub REST API — Best practices (conditional requests and `Authorization` caveat, stable polling, redirects, 404 handling, rate-limit backoff): <https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api?apiVersion=2022-11-28>
4. GitHub REST API — Getting started (required `User-Agent`, `Accept`, `X-GitHub-Api-Version`, response timestamps/null conventions): <https://docs.github.com/en/rest/using-the-rest-api/getting-started-with-the-rest-api?apiVersion=2022-11-28>
5. GitHub REST API — Troubleshooting (user-agent errors, 404 guidance, 10-second timeout): <https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api?apiVersion=2022-11-28>
6. GitHub REST API — API Versions (supported versions, 24-month support, `410 Gone`): <https://docs.github.com/en/rest/about-the-rest-api/api-versions?apiVersion=2022-11-28>
7. GitHub Docs — About releases and Managing releases in a repository (tags vs release dates, release notes form, `@mentions`, pre-release checkbox, latest designation): <https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases>, <https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository>
8. GitHub Changelog — Updated rate limits for unauthenticated requests (2025-05-08): <https://github.blog/changelog/2025-05-08-updated-rate-limits-for-unauthenticated-requests/>
9. Semantic Versioning 2.0.0 (core grammar, precedence, pre-release rules, build metadata, `v` prefix FAQ, regexes): <https://semver.org/>
10. Electron `shell` API (`shell.openExternal`, main-process availability, Windows URL length limit): <https://www.electronjs.org/docs/latest/api/shell>
11. Electron Security Guide (`shell.openExternal` untrusted-content warning, Node URL parser for allowlisting): <https://www.electronjs.org/docs/latest/tutorial/security>
12. Live anonymous probes against `https://api.github.com` for `njitss/Tranquility` and a public release list on 2026-12-19 (HTTP status/headers/body recorded in §4 and §7).
