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
 * Phase 0 macOS adapter stub.
 * Phase 1 will back hotkeys with uiohook-napi, text injection with CGEvent / nut-js,
 * selection capture with AXUIElement / clipboard-safe Cmd+C fallback, and permissions
 * via systemPreferences.getMediaAccessStatus / isTrustedAccessibilityClient.
 */
export function createDarwinPlatformAdapters(): PlatformAdapterSet {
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
