import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import {
  DICTATION_PROTOCOL_VERSION,
  type DictationEngine,
  DictationEngineError,
  type DictationEngineStartRequest,
  DictationEngineStartRequestSchema,
  type DictationEngineStatus,
  DictationEngineStatusSchema,
  type DictationErrorCode,
  type DictationHelperCapabilitiesEvent,
  DictationHelperCapabilitiesEventSchema,
  DictationHelperInjectResultSchema,
  DictationHelperPrepareEventSchema,
  DictationHelperSessionEventSchema,
  DictationHelperSpeechAuthorizationResultSchema,
  type DictationLanguageAssetStatus,
  type DictationPrepareRequest,
  type DictationStopResult,
  type DictationUnavailableReason,
  NOW_PLAYING_PROTOCOL_VERSION,
  type NowPlayingHelperCommand,
  NowPlayingHelperEventSchema,
  type PermissionStatus,
  type TextInjectionResult,
} from "@tranquility/shared";
import type {
  HotkeyAction,
  HotkeyAdapter,
  HotkeyBinding,
  HotkeyRegistrationReason,
  HotkeyRegistrationResult,
  PermissionAdapter,
  PermissionCheckResult,
  ReadAloudNowPlayingAdapter,
  ReadAloudNowPlayingPresentation,
  ReadAloudNowPlayingRemoteCommand,
} from "../interfaces.js";

export const ACCESSIBILITY_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";
export const INPUT_MONITORING_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent";
export const MICROPHONE_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";
export const SPEECH_RECOGNITION_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition";

export interface DarwinSystemPreferencesPort {
  getMediaAccessStatus(mediaType: "microphone"): string;
  askForMediaAccess(mediaType: "microphone"): Promise<boolean>;
  isTrustedAccessibilityClient(prompt: boolean): boolean;
}

export interface DarwinShellPort {
  openExternal(url: string): Promise<void> | void;
}

export interface DarwinPermissionAdapterOptions {
  helperPath: string;
  systemPreferences: DarwinSystemPreferencesPort;
  shell: DarwinShellPort;
  spawnFn?: typeof spawn;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

interface HelperPermissionCheck {
  accessibility: boolean;
  inputMonitoring: boolean;
  postEvent: boolean;
}

function mapMediaAccessStatus(status: string): PermissionStatus {
  if (status === "granted") {
    return "granted";
  }
  if (status === "denied" || status === "restricted") {
    return "denied";
  }
  return "prompt";
}

function mapHelperSpeechStatus(
  status: "granted" | "denied" | "prompt" | "restricted",
): PermissionStatus {
  if (status === "granted") {
    return "granted";
  }
  if (status === "denied" || status === "restricted") {
    return "denied";
  }
  return "prompt";
}

function parseHelperPermissionCheck(raw: string): HelperPermissionCheck | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const payload = parsed as Record<string, unknown>;
  if (
    typeof payload.accessibility !== "boolean" ||
    typeof payload.inputMonitoring !== "boolean" ||
    typeof payload.postEvent !== "boolean"
  ) {
    return null;
  }
  return {
    accessibility: payload.accessibility,
    inputMonitoring: payload.inputMonitoring,
    postEvent: payload.postEvent,
  };
}

export class DarwinPermissionAdapter implements PermissionAdapter {
  private readonly helperPath: string;
  private readonly systemPreferences: DarwinSystemPreferencesPort;
  private readonly shell: DarwinShellPort;
  private readonly spawnFn: typeof spawn;
  private readonly timeoutMs: number;
  private readonly speechRequestTimeoutMs: number;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly activeChildren = new Set<ChildProcess>();
  private disposePromise: Promise<void> | null = null;

  constructor(options: DarwinPermissionAdapterOptions) {
    this.helperPath = options.helperPath;
    this.systemPreferences = options.systemPreferences;
    this.shell = options.shell;
    this.spawnFn = options.spawnFn ?? spawn;
    this.timeoutMs = options.timeoutMs ?? 1000;
    // Explicit Speech Recognition authorization waits for the user to respond to the OS prompt.
    this.speechRequestTimeoutMs = options.timeoutMs ?? 60_000;
    this.env = options.env;
  }

  private readAccessibility(): PermissionStatus {
    return this.systemPreferences.isTrustedAccessibilityClient(false) ? "granted" : "prompt";
  }

  private checkHelper(): Promise<HelperPermissionCheck | null> {
    return new Promise((resolve) => {
      let child: ChildProcess;
      try {
        child = this.spawnFn(this.helperPath, ["check"], {
          shell: false,
          stdio: ["ignore", "pipe", "pipe"],
          env: this.env ?? process.env,
        });
      } catch {
        resolve(null);
        return;
      }
      trackActiveChild(this.activeChildren, child);

      let settled = false;
      let buffer = "";
      let timer: NodeJS.Timeout | null = null;
      const finish = (value: HelperPermissionCheck | null): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        resolve(value);
      };

      timer = setTimeout(() => {
        try {
          child.kill("SIGTERM");
        } catch {
          // Ignore already-exited helpers.
        }
        finish(null);
      }, this.timeoutMs);

      const consume = (line: string): boolean => {
        const parsed = parseHelperPermissionCheck(line.trim());
        if (!parsed) {
          return false;
        }
        finish(parsed);
        return true;
      };

      child.stdout?.on("data", (chunk: Buffer | string) => {
        if (settled) {
          return;
        }
        buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
        let newlineIndex = buffer.indexOf("\n");
        while (newlineIndex !== -1) {
          const line = buffer.slice(0, newlineIndex).replace(/\r$/, "");
          buffer = buffer.slice(newlineIndex + 1);
          if (line.trim().length > 0 && consume(line)) {
            return;
          }
          newlineIndex = buffer.indexOf("\n");
        }
      });

      child.once("error", () => {
        finish(null);
      });

      child.once("close", () => {
        if (!settled) {
          consume(buffer);
          finish(null);
        }
      });
    });
  }

  private runDictationHelper<T>(
    args: string[],
    parse: (payload: unknown) => T | null,
    timeoutMs: number,
  ): Promise<T | null> {
    return new Promise((resolve) => {
      let child: ChildProcess;
      try {
        child = this.spawnFn(this.helperPath, args, {
          shell: false,
          stdio: ["ignore", "pipe", "pipe"],
          env: this.env ?? process.env,
        });
      } catch {
        resolve(null);
        return;
      }
      trackActiveChild(this.activeChildren, child);

      let settled = false;
      let buffer = "";
      let timer: NodeJS.Timeout | null = null;
      const finish = (value: T | null): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        resolve(value);
      };

      timer = setTimeout(() => {
        try {
          child.kill("SIGTERM");
        } catch {
          // Ignore already-exited helpers.
        }
        finish(null);
      }, timeoutMs);

      const consume = (line: string): boolean => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(line.trim());
        } catch {
          return false;
        }
        const value = parse(parsed);
        if (value === null) {
          return false;
        }
        finish(value);
        return true;
      };

      child.stdout?.on("data", (chunk: Buffer | string) => {
        if (settled) {
          return;
        }
        buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
        let newlineIndex = buffer.indexOf("\n");
        while (newlineIndex !== -1) {
          const line = buffer.slice(0, newlineIndex).replace(/\r$/, "");
          buffer = buffer.slice(newlineIndex + 1);
          if (line.trim().length > 0 && consume(line)) {
            return;
          }
          newlineIndex = buffer.indexOf("\n");
        }
      });

      child.once("error", () => {
        finish(null);
      });
      child.once("close", () => {
        if (!settled) {
          if (buffer.trim().length > 0) {
            consume(buffer);
          }
          finish(null);
        }
      });
    });
  }

  private async checkSpeechRecognition(): Promise<PermissionStatus> {
    const capabilities = await this.runDictationHelper(
      ["dictation-check"],
      (payload) => {
        const parsed = DictationHelperCapabilitiesEventSchema.safeParse(payload);
        return parsed.success ? parsed.data : null;
      },
      this.timeoutMs,
    );
    return capabilities ? mapHelperSpeechStatus(capabilities.speechRecognitionStatus) : "prompt";
  }

  private async openSettings(url: string): Promise<void> {
    try {
      await this.shell.openExternal(url);
    } catch {
      // Ignore deep-link failures; the user can still open System Settings manually.
    }
  }

  async checkPermissions(): Promise<PermissionCheckResult> {
    const [helper, speechRecognition] = await Promise.all([
      this.checkHelper(),
      this.checkSpeechRecognition(),
    ]);
    const microphone = mapMediaAccessStatus(
      this.systemPreferences.getMediaAccessStatus("microphone"),
    );
    const accessibility = this.readAccessibility();
    return {
      microphone,
      accessibility,
      speechRecognition,
      inputMonitoring: helper?.inputMonitoring ? "granted" : "prompt",
      postEvent: helper?.postEvent ? "granted" : "prompt",
    };
  }

  async requestMicrophonePermission(): Promise<PermissionStatus> {
    const current = mapMediaAccessStatus(this.systemPreferences.getMediaAccessStatus("microphone"));
    if (current === "granted") {
      return current;
    }
    if (current === "denied") {
      await this.openSettings(MICROPHONE_SETTINGS_URL);
      return current;
    }
    const allowed = await this.systemPreferences.askForMediaAccess("microphone");
    return allowed ? "granted" : "denied";
  }

  async requestAccessibilityPermission(): Promise<PermissionStatus> {
    const current = this.readAccessibility();
    if (current === "granted") {
      await this.openSettings(ACCESSIBILITY_SETTINGS_URL);
      return "granted";
    }
    this.systemPreferences.isTrustedAccessibilityClient(true);
    return this.readAccessibility();
  }

  async requestInputMonitoringPermission(): Promise<PermissionStatus> {
    const helper = await this.checkHelper();
    const current: PermissionStatus = helper?.inputMonitoring ? "granted" : "prompt";
    if (current !== "granted") {
      await this.openSettings(INPUT_MONITORING_SETTINGS_URL);
    }
    return current;
  }

  async requestSpeechRecognitionPermission(): Promise<PermissionStatus> {
    const result = await this.runDictationHelper(
      ["dictation-request-speech"],
      (payload) => {
        const parsed = DictationHelperSpeechAuthorizationResultSchema.safeParse(payload);
        return parsed.success ? parsed.data : null;
      },
      this.speechRequestTimeoutMs,
    );
    if (!result) {
      await this.openSettings(SPEECH_RECOGNITION_SETTINGS_URL);
      return "prompt";
    }
    if (result.status === "denied") {
      await this.openSettings(SPEECH_RECOGNITION_SETTINGS_URL);
      return "denied";
    }
    return "granted";
  }

  dispose(): Promise<void> {
    if (this.disposePromise) {
      return this.disposePromise;
    }
    this.disposePromise = disposeActiveChildren(this.activeChildren);
    return this.disposePromise;
  }
}

