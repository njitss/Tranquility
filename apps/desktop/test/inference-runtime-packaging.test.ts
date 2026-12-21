import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { WorkerManager } from "../src/main/core/worker-manager.js";

interface PlannedCommand {
  command: string;
  args: string[];
}

interface RuntimePlan {
  supported: boolean;
  reason?: string;
  inferenceDir?: string;
  outputDir?: string;
  pythonDir?: string;
  sitePackagesDir?: string;
  metadataPath?: string;
  pythonBinary?: string;
  avspeechSource?: string;
  avspeechBinary?: string;
  requirementsPath?: string;
  metadata?: Record<string, unknown>;
  commands?: {
    installPython: PlannedCommand;
    findPython: PlannedCommand;
    checkPythonArch: PlannedCommand;
    compileAvSpeech: PlannedCommand;
    exportRequirements: PlannedCommand;
    installRequirements: PlannedCommand;
    installProject: PlannedCommand;
  };
}

interface BundleScript {
  createInferenceRuntimePlan(options: {
    desktopDir: string;
    platform: string;
    arch: string;
    pythonVersion?: string;
  }): RuntimePlan;
  bundleInferenceRuntime(options: Record<string, unknown>): Promise<{
    bundled: boolean;
    reason?: string;
    outputDir?: string;
  }>;
}

interface BeforePackScript {
  runBeforePack(
    context: { electronPlatformName: string; arch?: number | string },
    deps?: {
      exec?: (command: string, args: string[], options: Record<string, unknown>) => void;
      bundle?: (options: Record<string, unknown>) => Promise<{ bundled: boolean; reason?: string }>;
      log?: (message: string) => void;
    },
  ): Promise<void>;
}

interface EnsureMacosHelperScript {
  ensureMacosHelper(options?: {
    desktopDir?: string;
    platform?: string;
    exec?: (command: string, args: string[], options: Record<string, unknown>) => void;
    log?: (message: string) => void;
  }): { built: boolean; reason?: string };
}

interface RunCall {
  command: string;
  args: string[];
  options: Record<string, unknown>;
}

const require = createRequire(import.meta.url);
const bundleScript = require("../scripts/bundle-inference-runtime.cjs") as BundleScript;
const beforePackScript = require("../scripts/before-pack.cjs") as BeforePackScript;
const ensureMacosHelperScript =
  require("../scripts/ensure-macos-helper.cjs") as EnsureMacosHelperScript;

function writeFakeManagedPython(pythonRoot: string): void {
  mkdirSync(path.join(pythonRoot, "bin"), { recursive: true });
  const pythonPath = path.join(pythonRoot, "bin", "python3");
  writeFileSync(pythonPath, "#!/bin/sh\n");
  chmodSync(pythonPath, 0o755);
}

function makeFakeRun(
  pythonRoot: string,
  options: { arch?: string } = {},
): {
  run: (command: string, args: string[], runOptions?: Record<string, unknown>) => string;
  calls: RunCall[];
} {
  const calls: RunCall[] = [];
  const run = (command: string, args: string[], runOptions: Record<string, unknown> = {}) => {
    calls.push({ command, args, options: runOptions });
    if (command === "uv" && args[0] === "python" && args[1] === "find") {
      return `${path.join(pythonRoot, "bin", "python3")}\n`;
    }
    if (command === "/usr/bin/lipo") {
      return `${options.arch ?? "arm64"}\n`;
    }
    if (command === "swiftc") {
      const outputPath = args[args.indexOf("-o") + 1];
      if (outputPath) {
        mkdirSync(path.dirname(outputPath), { recursive: true });
        writeFileSync(outputPath, "#!/bin/sh\nexit 0\n");
        chmodSync(outputPath, 0o755);
      }
      return "";
    }
    if (command === "uv" && args[0] === "export") {
      const outputPath = args[args.indexOf("--output-file") + 1];
      if (outputPath) {
        writeFileSync(outputPath, "fastapi==0.165.0\n");
      }
      return "";
    }
    if (command === "uv" && args[0] === "pip") {
      const targetIndex = args.indexOf("--target");
      const target = targetIndex >= 0 ? args[targetIndex + 1] : undefined;
      if (target) {
        const packageDir = path.join(target, "tranquility_inference");
        mkdirSync(packageDir, { recursive: true });
        writeFileSync(path.join(packageDir, "__main__.py"), "");
      }
      return "";
    }
    return "";
  };
  return { run, calls };
}

