# Cloud Sync Verification

This is the shared verification guide and **manual verification gate** for **Cloud Sync** on **Google Drive** and **iCloud Drive** (and the shared folder layout used by **Another Folder**). It covers the Library CRUD propagation contract, deterministic merge and tombstone behavior, EPUB and cover blob propagation, and provider-specific connection and failure states. See [Google Drive Cloud Sync (OAuth)](cloud-sync-google-drive.md) for OAuth client configuration, token storage, and Drive API details, and [ADR 0006](adr/0006-icloud-drive-sync-uses-local-folder.md) for why iCloud Drive uses the local iCloud Drive folder.

## Deterministic CI coverage

CI runs deterministic fake OAuth, fake Drive API/in-memory Drive client, and real **another folder**/iCloud-style folder transport tests with no live Google or Apple credentials and no external network access. The deterministic suite proves:

- Every sync-ready Library mutation through `LIBRARY_CALL` (books, collections, book–collection associations, highlights, notes, bookmarks, Highlight palette, pronunciation entries, Narration Settings, and spoken places) triggers the debounced **Cloud Sync** cycle, while reads and local-only Reader formatting do not.
- Create, edit, and delete/restore mutations write the expected **Tranquility** snapshot records (`Tranquility/devices/<deviceId>.json`) and tombstones for both the fake Google Drive client and the folder transport, including the macOS iCloud Drive folder path `~/Library/Mobile Documents/com~apple~CloudDocs`.
- Deletions propagate as tombstones and never remote-delete remote snapshot or blob data; unchanged records merge deterministically. Deterministic provider tests exercise the Highlight-to-Note cascade, book-removal cascade (associations, annotations, Narration Settings, spoken places, and book-scoped pronunciation entries) with undo restoration, and pronunciation phrase-rename tombstones on both Google Drive and iCloud/folder paths.
- EPUB and cover blob propagation covers upload, download, skip/already-exists, pending counts (including failed uploads that remain pending until retried), and SHA-256 verification for both transports.
- Pause/resume, **Sync now**, newer-format refusal, corrupt/partial-failure handling with retry, restart persistence, and disconnect behave consistently without live credentials or network.
- The environment-gated real-provider check (`TRANQUILITY_REAL_PROVIDER_CHECK=1`) described below is manual-only and never required by CI.

## Provider connection checklist

No live Google or Apple credentials are present in the repository, docs, CI, or test fixtures. Perform the live checks on a Mac signed in to the provider.

### Google Drive

1. Before a general-user release, confirm the Google Cloud project's OAuth consent screen is **In production** with **basic/brand verification** completed when required. While the consent screen is in **Testing** publishing status, only allowlisted test users (maximum 100) can sign in and Google expires refresh tokens after 7 days, forcing reconnect; this is suitable for staged manual verification only. See the Google Cloud setup/release notes in [cloud-sync-google-drive.md](cloud-sync-google-drive.md).
2. Launch Tranquility with no `TRANQUILITY_GOOGLE_OAUTH_*` environment variables set at runtime (for a packaged build, with the non-confidential installed-app client secret injected at build time; for local dev, configured once in `apps/desktop/.env.local`). Confirm the bundled public Desktop OAuth client works out of the box and no user tokens or per-user secrets are present in source, docs, logs, settings, snapshots, or backups.
3. Click **Connect Google Drive…** and complete the browser consent screen. Confirm the loopback redirect succeeds, the connecting states clear, and Settings → Storage → Sync & Backup shows **Sync provider: Google Drive** and Synced.
4. Inspect the hidden `appDataFolder` (for example with the Google Drive API Explorer) and confirm the `Tranquility/devices` and `Tranquility/blobs/{epubs,covers}` layout, no SQLite files, and no unexpected files outside the app data folder.
5. Verify cancel (cancel while waiting), deny, timeout by leaving the prompt idle, offline mid-sign-in, and token-storage failures all show calm recoverable states and retry cleanly. Confirm tokens live only in the Keychain/safeStorage-encrypted `google-drive-tokens.enc` file with mode `0600` and never appear in plaintext in `settings.json`, logs, snapshots, backups, or renderer storage; expired tokens refresh automatically.
6. Verify **Disconnect** revokes the token, removes local credentials, clears provider metadata, keeps the local Library, and leaves all remote Tranquility snapshots and blobs intact; reconnect restores sync.
7. Verify restart persistence with a Google Drive connection, failed reconnect preserving the existing connection, cancel during initial sync, switching to a local folder and back, and a large EPUB resumable upload.

### iCloud Drive

