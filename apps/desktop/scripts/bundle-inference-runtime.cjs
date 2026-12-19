const { execFileSync } = require("node:child_process");
const {
  cpSync,
  existsSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} = require("node:fs");
const path = require("node:path");

const PYTHON_VERSION = "3.12";
const RELATIVE_PYTHON = "python/bin/python3";

function createInferenceRuntimePlan({
  desktopDir,
  platform = process.platform,
  arch = process.arch,
  pythonVersion = PYTHON_VERSION,
}) {
  if (platform !== "darwin" || arch !== "arm64") {
    return {
      supported: false,
      reason: `Bundled inference runtime is only built for macOS arm64 (requested ${platform}-${arch}).`,
    };
  }

  const desktopRoot = path.resolve(desktopDir);
  const repoRoot = path.resolve(desktopRoot, "../..");
  const inferenceDir = path.resolve(repoRoot, "services/inference");
  const outputDir = path.resolve(desktopRoot, "build/inference");
  const pythonDir = path.join(outputDir, "python");
  const sitePackagesDir = path.join(outputDir, "site-packages");
  const metadataPath = path.join(outputDir, "runtime.json");
  const pythonBinary = path.join(outputDir, RELATIVE_PYTHON);
  const avspeechSource = path.join(inferenceDir, "native", "tranquility-avspeech.swift");
  const avspeechBinary = path.join(outputDir, "bin", "tranquility-avspeech");
  const requirementsPath = path.join(outputDir, "requirements.lock.txt");

  return {
    supported: true,
    inferenceDir,
    outputDir,
    pythonDir,
    sitePackagesDir,
    metadataPath,
    pythonBinary,
    avspeechSource,
    avspeechBinary,
    requirementsPath,
    metadata: {
      schemaVersion: 1,
      platform,
      arch,
      python: RELATIVE_PYTHON,
      pythonPath: ["site-packages"],
      extras: ["mlx"],
    },
    commands: {
      installPython: {
        command: "uv",
        args: ["python", "install", pythonVersion],
      },
      findPython: {
        command: "uv",
        args: ["python", "find", "--managed-python", pythonVersion],
      },
      checkPythonArch: {
        command: "/usr/bin/lipo",
        args: ["-archs", pythonBinary],
      },
      compileAvSpeech: {
        command: "swiftc",
        args: ["-O", avspeechSource, "-o", avspeechBinary],
      },
      exportRequirements: {
        command: "uv",
        args: [
          "export",
          "--directory",
          inferenceDir,
          "--locked",
          "--extra",
          "mlx",
          "--no-dev",
          "--no-emit-project",
          "--format",
          "requirements-txt",
          "--output-file",
          requirementsPath,
        ],
      },
      installRequirements: {
        command: "uv",
        args: [
          "pip",
          "install",
          "--python",
          pythonBinary,
          "--target",
          sitePackagesDir,
          "--link-mode",
          "copy",
          "--no-deps",
          "--require-hashes",
          "-r",
          requirementsPath,
        ],
      },
      installProject: {
        command: "uv",
        args: [
          "pip",
          "install",
          "--python",
          pythonBinary,
          "--target",
          sitePackagesDir,
          "--link-mode",
          "copy",
          "--no-deps",
          inferenceDir,
        ],
      },
    },
  };
}

function assertUvAvailable(run) {
  try {
    run("uv", ["--version"], { encoding: "utf8" });
  } catch (err) {
    const code = err && typeof err === "object" ? err.code : undefined;
    const message = err instanceof Error ? err.message : String(err);
    if (code === "ENOENT" || message.includes("ENOENT")) {
      throw new Error(
        "uv is required to bundle the inference runtime. Install uv (https://docs.astral.sh/uv/) and retry.",
      );
    }
    throw err;
  }
}

function remapOutputPaths(args, outputDir, stagingDir) {
  return args.map((arg) => {
    if (arg === outputDir || arg.startsWith(`${outputDir}${path.sep}`)) {
      return path.join(stagingDir, path.relative(outputDir, arg));
    }
    return arg;
  });
}

