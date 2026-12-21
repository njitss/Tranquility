import type {
  UpdateCheckOutcome,
  UpdateDisabledReason,
  UpdateFailureReason,
  UpdatePhase,
  UpdateReleaseMetadata,
  UpdateStateSnapshot,
  UpdateTrigger,
} from "@tranquility/shared";
import type { UpdateReleaseChecker } from "./update-release-checker.js";
import {
  compareStableSemVer,
  isAllowedUpdateReleaseUrl,
  parseStableSemVer,
} from "./update-release-validation.js";

export const LAUNCH_CHECK_DELAY_MS = 12_000;

export interface UpdateServiceTimers {
  setTimeout(callback: () => void, delayMs: number): ReturnType<typeof setTimeout>;
  clearTimeout(handle: ReturnType<typeof setTimeout>): void;
}

export interface UpdateServiceOptions {
  currentVersion: string;
  isPackaged: boolean;
  mockMode: boolean;
  headlessE2e: boolean;
  env?: NodeJS.ProcessEnv;
  checker: UpdateReleaseChecker;
  openExternal: (url: string) => Promise<void> | void;
  clock?: () => Date;
  timers?: UpdateServiceTimers;
}

const DEFAULT_TIMERS: UpdateServiceTimers = {
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => clearTimeout(handle),
};

function disabledReasonFor(options: UpdateServiceOptions): UpdateDisabledReason | null {
  if (options.env?.TRANQUILITY_DISABLE_UPDATE_CHECKS === "1") {
    return "kill-switch";
  }
  if (options.mockMode) {
    return "mock";
  }
  if (options.headlessE2e) {
    return "e2e";
  }
  return null;
}

function cloneSnapshot(snapshot: UpdateStateSnapshot): UpdateStateSnapshot {
  return {
    phase: snapshot.phase,
    currentVersion: snapshot.currentVersion,
    checkingTrigger: snapshot.checkingTrigger,
    release: snapshot.release ? { ...snapshot.release } : null,
    failure: snapshot.failure ? { ...snapshot.failure } : null,
    disabledReason: snapshot.disabledReason,
  };
}

export class UpdateService {
  private readonly currentVersion: string;
  private readonly isPackaged: boolean;
  private readonly disabledReason: UpdateDisabledReason | null;
  private readonly checker: UpdateReleaseChecker;
  private readonly openExternal: (url: string) => Promise<void> | void;
  private readonly clock: () => Date;
  private readonly timers: UpdateServiceTimers;
  private readonly listeners = new Set<(state: UpdateStateSnapshot) => void>();
  private state: UpdateStateSnapshot;
  private lastCheckedAt: string | null = null;
  private launchTimer: ReturnType<typeof setTimeout> | null = null;
  private manualCheckStarted = false;
  private inFlight: {
    controller: AbortController;
    promise: Promise<UpdateStateSnapshot>;
    trigger: UpdateTrigger;
  } | null = null;
  private disposed = false;

  constructor(options: UpdateServiceOptions) {
    this.currentVersion = options.currentVersion;
    this.isPackaged = options.isPackaged;
    this.disabledReason = disabledReasonFor(options);
    this.checker = options.checker;
    this.openExternal = options.openExternal;
    this.clock = options.clock ?? (() => new Date());
    this.timers = options.timers ?? DEFAULT_TIMERS;
    this.state = {
      phase: this.disabledReason ? "disabled" : "idle",
      currentVersion: this.currentVersion,
      checkingTrigger: null,
      release: null,
      failure: null,
      disabledReason: this.disabledReason,
    };
  }

  getSnapshot(): UpdateStateSnapshot {
    return cloneSnapshot(this.state);
  }

  getLastCheckedAt(): string | null {
    return this.lastCheckedAt;
  }

