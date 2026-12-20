import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import type { PermissionStatus } from "@tranquility/shared";
import type {
  HotkeyAction,
  HotkeyAdapter,
  HotkeyBinding,
  HotkeyRegistrationReason,
  HotkeyRegistrationResult,
  PermissionAdapter,
  PermissionCheckResult,
} from "../interfaces.js";

export const ACCESSIBILITY_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";
export const INPUT_MONITORING_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent";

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
  private readonly env?: NodeJS.ProcessEnv;

  constructor(options: DarwinPermissionAdapterOptions) {
    this.helperPath = options.helperPath;
    this.systemPreferences = options.systemPreferences;
    this.shell = options.shell;
    this.spawnFn = options.spawnFn ?? spawn;
    this.timeoutMs = options.timeoutMs ?? 1000;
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

  private async openSettings(url: string): Promise<void> {
    try {
      await this.shell.openExternal(url);
    } catch {
      // Ignore deep-link failures; the user can still open System Settings manually.
    }
  }

  async checkPermissions(): Promise<PermissionCheckResult> {
    const helper = await this.checkHelper();
    const microphone = mapMediaAccessStatus(
      this.systemPreferences.getMediaAccessStatus("microphone"),
    );
    const accessibility = this.readAccessibility();
    return {
      microphone,
      accessibility,
      speechRecognition: "prompt",
      inputMonitoring: helper?.inputMonitoring ? "granted" : "prompt",
      postEvent: helper?.postEvent ? "granted" : "prompt",
    };
  }

  async requestMicrophonePermission(): Promise<PermissionStatus> {
    const current = mapMediaAccessStatus(this.systemPreferences.getMediaAccessStatus("microphone"));
    if (current === "granted" || current === "denied") {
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

function isReleaseDependentAction(action: HotkeyAction): boolean {
  return action === "dictate";
}

function isReleaseDependentBinding(binding: HotkeyBinding): boolean {
  return isReleaseDependentAction(binding.action);
}

export class DarwinHotkeyAdapter implements HotkeyAdapter {
  private readonly helperPath: string;
  private readonly globalShortcut?: GlobalShortcutPort;
  private readonly spawnFn: typeof spawn;
  private readonly readyTimeoutMs: number;
  private readonly env?: NodeJS.ProcessEnv;

  private readonly downListeners = new Set<(action: HotkeyAction) => void>();
  private readonly upListeners = new Set<(action: HotkeyAction) => void>();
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

  private emitDown(action: HotkeyAction): void {
    if (isReleaseDependentAction(action)) {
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

  private stopHelper(): void {
    const child = this.helperChild;
    this.helperChild = null;
    this.helperBuffer = "";
    this.helperDownActions.clear();
    this.helperUpActions.clear();
    if (!child) {
      return;
    }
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
  }

  private releaseRegistrations(): void {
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
    this.stopHelper();
    this.registeredFnBindings = [];
    this.registeredReleaseBindings = [];
    this.heldReleaseActions.clear();
    this.helperFailureReason = null;
    this.results = [];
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
          this.stopHelper();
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
            this.stopHelper();
            finish({ status: "unavailable", reason });
          } else {
            this.markHelperDependentBindingsUnavailable(reason);
            this.stopHelper();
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
        this.stopHelper();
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
    this.releaseRegistrations();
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
      if (result.status === "registered") {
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
    return this.getRegistrationResults();
  }

  getRegistrationResults(): HotkeyRegistrationResult[] {
    return this.results.map((result) => ({ ...result }));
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
    this.releaseRegistrations();
    this.downListeners.clear();
    this.upListeners.clear();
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
}