1. On macOS, sign in to iCloud and enable iCloud Drive so `~/Library/Mobile Documents/com~apple~CloudDocs` exists. With iCloud Drive turned off, confirm the **iCloud Drive** row is still shown and **Connect** shows calm inline guidance: “iCloud Drive isn’t available on this Mac. Turn on iCloud Drive in System Settings → Apple Account → iCloud, then check again.” No Apple ID, password, Sign in with Apple, or browser login form appears.
2. In that unavailable state, verify **Open iCloud Settings** opens the macOS iCloud settings pane, then turn on iCloud Drive and confirm **Check again** (or returning focus to Settings) automatically proceeds to connect once the folder appears without a double or in-flight connect.
3. Click **Connect iCloud Drive** in Settings → Storage → Sync & Backup. Confirm Tranquility connects to its folder inside `~/Library/Mobile Documents/com~apple~CloudDocs` using the same folder transport as **Another Folder**, shows iCloud Drive as the connected Sync Provider, and creates `Tranquility/devices` and `Tranquility/blobs/{epubs,covers}` inside that folder.
4. Confirm the iCloud Drive option stays recognizable as iCloud Drive after connecting and that switching between iCloud Drive, Google Drive, and Another Folder remains mutually exclusive.
5. Confirm Finder/iCloud shows the same `Tranquility` folder layout with no SQLite files and no credentials or tokens stored in the synced files.

## Library CRUD propagation matrix

For each row, mutate the Library on the connected Mac, allow the 2-second debounce (or wait for the sync cycle), and confirm the remote snapshot `Tranquility/devices/<deviceId>.json` updates for **both** Google Drive and iCloud Drive. Create / edit / delete must all propagate; deletions must appear as tombstones (`deletedAt` set) rather than removing remote files.

| Entity | Create | Edit | Delete / tombstone | Confirm remote update on Google Drive | Confirm remote update on iCloud Drive |
| --- | --- | --- | --- | --- | --- |
| Books | [ ] Import an EPUB (book record + EPUB/cover blobs) | [ ] Edit title/author/category, replace/remove cover, and change reading progress | [ ] Remove a book (tombstone book, associations, annotations, Narration Settings, spoken places, and book-scoped pronunciation entries); [ ] Undo removal restores it | [ ] Remote snapshot has active record / tombstone; changed cover uploads a new blob; no remote deletion | [ ] Same checks in the iCloud Drive `Tranquility` folder |
| Collections | [ ] Create a top-level and child Collection | [ ] Rename, change icon, and move between parents | [ ] Delete a Collection (children promote; associations tombstone) | [ ] Remote snapshot has active/updated record and tombstone | [ ] Remote snapshot has active/updated record and tombstone |
| Book–Collection associations | [ ] Assign one book and assign a batch of books | [ ] Re-assign after unassigning | [ ] Unassign one book and unassign a batch (association tombstones) | [ ] `Tranquility` snapshot `bookCollections` records update/tombstone | [ ] Same checks in the iCloud Drive folder |
| Highlights | [ ] Create a Highlight from the Highlight palette | [ ] Recolor/move the Highlight | [ ] Delete a Highlight (attached Notes tombstone too) | [ ] Remote snapshot active/updated/tombstone records | [ ] Same checks in the iCloud Drive folder |
| Notes | [ ] Add a Note to a Highlight | [ ] Edit the Note body | [ ] Delete the Note | [ ] Remote snapshot active/updated/tombstone records | [ ] Same checks in the iCloud Drive folder |
| Bookmarks | [ ] Create a Bookmark | [ ] Edit the Bookmark label | [ ] Delete the Bookmark | [ ] Remote snapshot active/updated/tombstone records | [ ] Same checks in the iCloud Drive folder |
| Highlight palette | [ ] Create a named color | [ ] Rename/recolor and verify Highlight reassignment on delete | [ ] Delete an unused color; delete an in-use color with reassignment | [ ] Remote snapshot `highlightPalette` updates and tombstones; reassigned Highlights update | [ ] Same checks in the iCloud Drive folder |
| Pronunciation entries | [ ] Create a global and a per-book entry | [ ] Edit phrase/respelling (including rename generating a tombstone) | [ ] Delete an entry | [ ] Remote snapshot active/updated/tombstone records | [ ] Same checks in the iCloud Drive folder |
| Narration Settings | [ ] Set per-book Speech Engine/Voice/speed/expressiveness overrides | [ ] Clear one setting field | [ ] Reset Narration Settings (tombstone) | [ ] Remote snapshot active/updated/tombstone records | [ ] Same checks in the iCloud Drive folder |
| Spoken places | [ ] Save a spoken place | [ ] Save a new location over it | [ ] Clear the spoken place (tombstone) | [ ] Remote snapshot active/updated/tombstone records | [ ] Same checks in the iCloud Drive folder |
| EPUB and cover blobs | [ ] Connect with a real imported book and confirm upload | [ ] Replace a cover and confirm the new blob uploads | [ ] Delete a book and confirm previously uploaded blobs remain in remote storage | [ ] `Tranquility/blobs/epubs/<sha256>.epub` and `covers/<sha256>.<ext>` contain verified bytes; re-sync skips existing blobs | [ ] Same checks under the iCloud Drive `Tranquility/blobs` folder; confirm pending count clears |
| Reader formatting | [ ] Change Reader formatting locally | [ ] Reset formatting | [ ] n/a | [ ] Local-only: no sync cycle and no remote snapshot change | [ ] Local-only: no sync cycle and no remote snapshot change |