  onStateChanged(listener: (state: UpdateStateSnapshot) => void): () => void {
    if (this.disposed) {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  scheduleLaunchCheck(): void {
    if (
      this.disposed ||
      !this.isPackaged ||
      this.disabledReason !== null ||
      this.manualCheckStarted ||
      this.launchTimer !== null ||
      this.inFlight !== null
    ) {
      return;
    }
    this.launchTimer = this.timers.setTimeout(() => {
      this.launchTimer = null;
      if (this.disposed || this.disabledReason !== null || this.manualCheckStarted) {
        return;
      }
      void this.startCheck("automatic");
    }, LAUNCH_CHECK_DELAY_MS);
  }

  checkForUpdates(): Promise<UpdateStateSnapshot> {
    if (this.disposed || this.disabledReason !== null) {
      return Promise.resolve(this.getSnapshot());
    }
    this.manualCheckStarted = true;
    this.clearLaunchTimer();
    if (this.inFlight) {
      if (this.inFlight.trigger === "automatic") {
        this.inFlight.trigger = "manual";
        if (this.state.phase === "checking" && this.state.checkingTrigger !== "manual") {
          this.setState({ ...this.state, checkingTrigger: "manual" });
        }
      }
      return this.inFlight.promise;
    }
    return this.startCheck("manual");
  }

  async openUpdateRelease(): Promise<void> {
    if (this.disposed || this.state.phase !== "update-available") {
      return;
    }
    const release = this.state.release;
    if (!release || !isAllowedUpdateReleaseUrl(release.releaseUrl)) {
      return;
    }
    try {
      await this.openExternal(release.releaseUrl);
    } catch {
      // External-link failures are swallowed silently.
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.clearLaunchTimer();
    this.inFlight?.controller.abort();
    this.inFlight = null;
    this.listeners.clear();
  }

  private clearLaunchTimer(): void {
    if (this.launchTimer === null) {
      return;
    }
    this.timers.clearTimeout(this.launchTimer);
    this.launchTimer = null;
  }

  private startCheck(trigger: UpdateTrigger): Promise<UpdateStateSnapshot> {
    const controller = new AbortController();
    this.setState({
      phase: "checking",
      currentVersion: this.currentVersion,
      checkingTrigger: trigger,
      release: null,
      failure: null,
      disabledReason: null,
    });

    const promise = this.runCheck(trigger, controller).finally(() => {
      if (this.inFlight?.controller === controller) {
        this.inFlight = null;
      }
    });
    this.inFlight = { controller, promise, trigger };
    return promise;
  }

  private async runCheck(
    trigger: UpdateTrigger,
    controller: AbortController,
  ): Promise<UpdateStateSnapshot> {
    let outcome: UpdateCheckOutcome;
    try {
      outcome = await this.checker.check(this.currentVersion, controller.signal);
    } catch {
      outcome = { status: "unavailable", reason: "network" };
    }

    if (this.disposed) {
      return this.getSnapshot();
    }
    const reportingTrigger =
      this.inFlight?.controller === controller ? this.inFlight.trigger : trigger;
    this.lastCheckedAt = this.clock().toISOString();
    this.applyOutcome(outcome, reportingTrigger);
    return this.getSnapshot();
  }

  private applyOutcome(outcome: UpdateCheckOutcome, trigger: UpdateTrigger): void {
    if (outcome.status === "update-available") {
      const current = parseStableSemVer(this.currentVersion);
      const candidate = parseStableSemVer(outcome.release.version);
      if (!current || !candidate) {
        this.setUnavailable("malformed-response", trigger);
        return;
      }
      if (compareStableSemVer(candidate, current) <= 0) {
        this.setPhase("up-to-date");
        return;
      }
      this.setState({
        phase: "update-available",
        currentVersion: this.currentVersion,
        checkingTrigger: null,
        release: { ...outcome.release } satisfies UpdateReleaseMetadata,
        failure: null,
        disabledReason: null,
      });
      return;
    }

    if (outcome.status === "up-to-date") {
      this.setPhase("up-to-date");
      return;
    }

    this.setUnavailable(outcome.reason, trigger);
  }

  private setPhase(phase: Exclude<UpdatePhase, "checking" | "unavailable" | "disabled">): void {
    this.setState({
      phase,
      currentVersion: this.currentVersion,
      checkingTrigger: null,
      release: null,
      failure: null,
      disabledReason: null,
    });
  }

  private setUnavailable(reason: UpdateFailureReason, trigger: UpdateTrigger): void {
    this.setState({
      phase: "unavailable",
      currentVersion: this.currentVersion,
      checkingTrigger: null,
      release: null,
      failure: { reason, trigger },
      disabledReason: null,
    });
  }

  private setState(next: UpdateStateSnapshot): void {
    this.state = next;
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}
