import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DEV_RELAUNCH_EXIT_CODE = 75;
export const SUPERVISOR_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

function defaultIsProcessGroupAlive(pid) {
  if (process.platform === "win32") {
    return false;
  }
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function defaultReadWorkerPid(filePath) {
  try {
    const raw = readFileSync(filePath, "utf-8").trim();
    const pid = Number.parseInt(raw, 10);
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function defaultRemoveWorkerPidFile(filePath) {
  try {
    rmSync(filePath, { force: true });
  } catch {
    // Ignore stale pid file cleanup failures.
  }
}

function defaultSignalProcess(child, signal, killGroup) {
  if (killGroup && typeof child.pid === "number" && child.pid > 0) {
    try {
      process.kill(-child.pid, signal);
    } catch {
      // Signal the direct child only when it is an actual ChildProcess handle.
      if (typeof child.kill === "function") {
        try {
          child.kill(signal);
        } catch {
          // The child may already have exited.
        }
      }
    }
    return;
  }
  if (typeof child.kill === "function") {
    try {
      child.kill(signal);
    } catch {
      // The child may already have exited.
    }
    return;
  }
  if (typeof child.pid === "number" && child.pid > 0) {
    try {
      process.kill(child.pid, signal);
    } catch {
      // The process may already have exited.
    }
  }
}

export function createDevSupervisor(options = {}) {
  const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const cwd = options.cwd ?? packageDir;
  const env = options.env ?? process.env;
  const spawnFn = options.spawnFn ?? spawn;
  const exit = options.exit ?? ((code) => process.exit(code));
  const log = options.log ?? ((message) => process.stdout.write(`${message}\n`));
  const electronExecPath = options.electronExecPath ?? null;
  const terminationTimeoutMs = options.terminationTimeoutMs ?? 10_000;
  const groupPollIntervalMs = options.groupPollIntervalMs ?? 50;
  const killGroup = options.killGroup ?? process.platform !== "win32";
  const signalProcess = options.signalProcess ?? defaultSignalProcess;
  const isProcessGroupAlive = options.isProcessGroupAlive ?? defaultIsProcessGroupAlive;
  const isWorkerGroupAlive = options.isWorkerGroupAlive ?? defaultIsProcessGroupAlive;
  const readWorkerPid = options.readWorkerPid ?? defaultReadWorkerPid;
  const removeWorkerPidFile = options.removeWorkerPidFile ?? defaultRemoveWorkerPidFile;
  const ownsWorkerPidDir = options.workerPidFile === undefined;
  let workerPidDir = null;
  let workerPidFile = options.workerPidFile ?? null;
  const getWorkerPidFile = () => {
    if (workerPidFile === null) {
      workerPidDir = mkdtempSync(join(tmpdir(), "tranquility-dev-"));
      workerPidFile = join(workerPidDir, "worker.pid");
    }
    return workerPidFile;
  };
  let command = options.command;
  let commandArgs = options.commandArgs;
  if (!command || !commandArgs) {
    const require = createRequire(import.meta.url);
    const electronVitePkg = require.resolve("electron-vite/package.json", { paths: [cwd] });
    const electronViteCli = join(dirname(electronVitePkg), "bin", "electron-vite.js");
    command = command ?? process.execPath;
    commandArgs = commandArgs ?? [electronViteCli, "dev"];
  }

  let child = null;
  let stopping = false;
  let finished = false;
  let restarts = 0;
  let escalationTimer = null;
  let groupPollTimer = null;

  const clearStopTimers = () => {
    if (escalationTimer !== null) {
      clearTimeout(escalationTimer);
      escalationTimer = null;
    }
    if (groupPollTimer !== null) {
      clearTimeout(groupPollTimer);
      groupPollTimer = null;
    }
  };

  const finishExit = (code) => {
    if (finished) {
      return;
    }
    finished = true;
    clearStopTimers();
    if (workerPidFile !== null) {
      removeWorkerPidFile(workerPidFile);
    }
    if (ownsWorkerPidDir && workerPidDir !== null) {
      try {
        rmSync(workerPidDir, { recursive: true, force: true });
      } catch {
        // Ignore private worker pid directory cleanup failures.
      }
    }
    exit(code);
  };

  const reapWorkerGroupBeforeContinue = (onReady) => {
    const pidFile = getWorkerPidFile();
    const workerPid = readWorkerPid(pidFile);
    if (!killGroup || workerPid === null || !isWorkerGroupAlive(workerPid)) {
      onReady();
      return;
    }
    signalProcess({ pid: workerPid }, "SIGTERM", killGroup);
    const startedAt = Date.now();
    let escalated = false;
    const check = () => {
      if (finished || stopping) {
        return;
      }
      if (!isWorkerGroupAlive(workerPid)) {
        onReady();
        return;
      }
      if (!escalated && Date.now() - startedAt >= terminationTimeoutMs) {
        escalated = true;
        if (isWorkerGroupAlive(workerPid)) {
          signalProcess({ pid: workerPid }, "SIGKILL", killGroup);
        }
      }
      groupPollTimer = setTimeout(check, groupPollIntervalMs);
    };
    check();
  };

  const start = () => {
    if (stopping) {
      return;
    }
    const pidFile = getWorkerPidFile();
    try {
      rmSync(pidFile, { force: true });
    } catch {
      // Ignore stale pid file cleanup failures before spawning.
    }
    const next = spawnFn(command, commandArgs, {
      cwd,
      env: {
        ...env,
        ...(electronExecPath ? { ELECTRON_EXEC_PATH: electronExecPath } : {}),
        TRANQUILITY_DEV_RESTART: "1",
        TRANQUILITY_WORKER_PID_FILE: pidFile,
      },
      stdio: "inherit",
      detached: killGroup,
    });
    child = next;
    next.on("error", (error) => {
      if (child === next) {
        child = null;
      }
      log(`Tranquility dev supervisor failed to start electron-vite: ${String(error)}`);
      finishExit(1);
    });
    next.on("close", (code, signal) => {
      if (child === next) {
        child = null;
      }
      if (stopping) {
        if (!killGroup) {
          finishExit(code ?? 0);
        }
        return;
      }
      if (code === DEV_RELAUNCH_EXIT_CODE) {
        restarts += 1;
        log("Tranquility Reload Tranquility requested; restarting electron-vite dev...");
        reapWorkerGroupBeforeContinue(start);
        return;
      }
      const exitCode = code ?? (signal ? 1 : 0);
      reapWorkerGroupBeforeContinue(() => finishExit(exitCode));
    });
  };

  const stop = (signal = "SIGTERM") => {
    if (stopping) {
      return;
    }
    stopping = true;
    const active = child;
    const pidFile = getWorkerPidFile();
    let workerPid = readWorkerPid(pidFile);
    if (!active && (!killGroup || workerPid === null)) {
      finishExit(0);
      return;
    }
    const devPid = active && typeof active.pid === "number" && active.pid > 0 ? active.pid : null;
    const signalWorkerPid = (pid, workerSignal) => {
      if (isWorkerGroupAlive(pid)) {
        signalProcess({ pid }, workerSignal, killGroup);
      }
    };
    if (active) {
      signalProcess(active, signal, killGroup);
    }
    if (workerPid !== null) {
      signalWorkerPid(workerPid, signal);
    }
    if (!killGroup) {
      if (!active) {
        finishExit(0);
        return;
      }
      escalationTimer = setTimeout(() => {
        if (finished) {
          return;
        }
        signalProcess(active, "SIGKILL", killGroup);
        if (workerPid !== null) {
          signalWorkerPid(workerPid, "SIGKILL");
        }
        finishExit(1);
      }, terminationTimeoutMs);
      return;
    }

    const startedAt = Date.now();
    let escalated = false;
    const checkGroups = () => {
      if (finished) {
        return;
      }
      const latestWorkerPid = readWorkerPid(pidFile);
      if (latestWorkerPid !== null && latestWorkerPid !== workerPid) {
        workerPid = latestWorkerPid;
        signalWorkerPid(workerPid, signal);
      }
      const devAlive = devPid !== null && isProcessGroupAlive(devPid);
      const workerAlive = workerPid !== null && isWorkerGroupAlive(workerPid);
      if (!devAlive && !workerAlive) {
        finishExit(0);
        return;
      }
      if (!escalated && Date.now() - startedAt >= terminationTimeoutMs) {
        escalated = true;
        if (devAlive && active) {
          signalProcess(active, "SIGKILL", killGroup);
        }
        if (workerAlive && workerPid !== null) {
          signalWorkerPid(workerPid, "SIGKILL");
        }
      }
      groupPollTimer = setTimeout(checkGroups, groupPollIntervalMs);
    };
    checkGroups();
  };

  return {
    start,
    stop,
    get child() {
      return child;
    },
    get restarts() {
      return restarts;
    },
  };
}

const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(resolve(invokedPath)).href) {
  const require = createRequire(import.meta.url);
  const { ensureDevElectronIdentity } = require("./ensure-dev-electron-identity.cjs");
  const devIdentity = ensureDevElectronIdentity();
  const supervisor = createDevSupervisor({
    electronExecPath: devIdentity.executablePath,
  });
  for (const signal of SUPERVISOR_SIGNALS) {
    process.on(signal, () => {
      supervisor.stop(signal);
    });
  }
  supervisor.start();
}
