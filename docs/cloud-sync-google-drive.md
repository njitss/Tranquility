# Google Drive Cloud Sync (OAuth)

Tranquility's Storage → Sync & Backup card lists **iCloud Drive**, **Google Drive**, and **Another Folder** options inline. **Connect Google Drive…** signs in through OAuth and syncs only Tranquility's `appDataFolder` without requiring Google Drive for desktop; only one provider or folder can be connected at a time until the user disconnects it. Local-folder sync and the native folder picker (**Choose Another Folder…**) continue to work unchanged.

## OAuth flow

- Authorization Code flow with PKCE (`S256`) in the system browser using a one-shot loopback listener on `http://127.0.0.1:<ephemeral-port>/oauth2callback`.
- Public installed-app / desktop OAuth client. **No client secret is embedded in the app or sent to the token endpoint.**
- Least-privilege scope: `https://www.googleapis.com/auth/drive.appdata`.
- `state` is validated with a constant-time comparison before exchanging the code, and the PKCE `code_verifier` is checked only against the local `code_challenge`.
- Requested parameters include `access_type=offline` and `prompt=consent` so refresh tokens are issued for background sync.
- Connect states are explicit and accessible: **Connecting…**, **Waiting for browser…**, cancelled, denied, timeout, offline, token-storage failure, and generic errors; every non-connected outcome keeps retry available.
- Cancelling the inline Google Drive sign-in while waiting aborts the loopback flow and closes the listener. Browser or network failures leave local library data untouched.
- Access tokens refresh automatically before expiry (with a 60-second skew) and on a forced 401 refresh; refresh failures surface a safe sync error and allow **Sync now** retry.
- **Disconnect** clears local credentials before clearing connection metadata, aborts active sync work first, and revokes the captured token on Google's revoke endpoint best-effort without deleting remote Tranquility data in Google Drive. If local credential deletion fails, tokens are not revoked, the connection stays intact, and the confirmation surfaces a retryable error instead of reporting a false disconnect. Switching from Google Drive to a local folder also best-effort revokes and clears the old Google credentials; orphaned token files are cleaned up on the next launch.
- Reconnecting an already-connected Google Drive captures the latest encrypted token file atomically immediately before overwriting it; a cancelled or failed reconnect restores those latest (including rotated) tokens before revoking only the replacement token, so the existing connection stays usable.

## OAuth client configuration and Google Cloud setup

Tranquility bundles an app-owned public Google Desktop app OAuth client ID as its default configuration:

`267786132556-r3s7b8ap0vcd0hcemd2vdfg2mvs8ivom.apps.googleusercontent.com`

**Connect Google Drive…** therefore works out of the box with no environment variable or Google Cloud setup required. This is a public installed-app client ID, not a secret. **No client secret is embedded in source or build config, stored, or sent** to the token endpoint; the desktop client flow is public-client Authorization Code + PKCE, so only this public client ID, endpoints, and scope belong in the app.

The client is configured at the `GoogleDriveOAuthClient` construction seam (injected in tests) and resolved from the process environment in the Electron main process. The existing environment variables remain optional development/test overrides; normal dev and packaged launches require none:

| Variable | Required | Purpose |
| --- | --- | --- |
| `TRANQUILITY_GOOGLE_OAUTH_CLIENT_ID` | No | Optional public desktop-app OAuth client ID override for development/tests. A non-empty value overrides the bundled public client ID. |
| `TRANQUILITY_GOOGLE_OAUTH_AUTH_URI` | No | Authorization endpoint override for development/tests. |
| `TRANQUILITY_GOOGLE_OAUTH_TOKEN_URI` | No | Token endpoint override for development/tests. |
| `TRANQUILITY_GOOGLE_OAUTH_REVOKE_URI` | No | Revoke endpoint override for development/tests. |
| `TRANQUILITY_GOOGLE_OAUTH_SCOPE` | No | Scope override; production must use `https://www.googleapis.com/auth/drive.appdata`. |