describe("inference runtime bundler", () => {
  it("plans a relocatable darwin arm64 runtime with standalone Python and mlx extra", () => {
    const plan = bundleScript.createInferenceRuntimePlan({
      desktopDir: "/repo/apps/desktop",
      platform: "darwin",
      arch: "arm64",
    });

    expect(plan.supported).toBe(true);
    expect(plan.inferenceDir).toBe("/repo/services/inference");
    expect(plan.outputDir).toBe("/repo/apps/desktop/build/inference");
    expect(plan.pythonDir).toBe("/repo/apps/desktop/build/inference/python");
    expect(plan.sitePackagesDir).toBe("/repo/apps/desktop/build/inference/site-packages");
    expect(plan.metadataPath).toBe("/repo/apps/desktop/build/inference/runtime.json");
    expect(plan.pythonBinary).toBe("/repo/apps/desktop/build/inference/python/bin/python3");
    expect(plan.avspeechSource).toBe("/repo/services/inference/native/tranquility-avspeech.swift");
    expect(plan.avspeechBinary).toBe("/repo/apps/desktop/build/inference/bin/tranquility-avspeech");
    expect(plan.requirementsPath).toBe("/repo/apps/desktop/build/inference/requirements.lock.txt");
    expect(plan.metadata).toEqual({
      schemaVersion: 1,
      platform: "darwin",
      arch: "arm64",
      python: "python/bin/python3",
      pythonPath: ["site-packages"],
      extras: ["mlx"],
    });
    expect(plan.commands).toEqual({
      installPython: { command: "uv", args: ["python", "install", "3.12"] },
      findPython: {
        command: "uv",
        args: ["python", "find", "--managed-python", "3.12"],
      },
      checkPythonArch: {
        command: "/usr/bin/lipo",
        args: ["-archs", "/repo/apps/desktop/build/inference/python/bin/python3"],
      },
      compileAvSpeech: {
        command: "swiftc",
        args: [
          "-O",
          "/repo/services/inference/native/tranquility-avspeech.swift",
          "-o",
          "/repo/apps/desktop/build/inference/bin/tranquility-avspeech",
        ],
      },
      exportRequirements: {
        command: "uv",
        args: [
          "export",
          "--directory",
          "/repo/services/inference",
          "--locked",
          "--extra",
          "mlx",
          "--no-dev",
          "--no-emit-project",
          "--format",
          "requirements-txt",
          "--output-file",
          "/repo/apps/desktop/build/inference/requirements.lock.txt",
        ],
      },
      installRequirements: {
        command: "uv",
        args: [
          "pip",
          "install",
          "--python",
          "/repo/apps/desktop/build/inference/python/bin/python3",
          "--target",
          "/repo/apps/desktop/build/inference/site-packages",
          "--link-mode",
          "copy",
          "--no-deps",
          "--require-hashes",
          "-r",
          "/repo/apps/desktop/build/inference/requirements.lock.txt",
        ],
      },
      installProject: {
        command: "uv",
        args: [
          "pip",
          "install",
          "--python",
          "/repo/apps/desktop/build/inference/python/bin/python3",
          "--target",
          "/repo/apps/desktop/build/inference/site-packages",
          "--link-mode",
          "copy",
          "--no-deps",
          "/repo/services/inference",
        ],
      },
    });
  });

  it("skips unsupported platforms with a clear reason", () => {
    for (const [platform, arch] of [
      ["linux", "x64"],
      ["win32", "x64"],
      ["darwin", "x64"],
    ] as const) {
      const plan = bundleScript.createInferenceRuntimePlan({
        desktopDir: "/repo/apps/desktop",
        platform,
        arch,
      });

      expect(plan.supported).toBe(false);
      expect(plan.reason).toContain(`${platform}-${arch}`);
    }
  });

  it("fails clearly when uv is unavailable", async () => {
    const run = () => {
      throw Object.assign(new Error("spawnSync uv ENOENT"), { code: "ENOENT" });
    };

    await expect(
      bundleScript.bundleInferenceRuntime({
        desktopDir: "/repo/apps/desktop",
        platform: "darwin",
        arch: "arm64",
        run,
      }),
    ).rejects.toThrow("uv is required to bundle the inference runtime");
  });

  it("stages Python, helper, lock-based deps, and launch metadata before replacing output", async () => {
    const tempRoot = mkdtempSync(path.join(tmpdir(), "tranquility-bundle-"));
    const desktopDir = path.join(tempRoot, "apps", "desktop");
    const outputDir = path.join(desktopDir, "build", "inference");
    const stagingDir = `${outputDir}.staging-${process.pid}`;
    const managedPythonRoot = path.join(tempRoot, "managed-python");
    const inferenceDir = path.join(tempRoot, "services", "inference");

    try {
      mkdirSync(outputDir, { recursive: true });
      writeFileSync(path.join(outputDir, "stale.txt"), "stale");
      writeFakeManagedPython(managedPythonRoot);
      const { run, calls } = makeFakeRun(managedPythonRoot);

      const result = await bundleScript.bundleInferenceRuntime({
        desktopDir,
        platform: "darwin",
        arch: "arm64",
        run,
        log: () => {},
      });

      expect(result.bundled).toBe(true);
      expect(existsSync(path.join(outputDir, "stale.txt"))).toBe(false);
      expect(existsSync(path.join(outputDir, "python", "bin", "python3"))).toBe(true);
      expect(existsSync(path.join(outputDir, "bin", "tranquility-avspeech"))).toBe(true);
      expect(existsSync(path.join(outputDir, "requirements.lock.txt"))).toBe(false);
      expect(existsSync(stagingDir)).toBe(false);
      expect(JSON.parse(readFileSync(path.join(outputDir, "runtime.json"), "utf8"))).toEqual({
        schemaVersion: 1,
        platform: "darwin",
        arch: "arm64",
        python: "python/bin/python3",
        pythonPath: ["site-packages"],
        extras: ["mlx"],
      });

      const stagedPython = path.join(stagingDir, "python", "bin", "python3");
      const stagedSitePackages = path.join(stagingDir, "site-packages");
      const stagedRequirements = path.join(stagingDir, "requirements.lock.txt");

      const archCall = calls.find((call) => call.command === "/usr/bin/lipo");
      expect(archCall?.args).toEqual(["-archs", stagedPython]);

      const compileCall = calls.find((call) => call.command === "swiftc");
      expect(compileCall?.args).toEqual([
        "-O",
        path.join(inferenceDir, "native", "tranquility-avspeech.swift"),
        "-o",
        path.join(stagingDir, "bin", "tranquility-avspeech"),
      ]);

      const exportCall = calls.find((call) => call.command === "uv" && call.args[0] === "export");
      expect(exportCall?.args).toEqual(
        expect.arrayContaining([
          "--locked",
          "--extra",
          "mlx",
          "--no-emit-project",
          "--output-file",
          stagedRequirements,
        ]),
      );

      const pipCalls = calls.filter((call) => call.command === "uv" && call.args[0] === "pip");
      expect(pipCalls).toHaveLength(2);
      const installRequirementsCall = pipCalls.find((call) => call.args.includes("-r"));
      expect(installRequirementsCall?.args).toEqual(
        expect.arrayContaining([
          "--python",
          stagedPython,
          "--target",
          stagedSitePackages,
          "--no-deps",
          "--require-hashes",
          "-r",
          stagedRequirements,
        ]),
      );
      const installProjectCall = pipCalls.find((call) => !call.args.includes("-r"));
      expect(installProjectCall?.args).toEqual(
        expect.arrayContaining([
          "--no-deps",
          "--python",
          stagedPython,
          "--target",
          stagedSitePackages,
          inferenceDir,
        ]),
      );
      expect(calls.every((call) => call.args.every((arg) => !arg.includes("[mlx]")))).toBe(true);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("rejects a staged Python interpreter for the wrong architecture", async () => {
    const tempRoot = mkdtempSync(path.join(tmpdir(), "tranquility-bundle-arch-"));
    const desktopDir = path.join(tempRoot, "apps", "desktop");
    const outputDir = path.join(desktopDir, "build", "inference");
    const stagingDir = `${outputDir}.staging-${process.pid}`;
    const managedPythonRoot = path.join(tempRoot, "managed-python");

    try {
      writeFakeManagedPython(managedPythonRoot);
      const { run } = makeFakeRun(managedPythonRoot, { arch: "x86_64" });

      await expect(
        bundleScript.bundleInferenceRuntime({
          desktopDir,
          platform: "darwin",
          arch: "arm64",
          run,
          log: () => {},
        }),
      ).rejects.toThrow("expected arm64, got x86_64");
      expect(existsSync(stagingDir)).toBe(false);
      expect(existsSync(outputDir)).toBe(false);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("clears stale runtime output when skipping an unsupported target", async () => {
    const tempRoot = mkdtempSync(path.join(tmpdir(), "tranquility-bundle-skip-"));
    const desktopDir = path.join(tempRoot, "apps", "desktop");
    const outputDir = path.join(desktopDir, "build", "inference");
    const run = vi.fn();

    try {
      mkdirSync(outputDir, { recursive: true });
      writeFileSync(path.join(outputDir, "stale.txt"), "stale");

      const result = await bundleScript.bundleInferenceRuntime({
        desktopDir,
        platform: "darwin",
        arch: "x64",
        run,
        log: () => {},
      });

      expect(result.bundled).toBe(false);
      expect(result.reason).toContain("darwin-x64");
      expect(run).not.toHaveBeenCalled();
      expect(existsSync(outputDir)).toBe(false);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("relocates a staged runtime and launches a worker with isolated environment", async () => {
    const tempRoot = mkdtempSync(path.join(tmpdir(), "tranquility-bundle-relocate-"));
    const desktopDir = path.join(tempRoot, "apps", "desktop");
    const outputDir = path.join(desktopDir, "build", "inference");
    const relocatedDir = path.join(tempRoot, "relocated", "inference");
    const managedPythonRoot = path.join(tempRoot, "managed-python");
    const previousPythonPath = process.env.PYTHONPATH;
    const previousPythonHome = process.env.PYTHONHOME;

    const fakePythonScript = `
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const args = process.argv.slice(2);
const fail = (message) => {
  process.stderr.write(message + "\\n");
  process.exit(2);
};
if (process.env.PYTHONHOME) fail("PYTHONHOME leaked");
if (process.env.PYTHONNOUSERSITE !== "1") fail("PYTHONNOUSERSITE missing");
if (process.env.PYTHONDONTWRITEBYTECODE !== "1") fail("PYTHONDONTWRITEBYTECODE missing");
if (
  fs.realpathSync(process.env.PYTHONPATH) !==
  path.join(fs.realpathSync(process.cwd()), "site-packages")
) {
  fail("PYTHONPATH mismatch: " + process.env.PYTHONPATH + " cwd=" + process.cwd());
}
if (!args.includes("-m") || !args.includes("tranquility_inference")) fail("module missing");
if (!fs.existsSync(path.join(process.env.PYTHONPATH, "tranquility_inference", "__main__.py"))) {
  fail("staged package missing");
}
if (process.env.TRANQUILITY_MOCK_MODE !== "1") fail("mock mode missing");
const port = Number(args[args.indexOf("--port") + 1]);
const server = http.createServer((req, res) => {
  const authorized = req.headers.authorization === "Bearer " + process.env.TRANQUILITY_WORKER_TOKEN;
  if (req.url === "/health" && authorized) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end('{"status":"ok"}');
    return;
  }
  res.writeHead(401);
  res.end();
});
server.listen(port, "127.0.0.1");
process.on("SIGTERM", () => server.close(() => process.exit(0)));
`;

    try {
      process.env.PYTHONPATH = "/host/pythonpath";
      process.env.PYTHONHOME = "/host/pythonhome";
      mkdirSync(path.join(managedPythonRoot, "bin"), { recursive: true });
      writeFileSync(path.join(managedPythonRoot, "fake-python.cjs"), fakePythonScript);
      const escapedExecPath = process.execPath.replace(/'/g, "'\\''");
      const wrapper = `#!/bin/sh
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec '${escapedExecPath}' "$SCRIPT_DIR/../fake-python.cjs" "$@"
`;
      const pythonPath = path.join(managedPythonRoot, "bin", "python3");
      writeFileSync(pythonPath, wrapper);
      chmodSync(pythonPath, 0o755);
      const { run } = makeFakeRun(managedPythonRoot);

      const result = await bundleScript.bundleInferenceRuntime({
        desktopDir,
        platform: "darwin",
        arch: "arm64",
        run,
        log: () => {},
      });
      expect(result.bundled).toBe(true);

      mkdirSync(path.dirname(relocatedDir), { recursive: true });
      renameSync(outputDir, relocatedDir);
      expect(existsSync(path.join(relocatedDir, "bin", "tranquility-avspeech"))).toBe(true);

      const manager = new WorkerManager({
        inferenceDir: relocatedDir,
        userDataDir: path.join(tempRoot, "userdata"),
        mockMode: true,
        startupTimeoutMs: 5_000,
        shutdownTimeoutMs: 2_000,
      });
      const info = await manager.start();
      expect(info.managed).toBe(true);
      expect(info.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      await manager.stop();
      expect(manager.getInfo()).toBeNull();
    } finally {
      if (previousPythonPath === undefined) {
        Reflect.deleteProperty(process.env, "PYTHONPATH");
      } else {
        process.env.PYTHONPATH = previousPythonPath;
      }
      if (previousPythonHome === undefined) {
        Reflect.deleteProperty(process.env, "PYTHONHOME");
      } else {
        process.env.PYTHONHOME = previousPythonHome;
      }
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});

describe("development macOS helper freshness", () => {
  const helperSources = [
    "native/macos/build-helper.sh",
    "native/macos/tranquility-macos-helper.swift",
    "native/macos/tranquility-modern-dictation.swift",
  ];

  function writeFakeHelperTree(options: {
    sourceMtimeSec: number;
    binaryMtimeSec?: number;
  }): string {
    const desktopDir = mkdtempSync(path.join(tmpdir(), "tranquility-helper-freshness-"));
    mkdirSync(path.join(desktopDir, "native/macos/build"), { recursive: true });
    for (const relativePath of helperSources) {
      const sourcePath = path.join(desktopDir, relativePath);
      writeFileSync(sourcePath, "// source\n");
      utimesSync(sourcePath, options.sourceMtimeSec, options.sourceMtimeSec);
    }
    if (options.binaryMtimeSec !== undefined) {
      const binaryPath = path.join(desktopDir, "native/macos/build/tranquility-macos-helper");
      writeFileSync(binaryPath, "#!/bin/sh\n");
      utimesSync(binaryPath, options.binaryMtimeSec, options.binaryMtimeSec);
    }
    return desktopDir;
  }

  it("rebuilds the helper when the dev binary is missing or older than any helper source", () => {
    const missingDir = writeFakeHelperTree({ sourceMtimeSec: 200 });
    const staleDir = writeFakeHelperTree({ sourceMtimeSec: 200, binaryMtimeSec: 100 });
    try {
      for (const desktopDir of [missingDir, staleDir]) {
        const exec = vi.fn();
        const log = vi.fn();
        const result = ensureMacosHelperScript.ensureMacosHelper({
          desktopDir,
          platform: "darwin",
          exec,
          log,
        });

        expect(result).toEqual({ built: true });
        expect(exec).toHaveBeenCalledTimes(1);
        const [command, args, options] = exec.mock.calls[0] as unknown as [
          string,
          string[],
          { stdio: string },
        ];
        expect(command).toBe("bash");
        expect(args).toEqual([path.join(desktopDir, "native/macos/build-helper.sh")]);
        expect(options).toEqual({ stdio: "inherit" });
        expect(log).toHaveBeenCalledWith("Building macOS helper...");
      }
    } finally {
      rmSync(missingDir, { recursive: true, force: true });
      rmSync(staleDir, { recursive: true, force: true });
    }
  });

  it("skips rebuilding when the dev helper binary is up to date or the platform is not macOS", () => {
    const freshDir = writeFakeHelperTree({ sourceMtimeSec: 100, binaryMtimeSec: 200 });
    try {
      const freshExec = vi.fn();
      expect(
        ensureMacosHelperScript.ensureMacosHelper({
          desktopDir: freshDir,
          platform: "darwin",
          exec: freshExec,
        }),
      ).toEqual({ built: false, reason: "up-to-date" });
      expect(freshExec).not.toHaveBeenCalled();

      const linuxExec = vi.fn();
      expect(
        ensureMacosHelperScript.ensureMacosHelper({
          desktopDir: freshDir,
          platform: "linux",
          exec: linuxExec,
        }),
      ).toEqual({ built: false, reason: "not-darwin" });
      expect(linuxExec).not.toHaveBeenCalled();
    } finally {
      rmSync(freshDir, { recursive: true, force: true });
    }
  });

  it("wires helper freshness checks into the desktop development script", () => {
    const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const pkg = JSON.parse(readFileSync(path.join(desktopDir, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts.dev).toBe(
      "node scripts/ensure-macos-helper.cjs && node scripts/dev-supervisor.mjs",
    );
  });
});

describe("beforePack hook", () => {
  it("builds the macOS helper and bundles the inference runtime for darwin arm64", async () => {
    const exec = vi.fn();
    const bundle = vi.fn(async () => ({ bundled: true }));

    await beforePackScript.runBeforePack(
      { electronPlatformName: "darwin", arch: 3 },
      { exec, bundle, log: () => {} },
    );

    expect(exec).toHaveBeenCalledTimes(1);
    const [command, args, options] = exec.mock.calls[0] as unknown as [
      string,
      string[],
      { stdio: string },
    ];
    expect(command).toBe("bash");
    expect(args[0]).toMatch(/native\/macos\/build-helper\.sh$/);
    expect(options).toEqual({ stdio: "inherit" });

    expect(bundle).toHaveBeenCalledTimes(1);
    expect(bundle.mock.calls[0]?.[0]).toMatchObject({
      platform: "darwin",
      arch: "arm64",
    });
  });

  it("rejects macOS packaging when the bundler cannot build the runtime for the target arch", async () => {
    const exec = vi.fn();
    const bundle = vi.fn(async () => ({
      bundled: false,
      reason: "Bundled inference runtime is only built for macOS arm64 (requested darwin-x64).",
    }));

    await expect(
      beforePackScript.runBeforePack(
        { electronPlatformName: "darwin", arch: 1 },
        { exec, bundle, log: () => {} },
      ),
    ).rejects.toThrow(/Bundled inference runtime is only built for macOS arm64/);
    expect(bundle).toHaveBeenCalledWith(
      expect.objectContaining({ platform: "darwin", arch: "x64" }),
    );
  });

  it("rejects macOS packaging when the bundler returns no bundled runtime", async () => {
    const bundle = vi.fn(async () => ({ bundled: false }));
    await expect(
      beforePackScript.runBeforePack(
        { electronPlatformName: "darwin", arch: 3 },
        { exec: vi.fn(), bundle, log: () => {} },
      ),
    ).rejects.toThrow(/Bundled inference runtime/);
  });

  it("skips helper compilation and bundling on non-macOS platforms", async () => {
    const exec = vi.fn();
    const bundle = vi.fn(async () => ({ bundled: true }));

    await beforePackScript.runBeforePack(
      { electronPlatformName: "win32", arch: 1 },
      { exec, bundle, log: () => {} },
    );
    expect(exec).not.toHaveBeenCalled();
    expect(bundle).not.toHaveBeenCalled();
  });
});

describe("macOS packaging configuration", () => {
  const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

  it("ships and explicitly ad-hoc signs the bundled runtime and helpers", () => {
    const config = readFileSync(path.join(desktopDir, "electron-builder.yml"), "utf8");

    expect(config).toMatch(/^beforePack:\s*\.\/scripts\/before-pack\.cjs$/m);
    expect(config).toMatch(/asarUnpack:\s*\n\s*-\s*"?\*\*\/node_modules\/better-sqlite3\/\*\*"?/);
    expect(config).toMatch(/from:\s*resources\/tray\s*\n\s*to:\s*tray/);

    const macConfig = config.slice(config.indexOf("\nmac:"));
    expect(macConfig).toMatch(
      /from:\s*native\/macos\/build\/tranquility-macos-helper\s*\n\s*to:\s*native\/macos\/tranquility-macos-helper/,
    );
    expect(macConfig).toMatch(/from:\s*build\/inference\s*\n\s*to:\s*inference/);
    expect(macConfig).toMatch(/identity:\s*"-"/);
    expect(macConfig).toMatch(/hardenedRuntime:\s*false/);
    expect(macConfig).toMatch(/notarize:\s*false/);
    expect(macConfig).toMatch(
      /binaries:\s*\n\s*-\s*Contents\/Resources\/native\/macos\/tranquility-macos-helper\s*\n\s*-\s*Contents\/Resources\/inference\/python\/bin\/python3\s*\n\s*-\s*Contents\/Resources\/inference\/bin\/tranquility-avspeech/,
    );
  });

  it("adds dictation usage strings and audio-input entitlements without changing ad-hoc signing", () => {
    const config = readFileSync(path.join(desktopDir, "electron-builder.yml"), "utf8");
    const macConfig = config.slice(config.indexOf("\nmac:"));

    expect(macConfig).toMatch(/^\s*LSUIElement:\s*true$/m);
    expect(macConfig).toMatch(
      /^\s*NSMicrophoneUsageDescription:\s*"Tranquility needs microphone access for offline dictation\."$/m,
    );
    expect(macConfig).toMatch(
      /^\s*NSSpeechRecognitionUsageDescription:\s*"Tranquility uses speech recognition to transcribe your dictation on this Mac\."$/m,
    );
    expect(macConfig).toMatch(/^\s*entitlements:\s*resources\/entitlements\.mac\.plist$/m);
    expect(macConfig).toMatch(
      /^\s*entitlementsInherit:\s*resources\/entitlements\.mac\.inherit\.plist$/m,
    );
    expect(macConfig).toMatch(/identity:\s*"-"/);
    expect(macConfig).toMatch(/hardenedRuntime:\s*false/);
    expect(macConfig).toMatch(/notarize:\s*false/);
    expect(macConfig).not.toMatch(/helperBundleId:/);

    for (const relativePath of [
      "resources/entitlements.mac.plist",
      "resources/entitlements.mac.inherit.plist",
    ]) {
      const plist = readFileSync(path.join(desktopDir, relativePath), "utf8");
      for (const key of [
        "com.apple.security.device.audio-input",
        "com.apple.security.cs.allow-jit",
        "com.apple.security.cs.allow-unsigned-executable-memory",
        "com.apple.security.cs.disable-library-validation",
      ]) {
        expect(plist).toMatch(new RegExp(`<key>${key.replace(/\./g, "\\.")}</key>\\s*<true/>`));
      }
    }
  });

  it("keeps native dictation modes in the single compiled helper binary", () => {
    const helper = readFileSync(
      path.join(desktopDir, "native/macos/tranquility-macos-helper.swift"),
      "utf8",
    );
    const script = readFileSync(path.join(desktopDir, "native/macos/build-helper.sh"), "utf8");

    for (const mode of [
      "dictation-check",
      "dictation-prepare",
      "dictation",
      "dictation-request-speech",
      "inject",
      "now-playing",
    ]) {
      expect(helper).toMatch(new RegExp(`case "${mode}":`));
    }
    expect(helper).toContain('"tranquility_modern_prepare_start"');
    expect(helper).toContain('"tranquility_modern_prepare_cancel"');
    expect(helper).toContain('"tranquility_modern_prepare_dispose"');
    expect(helper).toContain('"tranquility_modern_prepare_release_reservation"');
    expect(helper).toContain("prepareCancellationGraceSeconds");
    const prepareControllerIndex = helper.indexOf("final class DictationPrepareController");
    const cancelMethodIndex = helper.indexOf("func cancel() {", prepareControllerIndex);
    const cancelMethodEnd = helper.indexOf("func handleModernEvent", cancelMethodIndex);
    expect(cancelMethodIndex).toBeGreaterThan(-1);
    const cancelMethodSource = helper.slice(cancelMethodIndex, cancelMethodEnd);
    expect(cancelMethodSource).toContain("prepareCancellationGraceSeconds");
    expect(cancelMethodSource).toContain("releasePrepareReservation");
    expect(cancelMethodSource.indexOf("releasePrepareReservation")).toBeLessThan(
      cancelMethodSource.indexOf('finishError("canceled")'),
    );
    const modern = readFileSync(
      path.join(desktopDir, "native/macos/tranquility-modern-dictation.swift"),
      "utf8",
    );
    expect(modern).toContain("AssetInventory.reserve(locale:");
    expect(modern).toContain("AssetInventory.release(reservedLocale:");
    expect(modern).toContain("assetInstallationRequest(");
    expect(modern).toContain("downloadAndInstall()");
    expect(modern).toContain("withTaskCancellationHandler");
    expect(modern).toContain("releaseReservationBlocking");
    expect(modern).toContain("releasingReservation");
    expect(modern).toMatch(/@_cdecl\("tranquility_modern_prepare_start"\)/);
    expect(modern).toMatch(/@_cdecl\("tranquility_modern_prepare_release_reservation"\)/);
    const reserveIndex = modern.indexOf("AssetInventory.reserve(locale:");
    const setReservationIndex = modern.indexOf("setReservationLocale(locale)", reserveIndex);
    expect(reserveIndex).toBeGreaterThan(-1);
    expect(setReservationIndex).toBeGreaterThan(reserveIndex);
    const reserveSource = modern.slice(reserveIndex, setReservationIndex);
    expect(reserveSource).toContain("Task.isCancelled");
    expect(reserveSource).toContain("AssetInventory.release(reservedLocale: locale)");
    const installationRequestIndex = modern.indexOf("AssetInventory.assetInstallationRequest(");
    const downloadAndInstallIndex = modern.indexOf(
      "request.downloadAndInstall()",
      installationRequestIndex,
    );
    expect(installationRequestIndex).toBeGreaterThan(-1);
    expect(downloadAndInstallIndex).toBeGreaterThan(installationRequestIndex);
    expect(modern.slice(installationRequestIndex, downloadAndInstallIndex)).toContain(
      "Task.isCancelled",
    );
    const cancellationHandlerIndex = modern.indexOf("withTaskCancellationHandler");
    expect(modern.slice(cancellationHandlerIndex, cancellationHandlerIndex + 400)).toContain(
      "progressTask.cancel()",
    );
    const runIndex = modern.indexOf("private func run() async");
    const runSource = modern.slice(runIndex, runIndex + 300);
    expect(runSource.indexOf("releaseReservationIfNeeded")).toBeGreaterThan(-1);
    expect(runSource.indexOf("releaseReservationIfNeeded")).toBeLessThan(
      runSource.indexOf("emitTerminal(event)"),
    );
    expect(script.match(/-o "\$OUTPUT_BINARY"/g)).toHaveLength(1);
    const pkg = JSON.parse(readFileSync(path.join(desktopDir, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["build:macos-helper"]).toBe("bash native/macos/build-helper.sh");
  });

  it("runs a macOS helper compile smoke in CI without TCC, signing secrets, or real speech", () => {
    const workflow = readFileSync(
      path.resolve(desktopDir, "../../.github/workflows/ci.yml"),
      "utf8",
    );
    const step = workflow.match(
      /-\s+name:\s*Compile macOS helper[\s\S]*?(?=\n\s*-\s+(?:name:|uses:))/,
    );

    expect(workflow).toMatch(/runs-on:\s*macos-latest/);
    expect(step?.[0]).toContain("pnpm --filter @tranquility/desktop build:macos-helper");
    expect(step?.[0]).not.toMatch(/secrets\.|APPLE_|CSC_|notar/i);
    expect(workflow).toMatch(/name:\s*Test\b[\s\S]*run:\s*pnpm test/);
    expect(workflow).toMatch(/name:\s*E2E\b[\s\S]*run:\s*pnpm test:e2e/);
  });

  it("builds the single macOS helper for arm64 macOS 11 with speech/audio framework linkage", () => {
    const script = readFileSync(path.join(desktopDir, "native/macos/build-helper.sh"), "utf8");

    expect(script).toMatch(/-target\s+arm64-apple-macos11\.0/);
    for (const framework of [
      "AppKit",
      "ApplicationServices",
      "CoreGraphics",
      "Speech",
      "AVFAudio",
      "AVFoundation",
      "MediaPlayer",
    ]) {
      expect(script).toContain(`-framework ${framework}`);
    }
    expect(script).toContain("tranquility-macos-helper.swift");
    expect(script).toContain("tranquility-modern-dictation.swift");
    expect(script).toContain("-emit-library");
    expect(script).toContain("__modern_dict");
    expect(script).toContain("libswift_Concurrency");
    expect(script).toContain("swift_task_");
    expect(script).toContain("minos 11.0");
    expect(script).toContain('"$OUTPUT_BINARY"');
  });

  it("declares electron-builder and an arm64 macOS distribute script", () => {
    const pkg = JSON.parse(readFileSync(path.join(desktopDir, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
      devDependencies: Record<string, string>;
      build?: unknown;
    };

    expect(pkg.devDependencies["electron-builder"]).toBeTruthy();
    expect(pkg.scripts["dist:mac"]).toBe("electron-vite build && electron-builder --mac --arm64");
    expect(pkg.build).toBeUndefined();
  });
});

describe("macOS dictation helper documentation", () => {
  const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const repoRoot = path.resolve(desktopDir, "../..");
  const nativeReadme = readFileSync(path.join(desktopDir, "native/macos/README.md"), "utf8");
  const rootReadme = readFileSync(path.join(repoRoot, "README.md"), "utf8");

  it("documents helper dictation modes, single-binary arm64 macOS 11 build, and ad-hoc packaging", () => {
    for (const mode of [
      "hotkeys",
      "capture",
      "check",
      "dictation-check",
      "dictation-prepare",
      "dictation",
      "dictation-request-speech",
      "inject",
      "now-playing",
    ]) {
      expect(nativeReadme).toMatch(new RegExp(`\`${mode}(?:\`| )`));
    }
    expect(nativeReadme).toMatch(/arm64/);
    expect(nativeReadme).toMatch(/macOS 11/);
    expect(nativeReadme).toContain("minos 11.0");
    for (const framework of ["Speech", "AVFAudio", "AVFoundation", "MediaPlayer"]) {
      expect(nativeReadme).toContain(framework);
    }
    expect(nativeReadme).toMatch(/single (binary|helper)/i);
    expect(nativeReadme).toContain("build:macos-helper");
    expect(nativeReadme).toContain("beforePack");

    expect(nativeReadme).toMatch(/identity:\s*"-"/);
    expect(nativeReadme).toMatch(/hardenedRuntime:\s*false/);
    expect(nativeReadme).toMatch(/notarize:\s*false/);
    expect(nativeReadme).toMatch(/no Developer ID or Apple credentials/i);
    expect(nativeReadme).toContain("com.apple.security.device.audio-input");
    expect(nativeReadme).toContain("resources/entitlements.mac.plist");
    expect(nativeReadme).toContain("resources/entitlements.mac.inherit.plist");
    expect(nativeReadme).toMatch(/LSUIElement/);
    expect(nativeReadme).toContain("NSMicrophoneUsageDescription");
    expect(nativeReadme).toContain("NSSpeechRecognitionUsageDescription");
    expect(nativeReadme).toContain(
      "Tranquility uses speech recognition to transcribe your dictation on this Mac.",
    );
    expect(nativeReadme).toContain("plutil");
    expect(nativeReadme).toContain("codesign -d --entitlements");
    expect(nativeReadme).toMatch(/no separate helper bundle ID|separate helper bundle ID/i);
    expect(nativeReadme).toContain("dist/mac-arm64/Tranquility.app");
    expect(nativeReadme).toContain("APP=/Applications/Tranquility.app");
    expect(nativeReadme).toMatch(/before installing/i);
  });

  it("documents the native macOS Now Playing bridge and physical hardware verification gate", () => {
    const helper = readFileSync(
      path.join(desktopDir, "native/macos/tranquility-macos-helper.swift"),
      "utf8",
    );
    expect(helper).toContain("MPNowPlayingInfoCenter");
    expect(helper).toContain("MPRemoteCommandCenter");
    expect(helper).toContain("nowPlayingProtocolVersion");
    expect(helper).toContain("nextTrackCommand");
    expect(helper).toContain("previousTrackCommand");
    expect(helper).toContain("stopCommand");
    expect(helper).toContain("ownerBookId: String?");
    expect(helper).toContain("ownerBookId: command.ownerBookId");
    expect(helper).toContain("info[MPMediaItemPropertyAlbumTitle] = ownerBookId");
    expect(helper).toContain(
      "info[MPNowPlayingInfoPropertyExternalContentIdentifier] = ownerBookId",
    );
    expect(helper).toContain("info.removeValue(forKey: MPMediaItemPropertyAlbumTitle)");
    expect(helper).toMatch(/func clear\(\)[\s\S]*infoCenter\.nowPlayingInfo = nil/);
    expect(nativeReadme).toContain("MPNowPlayingInfoCenter");
    expect(nativeReadme).toContain("MPRemoteCommandCenter");
    expect(nativeReadme).toContain("now-playing");
    expect(nativeReadme).toMatch(/`next`, `previous`, and `stop`/);
    expect(nativeReadme).toMatch(/metadata update|metadata updates across/i);
    expect(nativeReadme).toMatch(/ownerBookId.*(album|ExternalContentIdentifier|owner metadata)/i);
    expect(nativeReadme).toMatch(/Next Track.*next sentence/is);
    expect(nativeReadme).toMatch(/Previous Track.*previous sentence/is);
    expect(nativeReadme).toMatch(/Stop.*stops.*Read-Aloud/is);
    for (const topic of [
      /keyboard media keys/i,
      /AirPods|headphone inline/i,
      /Control Center/,
      /paused/i,
      /hand-back/i,
      /Spotify/,
      /other audio/i,
      /not interrupted|concurrently|duck/i,
    ]) {
      expect(nativeReadme).toMatch(topic);
    }
  });

  it("documents the physical-macOS-only manual verification checklist without falsely automating it", () => {
    expect(nativeReadme).toMatch(/physical macOS/i);
    expect(nativeReadme).toMatch(/not automated|cannot be automated/i);
    expect(nativeReadme).toMatch(/OPEN.*release-blocking|release-blocking.*OPEN/i);
    expect(nativeReadme).toMatch(/not yet been verified/i);
    expect(nativeReadme).toMatch(/release is blocked until/i);
    expect(nativeReadme).not.toMatch(
      /#240\/#241|Coming soon.*placeholder|placeholder.*Coming soon/i,
    );
    expect(nativeReadme).toContain("Settings → Dictation");
    expect(nativeReadme).toContain("Download Language");
    expect(nativeReadme).not.toContain("Use the packaged ad-hoc build for TCC verification.");
    expect(nativeReadme).toContain(
      "Use the installed `/Applications/Tranquility.app` packaged ad-hoc build for TCC verification.",
    );
    for (const topic of [
      /dev.*packaged TCC|TCC attribution/i,
      /re-?prompt/i,
      /macOS 26/,
      /SFSpeechRecognizer/,
      /unsupported-os/,
      /server fallback|never.*server|no server/i,
      /Microphone/,
      /Speech Recognition/,
      /Privacy_Microphone|deep link/i,
      /Privacy_SpeechRecognition/,
      /Hold/,
      /Toggle/,
      /key-up/i,
      /secure field|password field/i,
      /Cmd\+V/,
      /changeCount/,
      /clipboard/i,
      /crash/,
      /timeout/i,
      /Download Language/,
      /oldest.supported macOS/i,
      /Restart Tranquility/,
    ]) {
      expect(nativeReadme).toMatch(topic);
    }
  });

  it("states that local ad-hoc STT packaging and helper verification need no Developer ID", () => {
    expect(rootReadme).toMatch(/No Developer ID or Apple credentials are required/i);
    expect(rootReadme).toContain("NSSpeechRecognitionUsageDescription");
    expect(rootReadme).toContain("com.apple.security.device.audio-input");
    expect(rootReadme).toContain("apps/desktop/native/macos/README.md");
    expect(rootReadme).toContain("## macOS Dictation Permissions");
    expect(rootReadme).toContain("Privacy_Microphone");
    expect(rootReadme).toContain("Privacy_SpeechRecognition");
    expect(rootReadme).toContain("## macOS On-Device Dictation Helper");
    expect(rootReadme).not.toMatch(/#240\/#241|Coming soon.*placeholder|placeholder.*Coming soon/i);
    expect(rootReadme).toContain("Settings → Dictation");
    expect(rootReadme).toContain("Download Language");
  });

  it("keeps canonical Dictation Engine glossary language and adds no dictation ADR", () => {
    const glossary = readFileSync(path.join(repoRoot, "GLOSSARY.md"), "utf8");
    expect(glossary).toMatch(/\*\*Dictation Engine\*\*:/);
    expect(glossary).toMatch(/Distinct from \*\*Speech Engine\*\*/);

    const adrFiles = readdirSync(path.join(repoRoot, "docs/adr"));
    expect(adrFiles.filter((file) => /dictation|stt/i.test(file))).toEqual([]);
  });
});
