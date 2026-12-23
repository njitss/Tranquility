# Tranquility

Cross-platform desktop voice and speech assistant built with a decoupled Electron + TypeScript desktop shell, a local Python FastAPI inference worker, a built-in loopback Streamable HTTP MCP server, and a stdio MCP bridge.

## Workspace Layout

- `apps/desktop`: Electron main process (hexagonal core, OS adapter interfaces, `SettingsStore`, `WorkerManager`, built-in MCP server, tray & floating overlay controllers), preload `contextBridge`, and Vite + React UI (`@tranquility/desktop`).
- `packages/shared`: Zod contracts for settings, provider descriptors, worker HTTP/WebSocket APIs, IPC channels, and shared JSON fixtures (`@tranquility/shared`).
- `packages/mcp-bridge`: Thin stdio MCP server and shared MCP tool definitions (`speak`, `speak_streaming`, `control`, `list_voices`) backed by the local worker HTTP/WebSocket API (`@tranquility/mcp-bridge`).
- `services/inference`: Python 3.12 FastAPI + Uvicorn inference worker (`tranquility-inference`) with `ProviderRegistry`, `ModelLifecycleManager`, `StreamingPlaybackQueue`, abstract `STTProvider` / `TTSProvider`, and deterministic mock providers.

## Prerequisites

- Node.js `>= 22`
- `pnpm >= 10`
- Python `>= 3.11` (workspace pinned to `3.12`)
- `uv`
- Xcode Command Line Tools (`swiftc`) on macOS for the native macOS helper

## Setup

```bash
pnpm install
uv sync --directory services/inference --extra mlx
```

`pnpm install` also runs `lefthook install` through the root `prepare` script, so the staged-file pre-commit hook (Biome/Ruff fixes plus Oxlint and relevant guardrails) is configured automatically in fresh clones and worktrees. See [docs/agents/pipeline.md](docs/agents/pipeline.md) for hook behavior, CI checks, branch protection, security settings, dependency automation, and release prerequisites.

## Development & Mock Mode

Start the desktop app and local Python worker together in deterministic mock mode (`TRANQUILITY_MOCK_MODE=1`, requiring zero model weights or OS accessibility permissions):

```bash
pnpm dev
```

On macOS, `pnpm dev` builds the native helper before launching Electron when `native/macos/build/tranquility-macos-helper` is missing or older than the Swift helper sources, so stale development binaries cannot make Settings report Dictation or Read-Aloud as unavailable. You can still rebuild it explicitly with `pnpm --filter @tranquility/desktop build:macos-helper`.

To attach the desktop shell to an already running inference worker:

```bash
TRANQUILITY_WORKER_URL=http://127.0.0.1:8765 \
TRANQUILITY_WORKER_TOKEN=your-dev-token \
pnpm dev
```

The tray menu includes **Reload Tranquility** directly above **Quit Tranquility**. In packaged builds it runs the full quit cleanup and then relaunches the app. In development, `pnpm dev` (and the desktop `dev` script) runs `electron-vite dev` under `apps/desktop/scripts/dev-supervisor.mjs`: Reload Tranquility exits Electron with the dedicated dev-restart code after cleanup and the supervisor restarts `electron-vite dev`, including its renderer dev server, so you never need to restart the terminal or fight a stuck dev server port. The supervisor forwards `SIGINT`/`SIGTERM`/`SIGHUP` to the dev process group and waits for the whole group to exit (escalating to `SIGKILL`), and the Electron main process routes those signals through the same clean quit path, so closing the terminal leaves no Electron, dev server, helper, or Python worker behind. Run `electron-vite dev` directly only if you do not need in-app reload.

Quitting or reloading cleanly disposes active Read-Aloud and Dictation sessions, unloads STT/TTS models, stops the built-in MCP server, cancels sync and Google Drive work, terminates worker threads and macOS helper processes, and stops the local Python inference worker (unloading its models and killing its process group, with bounded SIGTERM-to-SIGKILL escalation) before exit or relaunch.

## Real-Inference Smoke Validation

Pull-request E2E stays in deterministic mock mode. A separate non-blocking nightly/manual workflow, `.github/workflows/real-inference-smoke.yml`, starts the inference worker with `mock_mode=false`, loads a real installed local speech engine, streams synthesis over `/v1/tts/stream`, and validates the f32le audio event shape. It uploads `worker.log` and `result.json` as workflow artifacts on success or failure and exits nonzero with a worker-log tail on failure. Trigger it manually with `gh workflow run real-inference-smoke.yml` (or let the nightly schedule run it); it is never required for pull-request CI.

Local setup and command on macOS:

```bash
uv sync --directory services/inference
mkdir -p services/inference/bin
swiftc -O services/inference/native/tranquility-avspeech.swift \
  -o services/inference/bin/tranquility-avspeech
uv run --no-sync --directory services/inference python scripts/real_inference_smoke.py \
  --artifact-dir "$PWD/artifacts/real-inference-smoke" \
  --tts-provider apple-tts
```