## Multi-Mac merge, tombstones, and provider state checklist

- [ ] **Two Macs merge/download:** Connect Mac A and Mac B (same Google Drive account or same iCloud Drive account/folder). Create, edit, and delete records on Mac A; then on Mac B run **Sync now** or wait for focus/debounce and confirm records merge deterministically, new books and their EPUB/cover blobs download into Mac B's Library, and unchanged records are not duplicated or resurrected.
- [ ] **Tombstone propagation:** Delete a book, Collection, Highlight, Note, Bookmark, Highlight palette entry, pronunciation entry, Narration Setting, spoken place, and association on Mac A. Confirm tombstones reach Mac B and remove the active items there, and confirm deleted books' EPUB/cover blobs are never deleted from remote storage.
- [ ] **No remote deletion on delete or disconnect:** Confirm deleting local records never deletes remote `Tranquility/devices` snapshots or `Tranquility/blobs` files. Click **Disconnect** on each provider and confirm local books remain locally, remote snapshots/blobs remain intact, and reconnecting resumes the existing remote data with the same device identity.
- [ ] **Pause / Resume / Sync now:** While connected, click **Pause** and confirm Library edits accumulate locally without a sync cycle or remote update. Click **Resume** and confirm the pending edits sync. While paused or running, confirm **Sync now** is calm/disabled as designed; while running, click **Sync now** and confirm it triggers an immediate cycle without duplicate writes.
- [ ] **Offline / auth / corrupt / newer-format states with retry:** Take the network offline, revoke/expire auth for Google Drive, corrupt a remote snapshot file, and place a higher `formatVersion` remote snapshot in the sync destination. Confirm each surfaces a clear structured error state, newer formats are refused read-only with zero remote writes and no local overwrite, corrupt remote files are isolated without crashing, and **Sync now** / **Retry** recovers cleanly once the condition is fixed (remove corrupt/newer files and restore connectivity/auth).
- [ ] **Restart persistence:** Quit and relaunch Tranquility while connected. Confirm the Sync Provider connection metadata (`syncFolderPath` or `storage.syncProvider`/`googleDriveConnection`), last-synced status, pending state, and device identity persist; a Library edit after restart still debounces and propagates.
- [ ] **Reconnect behavior:** Disconnect and reconnect the same provider; confirm previously synced records and blobs merge/download without duplicate records, and confirm a failed/cancelled reconnect (including token failure on Google Drive) leaves any existing connection intact.
- [ ] **Remote Books:** Repeat with each **Sync Provider** connected in turn: **Google Drive**, **iCloud Drive**, and **Another Folder**. Expand **Remote Books** in Settings and confirm it reflects the active books stored in the cloud by **Cloud Sync** across connected devices as `Title — Author`, filters deleted records/tombstones, supports search and calm loading/empty/error/retry states (including an offline error when the connected root folder is unavailable and a corrupt error with retry when every remote snapshot is unreadable), and stays read-only without creating folders or writing probe files for the connected provider.
- [ ] **iCloud Drive lazy-upload / File Provider placeholder behavior:** On a freshly connected iCloud Drive folder, add a large EPUB and a cover change and confirm upload progresses asynchronously while macOS finishes syncing (Finder/iCloud may show progress or placeholder state). Confirm local reads/writes complete even while upload is pending, hidden temp files and iCloud/File Provider dataless placeholder states do not corrupt scans or produce false remote deletion, pending counts clear after upload/download finishes, and a later **Sync now** or focus cycle retries any item that was still hydrating. Repeat with a second Mac downloading the book to confirm the downloaded blob matches its SHA-256 hash.

## Environment-gated real-provider check

The manual check below is optional and environment-gated; it is skipped by default and never required by CI:

```bash
cd apps/desktop
TRANQUILITY_REAL_PROVIDER_CHECK=1 \
TRANQUILITY_REAL_PROVIDER_FOLDER="$HOME/Library/Mobile Documents/com~apple~CloudDocs" \
ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron ./node_modules/vitest/vitest.mjs run test/cloud-folder-manual.test.ts
```

Set `TRANQUILITY_REAL_PROVIDER_FOLDER` to another folder or a Google Drive mounted folder to validate that path instead. The check only inspects local folder detection and validation; all live CRUD, blob, merge, and failure-state checks remain the human-run checklist above.