export interface GlobalShortcutPort {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export interface DarwinHotkeyAdapterOptions {
  helperPath: string;
  globalShortcut?: GlobalShortcutPort;
  spawnFn?: typeof spawn;
  readyTimeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

type HelperOutcome =
  | { status: "registered" }
  | { status: "unavailable"; reason: HotkeyRegistrationReason };

function isFnAccelerator(accelerator: string): boolean {
  return accelerator.split("+").some((token) => {
    const normalized = token.trim().toLowerCase();
    return normalized === "fn" || normalized === "globe";
  });
}

function isSupportedFnAccelerator(accelerator: string): boolean {
  const tokens = accelerator
    .split("+")
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length !== 2) {
    return false;
  }
  const hasFn = tokens.includes("fn");
  const hasOption = tokens.includes("option") || tokens.includes("alt");
  return hasFn && hasOption;
}

function unavailable(
  binding: HotkeyBinding,
  reason: HotkeyRegistrationReason,
): HotkeyRegistrationResult {
  return {
    id: binding.id,
    accelerator: binding.accelerator,
    action: binding.action,
    status: "unavailable",
    reason,
  };
}

function registered(binding: HotkeyBinding): HotkeyRegistrationResult {
  return {
    id: binding.id,
    accelerator: binding.accelerator,
    action: binding.action,
    status: "registered",
  };
}

function mapHelperErrorReason(raw: unknown): HotkeyRegistrationReason {
  if (raw === "input-monitoring" || raw === "unsupported-fn" || raw === "helper-unavailable") {
    return raw;
  }
  return "helper-unavailable";
}

function isReleaseDependentBinding(binding: HotkeyBinding): boolean {
  return binding.action === "dictate" && binding.requiresRelease !== false;
}

function requiresReleaseObservation(binding: HotkeyBinding): boolean {
  if (binding.action === "dictate") {
    return binding.requiresRelease !== false;
  }
  return true;
}

export class DarwinHotkeyAdapter implements HotkeyAdapter {
  private readonly helperPath: string;
  private readonly globalShortcut?: GlobalShortcutPort;
  private readonly spawnFn: typeof spawn;
  private readonly readyTimeoutMs: number;
  private readonly env?: NodeJS.ProcessEnv;

  private readonly downListeners = new Set<(action: HotkeyAction) => void>();
  private readonly upListeners = new Set<(action: HotkeyAction) => void>();
  private readonly registrationListeners = new Set<(results: HotkeyRegistrationResult[]) => void>();
  private ownedAccelerators: string[] = [];
  private registeredFnBindings: HotkeyBinding[] = [];
  private registeredReleaseBindings: HotkeyBinding[] = [];
  private results: HotkeyRegistrationResult[] = [];
  private helperChild: ChildProcess | null = null;
  private helperBuffer = "";
  private helperDownActions = new Set<HotkeyAction>();
  private helperUpActions = new Set<HotkeyAction>();
  private readonly heldReleaseActions = new Set<HotkeyAction>();
  private helperFailureReason: HotkeyRegistrationReason | null = null;
  private registrationGeneration = 0;

  constructor(options: DarwinHotkeyAdapterOptions) {
    this.helperPath = options.helperPath;
    this.globalShortcut = options.globalShortcut;
    this.spawnFn = options.spawnFn ?? spawn;
    this.readyTimeoutMs = options.readyTimeoutMs ?? 1500;
    this.env = options.env;
  }

  private notifyRegistrationResults(): void {
    const snapshot = this.getRegistrationResults();
    for (const listener of this.registrationListeners) {
      listener(snapshot);
    }
  }

  private emitDown(action: HotkeyAction): void {
    if (
      this.registeredReleaseBindings.some(
        (binding) => binding.action === action && isReleaseDependentBinding(binding),
      )
    ) {
      this.heldReleaseActions.add(action);
    }
    for (const listener of this.downListeners) {
      listener(action);
    }
  }

  private emitUp(action: HotkeyAction): void {
    this.heldReleaseActions.delete(action);
    for (const listener of this.upListeners) {
      listener(action);
    }
  }

  private releaseHeldReleaseActions(): void {
    const held = [...this.heldReleaseActions];
    this.heldReleaseActions.clear();
    for (const action of held) {
      this.emitUp(action);
    }
  }

