import type {
  PermissionStatus,
  TextInjectionFailureReason,
  TextInjectionResult,
} from "@tranquility/shared";
import type {
  AudioCaptureAdapter,
  AudioCaptureResult,
  AutostartAdapter,
  HotkeyAction,
  HotkeyAdapter,
  HotkeyBinding,
  HotkeyRegistrationReason,
  HotkeyRegistrationResult,
  PermissionAdapter,
  PermissionCheckResult,
  PlatformAdapterSet,
  SelectionCaptureAdapter,
  TextInjectorAdapter,
} from "./interfaces.js";

export class FakeHotkeyAdapter implements HotkeyAdapter {
  public registeredBindings: HotkeyBinding[] = [];
  public nextRegistrationResults: HotkeyRegistrationResult[] | null = null;
  public unavailableReasons: Record<string, HotkeyRegistrationReason> = {};
  private results: HotkeyRegistrationResult[] = [];
  private readonly downListeners = new Set<(action: HotkeyAction) => void>();
  private readonly upListeners = new Set<(action: HotkeyAction) => void>();
  private readonly registrationListeners = new Set<(results: HotkeyRegistrationResult[]) => void>();

  private notifyRegistrationResults(): void {
    const snapshot = this.getRegistrationResults();
    for (const listener of this.registrationListeners) {
      listener(snapshot);
    }
  }

  async register(bindings: HotkeyBinding[]): Promise<HotkeyRegistrationResult[]> {
    this.registeredBindings = [...bindings];
    if (this.nextRegistrationResults) {
      this.results = this.nextRegistrationResults.map((result) => ({ ...result }));
      this.nextRegistrationResults = null;
      this.notifyRegistrationResults();
      return this.results.map((result) => ({ ...result }));
    }
    this.results = bindings.map((binding) => {
      const configuredReason =
        this.unavailableReasons[binding.id] ?? this.unavailableReasons[binding.accelerator];
      const reason =
        binding.action === "dictate" &&
        binding.requiresRelease === false &&
        (configuredReason === "input-monitoring" || configuredReason === "helper-unavailable")
          ? undefined
          : configuredReason;
      return reason
        ? {
            id: binding.id,
            accelerator: binding.accelerator,
            action: binding.action,
            status: "unavailable" as const,
            reason,
          }
        : {
            id: binding.id,
            accelerator: binding.accelerator,
            action: binding.action,
            status: "registered" as const,
          };
    });
    this.notifyRegistrationResults();
    return this.results.map((result) => ({ ...result }));
  }

  getRegistrationResults(): HotkeyRegistrationResult[] {
    return this.results.map((result) => ({ ...result }));
  }

  setRegistrationResults(results: HotkeyRegistrationResult[]): void {
    this.results = results.map((result) => ({ ...result }));
    this.notifyRegistrationResults();
  }

  subscribeToRegistrationResults(
    listener: (results: HotkeyRegistrationResult[]) => void,
  ): () => void {
    this.registrationListeners.add(listener);
    return () => {
      this.registrationListeners.delete(listener);
    };
  }

  onHotkeyDown(listener: (action: HotkeyAction) => void): () => void {
    this.downListeners.add(listener);
    return () => this.downListeners.delete(listener);
  }

  onHotkeyUp(listener: (action: HotkeyAction) => void): () => void {
    this.upListeners.add(listener);
    return () => this.upListeners.delete(listener);
  }

  triggerDown(action: HotkeyAction): void {
    for (const listener of this.downListeners) {
      listener(action);
    }
  }

  triggerUp(action: HotkeyAction): void {
    for (const listener of this.upListeners) {
      listener(action);
    }
  }

  async dispose(): Promise<void> {
    this.registeredBindings = [];
    this.results = [];
    this.downListeners.clear();
    this.upListeners.clear();
    this.registrationListeners.clear();
  }
}

export class RecordingTextInjectorAdapter implements TextInjectorAdapter {
  public readonly injectedTexts: string[] = [];
  public nextResult: TextInjectionResult = { status: "injected" };
  public failureReason: TextInjectionFailureReason | null = null;