The default `--tts-provider auto` prefers an installed compatible Apple System Voices model on macOS; the workflow explicitly selects `apple-tts`. Apple TTS requires macOS with `swiftc` and the compiled helper at `services/inference/bin/tranquility-avspeech` (the packaged app bundles the same binary; set `TRANQUILITY_AVSPEECH_BIN` to override the path). It needs no model weights or network download. Other real providers such as Kokoro require their dependencies (for example `uv sync --directory services/inference --extra mlx`) and model weights already cached locally before passing `--tts-provider <id>`; download them through the app's model download flow or place the Hugging Face snapshot in `TRANQUILITY_MODELS_DIR` (the desktop app defaults it to `<userData>/models/hf-cache`; the standalone script uses `TRANQUILITY_MODELS_DIR`, `HF_HUB_CACHE`, `HF_HOME`, or `~/.cache/huggingface/hub`). The smoke refuses non-installed models instead of triggering a surprise download. If dependency installation or helper compilation fails before the script runs, the failed step's Actions logs are the actionable artifact and the uploaded artifact directory may be empty. Transcription is validated against a real installed non-mock STT provider when one is registered; currently only the mock STT provider exists, so the smoke records transcription as explicitly skipped in `result.json` while still exercising real local speech synthesis.

## Library EPUB Import

Library EPUB import supports both regular `.epub` zip archives and unpacked/exploded EPUB package directories, including Apple Books iCloud Documents `.epub` directories containing `mimetype`, `META-INF/container.xml`, and package content files; on macOS the native Import picker also allows selecting these directories directly. Unpacked directories are validated with the same EPUB parser rules as zip archives, safely traversed from regular files only (symlinks are skipped), and packaged into a deterministic, standards-valid `.epub` zip with `mimetype` first and uncompressed. The resulting archive is stored through the existing content-addressed `BookBlobStore`, so Reading Room rendering, cover extraction, duplicate detection, and sync continue to work unchanged; re-importing the same directory deduplicates by SHA-256. Invalid packages or directories missing `META-INF/container.xml` report a calm per-file error while the rest of a batch continues importing.

## macOS Distribution Packaging (Bundled Inference Runtime)

Build distributable ad-hoc signed macOS Apple Silicon `.app`, DMG, and ZIP artifacts on a macOS arm64 host with Xcode Command Line Tools (`swiftc`), `uv`, Node, and pnpm installed. From a fresh clone, build the workspace packages before packaging the desktop app:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @tranquility/desktop dist:mac
```

`pnpm build` populates the workspace `dist/` exports consumed by the desktop build. `dist:mac` runs `electron-vite build` and `electron-builder --mac --arm64`. The `beforePack` hook (`apps/desktop/scripts/before-pack.cjs`) compiles the Swift macOS helper and runs `apps/desktop/scripts/bundle-inference-runtime.cjs`, which stages a relocatable inference runtime at `apps/desktop/build/inference/` containing:

- a uv-managed standalone CPython (`python/`), validated with `/usr/bin/lipo -archs` to be `arm64`;
- lock-reproducible dependencies from `services/inference/uv.lock` (exported with `uv export --locked --extra mlx --no-dev --no-emit-project` and installed with `--no-deps --require-hashes`) plus the local `tranquility-inference` package in `site-packages/`;
- the compiled Apple System Voices helper at `bin/tranquility-avspeech` (from `services/inference/native/tranquility-avspeech.swift`);
- `runtime.json` launch metadata.

The `mlx` extra includes the embedded `espeakng_loader` library/data used for Kokoro phonemization, so installed apps need neither `uv`, a system Python, nor a separately installed `espeak-ng` binary. Electron-builder ships the staged directory via `mac.extraResources` at `Tranquility.app/Contents/Resources/inference`. `beforePack` fails macOS packaging if the bundler cannot produce a runtime; unsupported macOS targets (non-arm64) are rejected and clear any stale `build/inference` output. Non-macOS targets skip helper compilation and bundling entirely, and their packaging configs do not include `build/inference`.

Packaged macOS builds resolve `Contents/Resources/inference` and launch `python/bin/python3` with an isolated environment (`PYTHONPATH=site-packages`, `PYTHONNOUSERSITE=1`, `PYTHONDONTWRITEBYTECODE=1`, and no inherited `PYTHONHOME`) so Python never writes bytecode into the signed bundle. Development mode continues to use `services/inference` with its `.venv` or `uv` fallback, and `TRANQUILITY_INFERENCE_DIR` / `TRANQUILITY_PYTHON_BIN` still override both modes independently.

### Ad-hoc signing and verification

`apps/desktop/electron-builder.yml` configures ad-hoc signing with `identity: "-"`, `hardenedRuntime: false`, and `notarize: false`. No Apple signing credentials or secrets are required or used. Electron-builder 26 signs through `@electron/osx-sign`, whose recursive `walkAsync` traversal discovers and signs Mach-O binaries under `Contents` (including the bundled Python executable, `libpython`, and the `.so`/`.dylib` libraries in `site-packages`) with an ad-hoc signature. `mac.binaries` additionally lists the top-level executables explicitly: `Contents/Resources/native/macos/tranquility-macos-helper`, `Contents/Resources/inference/python/bin/python3`, and `Contents/Resources/inference/bin/tranquility-avspeech`.

The packaged Info.plist preserves `LSUIElement` and `NSMicrophoneUsageDescription` and adds `NSSpeechRecognitionUsageDescription` with the exact copy `Tranquility uses speech recognition to transcribe your dictation on this Mac.`. `mac.entitlements` points at `resources/entitlements.mac.plist` for the app and `mac.entitlementsInherit` points at `resources/entitlements.mac.inherit.plist` for nested binaries and the native helper; both include `com.apple.security.device.audio-input` plus the Electron-required `com.apple.security.cs.allow-jit`, `com.apple.security.cs.allow-unsigned-executable-memory`, and `com.apple.security.cs.disable-library-validation` entitlements.

Expected `dist:mac` outputs on an arm64 macOS host are `dist/mac-arm64/Tranquility.app`, `dist/Tranquility-<version>-arm64.dmg`, and `dist/Tranquility-<version>-arm64-mac.zip` under `apps/desktop/`. Blockmaps may also be produced but are not published.

After packaging, verify the ad-hoc signed bundle, architecture, and containers from `apps/desktop`:

```bash
APP=dist/mac-arm64/Tranquility.app

