# macOS native helper

`tranquility-macos-helper.swift` is a zero-dependency Swift CLI used by the live macOS platform adapters. Tranquility spawns it directly from the Electron main process (`child_process.spawn`) so macOS attributes Accessibility, Input Monitoring, and PostEvent TCC checks to Tranquility's responsible process rather than to a separately launched app.

## Modes

- `hotkeys --binding <action>=Option+Fn ... [--release-binding <action>=Alt+...]` — long-lived NDJSON listener using a listen-only `CGEventTap`. Fn bindings watch `.flagsChanged`; it emits `{"type":"ready"}` after the tap is installed, `{"type":"hotkey","action":"<action>"}` once on each Option+Fn press edge (either press order, no key repeat), `{"type":"hotkey-up","action":"<action>"}` on release, and `{"type":"error","reason":"input-monitoring"}` if the tap cannot be created. Ordinary bindings are registered through Electron `globalShortcut`; `--release-binding` only observes their key-up so hold-to-talk Dictation can finish (`{"type":"hotkey-up","action":"<action>"}`). It exits on stdin EOF or SIGTERM and re-enables the tap if macOS disables it by timeout or user input.
- `capture` — one-shot NDJSON capture. It tries `AXUIElement` first (system-wide and frontmost-app focused elements, including `kAXSelectedTextAttribute` and selected-range fallback, with `AXManualAccessibility` retry for Electron/Chromium targets), then falls back to a pasteboard-preserving synthetic `Cmd+C` using a private `CGEventSource` with only `.maskCommand` after a bounded wait for Option/Fn release. Every `NSPasteboardItem` and UTI is deep-copied and restored only when the pasteboard change count actually changes; SIGTERM/SIGINT during the copy phase defers exit until restoration completes. It never activates another app or steals focus. Output is `{"status":"ok","text":"..."}`, `{"status":"no-selection"}`, `{"status":"permission-denied","missing":[...]}`, or `{"status":"capture-failed","message":"..."}`.
- `check` — silent preflight that prints `{"accessibility":bool,"inputMonitoring":bool,"postEvent":bool}` without prompting.

## Build

Requires Xcode command-line tools (`swiftc`).

```sh
pnpm --filter @tranquility/desktop build:macos-helper
```

This compiles `native/macos/build/tranquility-macos-helper`. In development (`electron-vite dev`), live macOS adapters resolve that path. Packaged macOS builds resolve `Contents/Resources/native/macos/tranquility-macos-helper`; `electron-builder.yml` includes the helper only under `mac.extraResources` (not for Windows/Linux) and its `beforePack` hook runs `native/macos/build-helper.sh` automatically before macOS packaging.

## Signing and packaging

`electron-builder.yml` lists the nested helper in `mac.binaries` (`Contents/Resources/native/macos/tranquility-macos-helper`) alongside the bundled inference runtime's top-level `python/bin/python3` and `bin/tranquility-avspeech` executables. Packaging uses `identity: "-"`, `hardenedRuntime: false`, and `notarize: false` so no Apple credentials are needed. Electron-builder ad-hoc signs the app and nested binaries (including recursively discovered Mach-O libraries under `Contents/Resources/inference`) during packaging; the outer app signature seals the signed helper inside. Do not launch it with `open`, `NSWorkspace`, or a launch agent: direct child spawn preserves TCC grant inheritance from Tranquility.

## Permissions and manual verification

1. Grant Tranquility **Accessibility** and **Input Monitoring** in System Settings → Privacy & Security. Restart Tranquility after changing grants.
2. In System Settings → Keyboard, set **Press 🌐/fn key to → Do Nothing**. If Globe/Fn is remapped under Keyboard Shortcuts → Modifier Keys or the keyboard does not emit the Fn flag, `Option+Fn` cannot be detected; the `Option+S` fallback stays registered through Electron `globalShortcut`.
3. Verify on physical hardware: select text in a native app and in Chrome/Electron (e.g. Slack or an Electron app), press `Option+Fn` or `Option+S` while Tranquility has no windows and while Tranquility is frontmost, confirm Read-Aloud starts and focus stays in the source app, press again while speaking or paused to confirm interruption with the latest selection, and confirm the user's clipboard (including images/files/multiple items) is restored.
4. Verify packaged TCC attribution: after installing the packaged ad-hoc signed `Tranquility.app` and approving it through System Settings, confirm the Accessibility/Input Monitoring grants attach to Tranquility and that helper capture/hotkeys work without a separate helper entry in System Settings.
5. Dictation permissions: **Microphone** status/requests use Electron media access, and **Speech Recognition** checks/requests use `dictation-check`/`dictation-request-speech` without prompting on startup or focus. Explicit denied actions open the `Privacy_Microphone` / `Privacy_SpeechRecognition` System Settings deep links and swallow deep-link failures; if a link does not land, open **System Settings → Privacy & Security → Microphone** or **Speech Recognition** manually, grant Tranquility, and restart Tranquility. Verify recording requires Microphone, fallback on-device recognition requires Speech Recognition, and revoking either permission mid-recording cancels/discards the session without pasting text.