  async injectText(text: string): Promise<TextInjectionResult> {
    this.injectedTexts.push(text);
    if (this.failureReason) {
      return { status: "failed", reason: this.failureReason };
    }
    return this.nextResult;
  }
}

export class FakeSelectionCaptureAdapter implements SelectionCaptureAdapter {
  public nextSelection: string | null = "Selected sample text from Tranquility.";

  async captureSelectedText(): Promise<string | null> {
    return this.nextSelection;
  }
}

export class SyntheticAudioCaptureAdapter implements AudioCaptureAdapter {
  private capturing = false;
  public sampleRate = 16000;
  public nextPcmBytes = new Uint8Array(640);

  async startCapture(): Promise<void> {
    this.capturing = true;
  }

  async stopCapture(): Promise<AudioCaptureResult> {
    this.capturing = false;
    return {
      pcmBytes: this.nextPcmBytes,
      sampleRate: this.sampleRate,
      durationMs: Math.max(
        1,
        Math.round((this.nextPcmBytes.byteLength / 2 / this.sampleRate) * 1000),
      ),
    };
  }

  isCapturing(): boolean {
    return this.capturing;
  }
}

export class MockPermissionAdapter implements PermissionAdapter {
  public microphone: PermissionStatus = "granted";
  public accessibility: PermissionStatus = "granted";
  public speechRecognition: PermissionStatus = "granted";
  public inputMonitoring: PermissionStatus = "granted";
  public postEvent: PermissionStatus = "granted";
  public nextRequestedMicrophone?: PermissionStatus;
  public nextRequestedAccessibility?: PermissionStatus;
  public nextRequestedInputMonitoring?: PermissionStatus;
  public nextRequestedSpeechRecognition?: PermissionStatus;

  async checkPermissions(): Promise<PermissionCheckResult> {
    return {
      microphone: this.microphone,
      accessibility: this.accessibility,
      speechRecognition: this.speechRecognition,
      inputMonitoring: this.inputMonitoring,
      postEvent: this.postEvent,
    };
  }

  async requestMicrophonePermission(): Promise<PermissionStatus> {
    if (this.nextRequestedMicrophone !== undefined) {
      this.microphone = this.nextRequestedMicrophone;
      this.nextRequestedMicrophone = undefined;
    }
    return this.microphone;
  }

  async requestAccessibilityPermission(): Promise<PermissionStatus> {
    if (this.nextRequestedAccessibility !== undefined) {
      this.accessibility = this.nextRequestedAccessibility;
      this.nextRequestedAccessibility = undefined;
    }
    return this.accessibility;
  }

  async requestInputMonitoringPermission(): Promise<PermissionStatus> {
    if (this.nextRequestedInputMonitoring !== undefined) {
      this.inputMonitoring = this.nextRequestedInputMonitoring;
      this.nextRequestedInputMonitoring = undefined;
    }
    return this.inputMonitoring;
  }

  async requestSpeechRecognitionPermission(): Promise<PermissionStatus> {
    if (this.nextRequestedSpeechRecognition !== undefined) {
      this.speechRecognition = this.nextRequestedSpeechRecognition;
      this.nextRequestedSpeechRecognition = undefined;
    }
    return this.speechRecognition;
  }
}

export class MockAutostartAdapter implements AutostartAdapter {
  private enabled = false;

  async isEnabled(): Promise<boolean> {
    return this.enabled;
  }

  async setEnabled(enabled: boolean): Promise<void> {
    this.enabled = enabled;
  }
}

export interface MockAdapterSet extends PlatformAdapterSet {
  hotkeys: FakeHotkeyAdapter;
  textInjector: RecordingTextInjectorAdapter;
  selectionCapture: FakeSelectionCaptureAdapter;
  audioCapture: SyntheticAudioCaptureAdapter;
  permissions: MockPermissionAdapter;
  autostart: MockAutostartAdapter;
}

export function createMockAdapters(): MockAdapterSet {
  return {
    hotkeys: new FakeHotkeyAdapter(),
    textInjector: new RecordingTextInjectorAdapter(),
    selectionCapture: new FakeSelectionCaptureAdapter(),
    audioCapture: new SyntheticAudioCaptureAdapter(),
    permissions: new MockPermissionAdapter(),
    autostart: new MockAutostartAdapter(),
  };
}