# App signature and nested ad-hoc signatures (expect Signature=adhoc and TeamIdentifier=not set)
codesign --verify --deep --strict --verbose=2 "$APP"
for binary in \
  "$APP/Contents/MacOS/Tranquility" \
  "$APP/Contents/Resources/native/macos/tranquility-macos-helper" \
  "$APP/Contents/Resources/inference/bin/tranquility-avspeech" \
  "$APP/Contents/Resources/inference/python/bin/python3"; do
  codesign -dv --verbose=4 "$binary"
done

# Info.plist dictation usage strings and audio-input entitlements
plutil -p "$APP/Contents/Info.plist" | grep -E 'LSUIElement|NSMicrophoneUsageDescription|NSSpeechRecognitionUsageDescription'
codesign -d --entitlements :- "$APP" 2>/dev/null | plutil -p -
codesign -d --entitlements :- "$APP/Contents/Resources/native/macos/tranquility-macos-helper" 2>/dev/null | plutil -p -
lipo -archs "$APP/Contents/MacOS/Tranquility"
lipo -archs "$APP/Contents/Resources/native/macos/tranquility-macos-helper"
lipo -archs "$APP/Contents/Resources/inference/bin/tranquility-avspeech"
lipo -archs "$APP/Contents/Resources/inference/python/bin/python3"
"$APP/Contents/Resources/inference/bin/tranquility-avspeech" voices