  private stopHelper(): Promise<void> | null {
    const child = this.helperChild;
    this.helperChild = null;
    this.helperBuffer = "";
    this.helperDownActions.clear();
    this.helperUpActions.clear();
    if (!child) {
      return null;
    }
    if (hasChildExited(child)) {
      return Promise.resolve();
    }
    const wait = waitForChildExitBounded(child, HELPER_FORCE_KILL_MS, () => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore termination failures for already-exited helpers.
      }
    });
    try {
      child.stdin?.end();
    } catch {
      // Ignore stdin teardown failures; terminating the process still releases the tap.
    }
    try {
      child.kill("SIGTERM");
    } catch {
      // Ignore already-exited helpers.
    }
    return wait;
  }

  private releaseRegistrations(): Promise<void> {
    this.registrationGeneration += 1;
    const accelerators = this.ownedAccelerators;
    this.ownedAccelerators = [];
    for (const accelerator of accelerators) {
      try {
        this.globalShortcut?.unregister(accelerator);
      } catch {
        // Ignore unregister failures during teardown.
      }
    }
    const helperStop = this.stopHelper();
    this.registeredFnBindings = [];
    this.registeredReleaseBindings = [];
    this.heldReleaseActions.clear();
    this.helperFailureReason = null;
    this.results = [];
    return helperStop ?? Promise.resolve();
  }

  private unregisterAccelerator(accelerator: string): void {
    if (!this.ownedAccelerators.includes(accelerator)) {
      return;
    }
    this.ownedAccelerators = this.ownedAccelerators.filter((owned) => owned !== accelerator);
    try {
      this.globalShortcut?.unregister(accelerator);
    } catch {
      // Ignore unregister failures during teardown.
    }
  }

  private unregisterReleaseDependentBindings(): void {
    const retained: HotkeyBinding[] = [];
    for (const binding of this.registeredReleaseBindings) {
      if (isReleaseDependentBinding(binding)) {
        this.unregisterAccelerator(binding.accelerator);
      } else {
        retained.push(binding);
      }
    }
    this.registeredReleaseBindings = retained;
    this.releaseHeldReleaseActions();
  }

  private registerOrdinary(binding: HotkeyBinding): HotkeyRegistrationResult {
    if (!this.globalShortcut) {
      return unavailable(binding, "helper-unavailable");
    }
    try {
      const accepted = this.globalShortcut.register(binding.accelerator, () => {
        this.emitDown(binding.action);
      });
      if (!accepted) {
        return unavailable(binding, "conflict");
      }
      this.ownedAccelerators.push(binding.accelerator);
      return registered(binding);
    } catch {
      return unavailable(binding, "invalid-accelerator");
    }
  }

  private markHelperDependentBindingsUnavailable(reason: HotkeyRegistrationReason): void {
    this.results = this.results.map((result) => {
      const isFnBinding = this.registeredFnBindings.some(
        (binding) =>
          binding.id === result.id &&
          binding.accelerator === result.accelerator &&
          binding.action === result.action,
      );
      const isReleaseDependent = this.registeredReleaseBindings.some(
        (binding) =>
          isReleaseDependentBinding(binding) &&
          binding.id === result.id &&
          binding.accelerator === result.accelerator &&
          binding.action === result.action,
      );
      return isFnBinding || isReleaseDependent
        ? { ...result, status: "unavailable", reason }
        : result;
    });
    this.unregisterReleaseDependentBindings();
    this.notifyRegistrationResults();
  }

  private async registerHelperBindings(
    fnBindings: HotkeyBinding[],
    releaseBindings: HotkeyBinding[],
  ): Promise<HelperOutcome> {
    this.registeredFnBindings = [...fnBindings];
    this.registeredReleaseBindings = [...releaseBindings];
    this.helperDownActions = new Set(fnBindings.map((binding) => binding.action));
    this.helperUpActions = new Set(
      [...fnBindings, ...releaseBindings].map((binding) => binding.action),
    );
    this.helperBuffer = "";
    this.helperFailureReason = null;

    const args = [
      "hotkeys",
      ...fnBindings.flatMap((binding) => ["--binding", `${binding.action}=${binding.accelerator}`]),
      ...releaseBindings.flatMap((binding) => [
        "--release-binding",
        `${binding.action}=${binding.accelerator}`,
      ]),
    ];

    let child: ChildProcess;
    try {
      child = this.spawnFn(this.helperPath, args, {
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
        env: this.env ?? process.env,
      });
    } catch {
      return { status: "unavailable", reason: "helper-unavailable" };
    }

    this.helperChild = child;

    return new Promise<HelperOutcome>((resolve) => {
      let settled = false;
      let timer: NodeJS.Timeout | null = null;
      const finish = (outcome: HelperOutcome): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        resolve(outcome);
      };

      timer = setTimeout(() => {
        if (this.helperChild === child) {
          void this.stopHelper();
        }
        finish({ status: "unavailable", reason: "helper-unavailable" });
      }, this.readyTimeoutMs);

      const handleLine = (line: string): void => {
        if (this.helperChild !== child || line.trim().length === 0) {
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          return;
        }
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          return;
        }
        const message = parsed as Record<string, unknown>;
        if (message.type === "ready") {
          finish({ status: "registered" });
          return;
        }
        if (message.type === "error") {
          const reason = mapHelperErrorReason(message.reason);
          this.helperFailureReason = reason;
          if (!settled) {
            void this.stopHelper();
            finish({ status: "unavailable", reason });
          } else {
            this.markHelperDependentBindingsUnavailable(reason);
            void this.stopHelper();
          }
          return;
        }
        if (
          message.type === "hotkey" &&
          typeof message.action === "string" &&
          this.helperDownActions.has(message.action as HotkeyAction)
        ) {
          this.emitDown(message.action as HotkeyAction);
          return;
        }
        if (
          message.type === "hotkey-up" &&
          typeof message.action === "string" &&
          this.helperUpActions.has(message.action as HotkeyAction)
        ) {
          this.emitUp(message.action as HotkeyAction);
        }
      };

      child.stdout?.on("data", (chunk: Buffer | string) => {
        if (this.helperChild !== child) {
          return;
        }
        this.helperBuffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
        let newlineIndex = this.helperBuffer.indexOf("\n");
        while (newlineIndex !== -1) {
          const line = this.helperBuffer.slice(0, newlineIndex).replace(/\r$/, "");
          this.helperBuffer = this.helperBuffer.slice(newlineIndex + 1);
          handleLine(line);
          if (this.helperChild !== child) {
            return;
          }
          newlineIndex = this.helperBuffer.indexOf("\n");
        }
      });

      child.once("error", () => {
        if (this.helperChild !== child) {
          return;
        }
        void this.stopHelper();
        if (!settled) {
          finish({ status: "unavailable", reason: "helper-unavailable" });
        } else {
          this.markHelperDependentBindingsUnavailable(
            this.helperFailureReason ?? "helper-unavailable",
          );
        }
      });

      child.once("exit", () => {
        if (this.helperChild !== child) {
          return;
        }
        this.helperChild = null;
        this.helperBuffer = "";
        this.helperDownActions.clear();
        this.helperUpActions.clear();
        const reason = this.helperFailureReason ?? "helper-unavailable";
        if (!settled) {
          finish({ status: "unavailable", reason });
        } else {
          this.markHelperDependentBindingsUnavailable(reason);
        }
      });
    });
  }

  async register(bindings: HotkeyBinding[]): Promise<HotkeyRegistrationResult[]> {
    void this.releaseRegistrations();
    const generation = this.registrationGeneration;

    const slots: Array<HotkeyRegistrationResult | null> = new Array(bindings.length).fill(null);
    const fnBindings: HotkeyBinding[] = [];
    const releaseBindings: HotkeyBinding[] = [];
    bindings.forEach((binding, index) => {
      if (isFnAccelerator(binding.accelerator)) {
        if (isSupportedFnAccelerator(binding.accelerator)) {
          fnBindings.push(binding);
        } else {
          slots[index] = unavailable(binding, "unsupported-fn");
        }
        return;
      }
      const result = this.registerOrdinary(binding);
      slots[index] = result;
      if (result.status === "registered" && requiresReleaseObservation(binding)) {
        releaseBindings.push(binding);
      }
    });

    if (fnBindings.length > 0 || releaseBindings.length > 0) {
      const outcome = await this.registerHelperBindings(fnBindings, releaseBindings);
      const isCurrentRegistration = this.registrationGeneration === generation;
      const needsHelper = fnBindings.length > 0 || releaseBindings.some(isReleaseDependentBinding);
      const effectiveOutcome: HelperOutcome =
        outcome.status === "registered" && needsHelper && this.helperChild === null
          ? {
              status: "unavailable",
              reason: this.helperFailureReason ?? "helper-unavailable",
            }
          : outcome;
      if (effectiveOutcome.status === "unavailable") {
        if (isCurrentRegistration) {
          this.unregisterReleaseDependentBindings();
        }
        bindings.forEach((binding, index) => {
          const slot = slots[index];
          if (slot && slot.status === "registered" && isReleaseDependentBinding(binding)) {
            slots[index] = unavailable(binding, effectiveOutcome.reason);
          }
        });
      }
      bindings.forEach((binding, index) => {
        if (slots[index] !== null) {
          return;
        }
        slots[index] =
          effectiveOutcome.status === "registered"
            ? registered(binding)
            : unavailable(binding, effectiveOutcome.reason);
      });
    }

    const results = slots.filter((result): result is HotkeyRegistrationResult => result !== null);
    if (this.registrationGeneration !== generation) {
      return results.map((result) => ({ ...result }));
    }
    this.results = results;
    this.notifyRegistrationResults();
    return this.getRegistrationResults();
  }

  getRegistrationResults(): HotkeyRegistrationResult[] {
    return this.results.map((result) => ({ ...result }));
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
    return () => {
      this.downListeners.delete(listener);
    };
  }

  onHotkeyUp(listener: (action: HotkeyAction) => void): () => void {
    this.upListeners.add(listener);
    return () => {
      this.upListeners.delete(listener);
    };
  }

  async dispose(): Promise<void> {
    const hadResults = this.results.length > 0;
    const helperStop = this.releaseRegistrations();
    if (hadResults) {
      this.notifyRegistrationResults();
    }
    this.downListeners.clear();
    this.upListeners.clear();
    this.registrationListeners.clear();
    await helperStop;
  }
}

export interface DarwinNowPlayingAdapterOptions {
  helperPath: string;
  spawnFn?: typeof spawn;
  reconnectDelayMs?: number;
  readyTimeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

/**
 * Long-lived NDJSON bridge to the macOS Now Playing helper. The helper owns
 * MPNowPlayingInfoCenter/MPRemoteCommandCenter; this adapter only advertises
 * Read-Aloud state and forwards remote commands.
 */
export class DarwinNowPlayingAdapter implements ReadAloudNowPlayingAdapter {
  private readonly helperPath: string;
  private readonly spawnFn: typeof spawn;
  private readonly reconnectDelayMs: number;
  private readonly readyTimeoutMs: number;
  private readonly env?: NodeJS.ProcessEnv;

  private child: ChildProcess | null = null;
  private buffer = "";
  private ready = false;
  private disposed = false;
  private disposePromise: Promise<void> | null = null;
  private desiredPresentation: ReadAloudNowPlayingPresentation | null = null;
  private onRemoteCommand: ((command: ReadAloudNowPlayingRemoteCommand) => void) | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private readyTimer: NodeJS.Timeout | null = null;
  private readonly availabilityListeners = new Set<(available: boolean) => void>();
  private lastNotifiedAvailability = false;

  constructor(options: DarwinNowPlayingAdapterOptions) {
    this.helperPath = options.helperPath;
    this.spawnFn = options.spawnFn ?? spawn;
    this.reconnectDelayMs = options.reconnectDelayMs ?? 500;
    this.readyTimeoutMs = options.readyTimeoutMs ?? 1500;
    this.env = options.env;
  }

  start(onRemoteCommand: (command: ReadAloudNowPlayingRemoteCommand) => void): void {
    this.onRemoteCommand = onRemoteCommand;
    if (this.disposed || this.child !== null || this.reconnectTimer !== null) {
      return;
    }
    this.spawnHelper();
  }

  isAvailable(): boolean {
    return !this.disposed && this.child !== null && this.ready;
  }

  subscribeAvailability(listener: (available: boolean) => void): () => void {
    this.availabilityListeners.add(listener);
    return () => {
      this.availabilityListeners.delete(listener);
    };
  }

  private notifyAvailabilityChanged(): void {
    const available = this.isAvailable();
    if (available === this.lastNotifiedAvailability) {
      return;
    }
    this.lastNotifiedAvailability = available;
    for (const listener of [...this.availabilityListeners]) {
      try {
        listener(available);
      } catch {
        // Availability observers are best-effort and must not affect helper state.
      }
    }
  }

