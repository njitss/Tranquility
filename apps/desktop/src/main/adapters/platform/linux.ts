import type { PlatformAdapterSet } from "../interfaces.js";
import {
  FakeHotkeyAdapter,
  FakeSelectionCaptureAdapter,
  InMemoryClipboardAdapter,
  MockAutostartAdapter,
  MockPermissionAdapter,
  RecordingTextInjectorAdapter,
  SyntheticAudioCaptureAdapter,
} from "../mocks.js";

/**
 * Phase 0 Linux adapter stub.
 *
 * Linux X11 vs Wayland Automation Constraints:
 * 1. Global hotkeys & hold-to-talk key release:
 *    - X11: Supported via XInput2 / uiohook-napi.
 *    - Wayland: Compositors isolate global input events by design. Global key monitoring
 *      requires the xdg-desktop-portal `org.freedesktop.portal.GlobalShortcuts` portal
 *      (which currently provides limited hold/key-up semantics across compositors) or
 *      compositor-specific bindings invoking Tranquility via CLI/IPC.
 * 2. Synthetic text injection & selection capture:
 *    - X11: Supported via XTest / uiohook / xdotool-equivalent APIs and X11 PRIMARY selection.
 *    - Wayland: Synthetic keystrokes require `org.freedesktop.portal.RemoteDesktop` / `libei`
 *      after explicit user permission grant. Reading clipboard/primary selection in the
 *      background without window focus is blocked on Wayland compositors; apps must use
 *      either the portal or a focused clipboard-paste flow.
 * 3. Floating overlay (`focusable: false`, `alwaysOnTop: true`):
 *    - X11 supports override-redirect / EWMH always-on-top windows cleanly.
 *    - Wayland leaves window placement and always-on-top stacking to the compositor;
 *      layer-shell semantics are not exposed directly by stock Electron BrowserWindow.
 */
export function createLinuxPlatformAdapters(): PlatformAdapterSet {
  return {
    hotkeys: new FakeHotkeyAdapter(),
    textInjector: new RecordingTextInjectorAdapter(),
    selectionCapture: new FakeSelectionCaptureAdapter(),
    clipboard: new InMemoryClipboardAdapter(),
    audioCapture: new SyntheticAudioCaptureAdapter(),
    permissions: new MockPermissionAdapter(),
    autostart: new MockAutostartAdapter(),
  };
}
