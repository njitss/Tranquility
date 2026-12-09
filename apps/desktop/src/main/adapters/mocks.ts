import type { PermissionStatus } from "@tranquility/shared";
import type {
  AudioCaptureAdapter,
  AudioCaptureResult,
  AutostartAdapter,
  ClipboardAdapter,
  HotkeyAction,
  HotkeyAdapter,
  HotkeyBinding,
  PermissionAdapter,
  PermissionCheckResult,
  PlatformAdapterSet,
  SelectionCaptureAdapter,
  TextInjectorAdapter,
} from "./interfaces.js";

export class FakeHotkeyAdapter implements HotkeyAdapter {
  public registeredBindings: HotkeyBinding[] = [];
  private readonly downListeners = new Set<(action: HotkeyAction) => void>();
  private readonly upListeners = new Set<(action: HotkeyAction) => void>();

  async register(bindings: HotkeyBinding[]): Promise<void> {
    this.registeredBindings = [...bindings];
  }

  async unregisterAll(): Promise<void> {
    this.registeredBindings = [];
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
    this.downListeners.clear();
    this.upListeners.clear();
  }
}

export class RecordingTextInjectorAdapter implements TextInjectorAdapter {
  public readonly injectedTexts: string[] = [];

  async injectText(text: string): Promise<void> {
    this.injectedTexts.push(text);
  }
}

export class InMemoryClipboardAdapter implements ClipboardAdapter {
  private content = "";

  async readText(): Promise<string> {
    return this.content;
  }

  async writeText(text: string): Promise<void> {
    this.content = text;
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

  async cancelCapture(): Promise<void> {
    this.capturing = false;
  }

  isCapturing(): boolean {
    return this.capturing;
  }
}

export class MockPermissionAdapter implements PermissionAdapter {
  public microphone: PermissionStatus = "granted";
  public accessibility: PermissionStatus = "granted";

  async checkPermissions(): Promise<PermissionCheckResult> {
    return {
      microphone: this.microphone,
      accessibility: this.accessibility,
    };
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
  clipboard: InMemoryClipboardAdapter;
  audioCapture: SyntheticAudioCaptureAdapter;
  permissions: MockPermissionAdapter;
  autostart: MockAutostartAdapter;
}

export function createMockAdapters(): MockAdapterSet {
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