  update(presentation: ReadAloudNowPlayingPresentation): void {
    if (this.disposed) {
      return;
    }
    this.desiredPresentation = { ...presentation };
    if (this.ready) {
      this.writeCommand({
        type: "update",
        protocolVersion: NOW_PLAYING_PROTOCOL_VERSION,
        ...presentation,
      });
    }
  }

  clear(): void {
    if (this.disposed) {
      return;
    }
    this.desiredPresentation = null;
    if (this.ready) {
      this.writeCommand({ type: "clear", protocolVersion: NOW_PLAYING_PROTOCOL_VERSION });
    }
  }

  private writeCommand(command: NowPlayingHelperCommand): void {
    const stdin = this.child?.stdin;
    if (!stdin) {
      return;
    }
    try {
      stdin.write(`${JSON.stringify(command)}\n`);
    } catch {
      // Helper teardown races are recovered by reconnection.
    }
  }

  private clearReadyTimer(): void {
    if (this.readyTimer !== null) {
      clearTimeout(this.readyTimer);
      this.readyTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer !== null) {
      return;
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed && this.child === null) {
        this.spawnHelper();
      }
    }, this.reconnectDelayMs);
    this.reconnectTimer.unref?.();
  }

  private detachChild(child: ChildProcess): void {
    if (this.child !== child) {
      return;
    }
    this.child = null;
    this.ready = false;
    this.buffer = "";
    this.clearReadyTimer();
    this.notifyAvailabilityChanged();
  }

  private handleChildExit(child: ChildProcess): void {
    if (this.child !== child) {
      return;
    }
    this.detachChild(child);
    this.scheduleReconnect();
  }

  private spawnHelper(): void {
    if (this.disposed || this.child !== null) {
      return;
    }
    let child: ChildProcess;
    try {
      child = this.spawnFn(this.helperPath, ["now-playing"], {
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
        env: this.env ?? process.env,
      });
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.child = child;
    this.ready = false;
    this.buffer = "";

    const readyTimer = setTimeout(() => {
      if (this.child !== child || this.ready) {
        return;
      }
      this.detachChild(child);
      try {
        child.stdin?.end();
      } catch {
        // Ignore stdin teardown failures.
      }
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore already-exited helpers.
      }
      this.scheduleReconnect();
    }, this.readyTimeoutMs);
    readyTimer.unref?.();
    this.readyTimer = readyTimer;

    const handleLine = (line: string): void => {
      if (this.child !== child || line.trim().length === 0) {
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        return;
      }
      const event = NowPlayingHelperEventSchema.safeParse(parsed);
      if (!event.success) {
        return;
      }
      const value = event.data;
      if (value.type === "ready") {
        if (this.ready) {
          return;
        }
        this.ready = true;
        this.clearReadyTimer();
        this.notifyAvailabilityChanged();
        if (this.desiredPresentation) {
          this.writeCommand({
            type: "update",
            protocolVersion: NOW_PLAYING_PROTOCOL_VERSION,
            ...this.desiredPresentation,
          });
        }
        return;
      }
      if (value.type === "remote-command") {
        if (this.ready) {
          this.onRemoteCommand?.(value.command);
        }
        return;
      }
      // Error events acknowledge malformed commands without changing state.
    };

    child.stdout?.on("data", (chunk: Buffer | string) => {
      if (this.child !== child) {
        return;
      }
      this.buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      let newlineIndex = this.buffer.indexOf("\n");
      while (newlineIndex !== -1) {
        const line = this.buffer.slice(0, newlineIndex).replace(/\r$/, "");
        this.buffer = this.buffer.slice(newlineIndex + 1);
        handleLine(line);
        if (this.child !== child) {
          return;
        }
        newlineIndex = this.buffer.indexOf("\n");
      }
    });

    child.once("error", () => {
      this.handleChildExit(child);
    });
    child.once("exit", () => {
      this.handleChildExit(child);
    });
    child.once("close", () => {
      this.handleChildExit(child);
    });
  }

  dispose(): Promise<void> {
    if (this.disposePromise) {
      return this.disposePromise;
    }
    this.disposed = true;
    this.clearReconnectTimer();
    this.clearReadyTimer();
    const child = this.child;
    this.child = null;
    this.ready = false;
    this.buffer = "";
    this.desiredPresentation = null;
    this.onRemoteCommand = null;
    this.notifyAvailabilityChanged();
    this.availabilityListeners.clear();
    if (!child) {
      this.disposePromise = Promise.resolve();
      return this.disposePromise;
    }
    const wait = hasChildExited(child)
      ? Promise.resolve()
      : waitForChildExitBounded(child, HELPER_FORCE_KILL_MS, () => {
          try {
            child.kill("SIGKILL");
          } catch {
            // Ignore termination failures for already-exited helpers.
          }
        });
    try {
      child.stdin?.write(
        `${JSON.stringify({
          type: "clear",
          protocolVersion: NOW_PLAYING_PROTOCOL_VERSION,
        })}\n`,
      );
    } catch {
      // Best-effort Now Playing release during teardown.
    }
    try {
      child.stdin?.end();
    } catch {
      // Ignore stdin teardown failures.
    }
    try {
      child.kill("SIGTERM");
    } catch {
      // Ignore already-exited helpers.
    }
    this.disposePromise = wait.then(() => undefined);
    return this.disposePromise;
  }
}

export type SelectionCaptureErrorCode =
  | "permission-denied"
  | "capture-failed"
  | "timeout"
  | "helper-unavailable";

export class SelectionCaptureError extends Error {
  public readonly code: SelectionCaptureErrorCode;
  public readonly missing?: string[];

  constructor(
    code: SelectionCaptureErrorCode,
    message: string,
    options: { missing?: string[] } = {},
  ) {
    super(message);
    this.name = "SelectionCaptureError";
    this.code = code;
    if (options.missing) {
      this.missing = [...options.missing];
    }
  }
}

export interface DarwinSelectionCaptureAdapterOptions {
  helperPath: string;
  spawnFn?: typeof spawn;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

export class DarwinSelectionCaptureAdapter {
  private readonly helperPath: string;
  private readonly spawnFn: typeof spawn;
  private readonly timeoutMs: number;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly activeChildren = new Set<ChildProcess>();
  private disposePromise: Promise<void> | null = null;

  constructor(options: DarwinSelectionCaptureAdapterOptions) {
    this.helperPath = options.helperPath;
    this.spawnFn = options.spawnFn ?? spawn;
    // Helper capture worst-case internal budget is ~330ms (release wait + AX retries + pasteboard
    // wait), so leave ample headroom before SIGTERM to let pasteboard restoration finish.
    this.timeoutMs = options.timeoutMs ?? 2000;
    this.env = options.env;
  }

  captureSelectedText(): Promise<string | null> {
    return new Promise((resolve, reject) => {
      let child: ChildProcess;
      try {
        child = this.spawnFn(this.helperPath, ["capture"], {
          shell: false,
          stdio: ["ignore", "pipe", "pipe"],
          env: this.env ?? process.env,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        reject(
          new SelectionCaptureError(
            "helper-unavailable",
            `Selection capture helper unavailable: ${message}`,
          ),
        );
        return;
      }
      trackActiveChild(this.activeChildren, child);

      let settled = false;
      let buffer = "";
      let stderrTail = "";
      let timer: NodeJS.Timeout | null = null;

      const settleResolve = (value: string | null): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        resolve(value);
      };

      const settleReject = (error: SelectionCaptureError): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        reject(error);
      };

      const handleLine = (line: string): void => {
        if (settled) {
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          settleReject(
            new SelectionCaptureError(
              "capture-failed",
              `Selection capture helper returned invalid output: ${line}`,
            ),
          );
          return;
        }
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          settleReject(
            new SelectionCaptureError(
              "capture-failed",
              "Selection capture helper returned an invalid status payload.",
            ),
          );
          return;
        }
        const payload = parsed as Record<string, unknown>;
        switch (payload.status) {
          case "ok": {
            const text = payload.text;
            settleResolve(typeof text === "string" ? text : null);
            return;
          }
          case "no-selection":
            settleResolve(null);
            return;
          case "permission-denied": {
            const missing = Array.isArray(payload.missing)
              ? payload.missing.filter((value): value is string => typeof value === "string")
              : [];
            const suffix = missing.length > 0 ? ` (${missing.join(", ")})` : "";
            settleReject(
              new SelectionCaptureError(
                "permission-denied",
                `Selection capture permission denied${suffix}`,
                { missing },
              ),
            );
            return;
          }
          case "capture-failed": {
            const message =
              typeof payload.message === "string" && payload.message.length > 0
                ? payload.message
                : "Selection capture failed.";
            settleReject(new SelectionCaptureError("capture-failed", message));
            return;
          }
          default:
            settleReject(
              new SelectionCaptureError(
                "capture-failed",
                `Selection capture helper returned unknown status: ${String(payload.status)}`,
              ),
            );
        }
      };

      child.stdout?.on("data", (chunk: Buffer | string) => {
        if (settled) {
          return;
        }
        buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
        let newlineIndex = buffer.indexOf("\n");
        while (newlineIndex !== -1) {
          const line = buffer.slice(0, newlineIndex).replace(/\r$/, "").trim();
          buffer = buffer.slice(newlineIndex + 1);
          if (line.length > 0) {
            handleLine(line);
            if (settled) {
              return;
            }
          }
          newlineIndex = buffer.indexOf("\n");
        }
      });

      child.stderr?.on("data", (chunk: Buffer | string) => {
        if (settled) {
          return;
        }
        stderrTail = (
          stderrTail + (typeof chunk === "string" ? chunk : chunk.toString("utf8"))
        ).slice(-500);
      });

      child.once("error", (error: Error) => {
        settleReject(
          new SelectionCaptureError(
            "helper-unavailable",
            `Selection capture helper unavailable: ${error.message}`,
          ),
        );
      });

      child.once("exit", (code, signal) => {
        if (settled) {
          return;
        }
        const line = buffer.trim();
        if (line.length > 0) {
          handleLine(line);
          if (settled) {
            return;
          }
        }
        const detail = stderrTail.trim();
        const exitDescription =
          code !== null ? `code ${code}` : signal ? `signal ${signal}` : "an unknown status";
        settleReject(
          new SelectionCaptureError(
            "capture-failed",
            `Selection capture helper exited with ${exitDescription}${detail ? `: ${detail}` : ""}`,
          ),
        );
      });

      timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settleReject(
          new SelectionCaptureError(
            "timeout",
            `Selection capture timed out after ${this.timeoutMs}ms.`,
          ),
        );
        try {
          child.kill("SIGTERM");
        } catch {
          // Ignore already-exited helpers.
        }
      }, this.timeoutMs);
    });
  }

  dispose(): Promise<void> {
    if (this.disposePromise) {
      return this.disposePromise;
    }
    this.disposePromise = disposeActiveChildren(this.activeChildren);
    return this.disposePromise;
  }
}

