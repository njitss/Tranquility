import type { PermissionStatus } from "@tranquility/shared";

export type HotkeyAction = "dictate" | "speak_selection";

export interface HotkeyBinding {
  id: string;
  accelerator: string;
  action: HotkeyAction;
}

export interface HotkeyAdapter {
  register(bindings: HotkeyBinding[]): Promise<void>;
  unregisterAll(): Promise<void>;
  onHotkeyDown(listener: (action: HotkeyAction) => void): () => void;
  onHotkeyUp(listener: (action: HotkeyAction) => void): () => void;
  dispose(): Promise<void>;
}

export interface TextInjectorAdapter {
  injectText(text: string): Promise<void>;
}

export interface SelectionCaptureAdapter {
  captureSelectedText(): Promise<string | null>;
}

export interface ClipboardAdapter {
  readText(): Promise<string>;
  writeText(text: string): Promise<void>;
}

export interface AudioCaptureResult {
  pcmBytes: Uint8Array;
  sampleRate: number;
  durationMs: number;
}

export interface AudioCaptureAdapter {
  startCapture(): Promise<void>;
  stopCapture(): Promise<AudioCaptureResult>;
  cancelCapture(): Promise<void>;
  isCapturing(): boolean;
}

export interface PermissionCheckResult {
  microphone: PermissionStatus;
  accessibility: PermissionStatus;
}

export interface PermissionAdapter {
  checkPermissions(): Promise<PermissionCheckResult>;
}

export interface AutostartAdapter {
  isEnabled(): Promise<boolean>;
  setEnabled(enabled: boolean): Promise<void>;
}

export interface PlatformAdapterSet {
  hotkeys: HotkeyAdapter;
  textInjector: TextInjectorAdapter;
  selectionCapture: SelectionCaptureAdapter;
  clipboard: ClipboardAdapter;
  audioCapture: AudioCaptureAdapter;
  permissions: PermissionAdapter;
  autostart: AutostartAdapter;
}