async function bundleInferenceRuntime({
  desktopDir = path.resolve(__dirname, ".."),
  platform = process.platform,
  arch = process.arch,
  pythonVersion = PYTHON_VERSION,
  run = execFileSync,
  log = console.log,
} = {}) {
  const plan = createInferenceRuntimePlan({ desktopDir, platform, arch, pythonVersion });
  if (!plan.supported) {
    rmSync(path.resolve(desktopDir, "build/inference"), { recursive: true, force: true });
    log(`Skipping bundled inference runtime: ${plan.reason}`);
    return { bundled: false, reason: plan.reason };
  }

  assertUvAvailable(run);

  const stagingDir = `${plan.outputDir}.staging-${process.pid}`;
  rmSync(stagingDir, { recursive: true, force: true });

  try {
    run(plan.commands.installPython.command, plan.commands.installPython.args, {
      stdio: "inherit",
    });
    const foundPython = run(plan.commands.findPython.command, plan.commands.findPython.args, {
      encoding: "utf8",
    });
    const managedPython = String(foundPython)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .pop();
    if (!managedPython) {
      throw new Error("uv did not return a managed Python interpreter path.");
    }

    const managedPythonRoot = path.dirname(path.dirname(realpathSync(managedPython)));
    mkdirSync(stagingDir, { recursive: true });
    cpSync(managedPythonRoot, path.join(stagingDir, "python"), {
      recursive: true,
      verbatimSymlinks: true,
    });
    const stagedPython = path.join(stagingDir, "python", "bin", "python3");
    if (!existsSync(stagedPython)) {
      throw new Error(`Bundled Python interpreter is missing at ${stagedPython}.`);
    }

    const archOutput = String(
      run(
        plan.commands.checkPythonArch.command,
        remapOutputPaths(plan.commands.checkPythonArch.args, plan.outputDir, stagingDir),
        { encoding: "utf8" },
      ),
    );
    const archs = archOutput.trim().split(/\s+/).filter(Boolean);
    if (!archs.includes("arm64")) {
      throw new Error(
        `Bundled Python interpreter architecture mismatch: expected arm64, got ${archs.join(" ") || "unknown"}.`,
      );
    }

    mkdirSync(path.join(stagingDir, "bin"), { recursive: true });
    run(
      plan.commands.compileAvSpeech.command,
      remapOutputPaths(plan.commands.compileAvSpeech.args, plan.outputDir, stagingDir),
      { stdio: "inherit" },
    );
    const stagedAvspeech = path.join(stagingDir, "bin", "tranquility-avspeech");
    if (!existsSync(stagedAvspeech)) {
      throw new Error(`Bundled Apple System Voices helper is missing at ${stagedAvspeech}.`);
    }

    const stagedSitePackages = path.join(stagingDir, "site-packages");
    mkdirSync(stagedSitePackages, { recursive: true });
    const stagedRequirements = path.join(stagingDir, "requirements.lock.txt");
    run(
      plan.commands.exportRequirements.command,
      remapOutputPaths(plan.commands.exportRequirements.args, plan.outputDir, stagingDir),
      { stdio: "inherit" },
    );
    if (!existsSync(stagedRequirements)) {
      throw new Error(`Locked requirements export is missing at ${stagedRequirements}.`);
    }
    run(
      plan.commands.installRequirements.command,
      remapOutputPaths(plan.commands.installRequirements.args, plan.outputDir, stagingDir),
      { stdio: "inherit" },
    );
    run(
      plan.commands.installProject.command,
      remapOutputPaths(plan.commands.installProject.args, plan.outputDir, stagingDir),
      { stdio: "inherit" },
    );
    rmSync(stagedRequirements, { force: true });

    writeFileSync(
      path.join(stagingDir, "runtime.json"),
      `${JSON.stringify(plan.metadata, null, 2)}\n`,
      "utf8",
    );
    rmSync(plan.outputDir, { recursive: true, force: true });
    renameSync(stagingDir, plan.outputDir);
    log(`Bundled inference runtime at ${plan.outputDir}`);
    return { bundled: true, outputDir: plan.outputDir, metadata: plan.metadata };
  } catch (err) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw err;
  }
}

module.exports = {
  PYTHON_VERSION,
  createInferenceRuntimePlan,
  bundleInferenceRuntime,
};