export const APPLE_DICTATION_PREPARE_TIMEOUT_MS = 10 * 60_000;
// The helper's prepare cancellation fallback waits 5 s before releasing the
// reserved locale and exiting; keep the prepare force-kill grace above it.
export const APPLE_DICTATION_PREPARE_FORCE_KILL_MS = 6_000;
export const APPLE_DICTATION_READY_TIMEOUT_MS = 3000;
export const APPLE_DICTATION_FINALIZATION_TIMEOUT_MS = 5000;
export const APPLE_DICTATION_FALLBACK_AUTO_FINALIZE_MS = 55_000;
export const DARWIN_TEXT_INJECTION_TIMEOUT_MS = 3000;

const HELPER_MAX_LINE_BYTES = 64 * 1024;
const HELPER_FORCE_KILL_MS = 500;

class HelperLineReader {
  private buffer = Buffer.alloc(0);
  private discarding = false;

  constructor(private readonly onLine: (line: string) => void) {}

  push(chunk: Buffer | string): void {
    const data = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    let offset = 0;
    while (offset < data.length) {
      if (this.discarding) {
        const newline = data.indexOf(0x0a, offset);
        if (newline === -1) {
          return;
        }
        this.discarding = false;
        offset = newline + 1;
        continue;
      }
      const newline = data.indexOf(0x0a, offset);
      if (newline === -1) {
        const remaining = data.subarray(offset);
        if (this.buffer.length + remaining.length > HELPER_MAX_LINE_BYTES) {
          this.buffer = Buffer.alloc(0);
          this.discarding = true;
        } else if (this.buffer.length === 0) {
          this.buffer = Buffer.from(remaining);
        } else {
          this.buffer = Buffer.concat([this.buffer, remaining]);
        }
        return;
      }
      const segment = data.subarray(offset, newline);
      offset = newline + 1;
      if (this.buffer.length + segment.length > HELPER_MAX_LINE_BYTES) {
        this.buffer = Buffer.alloc(0);
        continue;
      }
      let lineBuffer =
        this.buffer.length === 0 ? Buffer.from(segment) : Buffer.concat([this.buffer, segment]);
      this.buffer = Buffer.alloc(0);
      if (lineBuffer.length > 0 && lineBuffer[lineBuffer.length - 1] === 0x0d) {
        lineBuffer = lineBuffer.subarray(0, lineBuffer.length - 1);
      }
      if (lineBuffer.length === 0) {
        continue;
      }
      const line = lineBuffer.toString("utf8");
      if (line.trim().length === 0) {
        continue;
      }
      this.onLine(line);
    }
  }
}

function writeHelperJsonLine(child: ChildProcess, command: unknown): boolean {
  try {
    const stdin = child.stdin;
    if (!stdin || stdin.destroyed) {
      return false;
    }
    stdin.write(`${JSON.stringify(command)}\n`);
    return true;
  } catch {
    return false;
  }
}

function endHelperStdin(child: ChildProcess): void {
  try {
    child.stdin?.end();
  } catch {
    // Ignore closed stdin handles.
  }
}

function attachHelperStdinErrorHandler(child: ChildProcess, listener: () => void): void {
  const stdin = child.stdin as
    | (NodeJS.WritableStream & {
        on?: (event: string, handler: (...args: unknown[]) => void) => unknown;
      })
    | null;
  if (stdin && typeof stdin.on === "function") {
    stdin.on("error", () => listener());
  }
}

function isChildStdoutStillOpen(child: ChildProcess): boolean {
  const stdout = child.stdout as (NodeJS.ReadableStream & { readableEnded?: boolean }) | null;
  return stdout !== null && typeof stdout.readableEnded === "boolean" && !stdout.readableEnded;
}

function hasChildExited(child: ChildProcess): boolean {
  return typeof child.exitCode === "number" || typeof child.signalCode === "string";
}

function waitForChildExitBounded(
  child: ChildProcess,
  timeoutMs: number,
  onTimeout?: () => void,
): Promise<void> {
  if (hasChildExited(child)) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      child.off("exit", finish);
      child.off("close", finish);
      child.off("error", finish);
      resolve();
    };
    timer = setTimeout(() => {
      if (settled) {
        return;
      }
      try {
        onTimeout?.();
      } catch {
        // Ignore termination failures for already-exited helpers.
      }
      finish();
    }, timeoutMs);
    child.once("exit", finish);
    child.once("close", finish);
    child.once("error", finish);
  });
}

function trackActiveChild(activeChildren: Set<ChildProcess>, child: ChildProcess): void {
  activeChildren.add(child);
  const remove = (): void => {
    activeChildren.delete(child);
  };
  child.once("exit", remove);
  child.once("close", remove);
  child.once("error", remove);
}

function disposeActiveChildren(activeChildren: Set<ChildProcess>): Promise<void> {
  const children = [...activeChildren];
  if (children.length === 0) {
    return Promise.resolve();
  }
  return Promise.all(
    children.map((child) => {
      if (hasChildExited(child)) {
        activeChildren.delete(child);
        return Promise.resolve();
      }
      const wait = waitForChildExitBounded(child, HELPER_FORCE_KILL_MS, () => {
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore termination failures for already-exited helpers.
        }
      });
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore already-exited helpers.
      }
      return wait.then(() => {
        activeChildren.delete(child);
      });
    }),
  ).then(() => undefined);
}

function killHelperBounded(
  child: ChildProcess,
  exited: () => boolean,
  onSignal?: () => void,
): void {
  if (exited()) {
    return;
  }
  try {
    onSignal?.();
    child.kill("SIGTERM");
  } catch {
    return;
  }
  if (exited()) {
    return;
  }
  const timer = setTimeout(() => {
    if (!exited()) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore already-exited helpers.
      }
    }
  }, HELPER_FORCE_KILL_MS);
  timer.unref?.();
}

function mapHelperAssetStatus(
  status: "installed" | "supported" | "downloading" | "unsupported" | "n/a",
): DictationLanguageAssetStatus {
  if (status === "supported") {
    return "downloadable";
  }
  if (status === "n/a") {
    return "unknown";
  }
  return status;
}

function normalizeSupportedLanguages(
  entries: ReadonlyArray<{
    id: string;
    label: string;
    onDevice: boolean;
    assetStatus: "installed" | "supported" | "downloading" | "unsupported" | "n/a";
  }>,
): DictationEngineStatus["supportedLanguages"] {
  const seen = new Set<string>();
  const normalized: DictationEngineStatus["supportedLanguages"] = [];
  for (const entry of entries) {
    if (!entry.onDevice || seen.has(entry.id)) {
      continue;
    }
    const assetStatus = mapHelperAssetStatus(entry.assetStatus);
    if (assetStatus === "unsupported") {
      continue;
    }
    seen.add(entry.id);
    normalized.push({
      id: entry.id,
      label: entry.label,
      onDevice: true,
      assetStatus,
    });
  }
  return normalized;
}

function deriveCapabilityReason(
  event: DictationHelperCapabilitiesEvent,
): DictationUnavailableReason | null {
  if (event.reason) {
    return event.reason;
  }
  if (!event.engineAvailable || !event.localeSupported) {
    return "locale-unsupported";
  }
  if (event.assetStatus === "unsupported") {
    return "locale-unsupported";
  }
  if (event.assetStatus === "downloading") {
    return "assets-downloading";
  }
  if (!event.localeInstalled || event.assetStatus === "supported") {
    return "assets-missing";
  }
  return null;
}

type AppleSessionTerminal =
  | { kind: "final"; result: DictationStopResult }
  | { kind: "error"; code: DictationErrorCode };