The bundled client is registered in the **Tranquility** Google Cloud project as a Desktop app OAuth client. Google Cloud Console setup/rotation reference:

1. Create or select a Google Cloud project and enable the **Google Drive API**.
2. Configure the OAuth consent screen (External with test users for staged verification, or Internal for a Workspace-only app). Add `https://www.googleapis.com/auth/drive.appdata`.
3. Create an OAuth client ID with application type **Desktop app** (installed application). Do not use a Web application client and do not embed or commit a client secret; the desktop client flow here is public-client Authorization Code + PKCE without a secret.
4. Desktop app clients authorize loopback redirects on `http://127.0.0.1` with an ephemeral port; no fixed redirect port is registered because the listener binds port `0`. If an organization policy requires explicit redirect registration, register the loopback IP redirect form required by that policy rather than switching to a confidential/web client with an embedded secret.
5. To rotate or replace the app-owned client, update the bundled public client ID in source, or supply `TRANQUILITY_GOOGLE_OAUTH_CLIENT_ID` as an optional override for a development/test launch. Normal dev and packaged launches do not require any `TRANQUILITY_GOOGLE_OAUTH_*` environment variable. The bundled client ID is public; no client secret, refresh token, or other credential belongs in the repository, tests, docs, logs, build config, or CI.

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
      <deviceId>.json          # per-device Sync snapshot (format v1-v4, current v4)
    blobs/
      epubs/
        <sha256>.epub          # immutable content-addressed EPUB blob
      covers/
        <sha256>.<ext>         # immutable content-addressed cover blob (jpg, png, webp, gif, svg, avif)
