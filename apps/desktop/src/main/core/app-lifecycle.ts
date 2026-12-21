export const DEFAULT_CLEANUP_STEP_TIMEOUT_MS = 12_000;
export const DEV_RELAUNCH_EXIT_CODE = 75;

export interface CleanupTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface CleanupRunnerOptions {
  stepTimeoutMs?: number;
  logError?: (message: string) => void;
  timers?: CleanupTimers;
}

interface CleanupStep {
  readonly name: string;
  readonly run: () => Promise<void> | void;
}

const DEFAULT_TIMERS: CleanupTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const DEFAULT_LOG_ERROR = (message: string): void => {
  process.stderr.write(`${message}\n`);
};

export class CleanupRunner {
  private readonly steps: CleanupStep[] = [];
  private readonly stepTimeoutMs: number;
  private readonly logError: (message: string) => void;
  private readonly timers: CleanupTimers;
  private running: Promise<void> | null = null;

  constructor(options: CleanupRunnerOptions = {}) {
    this.stepTimeoutMs = Math.max(1, options.stepTimeoutMs ?? DEFAULT_CLEANUP_STEP_TIMEOUT_MS);
    this.logError = options.logError ?? DEFAULT_LOG_ERROR;
    this.timers = options.timers ?? DEFAULT_TIMERS;
  }

  add(name: string, step: () => Promise<void> | void): void {
    this.steps.push({ name, run: step });
  }

  run(): Promise<void> {
    if (this.running) {
      return this.running;
    }
    this.running = (async () => {
      while (this.steps.length > 0) {
        const step = this.steps.pop();
        if (!step) {
          continue;
        }
        try {
          await this.runBounded(step);
        } catch (error) {
          this.logError(`Tranquility cleanup step ${step.name} failed: ${String(error)}`);
        }
      }
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async runBounded(step: CleanupStep): Promise<void> {
    let timer: unknown = null;
    const timeout = new Promise<never>((_, reject) => {
      timer = this.timers.setTimeout(() => {
        reject(new Error(`timed out after ${this.stepTimeoutMs}ms`));
      }, this.stepTimeoutMs);
    });
    try {
      await Promise.race([Promise.resolve().then(() => step.run()), timeout]);
    } finally {
      if (timer !== null) {
        this.timers.clearTimeout(timer);
      }
    }
  }
}

export interface AppLifecycleControllerOptions {
  cleanup: CleanupRunner;
  quit: () => void;
  relaunch: () => void;
  exit: (code: number) => void;
  isPackaged: boolean;
  env?: NodeJS.ProcessEnv;
  devRestartExitCode?: number;
  logError?: (message: string) => void;
}

export class AppLifecycleController {
  private readonly cleanup: CleanupRunner;
  private readonly quit: () => void;
  private readonly relaunch: () => void;
  private readonly exit: (code: number) => void;
  private readonly isPackaged: boolean;
  private readonly env: NodeJS.ProcessEnv;
  private readonly devRestartExitCode: number;
  private readonly logError: (message: string) => void;
  private quitting = false;
  private reloadRequested = false;
  private finishing: Promise<void> | null = null;

  constructor(options: AppLifecycleControllerOptions) {
    this.cleanup = options.cleanup;
    this.quit = options.quit;
    this.relaunch = options.relaunch;
    this.exit = options.exit;
    this.isPackaged = options.isPackaged;
    this.env = options.env ?? process.env;
    this.devRestartExitCode = options.devRestartExitCode ?? DEV_RELAUNCH_EXIT_CODE;
    this.logError = options.logError ?? DEFAULT_LOG_ERROR;
  }

  isQuitting(): boolean {
    return this.quitting;
  }

  requestQuit(): void {
    if (this.quitting) {
      return;
    }
    this.quit();
  }

  requestReloadApp(): void {
    if (this.quitting) {
      return;
    }
    this.reloadRequested = true;
    this.quit();
  }

  handleBeforeQuit(event: { preventDefault(): void }): void {
    if (this.quitting) {
      return;
    }
    event.preventDefault();
    this.quitting = true;
    void this.finish();
  }

  async exitAfterStartupFailure(): Promise<void> {
    this.quitting = true;
    await this.cleanup.run();
    this.exit(1);
  }

  private finish(): Promise<void> {
    if (this.finishing) {
      return this.finishing;
    }
    this.finishing = (async () => {
      await this.cleanup.run();
      if (this.reloadRequested) {
        if (!this.isPackaged) {
          if (this.env.TRANQUILITY_DEV_RESTART === "1") {
            this.exit(this.devRestartExitCode);
            return;
          }
          this.logError(
            "Tranquility Reload Tranquility requires the pnpm dev supervisor; exiting without relaunch.",
          );
          this.exit(0);
          return;
        }
        try {
          this.relaunch();
        } catch (error) {
          this.logError(`Tranquility relaunch failed: ${String(error)}`);
        }
      }
      this.exit(0);
    })();
    return this.finishing;
  }
}
