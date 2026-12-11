# macOS Global Hotkey & Selected-Text Capture in Electron

## Summary

For `apps/desktop/src/main/adapters/platform/darwin.ts` (Electron `^34.2.0`), the smallest, highest-reliability design splits hotkey registration from selected-text capture:

1. **Global Hotkey (`Read-Aloud` / `speak_selection`, default `Alt+S` / `Option+S`):** Use Electron's built-in [`globalShortcut`](https://www.electronjs.org/docs/latest/api/global-shortcut). It requires zero native dependencies, zero macOS privacy permissions for non-media accelerators, and cleanly consumes `Option+S` so macOS does not insert `ß` into the active app. Defer `uiohook-napi` strictly to push-to-talk **Dictation** (`hold` mode) if/when `onHotkeyUp` is implemented.
2. **Selected-Text Capture (`SelectionCaptureAdapter`):** Ship a single small compiled Swift CLI helper (~120–160 LOC, zero external dependencies, invoked via `child_process.execFile`) that tries the macOS Accessibility API (`AXUIElement` / `kAXSelectedTextAttribute`) first, and falls back to a pasteboard-preserving synthetic `Cmd+C` (`CGEvent` with `.privateState` + full `NSPasteboardItem` save/restore) when AX returns empty.
3. **Accessibility Permission (`PermissionAdapter` + **Settings**):** Poll silently via [`systemPreferences.isTrustedAccessibilityClient(false)`](https://www.electronjs.org/docs/latest/api/system-preferences#systempreferencesistrustedaccessibilityclientprompt-macos) in `checkPermissions()`. Only call `isTrustedAccessibilityClient(true)` and/or open `x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility` via `shell.openExternal` from an explicit user action in **Settings**.

---

## 1. Global Hotkey: `globalShortcut` vs. Native Event Hooks (`uiohook-napi`)

### Current Codebase Usage

In `apps/desktop/src/main/core/app-controller.ts`, Tranquility registers two bindings:
- `speak_selection` (`Alt+S`): consumed only via `onHotkeyDown` in `TtsCoordinator` (`apps/desktop/src/main/core/tts-coordinator.ts`) — a discrete trigger with no key-release semantics.
- `dictate` (`Alt+Space`): consumes both `onHotkeyDown` and `onHotkeyUp` in `DictationCoordinator` (`apps/desktop/src/main/core/dictation-coordinator.ts`) to support `"hold"` (push-to-talk) mode alongside `"toggle"` mode.

### Comparison on macOS

| Criterion | Electron `globalShortcut` | `uiohook-napi` (`libuiohook` / `CGEventTap`) |
| :--- | :--- | :--- |
| **Native surface & build** | Built into Electron; zero npm deps, zero `@electron/rebuild` | Native C++ N-API addon; requires `@electron/rebuild` per Electron ABI bump and `asarUnpack` |
| **macOS TCC permissions** | **None** for standard shortcuts like `Alt+S` (only media keys such as `MediaPlayPause` require Accessibility on macOS 10.14+, per [Electron `globalShortcut` docs](https://www.electronjs.org/docs/latest/api/global-shortcut)) | Requires **Accessibility** (and **Input Monitoring** for global keystroke taps); throws or crashes in native thread if started while untrusted |
| **Keystroke consumption** | **Swallows** the shortcut keystroke cleanly — pressing `Option+S` does not type `ß` into the focused app | Passive observer — does **not** swallow the keystroke unless replaced with a custom event-modifying `CGEventTap` |
| **`keyup` (hold/release) support** | **None** (`keydown` only, per [Electron `globalShortcut` docs](https://www.electronjs.org/docs/latest/api/global-shortcut)) | Full `keydown` and `keyup` events |
| **Conflict handling** | `globalShortcut.register()` returns `false` silently if another app or macOS owns the accelerator | Fires alongside other apps; cannot detect OS-level ownership conflicts |
| **Known macOS quirks** | Non-QWERTY layout registration bug ([`electron/electron#19747`](https://github.com/electron/electron/issues/19747)) | Must guard `uIOhook.start()` behind permission check and `try/catch` |

### Recommendation

- **Use `globalShortcut` for `speak_selection` (**Read-Aloud**) and any toggle-mode shortcuts.** It solves the Read-Aloud ticket with zero native build risk, zero extra permissions, and prevents `Option+S` from leaking `ß` into text fields.
- Surface a non-blocking warning in **Settings** if `globalShortcut.register()` returns `false` (accelerator conflict).
- Always call `globalShortcut.unregisterAll()` in `dispose()` / `app.on("will-quit")`.
- Do **not** pull in `uiohook-napi` for Read-Aloud. If push-to-talk `"hold"` **Dictation** later requires `onHotkeyUp`, add it strictly for `"dictate"` (or behind `activationMode === "hold"`) while keeping `"speak_selection"` on `globalShortcut`.

---

## 2. Reading Selected Text from the Frontmost macOS App

### Why Neither Pure AX Nor Pure `Cmd+C` Alone Is Enough

#### Option A: macOS Accessibility API (`AXUIElement`)

Standard flow using Apple's [Accessibility (`ApplicationServices`) API](https://developer.apple.com/documentation/applicationservices/axuielement):

1. `AXUIElementCreateSystemWide()` -> `AXUIElementCopyAttributeValue(..., kAXFocusedUIElementAttribute)` -> focused `AXUIElement`.
2. Query `kAXSelectedTextAttribute` on the focused element.
3. Fallback within AX: query `kAXSelectedTextRangeAttribute` + `kAXStringForRangeParameterizedAttribute` for elements that expose range attributes without direct `kAXSelectedTextAttribute`.
4. **Chromium / Electron target apps** (Chrome, VS Code, Slack, Obsidian, Notion): Chromium lazily initializes its macOS accessibility tree only when assistive tech requests it ([Electron Accessibility docs](https://www.electronjs.org/docs/latest/tutorial/accessibility)). Setting `"AXManualAccessibility" = true` on `AXUIElementCreateApplication(frontmostPid)` activates the tree, though the first query can race with renderer initialization.

**Strengths:** Instant (<5 ms), zero clipboard side effects, no synthetic input events, works cleanly across native AppKit/Cocoa apps (Safari, Notes, Mail, Preview, TextEdit).

**Failure modes:** Returns empty or `kAXErrorAttributeUnsupported` in several common macOS apps — GPU-rendered terminals (Kitty, Alacritty, some iTerm2 views), canvas-based web editors (Google Docs, Figma), certain PDF viewers, Java/Swing apps, and first-call races on Electron/Chromium apps.

#### Option B: Synthetic `Cmd+C` + Pasteboard Save/Restore

Works in virtually every macOS app that supports Edit -> Copy, including canvas editors, terminals, and non-AX webviews, **provided** two hazards are handled properly:

1. **Preserving non-text pasteboard types (why Electron's `clipboard` module is insufficient):**
   - In Electron v34, [`clipboard.availableFormats()`](https://www.electronjs.org/docs/latest/api/clipboard) only returns formats Electron maps to MIME types (e.g., `text/plain`, `text/html`, `text/rtf`, `image/png`) and omits arbitrary macOS UTIs such as Finder file URLs (`public.file-url`), multi-item selections, or app-specific pasteboard representations.
   - Calling `clipboard.writeBuffer(format, buf)` replaces the pasteboard with a single format, wiping multi-type items. (Electron's newer W3C `ClipboardItem` / `electron application/osclipboard` rewrite is post-v34 and still cannot replicate arbitrary multi-item `NSPasteboardItem` fidelity as cleanly as AppKit.)
   - Native [`NSPasteboard.general`](https://developer.apple.com/documentation/appkit/nspasteboard) solves this completely: snapshot `pasteboard.changeCount` and clone every `NSPasteboardItem` in `pasteboard.pasteboardItems` by copying `item.data(forType: type)` for each `type` in `item.types`, then restore via `pasteboard.clearContents()` + `pasteboard.writeObjects(savedItems)` ([`NSPasteboard.writeObjects(_:)`](https://developer.apple.com/documentation/appkit/nspasteboard/1529463-writeobjects)).
   - To avoid polluting third-party clipboard managers (Raycast, Paste, Maccy), attach [`org.nspasteboard.TransientType`](http://nspasteboard.org/) and `org.nspasteboard.AutoGeneratedType` marker types when writing transient/restored data.

2. **Modifier collision with `Option+S`:**
   - When the user presses `Option+S`, the physical `Option` key is still held down when the global shortcut callback runs.
   - Using `CGEventSource(stateID: .combinedSessionState)` inherits the live hardware modifier state and can deliver `Option+Cmd+C` instead of `Cmd+C`.
   - Using [`CGEventSource(stateID: .privateState)`](https://developer.apple.com/documentation/coregraphics/cgeventsourcestateid/privatestate) creates an isolated event state table so `CGEvent(keyboardEventSource: source, virtualKey: 0x08, keyDown: true/false)` with `flags = .maskCommand` posts a clean `Cmd+C`.

3. **Change detection (no blind sleeps, no false positives):**
   - Record `oldChangeCount = pasteboard.changeCount` before posting `Cmd+C`.
   - Poll `pasteboard.changeCount` every 10 ms up to a 150–200 ms timeout.
   - If `changeCount == oldChangeCount` at timeout, nothing was copied — return `null` without overwriting the pasteboard.
   - Only read `pasteboard.string(forType: .string)` and restore `savedItems` if `changeCount` actually incremented.

### Bridge Options in Electron on macOS

| Option | AX Support | Full `NSPasteboard` Restore | Permissions Needed | Maintenance / Ponytail Cost |
| :--- | :--- | :--- | :--- | :--- |
| **Compiled Swift CLI helper** (`execFile`) | Full (`ApplicationServices`) | Full (`NSPasteboardItem` deep copy) | Accessibility only (inherited via XNU Responsible Process) | **Lowest.** ~120–160 LOC, stdlib frameworks only, zero npm deps, zero Electron ABI rebuilds, process-isolated |
| **`osascript` / AppleScript** (`System Events`) | Poor / incomplete | No (text-only via `the clipboard`) | Accessibility **+ Automation (`AppleEvents`)** | Medium–high latency (150–300 ms), extra permission prompt, loses non-text clipboard types |
| **JXA** (`osascript -l JavaScript`) | Fragile ObjC pointer bridging | Fragile | Accessibility | Unmaintained by Apple, slow startup, poor debugging |
| **Custom Obj-C++ N-API addon** (`node-addon-api`) | Full | Full | Accessibility only | High build/packaging tax (`node-gyp`, `@electron/rebuild`, `asarUnpack`); faults can crash Electron main process |

### TCC Permission Inheritance for a Bundled Swift Helper

On macOS, `tccd` attributes TCC checks (`kTCCServiceAccessibility`) to the **XNU Responsible Process** — the parent GUI application bundle — rather than the spawned helper binary. When Electron's main process invokes the bundled Swift CLI via `child_process.execFile`, the helper inherits Tranquility's Accessibility grant automatically with no separate user prompt.

### Recommendation

Implement `DarwinSelectionCaptureAdapter` backed by a single compiled Swift binary (e.g., `apps/desktop/native/macos/tranquility-selection`, compiled with `swiftc -O` and packaged via `extraResources`):

1. Check `AXIsProcessTrusted()`; if `false`, exit cleanly with a structured status so Electron returns `null` (and **Settings** / **Overlay Pill** can prompt for Accessibility).
2. Try `AXUIElement` first (including setting `AXManualAccessibility = true` on the frontmost app PID if the initial query fails, with a short retry). If non-empty text is returned, print UTF-8 to stdout and exit immediately.
3. Otherwise, run the pasteboard-safe synthetic `Cmd+C` fallback: snapshot all `NSPasteboardItem`s + `changeCount` -> post `Cmd+C` using `CGEventSource(stateID: .privateState)` -> poll `changeCount` (10 ms interval, 150 ms cap) -> read `.string` -> restore `savedItems` with transient markers.
4. Enforce a hard timeout (~500 ms) on `execFile` in Node so a hung target app can never stall `TtsCoordinator`.

---

## 3. Detecting and Guiding macOS Accessibility Permission

### Electron API

[`systemPreferences.isTrustedAccessibilityClient(prompt: boolean)`](https://www.electronjs.org/docs/latest/api/system-preferences#systempreferencesistrustedaccessibilityclientprompt-macos) wraps Apple's [`AXIsProcessTrustedWithOptions(_:)`](https://developer.apple.com/documentation/applicationservices/1459186-axisprocesstrustedwithoptions):

- `isTrustedAccessibilityClient(false)`: pure synchronous check; returns `true` if trusted, `false` otherwise. Never shows UI.
- `isTrustedAccessibilityClient(true)`: checks trust and, if untrusted, adds the app to **System Settings -> Privacy & Security -> Accessibility** and displays the native macOS consent dialog.

### Mapping to Tranquility's `PermissionAdapter`

`packages/shared/src/ipc.ts` defines `PermissionStatus = "granted" | "denied" | "prompt"`. Because `AXIsProcessTrusted` returns only a `boolean` (macOS does not distinguish "never asked" from "explicitly denied" for Accessibility):

- In `DarwinPermissionAdapter.checkPermissions()`:
  - Call `systemPreferences.isTrustedAccessibilityClient(false)` (never `true` in `checkPermissions()` or `refreshWorker()`, so launching Tranquility never triggers an unsolicited modal).
  - Return `"granted"` when `true`, and `"prompt"` (or `"denied"` if the user already triggered the prompt in the current session) when `false`.
  - Pair with `systemPreferences.getMediaAccessStatus("microphone")` for the `microphone` field.

### Guiding the User in **Settings**

1. Add a dedicated IPC action (e.g., `requestAccessibilityPermission` / `openAccessibilitySettings`) triggered only by a button in **Settings** (or when `speak_selection` runs while untrusted):
   - Call `systemPreferences.isTrustedAccessibilityClient(true)` to register Tranquility in TCC and show the OS dialog.
   - Open the Accessibility pane directly via:
     ```ts
     await shell.openExternal(
       "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
     );
     ```
     This URL scheme works on macOS Ventura (13), Sonoma (14), and Sequoia (15).
2. **Live status refresh without app restart:**
   - Re-run `refreshWorker()` on `BrowserWindow` `"focus"` (when the user switches back from System Settings) or on a lightweight 1–2 s interval while **Settings** is open and `accessibility !== "granted"`.
   - `AXIsProcessTrusted()` reflects toggles dynamically without requiring a restart for `AXUIElement` / `CGEvent` calls (unlike Screen Recording or Electron media-key hooks).
3. **Development & signing caveat:**
   - During `electron-vite dev`, TCC attributes responsibility to the parent launcher (Terminal, iTerm2, or IDE) or the unsigned `Electron.app` binary. Granting Accessibility to the dev terminal enables testing locally.
   - For packaged releases, consistent code signing (Developer ID or stable ad-hoc identity) is required so macOS does not invalidate the user's Accessibility toggle on every build.

---

## References

- [Electron `globalShortcut` API](https://www.electronjs.org/docs/latest/api/global-shortcut)
- [Electron `systemPreferences.isTrustedAccessibilityClient`](https://www.electronjs.org/docs/latest/api/system-preferences#systempreferencesistrustedaccessibilityclientprompt-macos)
- [Electron `clipboard` API](https://www.electronjs.org/docs/latest/api/clipboard)
- [Electron Accessibility Guide (`AXManualAccessibility`)](https://www.electronjs.org/docs/latest/tutorial/accessibility)
- [Electron macOS non-QWERTY `globalShortcut` issue (`electron/electron#19747`)](https://github.com/electron/electron/issues/19747)
- [Apple Developer: `AXUIElementCreateSystemWide`](https://developer.apple.com/documentation/applicationservices/1462083-axuielementcreatesystemwide)
- [Apple Developer: `AXIsProcessTrustedWithOptions`](https://developer.apple.com/documentation/applicationservices/1459186-axisprocesstrustedwithoptions)
- [Apple Developer: `NSPasteboard` (`pasteboardItems`, `changeCount`, `writeObjects(_:)`)](https://developer.apple.com/documentation/appkit/nspasteboard)
- [Apple Developer: `CGEventSourceStateID.privateState`](https://developer.apple.com/documentation/coregraphics/cgeventsourcestateid/privatestate)
- [NSPasteboard.org Marker Conventions (`TransientType`, `AutoGeneratedType`)](http://nspasteboard.org/)