```

SQLite databases are never placed in Google Drive. The local `library.db` stays in Tranquility's `userData` directory per ADR 0002; Drive only receives snapshots and immutable blobs. Existing remote snapshots are merged deterministically and a newer snapshot `formatVersion` is refused read-only until Tranquility is updated.

## Google Drive API constraints and implementation notes

- **Folder IDs / listing:** each sync pass validates and resolves `Tranquility`, `devices`, `blobs`, `epubs`, and `covers` read-only by listing non-trashed folders with `spaces=appDataFolder`, a parent query, and `mimeType = application/vnd.google-apps.folder`; missing folders are created lazily only before the first write so a newer-format refusal never mutates Drive. `files.list` uses `pageSize=1000`, `nextPageToken` pagination, and bounded page count.
- **Trashed/excluded files:** queries include `trashed = false`; trashed items are ignored. Unknown filenames and folders masquerading as snapshot/blob files are ignored in scans instead of treated as corrupt.
- **Duplicate names:** Google Drive permits duplicate file names. Scans deterministically choose the lexicographically lowest file id for a duplicate snapshot/blob name and ignore extras; writes update the canonical existing file id and never delete duplicates or other remote data.
- **Immutable blobs:** blobs are content-addressed by SHA-256 filename. Existing remote blobs are skipped (`already-exists`); uploaded and downloaded bytes are verified against the expected SHA-256. Per-item blob faults stay pending and retry later.
- **Uploads:** multipart uploads are used for small files; larger files (over 5 MB, including large EPUBs) use Drive resumable upload sessions (`uploadType=resumable` with `X-Upload-Content-Type`/`X-Upload-Content-Length`), then upload in 256 KiB-aligned `Content-Range` chunks with per-chunk timeout/progress handling. Resumable uploads honor server-confirmed `Range` progress so partial acceptance resumes from the confirmed byte without skipping data, stall safely when progress is unconfirmed, and query final status with `Content-Range: bytes */<total>` when all bytes are confirmed. Session locations must be HTTPS (or loopback HTTP in development) on the configured upload origin before the bearer token is attached.
- **Rate limits / retries:** 429, 5xx, and Drive 403 rate-limit reasons such as `rateLimitExceeded`/`userRateLimitExceeded`/`rate_limit_exceeded`/`dailyLimitExceeded` retry with bounded attempts and exponential backoff, honoring `Retry-After` up to a 60-second cap; other 403 responses remain permission errors. Request timeouts act as an inactivity bound reset as response body chunks arrive, so slow-but-progressing large downloads complete, while stalled body reads and retry backoff waits remain abortable and map to structured unavailable/timeout sync errors; a 401 forces one token refresh retry before failing as an auth/permission error.
- **No Change tokens / push notifications (current):** Tranquility does not rely on Drive Changes API tokens or push webhooks; each sync pass lists the small `appDataFolder` layout and reads snapshots/blobs. This avoids stale change-token state across reinstalls and keeps deterministic merge semantics. Focus/debounce/manual triggers reuse the existing SyncEngine lifecycle.
- **No SQLite / no remote deletes:** the adapter has no delete API; probe files are not written to Drive. Tranquility never deletes remote Tranquility data on disconnect or failed connect.

## Deterministic tests and manual verification gate

CI runs deterministic fake OAuth loopback, fake token fetch, fake Drive API/fetch, in-memory fake Drive client, and real transport/SyncEngine integration tests with no live Google credentials or external network access. The loopback listener is exercised over local `127.0.0.1` only. Coverage includes PKCE/state validation (including denied/error callbacks), deny/cancel/timeout/offline/browser/token-storage failures, cancel during post-authorization connect sync, refresh/rotation/revoke and refresh-clear races, failed-reconnect token restoration, token encryption and plaintext refusal, Drive listing/upload/update/download/resumable/retry/403 rate-limit/upload-session-origin/error mapping, response-body timeout/abort and retry-backoff abort, snapshot/blob merge and propagation, pending counts, read-only newer-format refusal with zero remote writes, pause/sync-now, restart persistence, disconnect without remote deletion, UI states/search/accessibility/disconnect errors, and preload/IPC wiring.

**Remaining manual verification gate (live Google account):** because no live Google account credentials are available in the repository/CI, before shipping a live integration perform these checks on a Mac with a live Google account using the bundled public Desktop OAuth client:

1. Launch Tranquility normally with no `TRANQUILITY_GOOGLE_OAUTH_*` environment variables set; confirm Settings → Storage → Sync & Backup shows the inline **Google Drive** option with **Connect Google Drive…** enabled out of the box, and that only the bundled public Desktop OAuth client ID is present and no client secret appears in source or the packaged app.
2. Click **Connect Google Drive…**: confirm the system browser opens Google's consent screen with only `drive.appdata`, the loopback redirect succeeds, connecting states clear, and the Sync & Backup card shows **Sync provider: Google Drive** and Synced.
3. Inspect Drive's app data folder (for example in Google Drive API Explorer) and confirm the `Tranquility/devices` and `Tranquility/blobs/{epubs,covers}` layout, no SQLite files, and no unexpected files outside the app data folder.
4. Verify a second Mac signed into the same Google account merges snapshots and downloads EPUB/cover blobs; verify pause/resume, **Sync now**, and debounced Library updates.
5. Verify cancel (close/cancel while waiting), deny, timeout by leaving the browser prompt idle, offline mid-sign-in, and token/storage failures all show calm recoverable states and retry cleanly.
6. Verify tokens are stored in `google-drive-tokens.enc` with mode `0600` and `/usr/bin/security`/Keychain-backed safeStorage encryption, no token plaintext appears in `settings.json`, logs, snapshots, backups, or renderer storage, and expired tokens refresh automatically.
7. Verify **Disconnect** revokes the token, removes local credentials, clears provider metadata, keeps local books, and leaves all remote Tranquility files intact; verify signing back in restores sync.
8. Verify restart persistence with a Google Drive connection, failed reconnect preserving the existing connection, cancel during initial sync, switching to a local folder and back, large EPUB resumable upload, and all existing local-folder candidate/picker/connect/pause/sync/disconnect/backup/restore behaviors.