# Container integrity
hdiutil verify dist/Tranquility-*-arm64.dmg
unzip -tq dist/Tranquility-*-arm64-mac.zip
```

`spctl --assess` rejection and `xcrun stapler validate` failure are expected for ad-hoc builds and are not verification gates.

### Installing ad-hoc builds and Gatekeeper

Tranquility requires an Apple Silicon Mac (arm64). GitHub Releases publishes the DMG and ZIP artifacts with a fixed installation section; the same manual steps apply to any ad-hoc build:

1. Download the `Tranquility-<version>-arm64.dmg` asset and open it.
2. Drag **Tranquility** into **Applications**, then eject the disk image.
3. Open **Tranquility** from **Applications**.

Prefer the DMG. If you use the ZIP, unzip it, move **Tranquility.app** into **Applications**, and follow the same Gatekeeper steps. Both formats preserve quarantine when downloaded through a browser.

These builds are **ad-hoc signed** and not notarized by Apple, so macOS Gatekeeper blocks first launch. Open **System Settings → Privacy & Security**, scroll to Security, click **Open Anyway** next to Tranquility, confirm **Open**, then enter your login password. On macOS Sequoia and later, Control-click → Open no longer works.

If macOS reports the app as damaged or **Open Anyway** is not shown, first verify you downloaded the official artifact. For a trusted copy only, remove the quarantine flag and open the app again:

```bash
xattr -dr com.apple.quarantine /Applications/Tranquility.app
```

Do not disable Gatekeeper globally. Because this build is ad-hoc signed, macOS may treat later builds as a different app for Keychain and permission (TCC) prompts, and automatic in-app updates are not supported—download future releases from GitHub Releases.

## Cutting a release

Releases are published by the tag-only `.github/workflows/release.yml` workflow (`guard → verify → build → publish`). Phase 0 release cutting is manual: no release helper script, no workflow-driven tag creation or version bump, and no automated tag ruleset provisioning.

The `apps/desktop/package.json` version is the canonical app version and must match the `vX.Y.Z` tag. The workflow rejects tags that are not stable `vX.Y.Z`, that point to a commit not contained in `origin/main`, or that disagree with the desktop package version.

Before a general-user release, confirm the Google OAuth consent screen is published to **In production** with **basic/brand verification** completed when required. **Testing** publishing status only allows allowlisted test users (maximum 100) and expires refresh tokens after 7 days, so use it only for staged manual verification. See [docs/cloud-sync-google-drive.md](docs/cloud-sync-google-drive.md) and the shared live manual verification gate for Google Drive and iCloud Drive in [docs/cloud-sync.md](docs/cloud-sync.md); never add or commit OAuth secrets as part of publishing.

1. Confirm the version bump is merged to `main`.
2. From an up-to-date `main`, create an annotated tag and push only the tag:

   ```bash
   git tag -a vX.Y.Z -m "Tranquility vX.Y.Z"
   git push origin vX.Y.Z
   ```

3. Never tag from `ready-for-release` or an unmerged commit. Watch the Actions run for the pushed tag and verify the release.

### Optional release prelude

Release notes are composed as an optional prelude, followed by the fixed Installation section, followed by GitHub generated notes. To include a handwritten prelude, create `docs/releases/vX.Y.Z.md` (the filename includes the leading `v`, matching the tag) as UTF-8 Markdown committed at the tagged commit. No heading or format is required; trailing whitespace is trimmed, and the prelude is skipped if absent. The repository's `docs/releases/v0.1.0.md` is a short first-release prelude that exercises this path.

### Workflow token caveat

The workflow publishes with the built-in `GITHUB_TOKEN` and least-privilege permissions; no Apple credentials or secrets are used. The release build/package steps require the `TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET` GitHub Actions repository secret (non-confidential installed-app Google OAuth client config injected at build time and never committed) and fail clearly before packaging when it is empty. `GITHUB_TOKEN` workflow-file permission caveat: if `main` changes workflow files during a release run, creating or editing the release may fail with 404/403. Retry once workflow files match the tag, or use a future GitHub App/PAT with workflow permission (without adding a `workflows` permission key).

### Release body size limit

GitHub enforces a 125,000-character release-body limit. The workflow composes notes with a single `gh release create --verify-tag --generate-notes --notes-file` call; a two-call `generate-notes` flow is a future fallback only if release notes ever grow near that limit.

The distribution decision is recorded in [ADR 0005](docs/adr/0005-notify-only-public-releases-ad-hoc-macos-builds.md): notify-only public GitHub Releases with ad-hoc macOS builds.

## First `v0.1.0` release smoke checklist

After the release infrastructure is merged to `main`, cut the first `v0.1.0` release with the manual Cutting a release flow and verify the published release by hand. This first-release smoke checklist is recorded manually; Phase 0 adds no automatic post-publish job and no checksum asset.

Optionally include the short tag-named prelude at `docs/releases/v0.1.0.md`; the repository includes it to exercise the prelude path.

- Push the annotated `v0.1.0` tag from up-to-date `main` and record the Actions run URL (`https://github.com/njitss/Tranquility/actions/runs/<run-id>`).
- Record the release page URL (`https://github.com/njitss/Tranquility/releases/tag/v0.1.0`), title `Tranquility v0.1.0`, non-draft/non-prerelease status, and note order (optional prelude, fixed Installation section, generated notes).
- Record the asset filenames and sizes: exactly `Tranquility-0.1.0-arm64.dmg` and `Tranquility-0.1.0-arm64-mac.zip` (no blockmaps and no checksum asset).
- On a local arm64 macOS host, download the assets with `gh release download`, optionally record `sha256` digests, and verify them:

  ```bash
  gh release download v0.1.0 --repo njitss/Tranquility --pattern 'Tranquility-0.1.0-arm64*' --dir tranquility-v0.1.0
  shasum -a 256 tranquility-v0.1.0/Tranquility-0.1.0-arm64.dmg tranquility-v0.1.0/Tranquility-0.1.0-arm64-mac.zip
  hdiutil verify tranquility-v0.1.0/Tranquility-0.1.0-arm64.dmg
  unzip -tq tranquility-v0.1.0/Tranquility-0.1.0-arm64-mac.zip
  unzip -q tranquility-v0.1.0/Tranquility-0.1.0-arm64-mac.zip -d tranquility-v0.1.0/unzipped
  codesign --verify --deep --strict --verbose=2 tranquility-v0.1.0/unzipped/Tranquility.app
  ```

- On a fresh arm64 Mac, download the release asset through a browser so it keeps quarantine, install it from the DMG (or ZIP) into Applications, and launch it. Record the exact Gatekeeper alert text, then confirm System Settings → Privacy & Security → Open Anyway, confirm Open, enter the login password, and confirm Tranquility launches.

No automatic post-publish job and no checksum asset are added in Phase 0; record the Actions run URL, release page URL, asset filenames/sizes (optional `sha256`), and the local verification results in the release task.

## macOS Read-Aloud Shortcut (Option+Fn / Option+S)

Selected-text Read-Aloud on macOS uses a directly spawned Swift helper (`apps/desktop/native/macos/tranquility-macos-helper.swift`) for the primary `Option+Fn` shortcut and keeps `Option+S` (`Alt+S`) registered through Electron `globalShortcut` as the fallback. The helper is compiled with `pnpm --filter @tranquility/desktop build:macos-helper`; see `apps/desktop/native/macos/README.md` for helper modes and manual verification.

Settings → General → **Read-Aloud Shortcut** shows the active shortcut, silent permission status, and explicit onboarding actions. Silent permission checks run at startup and when the Settings window regains focus; native prompts and System Settings deep links are only invoked when you click a permission button.