interface AppleDictationSession {
  sessionId: string;
  child: ChildProcess;
  readyPromise: Promise<void>;
  readyResolve?: () => void;
  readyReject?: (error: Error) => void;
  readySettled: boolean;
  stopCommandSent: boolean;
  stoppingPromise: Promise<DictationStopResult> | null;
  stopResolve?: (result: DictationStopResult) => void;
  stopReject?: (error: Error) => void;
  terminal: AppleSessionTerminal | null;
  intentionalClose: boolean;
  exited: boolean;
  killed: boolean;
  timers: {
    ready: NodeJS.Timeout | null;
    finalization: NodeJS.Timeout | null;
    autoFinalize: NodeJS.Timeout | null;
    forceKill: NodeJS.Timeout | null;
  };
}

interface ApplePrepareOperation {
  child: ChildProcess;
  settled: boolean;
  intentionalClose: boolean;
  exited: boolean;
  killed: boolean;
  timer: NodeJS.Timeout | null;
  forceKillTimer: NodeJS.Timeout | null;
  resolve: () => void;
  reject: (error: Error) => void;
  onProgress?: (progress: number) => void;
}

export interface AppleDictationEngineOptions {
  helperPath: string;
  getLanguage?: () => string;
  spawnFn?: typeof spawn;
  env?: NodeJS.ProcessEnv;
  readyTimeoutMs?: number;
  finalizationTimeoutMs?: number;
  fallbackAutoFinalizeMs?: number;
  checkTimeoutMs?: number;
  prepareTimeoutMs?: number;
}

export class AppleDictationEngine implements DictationEngine {
  private readonly helperPath: string;
  private readonly getLanguage: () => string;
  private readonly spawnFn: typeof spawn;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly readyTimeoutMs: number;
  private readonly finalizationTimeoutMs: number;
  private readonly fallbackAutoFinalizeMs: number;
  private readonly checkTimeoutMs: number;
  private readonly prepareTimeoutMs: number;
  private readonly statusListeners = new Set<(status: DictationEngineStatus) => void>();
  private readonly activeChildren = new Set<ChildProcess>();
  private readonly prepareChildren = new WeakSet<ChildProcess>();
  private readonly signaledChildren = new WeakSet<ChildProcess>();
  private disposePromise: Promise<void> | null = null;
  private lastApi: "speech-analyzer" | "sf-speech" | null = null;
  private session: AppleDictationSession | null = null;
  private prepareOperation: ApplePrepareOperation | null = null;
  private disposed = false;

  constructor(options: AppleDictationEngineOptions) {
    this.helperPath = options.helperPath;
    this.getLanguage = options.getLanguage ?? (() => "auto");
    this.spawnFn = options.spawnFn ?? spawn;
    this.env = options.env;
    this.readyTimeoutMs = options.readyTimeoutMs ?? APPLE_DICTATION_READY_TIMEOUT_MS;
    this.finalizationTimeoutMs =
      options.finalizationTimeoutMs ?? APPLE_DICTATION_FINALIZATION_TIMEOUT_MS;
    this.fallbackAutoFinalizeMs =
      options.fallbackAutoFinalizeMs ?? APPLE_DICTATION_FALLBACK_AUTO_FINALIZE_MS;
    this.checkTimeoutMs = options.checkTimeoutMs ?? 3000;
    this.prepareTimeoutMs = options.prepareTimeoutMs ?? APPLE_DICTATION_PREPARE_TIMEOUT_MS;
  }

  private publishStatus(status: DictationEngineStatus): void {
    for (const listener of this.statusListeners) {
      listener(status);
    }
  }

  private buildUnavailableStatus(reason: DictationUnavailableReason): DictationEngineStatus {
    const requestedLanguage = this.getLanguage() || "auto";
    return DictationEngineStatusSchema.parse({
      engine: "apple-speech",
      api: this.lastApi ?? "speech-analyzer",
      state: "unavailable",
      reason,
      requestedLanguage,
      resolvedLocale: null,
      supportedLanguages: [],
    });
  }

  private markUnavailable(reason: DictationUnavailableReason): void {
    this.publishStatus(this.buildUnavailableStatus(reason));
  }

