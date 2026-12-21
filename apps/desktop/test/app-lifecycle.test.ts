import { describe, expect, it, vi } from "vitest";
import {
  AppLifecycleController,
  CleanupRunner,
  DEV_RELAUNCH_EXIT_CODE,
} from "../src/main/core/app-lifecycle.js";

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("CleanupRunner", () => {
  it("runs async cleanup steps in LIFO order and continues after failures", async () => {
    const order: string[] = [];
    const logError = vi.fn();
    const runner = new CleanupRunner({ logError, stepTimeoutMs: 100 });
    runner.add("first", async () => {
      order.push("first:start");
      await Promise.resolve();
      order.push("first:end");
    });
    runner.add("throws-sync", () => {
      order.push("throws-sync");
      throw new Error("sync failure");
    });
    runner.add("rejects-async", async () => {
      order.push("rejects-async");
      throw new Error("async failure");
    });
    runner.add("last", () => {
      order.push("last");
    });

    await runner.run();

    expect(order).toEqual(["last", "rejects-async", "throws-sync", "first:start", "first:end"]);
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining(
        "Tranquility cleanup step rejects-async failed: Error: async failure",
      ),
    );
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining("Tranquility cleanup step throws-sync failed: Error: sync failure"),
    );
    expect(logError).toHaveBeenCalledTimes(2);
  });

  it("default cleanup step timeout allows a six-second dictation prepare grace", async () => {
    vi.useFakeTimers();
    try {
      const logError = vi.fn();
      const runner = new CleanupRunner({ logError });
      let completed = false;
      let resolvePrepare!: () => void;
      const preparePromise = new Promise<void>((resolve) => {
        resolvePrepare = resolve;
      });
      runner.add("dictation-prepare", () => {
        setTimeout(() => {
          completed = true;
          resolvePrepare();
        }, 6_000);
        return preparePromise;
      });
      const run = runner.run();
      await vi.advanceTimersByTimeAsync(5_999);
      expect(completed).toBe(false);
      expect(logError).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await expect(run).resolves.toBeUndefined();
      expect(completed).toBe(true);
      expect(logError).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds hung cleanup steps, logs a timeout, and runs remaining steps", async () => {
    const order: string[] = [];
    const logError = vi.fn();
    const runner = new CleanupRunner({ logError, stepTimeoutMs: 15 });
    runner.add("remaining", () => {
      order.push("remaining");
    });
    runner.add("hung", () => new Promise<void>(() => {}));

    await runner.run();

    expect(order).toEqual(["remaining"]);
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining("Tranquility cleanup step hung failed: Error: timed out after 15ms"),
    );
  });

  it("deduplicates concurrent runs and returns the same in-flight cleanup promise", async () => {
    const gate = deferred();
    const step = vi.fn(async () => {
      await gate.promise;
    });
    const runner = new CleanupRunner({ stepTimeoutMs: 500 });
    runner.add("slow", step);

    const first = runner.run();
    const second = runner.run();
    expect(second).toBe(first);
    gate.resolve();
    await first;
    await runner.run();
    expect(step).toHaveBeenCalledTimes(1);
  });
});