1. Grant Tranquility **Accessibility** in System Settings → Privacy & Security. Selection capture requires Accessibility, and macOS also exposes the PostEvent privilege used by the pasteboard copy fallback under Accessibility. Option+S capture still requires Accessibility even without Input Monitoring.
2. For `Option+Fn`, also grant **Input Monitoring** so the listen-only helper event tap can detect the chord.
3. Set System Settings → Keyboard → Press 🌐/fn key to → Do Nothing.
4. Restart Tranquility after changing permissions so the helper inherits the updated grants.

If Input Monitoring is not granted, Globe/Fn is remapped under Keyboard Shortcuts → Modifier Keys, the keyboard does not emit Fn, or the helper cannot start, Tranquility keeps working with the Option+S fallback and shows: “Option+Fn is unavailable. Using Option+S. Allow Input Monitoring and set Press 🌐/fn key to Do Nothing to use Option+Fn.”

Packaged builds compile and ad-hoc sign the nested helper as part of electron-builder's app signing pass; spawn it directly as a child process (never via `open`, `NSWorkspace`, or a launch agent) so macOS attributes TCC grants to Tranquility's responsible process. In `electron-vite dev`, grant permissions to the launcher/terminal or unsigned Electron binary rather than a packaged app identity.

On macOS, **Read-Aloud** also advertises native Now Playing metadata through the same helper's `now-playing` mode (`MPNowPlayingInfoCenter`/`MPRemoteCommandCenter`), keeping metadata current across sentence changes, book/owner changes, and pause/resume (including the active owner/book identifier in native Now Playing metadata and clearing it on idle or owner removal). Keyboard media keys, AirPods/headphone inline buttons, and Control Center play/pause toggle **Read-Aloud** through owner-aware controls while playing or paused, keeping paused ownership so the next press resumes; next/previous track skip to the next/previous sentence, and stop stops **Read-Aloud** while respecting active owner book/expected-session semantics. Completed, stopped, cancelled, idle, or torn-down playback immediately clears Now Playing so no stale metadata remains and media controls hand back to the previously active app (for example Spotify); Tranquility never pauses, resumes, ducks, or interrupts other apps' audio, which keeps playing concurrently. The renderer `navigator.mediaSession` wiring remains as a fallback whenever the native bridge is absent or unavailable (including mock/headless runs or a helper that never becomes ready), and is dynamically disabled as soon as the native bridge reports readiness so one hardware event cannot double-dispatch. Physical hardware verification guidance for media keys, AirPods/headphone inline controls, Control Center, next/previous/stop, metadata transitions, paused resume, hand-back with Spotify, and concurrent-audio checks is in `apps/desktop/native/macos/README.md`.

## macOS Dictation Permissions

On-device Dictation checks permissions silently at startup, when a window regains focus, and on explicit refresh; it never prompts just by opening Tranquility or starting Dictation. Microphone status/requests use Electron media access (`systemPreferences`), while Speech Recognition status/requests use the macOS helper’s silent `dictation-check` and explicit `dictation-request-speech` modes. Microphone access is required for recording; Speech Recognition authorization is required for the on-device `SFSpeechRecognizer` fallback and is shown in state on all macOS versions.

Explicit permission actions open the macOS privacy deep links for Microphone (`Privacy_Microphone`) or Speech Recognition (`Privacy_SpeechRecognition`) when access is denied. If a deep link fails to open or does not land on the right pane, open **System Settings → Privacy & Security → Microphone** or **Speech Recognition** manually and enable Tranquility, then restart Tranquility after changing permissions. Deep-link failures are swallowed so the explicit permission action still reports its status and manual guidance stays available.

## macOS On-Device Dictation Helper

Native Dictation extends the same single Swift helper binary (`apps/desktop/native/macos/tranquility-macos-helper.swift`) with `dictation-check`, `dictation`, `dictation-request-speech`, and `inject` modes, and the native macOS Now Playing bridge extends it with `now-playing` mode using `MPNowPlayingInfoCenter`/`MPRemoteCommandCenter`. It is compiled with `pnpm --filter @tranquility/desktop build:macos-helper` for an explicit arm64 macOS 11 deployment target linking `Speech`, `AVFAudio`, `AVFoundation`, and `MediaPlayer`; the macOS 26+ `SpeechAnalyzer`/`SpeechTranscriber` path lives in an embedded module loaded only on macOS 26+ so the main helper keeps `minos 11.0` without Swift concurrency linkage. Older supported macOS uses `SFSpeechRecognizer` only after verifying locale match, availability, and `supportsOnDeviceRecognition` with `requiresOnDeviceRecognition` enforced; no path falls back to Apple server recognition.

No Developer ID or Apple credentials are required to compile, ad-hoc sign, or verify the dictation helper locally; packaging keeps the #176 ad-hoc configuration (`identity: "-"`, `hardenedRuntime: false`, `notarize: false`). The helper stays in the existing `beforePack`/`mac.extraResources`/`mac.binaries` single-binary pipeline with no separate helper bundle ID or daemon. CI runs the `build:macos-helper` compile smoke on `macos-15-intel` with no TCC prompts, signing secrets, network, or real speech; it verifies Swift compilation, framework linkage, arm64 architecture, and `minos 11.0`.

