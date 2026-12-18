# macOS `Option+Fn` Global Read-Aloud Shortcut and Selected-Text Capture

Research for #100 under map #94, building on the preserved #48 research in `research/macos-hotkey-selection:docs/research/macos-hotkey-selection.md`.

## Summary and Recommendation

The repository currently resolves Electron `34.5.8` (`apps/desktop/package.json` declares `^34.2.0`; `pnpm-lock.yaml` resolves `electron@34.5.8`). **Electron `34.5.8` cannot register `Option+Fn` as a global shortcut or accelerator on macOS.** `Fn`/`Globe` is a modifier *flag* (`NSEventModifierFlagFunction` / `CGEventFlagMaskSecondaryFn`), not an Electron accelerator modifier or key code, and Electron's accelerator parser rejects any accelerator containing it. A local probe against Electron `34.5.8` on macOS `27.0` confirmed:

| Accelerator | `globalShortcut.register(...)` result |
| :--- | :--- |
| `Alt+S` | `true` |
| `Option+S` | `true` |
| `Option+Fn` | throws `TypeError: Error processing argument at index 0, conversion failure from Option+Fn` |
| `Fn` | throws `TypeError: ... conversion failure from Fn` |
| `Alt+Fn` | throws `TypeError: ... conversion failure from Alt+Fn` |
| `Option+F13` | `true` |
| `Option+Space` | `true` |