describe("AppLifecycleController", () => {
  function createHarness(options: { isPackaged?: boolean; env?: NodeJS.ProcessEnv } = {}) {
    const order: string[] = [];
    const cleanupGate = deferred();
    const cleanup = new CleanupRunner({ logError: vi.fn(), stepTimeoutMs: 100 });
    cleanup.add("cleanup", async () => {
      order.push("cleanup:start");
      await cleanupGate.promise;
      order.push("cleanup:end");
    });
    const relaunch = vi.fn(() => {
      order.push("relaunch");
    });
    const exit = vi.fn((code: number) => {
      order.push(`exit:${code}`);
    });
    const logError = vi.fn();
    let preventDefaultCount = 0;
    const controller = new AppLifecycleController({
      cleanup,
      quit: vi.fn(() => {
        order.push("quit");
        controller.handleBeforeQuit({
          preventDefault: () => {
            preventDefaultCount += 1;
            order.push("preventDefault");
          },
        });
      }),
      relaunch,
      exit,
      isPackaged: options.isPackaged ?? true,
      env: options.env ?? {},
      logError,
    });
    return {
      order,
      cleanup,
      cleanupGate,
      controller,
      relaunch,
      exit,
      logError,
      preventDefaultCount: () => preventDefaultCount,
    };
  }

  it("awaits cleanup before exiting on normal quit and lets duplicate before-quit continue", async () => {
    const harness = createHarness();
    harness.controller.requestQuit();

    expect(harness.controller.isQuitting()).toBe(true);
    expect(harness.preventDefaultCount()).toBe(1);
    expect(harness.exit).not.toHaveBeenCalled();

    const duplicatePreventDefault = vi.fn();
    harness.controller.handleBeforeQuit({ preventDefault: duplicatePreventDefault });
    expect(duplicatePreventDefault).not.toHaveBeenCalled();

    harness.cleanupGate.resolve();
    await vi.waitFor(() => expect(harness.exit).toHaveBeenCalledWith(0));
    expect(harness.order).toEqual([
      "quit",
      "preventDefault",
      "cleanup:start",
      "cleanup:end",
      "exit:0",
    ]);
    expect(harness.relaunch).not.toHaveBeenCalled();
  });

  it("unloads and cleans up before relaunching on Reload Tranquility in packaged builds", async () => {
    const harness = createHarness({ isPackaged: true });
    harness.controller.requestReloadApp();
    expect(harness.controller.isQuitting()).toBe(true);
    expect(harness.relaunch).not.toHaveBeenCalled();
    expect(harness.exit).not.toHaveBeenCalled();

    harness.cleanupGate.resolve();
    await vi.waitFor(() => expect(harness.exit).toHaveBeenCalledWith(0));
    expect(harness.order).toEqual([
      "quit",
      "preventDefault",
      "cleanup:start",
      "cleanup:end",
      "relaunch",
      "exit:0",
    ]);
  });

  it("restarts dev via the supervisor exit code instead of calling relaunch", async () => {
    const harness = createHarness({
      isPackaged: false,
      env: { TRANQUILITY_DEV_RESTART: "1" },
    });
    harness.controller.requestReloadApp();
    harness.cleanupGate.resolve();
    await vi.waitFor(() => expect(harness.exit).toHaveBeenCalledWith(DEV_RELAUNCH_EXIT_CODE));
    expect(harness.order).toEqual([
      "quit",
      "preventDefault",
      "cleanup:start",
      "cleanup:end",
      `exit:${DEV_RELAUNCH_EXIT_CODE}`,
    ]);
    expect(harness.relaunch).not.toHaveBeenCalled();
  });

  it("does not relaunch an unsupervised unpackaged dev instance", async () => {
    const harness = createHarness({ isPackaged: false, env: {} });
    harness.controller.requestReloadApp();
    harness.cleanupGate.resolve();
    await vi.waitFor(() => expect(harness.exit).toHaveBeenCalledWith(0));
    expect(harness.relaunch).not.toHaveBeenCalled();
    expect(harness.logError).toHaveBeenCalledWith(
      expect.stringContaining("Reload Tranquility requires the pnpm dev supervisor"),
    );
    expect(harness.order).toEqual([
      "quit",
      "preventDefault",
      "cleanup:start",
      "cleanup:end",
      "exit:0",
    ]);
  });

  it("still exits cleanly if relaunch throws", async () => {
    const harness = createHarness();
    harness.relaunch.mockImplementationOnce(() => {
      throw new Error("relaunch failed");
    });
    harness.controller.requestReloadApp();
    harness.cleanupGate.resolve();
    await vi.waitFor(() => expect(harness.exit).toHaveBeenCalledWith(0));
    expect(harness.logError).toHaveBeenCalledWith(
      expect.stringContaining("Tranquility relaunch failed: Error: relaunch failed"),
    );
  });

  it("cleans up and exits with code 1 after a startup failure without relaunching", async () => {
    const harness = createHarness();
    harness.cleanupGate.resolve();
    await harness.controller.exitAfterStartupFailure();
    expect(harness.exit).toHaveBeenCalledWith(1);
    expect(harness.relaunch).not.toHaveBeenCalled();
    expect(harness.order).toEqual(["cleanup:start", "cleanup:end", "exit:1"]);
  });
});