The main-process Dictation status/permission runtime performs silent startup/focus permission checks and exposes explicit Microphone and Speech Recognition permission actions without prompting automatically (see macOS Dictation Permissions above). Settings → General → System Permissions provides those permission actions. In v0.1, Settings → Dictation is gated to a non-actionable **Coming soon** card, and the `Alt+Space` Dictation hotkey and **Download Language** IPC action stay disabled; the underlying Hold/Toggle activation, on-device language readiness, and explicit **Download Language** action for missing macOS 26+ assets remain implemented behind the gate (no automatic downloads). The packaged Info.plist carries both usage descriptions and the audio-input entitlement is wired to the app and helper. Physical-macOS-only manual verification for Info.plist/`codesign`/`plutil` checks, dev-vs-packaged TCC attribution and re-prompt behavior, macOS 26+ vs older fallback paths, permission prompts/deep links, Hold/Toggle key-up, Cmd+V into normal and secure fields, clipboard snapshot/restore races, helper crash/timeout recovery, asset download, and the open release-blocking oldest-supported macOS verification gate is documented in `apps/desktop/native/macos/README.md`.

## Google Drive Cloud Sync (OAuth)

Settings → Storage → Sync & Backup lists **iCloud Drive**, **Google Drive**, and **Another Folder** options inline; **Connect Google Drive…** signs in through a native OAuth Authorization Code + PKCE flow in the system browser with a `127.0.0.1` loopback redirect. The flow uses the least-privilege `https://www.googleapis.com/auth/drive.appdata` scope and a bundled Desktop/installed-app OAuth client (public client ID in source plus a non-confidential installed-app client secret injected at build time, which Google requires during token exchange and refresh even with PKCE). Per-user access/refresh tokens remain secret and are encrypted locally via Electron `safeStorage`/macOS Keychain in a `0600` owner-only file; only connection metadata is stored in `settings.json`, never tokens. Sync uses the hidden `appDataFolder` layout `Tranquility/devices/<deviceId>.json` plus content-addressed `Tranquility/blobs/{epubs,covers,voices}` files—never SQLite—and reuses the existing snapshot merge, pending, pause/resume, Sync now, newer-format refusal, disconnect (best-effort revoke without deleting remote data), and backup/restore behavior. Custom Voices sync automatically as snapshot records with provenance and content-addressed reference audio blobs, with missing audio tracked through the same pending/retry path; deleting a Custom Voice writes a sync tombstone, removes its derived worker projection, deletes local reference audio only when no active Custom Voice references that hash, applies the active **Read-Aloud** settings fallback while leaving per-book **Narration Settings** stored, and never deletes remote or unreferenced remote audio blobs. For every connected **Sync Provider** (Google Drive, iCloud Drive, and Another Folder), Settings → Storage → Sync & Backup shows a compact read-only **Cloud Summary** such as **books and voices stored in the cloud** that is hidden when disconnected. When Storage Settings opens with a connected provider, the summary loads and merges remote snapshots deterministically across devices, filters deleted records/tombstones, ignores malformed records and unreferenced blobs, and counts only active books and **Custom Voices** with accessible loading/empty/error/retry states, without exposing per-book lists, search fields, blob counts, snapshot filenames, device IDs, blob names or hashes, folder paths, tokens, secrets, or credentials. Google Drive uses GET-only `appDataFolder` reads; iCloud Drive and Another Folder read only remote snapshots without creating folders or directories, writing probe files, renaming, deleting, or uploading. Local-folder sync, candidate detection, and the native folder picker continue to work unchanged.

