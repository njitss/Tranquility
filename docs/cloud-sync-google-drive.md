# Google Drive Cloud Sync (OAuth)

Tranquility's Storage → Sync & Backup card lists **iCloud Drive**, **Google Drive**, and **Another Folder** options inline. **Connect Google Drive…** signs in through OAuth and syncs only Tranquility's `appDataFolder` without requiring Google Drive for desktop; only one provider or folder can be connected at a time until the user disconnects it. Local-folder sync and the native folder picker (**Choose Another Folder…**) continue to work unchanged. The shared live manual verification gate for **Google Drive** and **iCloud Drive** is in [cloud-sync.md](cloud-sync.md).

## Guided iCloud Drive folder flow

iCloud Drive uses the local macOS iCloud Drive folder (`~/Library/Mobile Documents/com~apple~CloudDocs`) as a folder sync destination rather than an account login, per [ADR 0006](adr/0006-icloud-drive-sync-uses-local-folder.md).

- On macOS, the **iCloud Drive** row is always shown in Storage → Sync & Backup, even when the local iCloud Drive folder is missing; non-macOS platforms keep the previous candidate-only behavior.
- When the folder exists, one **Connect** click connects to Tranquility's folder inside `com~apple~CloudDocs` through the existing folder sync transport and connecting state, keeping mutually exclusive provider rules.
- When the folder is missing, **Connect** shows calm inline guidance: “iCloud Drive isn’t available on this Mac. Turn on iCloud Drive in System Settings → Apple Account → iCloud, then check again.” No in-app Apple ID/password form, Sign in with Apple button, or browser login appears.
- **Open iCloud Settings** calls a safe main-process action that opens the constant `x-apple.systempreferences:com.apple.systempreferences.AppleIDSettings?iCloud` deep link through `shell.openExternal`; the renderer never supplies an arbitrary URL.
- **Check again** re-runs candidate detection and automatically proceeds to connect once the folder appears, guarded against double or in-flight connects; returning focus to Settings also re-checks availability.
- A connected iCloud Drive folder stays recognized as iCloud (Apple icon and iCloud label) by its path under `com~apple~CloudDocs` even if candidate detection changes, without changing the persisted settings schema (`storage.syncFolderPath` continues to store the connected folder path).
- When a connected iCloud Drive folder becomes unavailable, Storage shows iCloud-specific error copy (for example “iCloud Drive isn’t available right now. Check that iCloud Drive is turned on in System Settings.”) with **Open iCloud Settings** and **Sync now**/**Retry** recovery. Other error reasons remain honest and recoverable.
- Google Drive connect outcomes, Another Folder, pause/resume/**Sync now**, disconnect, backup/restore, Settings search, and accessibility/focus behavior remain unchanged.

## OAuth flow

- Authorization Code flow with PKCE (`S256`) in the system browser using a one-shot loopback listener on `http://127.0.0.1:<ephemeral-port>/oauth2callback`.
- Installed-app / Desktop OAuth client using the bundled public client ID plus its installed-app client secret, which is non-confidential app config injected into the packaged main bundle at build time from environment/local untracked config or the release workflow's GitHub secret and never committed. Google requires the installed-app client secret alongside the client ID during token exchange and refresh even with PKCE; per-user access and refresh tokens remain secret, are stored only in Keychain/safeStorage-encrypted `google-drive-tokens.enc`, and never appear in git, logs, settings, snapshots, or backups.
- Least-privilege scope: `https://www.googleapis.com/auth/drive.appdata`.
- `state` is validated with a constant-time comparison before exchanging the code, and the PKCE `code_verifier` is checked only against the local `code_challenge`.
- Requested parameters include `access_type=offline` and `prompt=consent` so refresh tokens are issued for background sync.
- Connect states are explicit and accessible: **Connecting…**, **Waiting for browser…**, cancelled, denied, timeout, offline, token-storage failure, and generic errors; every non-connected outcome keeps retry available.
- Cancelling the inline Google Drive sign-in while waiting aborts the loopback flow and closes the listener. Browser or network failures leave local library data untouched.
- Access tokens refresh automatically before expiry (with a 60-second skew) and on a forced 401 refresh; refresh failures surface a safe sync error and allow **Sync now** retry.
- **Disconnect** clears local credentials before clearing connection metadata, aborts active sync work first, and revokes the captured token on Google's revoke endpoint best-effort without deleting remote Tranquility data in Google Drive. If local credential deletion fails, tokens are not revoked, the connection stays intact, and the confirmation surfaces a retryable error instead of reporting a false disconnect. Switching from Google Drive to a local folder also best-effort revokes and clears the old Google credentials; orphaned token files are cleaned up on the next launch.
- Reconnecting an already-connected Google Drive captures the latest encrypted token file atomically immediately before overwriting it; a cancelled or failed reconnect restores those latest (including rotated) tokens before revoking only the replacement token, so the existing connection stays usable.

## OAuth client configuration and Google Cloud setup

Tranquility bundles an app-owned Google Desktop app OAuth client as its default configuration: the public client ID is in source, and the installed-app client secret is injected into the main-process bundle at build time.

`267786132556-r3s7b8ap0vcd0hcemd2vdfg2mvs8ivom.apps.googleusercontent.com`

**Connect Google Drive…** therefore works out of the box with no environment variable or Google Cloud setup required for end users. The Desktop/installed-app client ID and its installed-app client secret are non-confidential app config; Google requires the installed-app client secret during authorization-code exchange and refresh even with Authorization Code + PKCE. The real client secret is never committed: tracked source, tests, docs, and CI contain no live secret. Local dev and packaged builds read `TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET` from the process environment or gitignored `apps/desktop/.env.local` (copy `apps/desktop/.env.example`) once at build time, so no shell environment variable is needed per launch. The release workflow passes the `TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET` GitHub Actions repository secret to its build/package steps and fails before packaging if it is empty. CI/tests use a deterministic fake placeholder instead of a real secret. Per-user access and refresh tokens remain secret and are never bundled; they are stored only in Keychain/safeStorage-encrypted local token storage.

The client is configured at the `GoogleDriveOAuthClient` construction seam (injected in tests) and resolved from the process environment in the Electron main process, falling back to the build-injected default. The environment variables remain optional development/test overrides; normal dev and packaged launches require none set at runtime:

| Variable | Required | Purpose |
| --- | --- | --- |
| `TRANQUILITY_GOOGLE_OAUTH_CLIENT_ID` | No | Optional public desktop-app OAuth client ID override for development/tests. A non-empty value overrides the bundled public client ID. |
| `TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET` | No | Build-time injection source for the non-confidential installed-app client secret (env or `apps/desktop/.env.local`; GitHub secret in release builds), and optional runtime override for development/tests. A non-empty runtime value overrides the build-injected default; blank or whitespace falls back to the build-injected default. |
| `TRANQUILITY_GOOGLE_OAUTH_AUTH_URI` | No | Authorization endpoint override for development/tests. |
| `TRANQUILITY_GOOGLE_OAUTH_TOKEN_URI` | No | Token endpoint override for development/tests. |
| `TRANQUILITY_GOOGLE_OAUTH_REVOKE_URI` | No | Revoke endpoint override for development/tests. |
| `TRANQUILITY_GOOGLE_OAUTH_SCOPE` | No | Scope override; production must use `https://www.googleapis.com/auth/drive.appdata`. |

The bundled client is registered in the **Tranquility** Google Cloud project as a Desktop app OAuth client. Google Cloud Console setup/rotation reference:

1. Create or select a Google Cloud project and enable the **Google Drive API**.
2. Configure the OAuth consent screen (External with test users for staged verification, or Internal for a Workspace-only app). Add `https://www.googleapis.com/auth/drive.appdata`.
3. Create an OAuth client ID with application type **Desktop app** (installed application). Do not use a Web application client. The Desktop/installed-app client ID is bundled in source and its installed-app client secret is injected at build time as non-confidential app config for Authorization Code + PKCE; Google requires that installed-app client secret during authorization-code exchange and refresh even with PKCE. Never commit the real client secret.
4. Desktop app clients authorize loopback redirects on `http://127.0.0.1` with an ephemeral port; no fixed redirect port is registered because the listener binds port `0`. If an organization policy requires explicit redirect registration, register the loopback IP redirect form required by that policy rather than switching to a confidential/web client with a user secret.
5. To rotate or replace the app-owned client, update the bundled public client ID in source if it changes and update the injected installed-app client secret through the local untracked `.env.local`/build environment and the `TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET` GitHub Actions repository secret for release builds, or supply the existing optional runtime overrides for a development/test launch. Normal dev and packaged launches do not require any `TRANQUILITY_GOOGLE_OAUTH_*` environment variable set at runtime. The installed-app client secret is non-confidential app config and must never be committed; per-user access/refresh tokens and any other user secrets belong only in encrypted local token storage, never in git, docs, logs, settings, snapshots, or backups.

### OAuth publishing status and release readiness

- **Testing publishing status (staged verification only):** while the OAuth consent screen is in **Testing**, only allowlisted test users (maximum 100) can authorize, and Google expires refresh tokens after 7 days, forcing the user to reconnect. Do not treat Testing as general-user release readiness.
- **Production release reminder:** before releasing to general users, publish the OAuth consent screen to **In production** and complete Google **basic/brand verification** when Google requires it for the app's branding and scope usage. Keep the release reminder in the release checklist; never add or commit OAuth secrets as part of publishing.
- The shared live verification gate for both Google Drive and iCloud Drive is maintained in [cloud-sync.md](cloud-sync.md).

## Token storage and connection metadata

- Tokens are stored only by the Electron main process in `google-drive-tokens.enc` under Tranquility's `userData` directory. The JSON payload is encrypted with Electron `safeStorage` (macOS Keychain-backed) and the file is written atomically with mode `0600`.
- If `safeStorage.isEncryptionAvailable()` is false, saving or loading tokens fails safely with a token-storage error; the app never falls back to plaintext.
- Tokens never appear in renderer storage, `settings.json`, logs, Sync snapshots, or Library backups.
- Connection metadata lives in `settings.json` under `storage` as `syncProvider: "google-drive"` plus `googleDriveConnection: { connectedAt }`, while `syncFolderPath` is `null`. This keeps Google Drive connections independent from local-folder connection state and lets them survive restart. Disconnect clears both provider metadata and local tokens.
- Corrupt or undecryptable token storage is reported as a safe sync/auth error instead of crashing; disconnect clears the stored file and reconnecting starts a fresh flow.

## Remote layout (`appDataFolder`)

Tranquility uses only the user's private Google Drive `appDataFolder`. The layout mirrors the connected-folder snapshot/blob contract so deterministic merge, per-device writer snapshots, pending/downloading counts, pause, Sync now, restore, and newer-format refusal behave the same:

```text
appDataFolder/
  Tranquility/
    devices/
      <deviceId>.json          # per-device Sync snapshot (format v1-v6, current v6)
    blobs/
      epubs/
        <sha256>.epub          # immutable content-addressed EPUB blob
      covers/
        <sha256>.<ext>         # immutable content-addressed cover blob (jpg, png, webp, gif, svg, avif)
      voices/
        <sha256>.wav           # immutable content-addressed Custom Voice reference audio blob
```

SQLite databases are never placed in Google Drive. The local `library.db` stays in Tranquility's `userData` directory per ADR 0002; Drive only receives snapshots and immutable blobs. Existing remote snapshots are merged deterministically and a newer snapshot `formatVersion` is refused read-only until Tranquility is updated. Portable Library backups likewise use format 6 with **Custom Voice** records and active reference audio under `blobs/voices/<sha256>.wav`, while older backup versions remain restorable and newer formats are refused with the update Tranquility message.

## Read-only Cloud Summary

Settings → Storage → Sync & Backup offers the shared, provider-agnostic **Cloud Summary** for every connected **Sync Provider** (Google Drive, iCloud Drive, and Another Folder). It is a compact inline summary in the connected **Sync & Backup** card, visible when a provider is connected and hidden/absent when disconnected, showing active book and **Custom Voice** totals as **books and voices stored in the cloud** (for example “2 books and 1 voice stored in the cloud”). It does not change Google Drive, iCloud Drive, or Another Folder sync controls or behavior.

When Settings → Storage opens with a connected provider, the **Cloud Summary** loads the canonical `Tranquility/devices/<deviceId>.json` snapshots read-only through the main process and refreshes after sync changes. For Google Drive, reading uses the existing OAuth token provider and `GoogleDriveApiClient` GET-only listing/download path, traversing non-trashed `appDataFolder` folders without creating folders, uploading, updating, or writing probe files. For iCloud Drive and Another Folder, reading uses only the connected folder's `Tranquility/devices` snapshots through the existing provider file worker; it never calls folder validation, never creates folders or directories, and never writes probe files, renames, deletes, or uploads. Missing `Tranquility`/`devices` folders resolve to a calm empty state, a missing or unavailable connected root folder surfaces an offline error with retry, and when all discovered remote snapshot files are corrupt or unreadable the **Cloud Summary** surfaces a calm corrupt error with retry; malformed or unrelated snapshots mixed with valid snapshots are ignored safely. Remote snapshots are merged deterministically across devices, deletion tombstones are filtered out, malformed or unrelated records and unreferenced blobs are ignored, and only active book and **Custom Voice** totals are counted. The summary shows no per-book list, search field, blob counts, snapshot paths, hashes, or device IDs, and it never exposes snapshot filenames, device IDs, blob hashes or names, folder paths, orphan blobs, access tokens, refresh tokens, client secrets, or raw credentials to the renderer, logs, settings, snapshots, or backups. Starting a new **Cloud Summary** read supersedes any active read: the main process aborts the previous provider request, promptly disposes any superseded folder worker, and ignores stale results. Loading, empty, disconnected, cancelled, permission, unavailable, offline, timeout, auth, corrupt, generic error, and retry states surface calm provider-appropriate copy and accessible status/alert semantics. Existing OAuth refresh, revoke, and error behavior is unchanged.

## Google Drive API constraints and implementation notes

- **Folder IDs / listing:** each sync pass validates and resolves `Tranquility`, `devices`, `blobs`, `epubs`, `covers`, and `voices` read-only by listing non-trashed folders with `spaces=appDataFolder`, a parent query, and `mimeType = application/vnd.google-apps.folder`; missing folders are created lazily only before the first write so a newer-format refusal never mutates Drive. `files.list` uses `pageSize=1000`, `nextPageToken` pagination, and bounded page count.
- **Trashed/excluded files:** queries include `trashed = false`; trashed items are ignored. Unknown filenames and folders masquerading as snapshot/blob files are ignored in scans instead of treated as corrupt.
- **Duplicate names:** Google Drive permits duplicate file names. Scans deterministically choose the lexicographically lowest file id for a duplicate snapshot/blob name and ignore extras; writes update the canonical existing file id and never delete duplicates or other remote data.
- **Immutable blobs:** blobs are content-addressed by SHA-256 filename across `epubs`, `covers`, and `voices`. Existing remote blobs are skipped (`already-exists`); uploaded and downloaded bytes are verified against the expected SHA-256. Per-item upload or download faults, including metadata-only **Custom Voices** whose reference audio has not arrived yet, count toward the pending state and retry later without failing the sync.
- **Uploads:** multipart uploads are used for small files; larger files (over 5 MB, including large EPUBs) use Drive resumable upload sessions (`uploadType=resumable` with `X-Upload-Content-Type`/`X-Upload-Content-Length`), then upload in 256 KiB-aligned `Content-Range` chunks with per-chunk timeout/progress handling. Resumable uploads honor server-confirmed `Range` progress so partial acceptance resumes from the confirmed byte without skipping data, stall safely when progress is unconfirmed, and query final status with `Content-Range: bytes */<total>` when all bytes are confirmed. Session locations must be HTTPS (or loopback HTTP in development) on the configured upload origin before the bearer token is attached.
- **Rate limits / retries:** 429, 5xx, and Drive 403 rate-limit reasons such as `rateLimitExceeded`/`userRateLimitExceeded`/`rate_limit_exceeded`/`dailyLimitExceeded` retry with bounded attempts and exponential backoff, honoring `Retry-After` up to a 60-second cap; other 403 responses remain permission errors. Request timeouts act as an inactivity bound reset as response body chunks arrive, so slow-but-progressing large downloads complete, while stalled body reads and retry backoff waits remain abortable and map to structured unavailable/timeout sync errors; a 401 forces one token refresh retry before failing as an auth/permission error.
- **No Change tokens / push notifications (current):** Tranquility does not rely on Drive Changes API tokens or push webhooks; each sync pass lists the small `appDataFolder` layout and reads snapshots/blobs. This avoids stale change-token state across reinstalls and keeps deterministic merge semantics. Focus/debounce/manual triggers reuse the existing SyncEngine lifecycle.
- **No SQLite / no remote deletes:** the adapter has no delete API; probe files are not written to Drive. Tranquility never deletes remote Tranquility data on disconnect or failed connect. The read-only **Cloud Summary** likewise reads `appDataFolder` with GET requests only, downloads only device snapshots, and never creates folders, uploads, or writes probe files.

## Deterministic tests and manual verification gate

CI runs deterministic fake OAuth loopback, fake token fetch, fake Drive API/fetch, in-memory fake Drive client, and real transport/SyncEngine integration tests with no live Google credentials, no real client secret, or external network access; tests use a deterministic fake placeholder for the installed-app client secret. The loopback listener is exercised over local `127.0.0.1` only. Coverage includes PKCE/state validation (including denied/error callbacks), deny/cancel/timeout/offline/browser/token-storage failures, cancel during post-authorization connect sync, refresh/rotation/revoke and refresh-clear races, failed-reconnect token restoration, token encryption and plaintext refusal, Drive listing/upload/update/download/resumable/retry/403 rate-limit/upload-session-origin/error mapping, response-body timeout/abort and retry-backoff abort, snapshot/blob merge and propagation, pending counts, read-only newer-format refusal with zero remote writes, pause/sync-now, restart persistence, disconnect without remote deletion, UI states/search/accessibility/disconnect errors, and preload/IPC wiring. Cross-provider Library CRUD propagation and blob/tombstone tests run against both the fake Google Drive client and the folder/iCloud Drive transport with no live credentials.

**Manual verification gate (live Google account):** the canonical shared live manual verification gate for **Google Drive** and **iCloud Drive**, including the Library CRUD matrix, two-Mac merge, tombstones, blob verification, pause/resume/Sync now, offline/auth/corrupt/newer-format states, restart persistence, reconnect, and **Cloud Summary**, is in [cloud-sync.md](cloud-sync.md). Because no live Google account credentials are available in the repository/CI, before shipping a live integration perform the Google Drive provider-specific checks below alongside that shared gate, on a Mac with a live Google account using the bundled public Desktop OAuth client:

1. Launch Tranquility normally with no `TRANQUILITY_GOOGLE_OAUTH_*` environment variables set at runtime (for a packaged build, with `TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET` injected at build time; for local dev, configured once in `apps/desktop/.env.local`); confirm Settings → Storage → Sync & Backup shows the inline **Google Drive** option with **Connect Google Drive…** enabled out of the box, and that only the bundled public Desktop OAuth client ID and build-injected non-confidential installed-app client secret are configured, no real client secret exists in source/CI, and no user tokens or per-user secrets are present.
2. Click **Connect Google Drive…**: confirm the system browser opens Google's consent screen with only `drive.appdata`, the loopback redirect succeeds, connecting states clear, and the Sync & Backup card shows **Sync provider: Google Drive** and Synced.
3. Inspect Drive's app data folder (for example in Google Drive API Explorer) and confirm the `Tranquility/devices` and `Tranquility/blobs/{epubs,covers,voices}` layout, no SQLite files, and no unexpected files outside the app data folder.
4. Verify a second Mac signed into the same Google account merges snapshots and downloads EPUB/cover and **Custom Voice** audio blobs; verify pause/resume, **Sync now**, debounced Library updates, and the shared CRUD matrix in [cloud-sync.md](cloud-sync.md).
5. Verify cancel (close/cancel while waiting), deny, timeout by leaving the browser prompt idle, offline mid-sign-in, and token/storage failures all show calm recoverable states and retry cleanly.
6. Verify tokens are stored in `google-drive-tokens.enc` with mode `0600` and `/usr/bin/security`/Keychain-backed safeStorage encryption, no token plaintext appears in `settings.json`, logs, snapshots, backups, or renderer storage, and expired tokens refresh automatically.
7. Verify **Disconnect** revokes the token, removes local credentials, clears provider metadata, keeps local books, and leaves all remote Tranquility files intact; verify signing back in restores sync.
8. Verify restart persistence with a Google Drive connection, failed reconnect preserving the existing connection, cancel during initial sync, switching to a local folder and back, large EPUB resumable upload, and all existing local-folder candidate/picker/connect/pause/sync/disconnect/backup/restore behaviors.
