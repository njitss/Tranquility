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
 * Phase 0 Windows adapter stub.
 * Phase 1 will back hotkeys with uiohook-napi, text injection with SendInput / nut-js,
 * selection capture with UI Automation / Ctrl+C clipboard-preserving fallback,
 * and autostart via Electron app.setLoginItemSettings.
 */
export function createWin32PlatformAdapters(): PlatformAdapterSet {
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