The `TypeError` happens during the native `ui::Accelerator` argument conversion before `register()` can return `false` ([`accelerator_converter.cc`](https://github.com/electron/electron/blob/v34.5.8/shell/common/gin_converters/accelerator_converter.cc), [`accelerator_util.cc`](https://github.com/electron/electron/blob/v34.5.8/shell/browser/ui/accelerator_util.cc), [`keyboard_util.cc`](https://github.com/electron/electron/blob/v34.5.8/shell/common/keyboard_util.cc)). Electron's docs list only `Command`, `Control`, `CommandOrControl`, `Alt`, `Option`, `AltGr`, `Shift`, `Super`, and `Meta` as modifiers ([`accelerator.md`](https://github.com/electron/electron/blob/v34.5.8/docs/api/accelerator.md), [Keyboard Shortcuts tutorial](https://github.com/electron/electron/blob/v34.5.8/docs/tutorial/keyboard-shortcuts.md)); `Fn` was rejected upstream because Chrome does not support it ([electron/electron#16714](https://github.com/electron/electron/issues/16714#issuecomment-460818043)).

**Recommendation:**

1. **Primary `Option+Fn` implementation:** use one long-lived, zero-dependency compiled Swift helper that listens to `.flagsChanged` events with a listen-only `CGEventTap` at the session tap, detects the rising edge where both `CGEventFlagMaskAlternate` (`Option`) and `CGEventFlagMaskSecondaryFn` (`Fn`) are present, and emits newline-delimited JSON to the Electron main process. It requires **Input Monitoring** separately from the Accessibility permission used for selection capture. This can share the same Swift binary/project as the #48 selection-capture helper (subcommands or a persistent request/response process).
2. **Explicit fallback if `Option+Fn` cannot be registered or is unavailable:** keep **`Option+S` (`Alt+S`) registered through Electron `globalShortcut`** as the guaranteed fallback. It is already wired in this codebase (`speak-selection` → `Alt+S`), needs no native dependency and no additional TCC permission for the shortcut itself, and cleanly consumes the keystroke. If the user has not granted Input Monitoring, has remapped Globe/Fn, uses a keyboard without a usable Fn/Globe key, or the helper fails to start, surface a non-blocking **Settings** status and continue working through the `Option+S` fallback. If the team wants to avoid a native event-tap helper altogether, `Option+S` via `globalShortcut` is the smallest complete alternative; it is not possible to make `Option+Fn` itself work through Electron alone.
3. **Before relying on the helper:** tell the user to set **System Settings → Keyboard → Press 🌐/fn key to → Do Nothing**, because macOS owns Globe/Fn system actions ([Apple Support: Keyboard settings](https://support.apple.com/guide/mac-help/keyboard-settings-kbdm162/mac)). Also treat Globe/Fn remapping in **Keyboard Shortcuts → Modifier Keys** as an unsupported/unavailable state and fall back to `Option+S`.

See [1](#1-electron-optionfn-feasibility), [2](#2-smallest-native-alternative-and-globe-clipboard--system-conflicts), [3](#3-selected-text-capture-changes-for-optionfn), [4](#4-permission-detection-prompts-and-tcc-inheritance), [5](#5-hotkey-registration-lifecycle-and-deterministic-tests), and [6](#6-startup-read-aloud-model-preload).

---

## 1. Electron `Option+Fn` Feasibility

### Accelerator grammar has no Fn modifier

In Electron's native accelerator parser, tokens are split on `+` and looked up in `electron::KeyboardCodeFromStr`. `StringToAccelerator` only maps modifier tokens to Chromium `EF_*` flags:

- `Shift` → `EF_SHIFT_DOWN`
- `Control` → `EF_CONTROL_DOWN`
- `Menu` (`Alt`/`Option`) → `EF_ALT_DOWN`
- `Command` (`Command`/`Cmd`/`Super`/`Meta`) → `EF_COMMAND_DOWN`
- `AltGr` → `EF_ALTGR_DOWN`

There is no `VKEY_FN` or `EF_FN` branch, and `KeyboardCodeFromKeyIdentifier` has no `"fn"` entry. Parsing `Option+Fn` therefore yields `VKEY_UNKNOWN` for the `Fn` token and `StringToAccelerator` returns `false`; the V8 converter rejects the argument with a `TypeError`. Even if a future Electron added a parsed token, Chromium's accelerator/global-shortcut stack has historically lacked Fn support ([electron/electron#16714](https://github.com/electron/electron/issues/16714)).

### Repo-specific evidence

- `apps/desktop/src/main/core/app-controller.ts` calls `adapters.hotkeys.register([{ id: "dictate", accelerator: "Alt+Space", ... }, { id: "speak-selection", accelerator: "Alt+S", ... }])`.
- `apps/desktop/src/main/core/tts-coordinator.ts` subscribes to `speak_selection` in `start()`, calls `speakSelection()`, trims captured text, and calls `speakText({ text })`. A second trigger starts a new interrupt-policy speak request (the worker playback queue runs `cancel_all()` for non-`append` policies in `services/inference/src/tranquility_inference/core/playback_queue.py`), so the existing interrupt semantics already match “press again interrupts with new selection”.
- `AppController` currently awaits `hotkeys.register(...)` on `initialize()` and calls `hotkeys.dispose()` on `dispose()`, which is reached through the main-process cleanup stack in `before-quit`.
- `apps/desktop/src/main/adapters/mocks.ts` has only `FakeHotkeyAdapter` and `FakeSelectionCaptureAdapter`. `createAdaptersForRuntime` still wires mocks for hotkeys/selection capture and only swaps in real macOS `systemPreferences`-backed permissions in live `darwin` mode (`apps/desktop/src/main/bootstrap.ts`). Real Darwin adapters are still an implementation task.

**Implementation consequence:** the real `DarwinHotkeyAdapter` must split bindings: Fn-containing accelerators go to the native helper, all other bindings continue through Electron `globalShortcut`. Never pass `Option+Fn` to `globalShortcut.register()` without routing/validation, or startup throws. Also wrap `globalShortcut.register()` with `try/catch` in the real adapter; `false` means conflict/silent failure, but malformed tokens can throw.

---

## 2. Smallest Native Alternative and Globe/Clipboard/System Conflicts

### Why a long-lived helper is required

An Electron main-process JavaScript event listener cannot observe global key events without focus. A native `CGEventTap` (or `NSEvent` global monitor) must stay installed for the app lifetime, so a one-shot selection helper is not enough for the shortcut. The smallest native footprint is **one Swift CLI binary** (e.g. `apps/desktop/native/macos/tranquility-macos-helper`, compiled with `swiftc -O`, bundled via Electron `extraResources` and code-signed with the app) with two subcommands:

- `hotkeys --binding speak_selection=Option+Fn` (long-lived): creates the event tap, writes one JSON line per chord trigger to stdout (`{"type":"hotkey","action":"speak_selection"}`), and exits on stdin EOF/SIGTERM.
- `capture` (one-shot, as designed in #48): performs AX first / pasteboard-safe `Cmd+C` fallback and prints structured JSON to stdout.

This avoids a native Node N-API addon/`@electron/rebuild` and avoids duplicating TCC prompts across two independently launched helper apps. The existing developer environment has Swift `6.4.2` (`swiftc` via Xcode), and Electron main can `execFile` the helper with a hard timeout.

### `CGEventTap` vs `NSEvent` vs Carbon `RegisterEventHotKey`

| Option | Fn/Globe detection | TCC permission | Keystroke consumption | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **`CGEvent.tapCreate` listen-only at `.cgSessionEventTap` for `.flagsChanged`** | Yes: `CGEvent.flags` includes `.maskSecondaryFn` and `.maskAlternate` | **Input Monitoring** (`CGPreflightListenEventAccess` / `CGRequestListenEventAccess`); a modifying tap requires **Accessibility** | No (passive). Use only if no suppression is required | Preferred. Predictable preflight/request APIs. Apple DTS: “To listen for keyboard events you'll need the Input Monitoring privilege” ([Apple DTS, threads 707680 & 735223](https://developer.apple.com/forums/thread/735223); [WWDC19 Session 701](https://developer.apple.com/videos/play/wwdc2019/701/)) |
| `NSEvent.addGlobalMonitorForEvents(matching: .flagsChanged)` | Yes, via `NSEvent.modifierFlags.contains(.function)` | Historically **Accessibility**; Apple DTS notes event monitors use Accessibility rather than Input Monitoring | No | Simpler Swift API, but cannot suppress and uses a different TCC service than `CGEventTap`; not preferred if Option+Fn helper also uses CGEvent tap |
| Carbon `RegisterEventHotKey` | No: requires a key code + Carbon modifier mask, no Fn modifier chord | None for ordinary hotkeys | Yes | Apple DTS explicitly does not recommend it; unsuitable for two-modifier `Option+Fn` |
| Electron `globalShortcut` | No (see §1) | None for non-media keys | Yes | Use for `Option+S` fallback and `Alt+Space` dictation |

### Option+Fn event details and hardware caveats

- Apple's CoreGraphics headers define `kCGEventFlagMaskAlternate = NX_ALTERNATEMASK`, `kCGEventFlagMaskSecondaryFn = NX_SECONDARYFNMASK`, and `kCGEventFlagMaskCommand = NX_COMMANDMASK`; modifier keys produce `kCGEventFlagsChanged`, not `kCGEventKeyDown`, on both press and release ([`CGEventFlags`](https://developer.apple.com/documentation/coregraphics/cgeventflags), [`CGEventSource.h`](https://developer.apple.com/documentation/coregraphics/cgeventsourcestateid)). The Fn key's virtual key code is `kVK_Function = 0x3F` (local SDK `Carbon/HIToolbox/Events.h`).
- Check `.flagsChanged` events for both flags set, and emit only on the rising edge of “Option and Fn both down” (so both press orders—Option then Fn, or Fn then Option—work, and holding does not repeat). Reset on release. Ignore unrelated modifier changes.
- `NSEventModifierFlagFunction` is `1 << 23`, `NSEventModifierFlagOption` is `1 << 19` in the local SDK's [`NSEvent.h`](https://developer.apple.com/documentation/appkit/nsevent). Verify behavior on real Apple keyboards and third-party keyboards; this cannot be fully automated with synthetic hardware tests.
- Do **not** consume/suppress `.flagsChanged` in a listen-only tap. If suppression were required, a `.defaultTap` modifying tap requires Accessibility and returning `nil` for Fn/Flags events would risk breaking Fn+function-key system behavior.

### Globe/Fn system settings conflict

Apple's Keyboard settings define **“Press fn key to” / “Press 🌐 key to”** with choices **Change Input Source**, **Show Emoji & Symbols**, **Start Dictation** (press twice), and **Do Nothing** ([Apple Support: Keyboard settings on Mac](https://support.apple.com/guide/mac-help/keyboard-settings-kbdm162/mac)). Apple also documents holding Fn/Globe while pressing a function key to use standard function keys ([Apple Support: How to use the function keys on your Mac](https://support.apple.com/en-us/102439)).

Consequences for `Option+Fn`:

1. A single Fn/Globe tap can trigger the configured system action; a listen-only tap cannot stop it. Require/guide users to set **Press 🌐/fn key to → Do Nothing**.
2. **Keyboard Shortcuts → Modifier Keys** can remap Globe/Fn to Control/Option/Command/Escape or No Action. If remapped, the hardware no longer produces a `.maskSecondaryFn` transition for Fn; the helper will not see `Option+Fn`. Treat this as unavailable and use `Option+S` fallback.
3. Some third-party keyboards/remappers do not emit Apple's Fn/Globe modifier flag or key code 63. Keep the `Option+S` fallback and surface status rather than failing silently.
4. A passive tap cannot detect whether another process is also listening to the same chord. macOS system settings are the main conflict source; other apps' passive listeners simply observe alongside.

---

## 3. Selected-Text Capture Changes for `Option+Fn`

The #48 design remains the right base: **AX first** (fast, no clipboard side effects, no synthetic input) and **pasteboard-preserving synthetic `Cmd+C` fallback** (works in canvas/web editors/terminals/apps without AX text). The changes needed for `Option+Fn` are mostly about the physical Fn/Option state at trigger time and TCC/clipboard behavior.

### 3.1 Fn/Option held while triggering synthetic `Cmd+C`

The hotkey trigger fires while Option+Fn are physically down. A synthetic copy must be a clean `Command+C`, not `Command+Option+F` or a function-key-modified event.

1. **Use a private `CGEventSource`** (`kCGEventSourceStatePrivate` / `CGEventSourceStateID.privateState`) for synthetic key events, as #48 already specifies. Apple documents that a private source creates an independent event state table and unique state ID, isolated from the combined session/hardware state ([`CGEventSourceStateID`](https://developer.apple.com/documentation/coregraphics/cgeventsourcestateid/privatestate), [`CGEventSource.h`](https://developer.apple.com/documentation/coregraphics/cgeventsource)). Build key-down and key-up for virtual key `0x08` (`C`) with **explicit flags `.maskCommand`** and no `.maskAlternate`/`.maskSecondaryFn`.
2. **Belt-and-suspenders for Fn:** in the one-shot capture helper, wait for both `.maskAlternate` and `.maskSecondaryFn` to clear from live modifier state, with a short bounded timeout (e.g. ~150–250 ms, inside the overall ~500 ms Node timeout) before posting synthetic `Cmd+C`. If the user is still holding the chord, post with the private source once the bound elapses or report capture timeout; prefer waiting when the chord is released normally during the tap. This avoids any target-app or WindowServer path seeing the synthetic chord under physical Fn state.
3. Post the key-down/key-up pair to the session/HID event stream without activating Tranquility. Do not use `NSEvent.keyEvent` with combined-session source state, which can inherit live Option/Fn flags (the #48 hazard, now with Fn as an additional flag).
4. Keep the synthetic copy as a fallback only; the AX path should return before touching modifiers or clipboard.

### 3.2 Preserving clipboard types and pasteboard changes

- Snapshot all `NSPasteboardItem`s from `NSPasteboard.general` by deep-copying every type's data, record `changeCount`, post `Cmd+C`, poll `changeCount` every ~10 ms up to ~150–200 ms, read the `.string` type only after a real change, then restore via `clearContents()` + `writeObjects(savedItems)` ([`NSPasteboard`](https://developer.apple.com/documentation/appkit/nspasteboard); local SDK `NSPasteboard.h`: `pasteboardItems`, `changeCount`, `writeObjects:`). Never use Electron's `clipboard` module for save/restore because it loses arbitrary UTIs and multi-item pasteboards.
- Attach `org.nspasteboard.TransientType` and `org.nspasteboard.AutoGeneratedType` markers to transient/restored data to reduce clipboard-manager noise ([NSPasteboard.org conventions](http://nspasteboard.org/)).
- Do not leave the synthetic selection copy on the pasteboard; restore only when the change count incremented, and make restore best-effort/finally-safe so a failure still leaves the user's original clipboard rather than the selected text.
- **Newer macOS note (macOS 15.4+ SDK):** AppKit now exposes `NSPasteboard.accessBehavior` and documents that programmatic General pasteboard access can prompt the user (`default`/`ask`/`alwaysAllow`/`alwaysDeny`); “user originated and paste related” access is exempt ([local SDK `NSPasteboard.h`, `NSPasteboardAccessBehavior`](https://developer.apple.com/documentation/appkit/nspasteboard)). Validate against the supported macOS versions and handle a denied clipboard access as a capture failure (AX path still works). Do not trigger unnecessary pasteboard reads when AX succeeds.

### 3.3 Not stealing focus and Electron/Chromium targets

- The listener is a passive event tap; the helper is a CLI process and must never call `NSApp.activate`, `NSRunningApplication.activate`, or `NSWorkspace.openApplication`. The Overlay Pill is explicitly created with `focusable: false` (`apps/desktop/src/main/windows/overlay-controller.ts`), and adding the shortcut/read-aloud UI must not focus a window or settings pane before capture.
- AX capture uses `AXUIElementCreateSystemWide()` → `kAXFocusedUIElementAttribute` → `kAXSelectedTextAttribute`, with range fallback (`kAXSelectedTextRangeAttribute` + `kAXStringForRangeParameterizedAttribute`) and only reads; it does not set `kAXFocusedAttribute` ([Apple AXUIElement docs](https://developer.apple.com/documentation/applicationservices/axuielement); local SDK `AXUIElement.h`, `AXAttributeConstants.h`).
- **Electron/Chromium target apps** lazily expose their AX tree. For the frontmost application PID, set `AXManualAccessibility = true` on `AXUIElementCreateApplication(pid)` and retry briefly before falling back to `Cmd+C` (Electron documents the same `AXManualAccessibility` mechanism in its [Accessibility guide](https://github.com/electron/electron/blob/v34.5.8/docs/tutorial/accessibility.md)). Do not wait indefinitely; the pasteboard fallback covers race conditions and canvas-based editors.
- The frontmost app keeps focus throughout; synthetic `Cmd+C` is delivered to the current focused app, not to Tranquility. Ensure capturing while a Tranquility window is focused also works through the same frontmost-element path or copy fallback.
- Return structured status from the helper (`ok` with text, `no-selection`, `permission-denied` with missing services, `capture-failed`) so Electron can distinguish “user selected nothing” from “permissions/failure.”

---

## 4. Permission Detection, Prompts, and TCC Inheritance

### 4.1 `systemPreferences.isTrustedAccessibilityClient`

Electron wraps Apple's Accessibility trust check:

- `systemPreferences.isTrustedAccessibilityClient(false)` is the synchronous, silent check. Keep using it in `checkPermissions()`; never call it with `true` during launch or `refreshWorker()`.
- `systemPreferences.isTrustedAccessibilityClient(true)` checks and adds the app to **System Settings → Privacy & Security → Accessibility**, showing the native consent dialog (for an explicit user action only) ([Electron systemPreferences docs v34.5.8](https://github.com/electron/electron/blob/v34.5.8/docs/api/system-preferences.md); maps to [`AXIsProcessTrustedWithOptions`](https://developer.apple.com/documentation/applicationservices/1459186-axisprocesstrustedwithoptions)).
- The existing `DarwinPermissionAdapter` in `bootstrap.ts` maps `true` → `"granted"`, `false` → `"prompt"` and has only `requestMicrophonePermission`; a user-initiated Accessibility request/action and **Settings** guidance still need wiring. `PermissionAdapter`/`PermissionCheckResult` currently only model `microphone` and `accessibility`.

### 4.2 `isTrustedAccessibilityClient` alone is not enough for `Option+Fn`

macOS separates relevant TCC privileges:

- **Accessibility**: AXUIElement reads and modifying event taps. `AXIsProcessTrusted()`/`isTrustedAccessibilityClient()` reports this.
- **Input Monitoring** (`ListenEvent`): listen-only `CGEventTap` keyboard monitoring. API: `CGPreflightListenEventAccess()` (silent) and `CGRequestListenEventAccess()` (may prompt) ([local SDK `CGEvent.h`](https://developer.apple.com/documentation/coregraphics/cgpreflightlisteneventaccess()); Apple WWDC19 Session 701 says a listen-only event tap requires Input Monitoring).
- **PostEvent**: synthesizing `Cmd+C`/other input events. API: `CGPreflightPostEventAccess()` / `CGRequestPostEventAccess()`; appears under Accessibility in System Settings UI as a separate privilege from AX per Apple DTS ([`CGEvent.h`](https://developer.apple.com/documentation/coregraphics/cgpreflightposteventaccess()); [Apple DTS thread 735223](https://developer.apple.com/forums/thread/735223)). With Accessibility granted, verify synthetic copy functionally; a missing PostEvent grant otherwise silently discards events.
- Use functional probes/failures as the source of truth: create the listen-only tap and check nil return, check `AXIsProcessTrusted`, and try a harmless AX query/helper status. Do not rely only on a System Settings switch showing on.

Recommended wiring:

1. Helper `check` subcommand reports `{ accessibility, inputMonitoring, postEvent }` using `AXIsProcessTrusted()`, `CGPreflightListenEventAccess()`, `CGPreflightPostEventAccess()` without prompting.
2. Electron `DarwinPermissionAdapter.checkPermissions()` keeps `isTrustedAccessibilityClient(false)` for the Accessibility status, and also invokes the helper check (or adapter probes) so the UI can explain Input Monitoring/PostEvent gaps.
3. Only explicit user actions call prompt APIs: `isTrustedAccessibilityClient(true)` / `AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt: true])` for Accessibility, `CGRequestListenEventAccess()` for Input Monitoring, `CGRequestPostEventAccess()` for PostEvent. Never in `checkPermissions()`/startup. Consider links to System Settings panes (Accessibility, Input Monitoring) and refresh on window focus.
4. On `Option+Fn` registration failure due to Input Monitoring, surface a non-blocking status and keep `Option+S` working. Selection capture failures due to Accessibility/PostEvent should surface in the Overlay Pill / Settings.

### 4.3 Does the Swift helper inherit Electron's TCC grant?

**Yes, when spawned directly as a child process (`child_process.execFile`/`spawn`) from the Electron main process.** TCC attributes protected-resource checks to the **responsible process** (the parent GUI app's code identity), not to the child helper binary itself. The Qt responsible-process investigation documents that permissions are inherited by child processes and that the parent app is the responsible process unless responsibility is explicitly disclaimed ([Qt: The Curious Case of the Responsible Process](https://www.qt.io/blog/the-curious-case-of-the-responsible-process); [Apple DTS forum discussion](https://developer.apple.com/forums/thread/756510)). Therefore:

- The user grants Accessibility/Input Monitoring to **Tranquility**, once; the helper's `AXIsProcessTrusted()` and event-tap checks inherit that grant when launched by Tranquility.
- Do not launch the helper via `open -a`, `NSWorkspace`, or a separately registered launch agent/SMAppService helper with its own identity, and do not use `responsibility_spawnattrs_setdisclaim`; those make it its own TCC subject and require separate grants/prompts.
- Package/sign the helper consistently with the app (nested executable in Resources, signed with the app's identity, included in notarization/hardened runtime). The responsible-process behavior is an OS implementation detail, not a documented stable contract; verify functionally in the packaged app.
- **Development caveat:** during `electron-vite dev`, the responsible process may be the terminal/IDE or the unsigned Electron binary, not `Tranquility.app`. Grant permission to that launcher for local testing; for packaged builds use stable Developer ID signing/bundle ID so TCC identity does not churn. If a user changes permissions in System Settings, secure APIs generally require relaunching the app before the helper sees the new grant.

---

## 5. Hotkey Registration Lifecycle and Deterministic Tests

### Existing lifecycle and needed changes

Current flows:

- `AppController.initialize()` registers bindings before starting coordinators and subscribing model events; `dispose()` unsubscribes model events and calls `adapters.hotkeys.dispose()`, reached from `before-quit` cleanup.
- `TTSQueueCoordinator.start()` subscribes `onHotkeyDown` for `speak_selection`; `speakSelection()` returns `null` for no/blank selection, otherwise `speakText({ text: trimmed })`. Repeat triggers call worker `speak` again, which interrupts/cancels prior playback by default in the inference worker.
- `DictationCoordinator` also uses the same `HotkeyAdapter` for `dictate` (`Alt+Space`, down/up hold mode). Do not render dictation unusable when adding the Fn helper; keep `Alt+Space` on Electron `globalShortcut` unless a future binding includes Fn.

Recommended real adapter behavior:

1. **Binding routing:** `DarwinHotkeyAdapter` registers ordinary accelerators with Electron `globalShortcut`; bindings containing an `Fn` token (e.g. `Option+Fn`) are handed to the Swift helper. Register `Option+Fn` for `speak_selection` and keep `Option+S` as fallback (or choose fallback dynamically if `Option+Fn` cannot register).
2. **Registration result contract:** change `HotkeyAdapter.register` from `Promise<void>` to return per-binding outcomes (e.g. `{ id, action, accelerator, status: "registered" | "unavailable", reason?: "conflict" | "invalid-accelerator" | "input-monitoring" | "helper-unavailable" | "unsupported-fn" }`). Electron returns `false` silently on conflict; malformed accelerators can throw; helper failure needs a reason. Store status in `AppController` state/settings so **Settings** can show a non-blocking warning and fallback state. `HotkeyAdapter.dispose()` must be idempotent, unregister owned `globalShortcut` bindings, terminate helper child cleanly, and clear listeners.
3. **No blocking launch:** helper spawn/register must not prevent app startup if it fails. The helper emits events only after the adapter listener is registered; if helper output arrives before `onHotkeyDown` subscription, buffer or subscribe in `register()` before resolving. Watch for tap disabled by timeout/user input (`CGEventTapEnable` re-enable) and helper crash; optionally respawn with backoff or mark unavailable and rely on fallback. Avoid `globalShortcut.unregisterAll()` if other code owns bindings; unregister the specific accelerators owned by the adapter.
4. **Settings toggles:** there is no shortcut enable/disable preference in the current settings schema. If one is added, diff it in `AppController.updateSettings()` and register/unregister idempotently; toggling preload must not re-register hotkeys. On dispose/quit, always stop the helper and release the tap.
5. **Conflict/no-selection errors:**
   - Conflict on `globalShortcut` → `register` returns `false`; report unavailable + fallback, never crash.
   - Fn/Globe remapped or Input Monitoring missing → helper unavailable reason; Settings hint + `Option+S` fallback.
   - No selection (`captureSelectedText()` returns `null`/blank) → currently silently returns `null`. Recommend explicit non-blocking Overlay Pill error or hint (“No text selected”) while making no TTS call, so users understand why nothing played. Selection capture permission/failure errors should continue to be caught and reported as Overlay Pill error (not unhandled rejection).
6. **Startup wiring:** `createAdaptersForRuntime(mockMode, platform, ...)` should return real Darwin hotkey/selection adapters only in live `darwin` non-mock mode; `mockMode`, `headlessE2e`, and tests keep deterministic mocks and never spawn helpers or call Electron `globalShortcut`.

### Deterministic mock-mode tests

Keep tests on the locked `HotkeyAdapter`/`SelectionCaptureAdapter` seams and the existing fake adapters:

- **Settings/config:** default `preloadReadAloudModel` is `false`; persisted legacy JSON gets the default; Settings General section renders the toggle (search row included) and `updateSettings({ general: { preloadReadAloudModel: true } })` persists.
- **Hotkey registration lifecycle:** with mock adapters, `AppController.initialize()` registers `Option+Fn` for `speak_selection` (and `Option+S` fallback), records no spawn; `dispose()` clears `registeredBindings` and listeners. Extend `FakeHotkeyAdapter` with deterministic configurable outcomes (e.g. `nextRegistrationResults`/`failBinding`) so tests cover fallback/unavailable status without mocking Electron internals.
- **Press once, interrupt on second press:** set `FakeSelectionCaptureAdapter.nextSelection` to text, `triggerDown("speak_selection")` → assert worker `speak` called with trimmed text; set a second selection and trigger again while first session is active → assert a second `speak` request (interrupt) and latest overlay state. Assert no selection/blank makes zero `speak` calls and shows the chosen no-selection feedback.
- **Error containment:** existing test pattern spies on `captureSelectedText` rejected and asserts no unhandled rejection; add unavailable helper status path.
- **Adapter parsing (optional but cheap):** unit-test `DarwinHotkeyAdapter` with an injected fake child process (like `WorkerManager`'s `spawnFn` test seam) emitting NDJSON `hotkey` lines and exiting; assert only `speak_selection` listeners fire and dispose sends termination. Keep all real helper invocation out of unit tests.
- **Preload tests:** with `FakeWorkerClient`, initialize with preload off → no `loadModel` call; with preload on → one TTS `loadModel` call with selected `providerId`/`modelId`/`providerConfig`/`expressiveness`, initialize resolves immediately without waiting for the load promise, concurrent `triggerDown("speak_selection")` shares the same in-flight load (single call), and load failure does not crash and allows a later speak to retry.

---

## 6. Startup Read-Aloud Model Preload

### Independence from the shortcut

Preloading the selected Read-Aloud Model is **independent of hotkey registration and selected-text capture**. It is a **General Settings** preference defaulting **off**, separate from the shortcut fallback/binding state. It should benefit all Read-Aloud entry points—Shortcut, Overlay Pill/Reading Room, MCP, tray—not be coupled to `Option+Fn` availability.

Add e.g. `preloadReadAloudModel: z.boolean().default(false)` to `GeneralSettingsSchema` in `packages/shared/src/settings.ts`, plus a switch in `GeneralSection` (noun wording consistent with `GLOSSARY.md`: **Read-Aloud**, **Model**, **Speech Engine**, **Voice**) and persistence/IPC coverage. Existing tests and legacy settings JSON will inherit `false` via Zod default.

### Interaction with worker readiness

Current startup order in `apps/desktop/src/main/index.ts`:

1. `WorkerManager.start()` is awaited **before** `AppController` is constructed; it polls `/health` until ready (or fails startup) (`worker-manager.ts`).
2. `AppController` is constructed with the inference worker client and adapters; `initialize()` registers hotkeys, starts coordinators, subscribes to model events, and calls `refreshWorker()` (health + providers + permissions).
3. `TTSQueueCoordinator.ensureTtsModelReady()` reads current `tts` settings, checks `health.active_tts`, and if the active TTS provider/model is not the selected ready pair calls `workerClient.loadModel({ kind: "tts", provider_id, model_id, config: { ...providerConfig, expressiveness } })`. `speakText()` already awaits this method before `workerClient.speak(...)`.

Therefore, when `bootstrapApplication()` reaches `AppController.initialize()`, the worker is already reachable; preload does not need new worker-readiness logic. Recommended startup behavior:

- After model event subscription and hotkey registration in/near `AppController.initialize()`, if `settings.general.preloadReadAloudModel` is true, start the preload **without awaiting it in `bootstrapApplication()`** (fire-and-forget with local catch/log; do not set the Overlay Pill to error for a background failure). Hotkey registration, tray creation, overlay creation, and window display must not wait on model weights loading.
- Reuse the same config construction as `ensureTtsModelReady()` (provider config + expressiveness) so a later first `speakSelection()` does not trigger a second load with different options.
- **Coalesce concurrent loads:** add a single-flight promise in `TTSQueueCoordinator` keyed by `providerId`/`modelId` so preload and a fast `Option+Fn` press `speakSelection()` share one `ensureTtsModelReady()`/`loadModel` call. Without this, `ensureTtsModelReady()` can call `loadModel` while the first load is still in flight; the inference lifecycle serializes installed-model loads under `self._locks[kind]` and the second call unloads/reloads the target provider (`lifecycle.py`). Clear the promise on failure so later speech retries.
- **Model-not-installed caveat:** `loadModel` in the inference worker starts a background download if the selected Model is not installed and returns `state: "downloading"` rather than waiting for readiness; `speak` requires `get_active_tts()` to be ready and otherwise returns HTTP 409 “No TTS model is currently loaded.” Thus enabling preload guarantees immediate response for an **installed** selected Model; if the selected Model must be downloaded, preload starts the download (with existing `model_download_progress` events shown in Settings) but the shortcut may still not be immediately usable until the model becomes ready. Decide/document copy accordingly (or have the preload path wait for model-ready events before marking ready; do not block app launch).
- If preload fails, model health/events and subsequent lazy `ensureTtsModelReady()` on speak retry remain authoritative; do not persist an error state that blocks future speech. Toggling the setting at runtime should not unexpectedly unload the model; if enabling it while running, triggering preload once is optional but should stay idempotent and share the single-flight promise.

---

## Implementation Issues Suggested by This Research

1. Add `Option+Fn` hotkey helper (Swift listen-only flagsChanged event tap, JSON stdout protocol) behind `DarwinHotkeyAdapter`, split routing from Electron `globalShortcut`, keep `Option+S` fallback, registration result reporting + Settings warning/guidance, dispose/restart handling.
2. Update selection capture helper/design for Fn: wait for Option+Fn release with bounded timeout, private `CGEventSource` with only `.maskCommand`, full `NSPasteboardItem` preservation, structured statuses, Electron/Chromium AX handling; wire `DarwinSelectionCaptureAdapter`.
3. Extend permissions/helper checks for Input Monitoring and PostEvent (silent preflight + explicit user-initiated requests/settings links), preserve TCC inheritance via direct child spawn, signing/packaging steps.
4. Add `preloadReadAloudModel` General setting (default off), Settings toggle, single-flight preload at startup after worker ready/model-events subscription, deterministic tests for hotkey lifecycle/interrupt/no-selection/preload coalescing in mock mode.

## References

### Primary Electron (`34.5.8`)
- [Electron Accelerator docs (`docs/api/accelerator.md`)](https://github.com/electron/electron/blob/v34.5.8/docs/api/accelerator.md)
- [Electron `globalShortcut` docs (`docs/api/global-shortcut.md`)](https://github.com/electron/electron/blob/v34.5.8/docs/api/global-shortcut.md)
- [Electron Keyboard Shortcuts tutorial (`docs/tutorial/keyboard-shortcuts.md`)](https://github.com/electron/electron/blob/v34.5.8/docs/tutorial/keyboard-shortcuts.md)
- [Electron `systemPreferences` docs (`docs/api/system-preferences.md`)](https://github.com/electron/electron/blob/v34.5.8/docs/api/system-preferences.md)
- [Electron Accessibility guide (`AXManualAccessibility`)](https://github.com/electron/electron/blob/v34.5.8/docs/tutorial/accessibility.md)
- Electron source: [`accelerator_util.cc`](https://github.com/electron/electron/blob/v34.5.8/shell/browser/ui/accelerator_util.cc), [`keyboard_util.cc`](https://github.com/electron/electron/blob/v34.5.8/shell/common/keyboard_util.cc), [`accelerator_converter.cc`](https://github.com/electron/electron/blob/v34.5.8/shell/common/gin_converters/accelerator_converter.cc), [`electron_api_global_shortcut.cc`](https://github.com/electron/electron/blob/v34.5.8/shell/browser/api/electron_api_global_shortcut.cc), [`api-global-shortcut-spec.ts`](https://github.com/electron/electron/blob/v34.5.8/spec/api-global-shortcut-spec.ts)
- [electron/electron#16714 — Fn/Caps Lock global shortcut request; Fn rejected because not supported by Chrome](https://github.com/electron/electron/issues/16714)
- [electron/electron#19747 — macOS non-QWERTY globalShortcut bug](https://github.com/electron/electron/issues/19747)

### Primary Apple Documentation / SDK Headers
- [`AXUIElement`](https://developer.apple.com/documentation/applicationservices/axuielement) and [`AXIsProcessTrustedWithOptions(_:)`](https://developer.apple.com/documentation/applicationservices/1459186-axisprocesstrustedwithoptions)
- [`CGEvent.tapCreate`](https://developer.apple.com/documentation/coregraphics/cgevent/1454426-tapcreate), [`CGPreflightListenEventAccess()`](https://developer.apple.com/documentation/coregraphics/cgpreflightlisteneventaccess()), [`CGRequestListenEventAccess()`](https://developer.apple.com/documentation/coregraphics/cgrequestlisteneventaccess()), [`CGPreflightPostEventAccess()`](https://developer.apple.com/documentation/coregraphics/cgpreflightposteventaccess()), [`CGRequestPostEventAccess()`](https://developer.apple.com/documentation/coregraphics/cgrequestposteventaccess())
- [`CGEventSourceStateID.privateState`](https://developer.apple.com/documentation/coregraphics/cgeventsourcestateid/privatestate)
- [`NSEvent.addGlobalMonitorForEvents(matching:handler:)`](https://developer.apple.com/documentation/appkit/nsevent/addglobalmonitorforevents(matching:handler:))
- [`NSPasteboard`](https://developer.apple.com/documentation/appkit/nspasteboard) (`pasteboardItems`, `changeCount`, `writeObjects(_:)`, `accessBehavior`)
- [WWDC19 Session 701 — Advances in macOS Security](https://developer.apple.com/videos/play/wwdc2019/701/) (Input Monitoring for listen-only event taps; Accessibility for modifying taps/synthetic events)
- Apple DTS (Quinn) forum posts on Input Monitoring vs Accessibility/CGEventTap: [thread 707680](https://developer.apple.com/forums/thread/707680), [thread 735223](https://developer.apple.com/forums/thread/735223), [thread 756510](https://developer.apple.com/forums/thread/756510)
- [Apple Support: Keyboard settings on Mac](https://support.apple.com/guide/mac-help/keyboard-settings-kbdm162/mac) (Press fn/Globe key to: Change Input Source / Show Emoji & Symbols / Start Dictation / Do Nothing)
- [Apple Support: How to use the function keys on your Mac](https://support.apple.com/en-us/102439)
- [Apple Support: Control access to Input Monitoring on Mac](https://support.apple.com/guide/mac-help/control-access-to-input-monitoring-on-mac-mchl4cedafb6/mac)
- Local installed SDK (`MacOSX.sdk`) headers checked for exact constants: `AppKit/NSEvent.h`, `AppKit/NSPasteboard.h`, `CoreGraphics/CGEvent.h`, `CoreGraphics/CGEventTypes.h`, `CoreGraphics/CGEventSource.h`, `Carbon/HIToolbox/Events.h`, `HIServices/AXUIElement.h`, `HIServices/AXAttributeConstants.h`

### Other References
- [Qt Blog: The Curious Case of the Responsible Process](https://www.qt.io/blog/the-curious-case-of-the-responsible-process) (TCC responsibility inheritance for child processes)
- [NSPasteboard.org marker conventions](http://nspasteboard.org/)
- Preserved repo research branch: `research/macos-hotkey-selection:docs/research/macos-hotkey-selection.md` (issue #48)
- Repo implementation references: `GLOSSARY.md`, `docs/adr/0001-multi-window-reading-room.md`, `docs/adr/0004-token-and-component-driven-ui.md`, `apps/desktop/src/main/adapters/interfaces.ts`, `apps/desktop/src/main/adapters/mocks.ts`, `apps/desktop/src/main/bootstrap.ts`, `apps/desktop/src/main/core/app-controller.ts`, `apps/desktop/src/main/core/tts-coordinator.ts`, `apps/desktop/src/main/core/worker-manager.ts`, `services/inference/src/tranquility_inference/core/lifecycle.py`, `services/inference/src/tranquility_inference/core/playback_queue.py`, `packages/shared/src/settings.ts`