Tranquility bundles an app-owned Google Desktop app OAuth client (public client ID plus a non-confidential installed-app client secret injected at build time from `TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET` in the environment, gitignored `apps/desktop/.env.local`, or the release workflow's GitHub repository secret—never committed) so **Connect Google Drive…** works out of the box with no environment variable for end users; the runtime client ID/secret and endpoint/scope variables remain optional development/test overrides. Local dev and packaged builds read env or `apps/desktop/.env.local` once at build time, so no shell environment variable is needed per launch; CI/tests use a deterministic fake placeholder and source/CI hold no real secret. Per-user access and refresh tokens stay secret in encrypted local storage (`google-drive-tokens.enc`) and never appear in git, logs, settings, snapshots, or backups. Google Cloud Desktop OAuth client rotation notes, redirect/scope details, remote layout and Drive API constraints, token-storage behavior, OAuth Testing-status limits (allowlisted test users, 100-user cap, 7-day refresh-token expiry) and the **In production** basic/brand verification release reminder, and deterministic CI fakes are in [docs/cloud-sync-google-drive.md](docs/cloud-sync-google-drive.md). The shared live manual verification gate for Google Drive and iCloud Drive (Library CRUD matrix, tombstones, blob verification, pause/resume/Sync now, failure states, restart, reconnect, and Cloud Summary) is in [docs/cloud-sync.md](docs/cloud-sync.md).

iCloud Drive uses the local macOS iCloud Drive folder (`~/Library/Mobile Documents/com~apple~CloudDocs`) as a folder sync destination rather than an account login, per [ADR 0006](docs/adr/0006-icloud-drive-sync-uses-local-folder.md); Tranquility never presents an account form and has no in-app Apple ID, Sign in with Apple, or browser login. On macOS the **iCloud Drive** row is always shown: when the folder exists, **Connect** connects in one click through the folder sync transport; when missing, inline guidance explains how to turn on iCloud Drive in **System Settings → Apple Account → iCloud** with **Open iCloud Settings** (a constant main-process deep link, never a renderer-supplied URL) and **Check again** (re-runs detection and auto-connects once available, guarded against double connects; refocusing Settings also re-checks). Connected iCloud folders remain recognized by their `com~apple~CloudDocs` path with iCloud-specific unavailable errors and **Open iCloud Settings**/**Sync now** recovery, while Google Drive, Another Folder, pause/resume, disconnect, backup/restore, and Settings search behavior stay unchanged.

## Library Backup

Settings → Storage → Sync & Backup includes **Library Backup** actions to save a portable copy of the **Library** or restore a backup file. Library backup format 6 carries books, Collections, **Annotations**, **Highlight Palette**, **Narration Settings**, pronunciation entries, spoken places, and **Custom Voices** in `records.json`, with active EPUB, cover, and **Custom Voice** reference audio in content-addressed archive blobs (`blobs/voices/<sha256>.wav` for voices). Restoring merges through the existing non-destructive restore semantics, preserves **Custom Voice** IDs, metadata, provenance, playback **Speech Engine**, and audio, materializes the derived worker bundles for **Voice Design** and **Read-Aloud**, and removes only unreferenced old local blobs. Previous backup versions remain restorable, while older builds refuse newer backups with the **update Tranquility** message.

Voice Design → Saved Voices can also export a single **Custom Voice** as a portable `.zip` containing only `voice.json` and `reference.wav`, and import one or more `.zip` archives with independent per-file validation and calm results. Importing a free ID preserves its ID and timestamps, an identical existing voice is skipped, a same-ID conflict imports as a new-ID copy with fresh timestamps, and invalid archives are rejected without blocking valid imports or changing existing voices.

## Pronunciation Lexicon

Settings → Read-Aloud → **Pronunciation Lexicon** manages global word/phrase → phonetic respelling entries and per-book overrides. Respellings are sent as ordinary text and apply only to Read-Aloud synthesis; the EPUB text, sentence extraction, highlights, CFI, and resume quotes stay raw and unchanged.

The rewrite happens once in the desktop main process at the speech seam, so it covers Reading Room continuous playback and owner-book lookahead appends, selection speech, Settings Test Playback, and the **built-in desktop MCP server**. Reading Room owner playback resolves the selected book's effective lexicon by overlaying per-book entries on global entries for the same normalized phrase while unrelated global entries continue to apply; selection speech, Settings Test Playback, and the built-in desktop MCP server use only the global lexicon. Deleting a per-book override falls back to the global respelling, deleting a global entry leaves per-book overrides live, and mid-playback edits affect only subsequent unsent sentences with no restart; already queued lookahead and audio keep their prior pronunciation. The worker splits, sanitizes, and synthesizes the rewritten spoken text while streamed sentences, the Overlay Pill subtitle, and active-word display carry the original display text.

Preview uses the existing Test Playback/Read-Aloud coordinator path with the current effective settings for the active scope (including the selected book's Narration Settings for per-book preview), reusing model loading/downloading and Stop behavior; unsaved drafts and per-book saved-row previews use a temporary in-memory overlay and are not persisted. Mock TTS previews show a quiet note that a tone plays instead of spoken pronunciation.

**Out of scope for the Pronunciation Lexicon:** Voice Design audition preview (its WAV preview endpoint) and the standalone stdio `tranquility-mcp` bridge do not apply the Pronunciation Lexicon. The standalone stdio bridge talks directly to the local inference worker and bypasses the desktop main-process speech seam; the built-in desktop MCP server does apply the global lexicon.

## MCP Integration

Tranquility exposes the same four Read-Aloud tools (`speak`, `speak_streaming`, `control`, `list_voices`) over two local transports. Use one or the other in a given MCP client—do not configure both—so the client does not show duplicate tools or create competing callers against the shared Read-Aloud queue.

### Built-in Streamable HTTP server (primary)

For local MCP clients that support Streamable HTTP (Claude Code, Cursor, VS Code/Copilot, Codex, Gemini CLI, and generic SDK clients), the built-in server is the primary option:

1. Open **Settings → MCP Server** and turn on **Built-in MCP server**.
2. Tranquility listens only on `127.0.0.1` at `http://127.0.0.1:<port>/mcp` (preferring port `38471`, falling back to an ephemeral port if it is in use) and requires `Authorization: Bearer <token>` on every request. Tranquility must stay running; closing windows to the tray is fine.
3. Copy the current URL and token from the Built-in MCP server card. Keep the token private: “Anyone with this URL and token can trigger Read-Aloud on this device; keep it private.” Use **Reveal**/**Copy** to view or copy the token, and **Regenerate token** (with confirmation) to restart the listener, update the discovery file, and invalidate old client configs immediately.
4. The discovery file `mcp-server.json` is written beside `inference-worker.json` in the app user-data directory (`~/Library/Application Support/Tranquility` on macOS, `%APPDATA%\Tranquility` on Windows, `$XDG_CONFIG_HOME/Tranquility` or `~/.config/Tranquility` on Linux; override with `TRANQUILITY_MCP_DISCOVERY_FILE`). It is written atomically with the running URL, token, pid, and start time, and is removed when the server stops.
5. File permission caveats: on POSIX systems (macOS/Linux) the discovery and token files are created with mode `0600`. On Windows, `chmod` is not meaningful and protection relies on the per-user ACLs of your `%APPDATA%` profile; verify your ACLs if other accounts share the machine. On all platforms, processes running as the same user can read the token, so the token protects against other users, browser/DNS-rebinding, and accidental access—not malware already running as you.

Client configuration examples are shown below (replace `<port>` and `<token>`). Settings → **MCP Server → Connect an AI client** lets you pick your AI client from a dropdown and shows only that client's copyable setup snippet, generated from your current URL and token (Claude Desktop uses the stdio bridge guidance). As the Settings security banner notes: “These snippets include your current URL and token for local setup. Do not paste the token into shared or committed configuration files; prefer environment variables or your client's secret prompt, and regenerate the token if it is exposed.”

- Claude Code CLI:

  ```bash
  claude mcp add --transport http tranquility "http://127.0.0.1:<port>/mcp" --header "Authorization: Bearer $TRANQUILITY_MCP_TOKEN"
  ```

- Claude Code `.mcp.json` (keep local or expand `${TRANQUILITY_MCP_TOKEN}` from the environment):

  ```json
  {
    "mcpServers": {
      "tranquility": {
        "type": "http",
        "url": "http://127.0.0.1:<port>/mcp",
        "headers": {
          "Authorization": "Bearer ${TRANQUILITY_MCP_TOKEN}"
        }
      }
    }
  }
  ```

- Cursor (`~/.cursor/mcp.json`) / Copilot (`.mcp.json`) JSON:

  ```json
  {
    "mcpServers": {
      "tranquility": {
        "type": "http",
        "url": "http://127.0.0.1:<port>/mcp",
        "headers": {
          "Authorization": "Bearer ${env:TRANQUILITY_MCP_TOKEN}"
        }
      }
    }
  }
  ```

- VS Code (`.vscode/mcp.json`, prompts for the token via top-level `inputs`):

  ```json
  {
    "inputs": [
      {
        "id": "tranquility-mcp-token",
        "type": "promptString",
        "description": "Tranquility MCP bearer token",
        "password": true
      }
    ],
    "servers": {
      "tranquility": {
        "type": "http",
        "url": "http://127.0.0.1:<port>/mcp",
        "headers": {
          "Authorization": "Bearer ${input:tranquility-mcp-token}"
        }
      }
    }
  }
  ```

- Codex CLI (`~/.codex/config.toml`), environment-token form preferred for shared configs (or use `http_headers = { Authorization = "Bearer <token>" }` locally):

  ```toml
  [mcp_servers.tranquility]
  url = "http://127.0.0.1:<port>/mcp"
  bearer_token_env_var = "TRANQUILITY_MCP_TOKEN"
  ```

- Gemini CLI:

  ```bash
  gemini mcp add --transport http --header "Authorization: Bearer $TRANQUILITY_MCP_TOKEN" tranquility "http://127.0.0.1:<port>/mcp"
  ```

- Generic Streamable HTTP client: use the URL `http://127.0.0.1:<port>/mcp` and send `Authorization: Bearer <token>` on every request. Clients that only implement OAuth without custom headers cannot use this endpoint.

Troubleshooting: connection refused usually means the server is off or Tranquility is not running; HTTP `401` after rotating the token means the client still has the old token; if the port was busy, check the current URL shown in Settings; long `wait: true` calls can hit client tool timeouts (prefer `wait: false` plus `control`, or `speak_streaming` input chunks); if no voices are listed, check the selected Speech Engine/Model in Settings.

### stdio `tranquility-mcp` bridge (alternative for stdio-only clients)

The `tranquility-mcp` binary in `packages/mcp-bridge` remains the alternative for stdio-only clients, such as Claude Desktop's local `claude_desktop_config.json`, and for setups that prefer process-scoped stdio:

```json
{
  "mcpServers": {
    "tranquility": {
      "command": "tranquility-mcp"
    }
  }
}
```

The bridge reads `inference-worker.json`, validates loopback, and talks to the local inference worker. Configure one or the other in a client—not both.

Claude Desktop and claude.ai cloud custom connectors cannot reach `127.0.0.1`: cloud connectors connect from Anthropic's cloud infrastructure and require a publicly reachable HTTPS endpoint on port 443. Use the local stdio `tranquility-mcp` bridge for Claude Desktop, or use a local HTTP-capable client such as Claude Code with the built-in Streamable HTTP server.

## Build & Verification Commands

```bash
# Typecheck all TypeScript packages
pnpm typecheck

# Lint and format checks (Biome for TS/JS/JSON, Ruff for Python)
pnpm lint

# Run all Tier 1 & Tier 2 unit and contract/integration tests with coverage
pnpm test

# Production build (shared, mcp-bridge, Electron main/preload/renderer)
pnpm build

# Tier 3 Playwright Electron smoke test (launches app in mock mode)
pnpm test:e2e
```