  async getStatus(): Promise<DictationEngineStatus> {
    const language = this.getLanguage() || "auto";
    return new Promise<DictationEngineStatus>((resolve) => {
      let child: ChildProcess;
      try {
        child = this.spawnFn(this.helperPath, ["dictation-check", "--locale", language], {
          shell: false,
          stdio: ["ignore", "pipe", "pipe"],
          env: this.env ?? process.env,
        });
      } catch {
        const status = this.buildUnavailableStatus("helper-unavailable");
        this.publishStatus(status);
        resolve(status);
        return;
      }

      trackActiveChild(this.activeChildren, child);
      endHelperStdin(child);
      let settled = false;
      let exited = false;
      let timer: NodeJS.Timeout | null = null;
      const finish = (status: DictationEngineStatus, options: { kill?: boolean } = {}): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        endHelperStdin(child);
        if (options.kill) {
          killHelperBounded(
            child,
            () => exited,
            () => this.signaledChildren.add(child),
          );
        }
        if (status.api === "speech-analyzer" || status.api === "sf-speech") {
          this.lastApi = status.api;
        }
        this.publishStatus(status);
        resolve(status);
      };

      const reader = new HelperLineReader((line) => {
        if (settled) {
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          return;
        }
        const capabilities = DictationHelperCapabilitiesEventSchema.safeParse(parsed);
        if (!capabilities.success) {
          return;
        }
        const event = capabilities.data;
        const reason = deriveCapabilityReason(event);
        const status = DictationEngineStatusSchema.parse({
          engine: event.engine,
          api: event.api,
          state:
            event.engineAvailable && event.localeSupported && reason === null
              ? "ready"
              : "unavailable",
          reason,
          requestedLanguage: event.requestedLocale,
          resolvedLocale: event.locale,
          supportedLanguages: normalizeSupportedLanguages(event.supportedLanguages),
        });
        finish(status);
      });

      timer = setTimeout(() => {
        finish(this.buildUnavailableStatus("helper-unavailable"), { kill: true });
      }, this.checkTimeoutMs);

      child.stdout?.on("data", (chunk: Buffer | string) => {
        if (!settled) {
          reader.push(chunk);
        }
      });
      child.stderr?.on("data", () => {
        // Diagnostics are never surfaced or stored.
      });
      child.once("error", () => {
        exited = true;
        finish(this.buildUnavailableStatus("helper-unavailable"));
      });
      child.once("close", () => {
        exited = true;
        finish(this.buildUnavailableStatus("helper-crashed"));
      });
      child.once("exit", () => {
        exited = true;
        if (isChildStdoutStillOpen(child)) {
          return;
        }
        finish(this.buildUnavailableStatus("helper-crashed"));
      });
    });
  }

  private clearSessionTimers(session: AppleDictationSession): void {
    for (const key of ["ready", "finalization", "autoFinalize"] as const) {
      const timer = session.timers[key];
      if (timer) {
        clearTimeout(timer);
        session.timers[key] = null;
      }
    }
  }

  private clearForceKillTimer(session: AppleDictationSession): void {
    if (session.timers.forceKill) {
      clearTimeout(session.timers.forceKill);
      session.timers.forceKill = null;
    }
  }

  private cleanupChild(session: AppleDictationSession): void {
    endHelperStdin(session.child);
    if (session.exited) {
      return;
    }
    if (!session.killed) {
      session.killed = true;
      this.signaledChildren.add(session.child);
      try {
        session.child.kill("SIGTERM");
      } catch {
        // Ignore already-exited helpers.
      }
    }
    if (!session.exited && !session.timers.forceKill) {
      const timer = setTimeout(() => {
        session.timers.forceKill = null;
        if (!session.exited) {
          try {
            session.child.kill("SIGKILL");
          } catch {
            // Ignore already-exited helpers.
          }
        }
      }, HELPER_FORCE_KILL_MS);
      timer.unref?.();
      session.timers.forceKill = timer;
    }
  }

  private rejectReady(session: AppleDictationSession, error: Error): void {
    if (session.readySettled) {
      return;
    }
    session.readySettled = true;
    const reject = session.readyReject;
    session.readyResolve = undefined;
    session.readyReject = undefined;
    reject?.(error);
  }

  private rejectStop(session: AppleDictationSession, error: Error): void {
    const reject = session.stopReject;
    session.stopResolve = undefined;
    session.stopReject = undefined;
    session.stoppingPromise = null;
    reject?.(error);
  }

  private abortSession(
    session: AppleDictationSession,
    error: Error,
    options: { statusReason?: DictationUnavailableReason; preserveTerminal?: boolean } = {},
  ): void {
    const preserveTerminal =
      options.preserveTerminal ??
      (session.readySettled && !session.stoppingPromise && !session.terminal);
    if (preserveTerminal && !session.terminal) {
      session.terminal = {
        kind: "error",
        code: error instanceof DictationEngineError ? error.code : "helper-crash",
      };
    }
    if (!preserveTerminal && this.session === session) {
      this.session = null;
    }
    session.intentionalClose = true;
    this.clearSessionTimers(session);
    this.rejectReady(session, error);
    if (!preserveTerminal || session.stoppingPromise) {
      this.rejectStop(session, error);
    }
    this.cleanupChild(session);
    if (options.statusReason) {
      this.markUnavailable(options.statusReason);
    }
  }

  private clearSession(session: AppleDictationSession): void {
    session.intentionalClose = true;
    this.clearSessionTimers(session);
    if (this.session === session) {
      this.session = null;
    }
    this.cleanupChild(session);
  }

  private handleSessionLine(session: AppleDictationSession, line: string): void {
    if (session.intentionalClose) {
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      return;
    }
    const parsed = DictationHelperSessionEventSchema.safeParse(raw);
    if (!parsed.success) {
      return;
    }
    const event = parsed.data;
    if (event.sessionId !== session.sessionId) {
      return;
    }
    switch (event.type) {
      case "ready": {
        if (session.readySettled) {
          return;
        }
        session.readySettled = true;
        if (session.timers.ready) {
          clearTimeout(session.timers.ready);
          session.timers.ready = null;
        }
        if (event.api === "speech-analyzer" || event.api === "sf-speech") {
          this.lastApi = event.api;
        }
        const resolve = session.readyResolve;
        session.readyResolve = undefined;
        session.readyReject = undefined;
        resolve?.();
        if (event.api === "sf-speech" && this.fallbackAutoFinalizeMs > 0) {
          session.timers.autoFinalize = setTimeout(() => {
            session.timers.autoFinalize = null;
            if (
              this.session === session &&
              !session.terminal &&
              !session.stoppingPromise &&
              !session.intentionalClose
            ) {
              this.requestAutoStop(session);
            }
          }, this.fallbackAutoFinalizeMs);
        }
        return;
      }
      case "partial":
        return;
      case "final": {
        if (session.terminal) {
          return;
        }
        const result: DictationStopResult = {
          text: event.text,
          ...(event.emptyReason ? { emptyReason: event.emptyReason } : {}),
        };
        session.terminal = { kind: "final", result };
        if (!session.readySettled) {
          this.abortSession(session, new DictationEngineError("helper-crash"), {
            statusReason: "helper-crashed",
          });
          return;
        }
        if (session.stoppingPromise) {
          session.intentionalClose = true;
          this.clearSessionTimers(session);
          this.cleanupChild(session);
          if (this.session === session) {
            this.session = null;
          }
          const resolve = session.stopResolve;
          session.stopResolve = undefined;
          session.stopReject = undefined;
          session.stoppingPromise = null;
          resolve?.(result);
        } else {
          session.intentionalClose = true;
          this.clearSessionTimers(session);
          this.cleanupChild(session);
        }
        return;
      }
      case "error": {
        if (session.terminal) {
          return;
        }
        const error = new DictationEngineError(event.code);
        session.terminal = { kind: "error", code: event.code };
        if (!session.readySettled) {
          this.abortSession(session, error);
          return;
        }
        if (session.stoppingPromise) {
          session.intentionalClose = true;
          this.clearSessionTimers(session);
          this.cleanupChild(session);
          if (this.session === session) {
            this.session = null;
          }
          this.rejectStop(session, error);
        } else {
          session.intentionalClose = true;
          this.clearSessionTimers(session);
          this.cleanupChild(session);
        }
        return;
      }
    }
  }

  private attachSessionListeners(session: AppleDictationSession): void {
    const reader = new HelperLineReader((line) => this.handleSessionLine(session, line));
    session.child.stdout?.on("data", (chunk: Buffer | string) => {
      if (!session.intentionalClose) {
        reader.push(chunk);
      }
    });
    session.child.stderr?.on("data", () => {
      // Diagnostics are never surfaced or stored.
    });
    attachHelperStdinErrorHandler(session.child, () => {
      if (session.intentionalClose) {
        return;
      }
      this.abortSession(session, new DictationEngineError("helper-crash"), {
        statusReason: "helper-crashed",
      });
    });
    const finalizeUnexpectedExit = (): void => {
      if (session.intentionalClose) {
        return;
      }
      this.abortSession(session, new DictationEngineError("helper-crash"), {
        statusReason: "helper-crashed",
      });
    };
    session.child.once("error", () => {
      session.exited = true;
      if (session.intentionalClose) {
        return;
      }
      this.abortSession(session, new DictationEngineError("helper-unavailable"), {
        statusReason: "helper-unavailable",
      });
    });
    session.child.once("close", () => {
      session.exited = true;
      this.clearForceKillTimer(session);
      finalizeUnexpectedExit();
    });
    session.child.once("exit", () => {
      session.exited = true;
      this.clearForceKillTimer(session);
      if (isChildStdoutStillOpen(session.child)) {
        return;
      }
      finalizeUnexpectedExit();
    });
  }

  private writeStopCommand(session: AppleDictationSession): boolean {
    if (session.stopCommandSent) {
      return true;
    }
    session.stopCommandSent = true;
    if (session.timers.autoFinalize) {
      clearTimeout(session.timers.autoFinalize);
      session.timers.autoFinalize = null;
    }
    return writeHelperJsonLine(session.child, {
      type: "stop",
      protocolVersion: DICTATION_PROTOCOL_VERSION,
      sessionId: session.sessionId,
    });
  }

  private scheduleFinalizationTimeout(session: AppleDictationSession): void {
    if (session.timers.finalization) {
      return;
    }
    session.timers.finalization = setTimeout(() => {
      session.timers.finalization = null;
      if (this.session !== session || session.terminal || session.intentionalClose) {
        return;
      }
      this.abortSession(session, new DictationEngineError("timeout"));
    }, this.finalizationTimeoutMs);
  }

  private requestAutoStop(session: AppleDictationSession): void {
    if (
      session.terminal ||
      session.intentionalClose ||
      session.stopCommandSent ||
      session.stoppingPromise
    ) {
      return;
    }
    if (!this.writeStopCommand(session)) {
      this.abortSession(session, new DictationEngineError("helper-crash"), {
        statusReason: "helper-crashed",
      });
      return;
    }
    this.scheduleFinalizationTimeout(session);
  }

  private requestStop(session: AppleDictationSession): Promise<DictationStopResult> {
    if (session.stoppingPromise) {
      return session.stoppingPromise;
    }
    if (session.terminal) {
      if (session.terminal.kind === "error") {
        const error = new DictationEngineError(session.terminal.code);
        this.clearSession(session);
        return Promise.reject(error);
      }
      const result = session.terminal.result;
      this.clearSession(session);
      return Promise.resolve(result);
    }
    const promise = new Promise<DictationStopResult>((resolve, reject) => {
      session.stopResolve = resolve;
      session.stopReject = reject;
    });
    session.stoppingPromise = promise;
    if (!session.stopCommandSent) {
      if (!this.writeStopCommand(session)) {
        this.abortSession(session, new DictationEngineError("helper-crash"), {
          statusReason: "helper-crashed",
        });
        return promise;
      }
      this.scheduleFinalizationTimeout(session);
    }
    return promise;
  }

  async start(request: DictationEngineStartRequest): Promise<void> {
    if (this.disposed || this.session) {
      throw new DictationEngineError("bad-request");
    }
    let parsedRequest: DictationEngineStartRequest;
    try {
      parsedRequest = DictationEngineStartRequestSchema.parse(request);
    } catch {
      throw new DictationEngineError("bad-request");
    }

    let child: ChildProcess;
    try {
      child = this.spawnFn(this.helperPath, ["dictation"], {
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
        env: this.env ?? process.env,
      });
    } catch {
      this.markUnavailable("helper-unavailable");
      throw new DictationEngineError("helper-unavailable");
    }
    trackActiveChild(this.activeChildren, child);

    let readyResolve!: () => void;
    let readyReject!: (error: Error) => void;
    const readyPromise = new Promise<void>((resolve, reject) => {
      readyResolve = resolve;
      readyReject = reject;
    });
    const session: AppleDictationSession = {
      sessionId: parsedRequest.sessionId,
      child,
      readyPromise,
      readyResolve,
      readyReject,
      readySettled: false,
      stopCommandSent: false,
      stoppingPromise: null,
      terminal: null,
      intentionalClose: false,
      exited: false,
      killed: false,
      timers: { ready: null, finalization: null, autoFinalize: null, forceKill: null },
    };
    this.session = session;
    this.attachSessionListeners(session);

    const wrote = writeHelperJsonLine(child, {
      type: "start",
      protocolVersion: DICTATION_PROTOCOL_VERSION,
      sessionId: parsedRequest.sessionId,
      locale: parsedRequest.language,
    });
    if (!wrote) {
      void readyPromise.catch(() => {});
      this.abortSession(session, new DictationEngineError("helper-unavailable"), {
        statusReason: "helper-unavailable",
      });
      throw new DictationEngineError("helper-unavailable");
    }
    session.timers.ready = setTimeout(() => {
      session.timers.ready = null;
      if (session.readySettled || session.intentionalClose) {
        return;
      }
      this.abortSession(session, new DictationEngineError("timeout"));
    }, this.readyTimeoutMs);

    await readyPromise;
  }

  async stop(): Promise<DictationStopResult> {
    const session = this.session;
    if (!session) {
      return { text: "", emptyReason: "canceled" };
    }
    if (session.terminal) {
      return this.requestStop(session);
    }
    if (!session.readySettled) {
      await session.readyPromise;
    }
    if (this.session !== session) {
      throw new DictationEngineError("canceled");
    }
    return this.requestStop(session);
  }

  private clearPrepareForceKillTimer(operation: ApplePrepareOperation): void {
    if (operation.forceKillTimer) {
      clearTimeout(operation.forceKillTimer);
      operation.forceKillTimer = null;
    }
  }

  private cleanupPrepareChild(operation: ApplePrepareOperation): void {
    endHelperStdin(operation.child);
    if (operation.exited) {
      return;
    }
    if (!operation.killed) {
      operation.killed = true;
      this.signaledChildren.add(operation.child);
      try {
        operation.child.kill("SIGTERM");
      } catch {
        // Ignore already-exited helpers.
      }
    }
    if (!operation.exited && !operation.forceKillTimer) {
      const timer = setTimeout(() => {
        operation.forceKillTimer = null;
        if (!operation.exited) {
          try {
            operation.child.kill("SIGKILL");
          } catch {
            // Ignore already-exited helpers.
          }
        }
      }, APPLE_DICTATION_PREPARE_FORCE_KILL_MS);
      timer.unref?.();
      operation.forceKillTimer = timer;
    }
  }

  private settlePrepare(
    operation: ApplePrepareOperation,
    outcome: { ok: true } | { ok: false; error: Error },
  ): void {
    if (operation.settled) {
      return;
    }
    operation.settled = true;
    if (operation.timer) {
      clearTimeout(operation.timer);
      operation.timer = null;
    }
    if (this.prepareOperation === operation) {
      this.prepareOperation = null;
    }
    operation.intentionalClose = true;
    this.cleanupPrepareChild(operation);
    if (outcome.ok) {
      operation.resolve();
    } else {
      operation.reject(outcome.error);
    }
  }

  prepareLanguage(request: DictationPrepareRequest): Promise<void> {
    if (this.disposed || this.prepareOperation) {
      return Promise.reject(new DictationEngineError("bad-request"));
    }
    const language = request.language.trim();
    if (!language) {
      return Promise.reject(new DictationEngineError("bad-request"));
    }
    let child: ChildProcess;
    try {
      child = this.spawnFn(this.helperPath, ["dictation-prepare", "--locale", language], {
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
        env: this.env ?? process.env,
      });
    } catch {
      return Promise.reject(new DictationEngineError("helper-unavailable"));
    }
    trackActiveChild(this.activeChildren, child);
    this.prepareChildren.add(child);

    return new Promise<void>((resolve, reject) => {
      const operation: ApplePrepareOperation = {
        child,
        settled: false,
        intentionalClose: false,
        exited: false,
        killed: false,
        timer: null,
        forceKillTimer: null,
        resolve,
        reject,
        onProgress: request.onProgress,
      };
      this.prepareOperation = operation;

      const reader = new HelperLineReader((line) => {
        if (operation.settled || operation.intentionalClose) {
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          return;
        }
        const event = DictationHelperPrepareEventSchema.safeParse(parsed);
        if (!event.success) {
          return;
        }
        if (event.data.type === "progress") {
          operation.onProgress?.(event.data.progress);
          return;
        }
        if (event.data.type === "installed") {
          this.settlePrepare(operation, { ok: true });
          return;
        }
        this.settlePrepare(operation, {
          ok: false,
          error: new DictationEngineError(event.data.code),
        });
      });

      child.stdout?.on("data", (chunk: Buffer | string) => {
        if (!operation.settled && !operation.intentionalClose) {
          reader.push(chunk);
        }
      });
      child.stderr?.on("data", () => {
        // Diagnostics are never surfaced or stored.
      });

      const failUnexpectedExit = (code: "helper-crash" | "helper-unavailable"): void => {
        if (operation.intentionalClose || operation.settled) {
          return;
        }
        this.settlePrepare(operation, { ok: false, error: new DictationEngineError(code) });
      };

      child.once("error", () => {
        operation.exited = true;
        this.clearPrepareForceKillTimer(operation);
        failUnexpectedExit("helper-unavailable");
      });
      child.once("close", () => {
        operation.exited = true;
        this.clearPrepareForceKillTimer(operation);
        failUnexpectedExit("helper-crash");
      });
      child.once("exit", () => {
        operation.exited = true;
        this.clearPrepareForceKillTimer(operation);
        if (isChildStdoutStillOpen(child)) {
          return;
        }
        failUnexpectedExit("helper-crash");
      });

      operation.timer = setTimeout(() => {
        operation.timer = null;
        if (operation.settled || operation.intentionalClose) {
          return;
        }
        this.settlePrepare(operation, {
          ok: false,
          error: new DictationEngineError("timeout"),
        });
      }, this.prepareTimeoutMs);
    });
  }

  cancelPrepareLanguage(): void {
    const operation = this.prepareOperation;
    if (!operation) {
      return;
    }
    this.settlePrepare(operation, {
      ok: false,
      error: new DictationEngineError("canceled"),
    });
  }

  cancel(): void {
    const session = this.session;
    if (!session) {
      return;
    }
    if (!session.exited && !session.intentionalClose) {
      writeHelperJsonLine(session.child, {
        type: "cancel",
        protocolVersion: DICTATION_PROTOCOL_VERSION,
        sessionId: session.sessionId,
      });
    }
    this.abortSession(session, new DictationEngineError("canceled"), {
      preserveTerminal: false,
    });
  }

  dispose(): Promise<void> {
    if (this.disposePromise) {
      return this.disposePromise;
    }
    this.disposed = true;
    const session = this.session;
    const trackedBeforeCancel = [...this.activeChildren];
    this.cancelPrepareLanguage();
    if (session) {
      this.cancel();
    }
    this.statusListeners.clear();
    const remaining = trackedBeforeCancel.filter(
      (child) => this.activeChildren.has(child) && !hasChildExited(child),
    );
    this.disposePromise = Promise.allSettled(
      remaining.map((child) => {
        if (!this.signaledChildren.has(child)) {
          this.signaledChildren.add(child);
          try {
            child.kill("SIGTERM");
          } catch {
            // Ignore already-exited helpers.
          }
        }
        if (this.prepareChildren.has(child)) {
          // dictation-prepare must be allowed its 5s reservation-release grace; its
          // existing cleanup timer escalates to SIGKILL after the prepare grace.
          return waitForChildExitBounded(child, APPLE_DICTATION_PREPARE_FORCE_KILL_MS);
        }
        return waitForChildExitBounded(child, HELPER_FORCE_KILL_MS, () => {
          try {
            child.kill("SIGKILL");
          } catch {
            // Ignore termination failures for already-exited helpers.
          }
        });
      }),
    ).then(() => undefined);
    return this.disposePromise;
  }

  subscribeToStatus(listener: (status: DictationEngineStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }
}

