import type {
  NowPlayingHelperRemoteCommand,
  PermissionStatus,
  ReadAloudNowPlayingState,
  TextInjectionResult,
} from "@tranquility/shared";

export type HotkeyAction = "dictate" | "speak_selection";

export interface HotkeyBinding {
  id: string;
  accelerator: string;
  action: HotkeyAction;
  requiresRelease?: boolean;
}

export type HotkeyRegistrationStatus = "registered" | "unavailable";

export type HotkeyRegistrationReason =
  | "conflict"
  | "invalid-accelerator"
  | "input-monitoring"
  | "helper-unavailable"
  | "unsupported-fn";

export interface HotkeyRegistrationResult {
  id: string;
  accelerator: string;
  action: HotkeyAction;
  status: HotkeyRegistrationStatus;
  reason?: HotkeyRegistrationReason;
}

export interface HotkeyAdapter {
  register(bindings: HotkeyBinding[]): Promise<HotkeyRegistrationResult[]>;
  getRegistrationResults?(): HotkeyRegistrationResult[];
  subscribeToRegistrationResults?(
    listener: (results: HotkeyRegistrationResult[]) => void,
  ): () => void;
  onHotkeyDown(listener: (action: HotkeyAction) => void): () => void;
  onHotkeyUp(listener: (action: HotkeyAction) => void): () => void;
  dispose(): Promise<void>;
}

export interface TextInjectorAdapter {
  injectText(text: string): Promise<TextInjectionResult>;
  dispose?(): Promise<void> | void;
}

export interface SelectionCaptureAdapter {
  captureSelectedText(): Promise<string | null>;
  dispose?(): Promise<void> | void;
}

export interface AudioCaptureResult {
  pcmBytes: Uint8Array;
  sampleRate: number;
  durationMs: number;
}

export interface AudioCaptureAdapter {
  startCapture(): Promise<void>;
  stopCapture(): Promise<AudioCaptureResult>;
  isCapturing(): boolean;
  dispose?(): Promise<void> | void;
}

export interface PermissionCheckResult {
  microphone: PermissionStatus;
  accessibility: PermissionStatus;
  speechRecognition: PermissionStatus;
  inputMonitoring: PermissionStatus;
  postEvent: PermissionStatus;
}

export interface PermissionAdapter {
  checkPermissions(): Promise<PermissionCheckResult>;
  requestMicrophonePermission(): Promise<PermissionStatus>;
  requestAccessibilityPermission(): Promise<PermissionStatus>;
  requestInputMonitoringPermission(): Promise<PermissionStatus>;
  requestSpeechRecognitionPermission(): Promise<PermissionStatus>;
  dispose?(): Promise<void> | void;
}

export interface AutostartAdapter {
  isEnabled(): Promise<boolean>;
  setEnabled(enabled: boolean): Promise<void>;
}

export type ReadAloudNowPlayingRemoteCommand = NowPlayingHelperRemoteCommand;

export interface ReadAloudNowPlayingPresentation {
  state: ReadAloudNowPlayingState;
  title: string;
  artist: string;
  ownerBookId: string | null;
}

export interface ReadAloudNowPlayingAdapter {
  start(onRemoteCommand: (command: ReadAloudNowPlayingRemoteCommand) => void): void | Promise<void>;
  update(presentation: ReadAloudNowPlayingPresentation): void;
  clear(): void;
  dispose(): void | Promise<void>;
  isAvailable?(): boolean;
  subscribeAvailability?(listener: (available: boolean) => void): () => void;
}

export interface PlatformAdapterSet {
  hotkeys: HotkeyAdapter;
  textInjector: TextInjectorAdapter;
  selectionCapture: SelectionCaptureAdapter;
  audioCapture: AudioCaptureAdapter;
  permissions: PermissionAdapter;
  autostart: AutostartAdapter;
}