export interface DarwinTextInjectorAdapterOptions {
  helperPath: string;
  spawnFn?: typeof spawn;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

export class DarwinTextInjectorAdapter {
  private readonly helperPath: string;
  private readonly spawnFn: typeof spawn;
  private readonly timeoutMs: number;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly activeChildren = new Set<ChildProcess>();
  private disposePromise: Promise<void> | null = null;

  constructor(options: DarwinTextInjectorAdapterOptions) {
    this.helperPath = options.helperPath;
    this.spawnFn = options.spawnFn ?? spawn;
    this.timeoutMs = options.timeoutMs ?? DARWIN_TEXT_INJECTION_TIMEOUT_MS;
    this.env = options.env;
  }

  injectText(text: string): Promise<TextInjectionResult> {
    return new Promise((resolve) => {
      let child: ChildProcess;
      try {
        child = this.spawnFn(this.helperPath, ["inject"], {
          shell: false,
          stdio: ["pipe", "pipe", "pipe"],
          env: this.env ?? process.env,
        });
      } catch {
        resolve({ status: "failed", reason: "helper-unavailable" });
        return;
      }
      trackActiveChild(this.activeChildren, child);

      let settled = false;
      let exited = false;
      let timer: NodeJS.Timeout | null = null;
      const finish = (result: TextInjectionResult): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        endHelperStdin(child);
        killHelperBounded(child, () => exited);
        resolve(result);
      };

      timer = setTimeout(() => {
        finish({ status: "failed", reason: "timeout" });
      }, this.timeoutMs);

      const reader = new HelperLineReader((line) => {
        if (settled) {
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          return;
        }
        const result = DictationHelperInjectResultSchema.safeParse(parsed);
        if (!result.success) {
          return;
        }
        if (result.data.status === "injected") {
          finish({ status: "injected" });
          return;
        }
        finish({ status: "failed", reason: result.data.reason });
      });

      child.stdout?.on("data", (chunk: Buffer | string) => {
        if (!settled) {
          reader.push(chunk);
        }
      });
      child.stderr?.on("data", () => {
        // Diagnostics are never surfaced or stored.
      });
      child.once("error", () => {
        exited = true;
        finish({ status: "failed", reason: "helper-unavailable" });
      });
      child.once("close", () => {
        exited = true;
        finish({ status: "failed", reason: "helper-crash" });
      });
      child.once("exit", () => {
        exited = true;
        if (isChildStdoutStillOpen(child)) {
          return;
        }
        finish({ status: "failed", reason: "helper-crash" });
      });
      attachHelperStdinErrorHandler(child, () => {
        finish({ status: "failed", reason: "helper-crash" });
      });

      try {
        const stdin = child.stdin;
        if (!stdin || stdin.destroyed) {
          finish({ status: "failed", reason: "helper-crash" });
          return;
        }
        stdin.write(
          `${JSON.stringify({
            type: "inject",
            protocolVersion: DICTATION_PROTOCOL_VERSION,
            text,
          })}\n`,
        );
      } catch {
        finish({ status: "failed", reason: "helper-crash" });
        return;
      }
      endHelperStdin(child);
    });
  }

  dispose(): Promise<void> {
    if (this.disposePromise) {
      return this.disposePromise;
    }
    this.disposePromise = disposeActiveChildren(this.activeChildren);
    return this.disposePromise;
  }
}
