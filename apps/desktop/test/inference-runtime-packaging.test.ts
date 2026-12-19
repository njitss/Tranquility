import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

interface RuntimePlan {
  supported: boolean;
  reason?: string;
  inferenceDir?: string;
  outputDir?: string;
  pythonDir?: string;
  sitePackagesDir?: string;
  metadataPath?: string;
  pythonBinary?: string;
  metadata?: Record<string, unknown>;
  commands?: {
    installPython: { command: string; args: string[] };
    findPython: { command: string; args: string[] };
    installPackages: { command: string; args: string[] };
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
  }>;
}

interface BeforePackScript {
  runBeforePack(
    context: { electronPlatformName: string; arch?: number | string },
    deps?: {
      exec?: (command: string, args: string[], options: Record<string, unknown>) => void;
      bundle?: (options: Record<string, unknown>) => Promise<unknown>;
      log?: (message: string) => void;
    },
  ): Promise<void>;
}

const require = createRequire(import.meta.url);
const bundleScript = require("../scripts/bundle-inference-runtime.cjs") as BundleScript;
const beforePackScript = require("../scripts/before-pack.cjs") as BeforePackScript;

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
      installPackages: {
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
          "/repo/services/inference[mlx]",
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

  it("replaces stale output through a staging directory and writes launch metadata", async () => {
    const tempRoot = mkdtempSync(path.join(tmpdir(), "tranquility-bundle-"));
    const desktopDir = path.join(tempRoot, "apps", "desktop");
    const outputDir = path.join(desktopDir, "build", "inference");
    const stagingDir = `${outputDir}.staging-${process.pid}`;
    const managedPythonRoot = path.join(tempRoot, "managed-python");
    const calls: string[][] = [];

    try {
      mkdirSync(outputDir, { recursive: true });
      writeFileSync(path.join(outputDir, "stale.txt"), "stale");
      mkdirSync(path.join(managedPythonRoot, "bin"), { recursive: true });
      writeFileSync(path.join(managedPythonRoot, "bin", "python3"), "#!/bin/sh\n");

      const run = (_command: string, args: string[]) => {
        calls.push(args);
        if (args[0] === "python" && args[1] === "find") {
          return `${path.join(managedPythonRoot, "bin", "python3")}\n`;
        }
        return "";
      };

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
      expect(existsSync(stagingDir)).toBe(false);
      expect(JSON.parse(readFileSync(path.join(outputDir, "runtime.json"), "utf8"))).toEqual({
        schemaVersion: 1,
        platform: "darwin",
        arch: "arm64",
        python: "python/bin/python3",
        pythonPath: ["site-packages"],
        extras: ["mlx"],
      });

      const pipArgs = calls.find((args) => args[0] === "pip");
      expect(pipArgs).toContain(path.join(stagingDir, "python", "bin", "python3"));
      expect(pipArgs).toContain(path.join(stagingDir, "site-packages"));
      expect(pipArgs).toContain(`${path.join(tempRoot, "services", "inference")}[mlx]`);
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

  it("passes the target architecture through and skips non-macOS platforms", async () => {
    const exec = vi.fn();
    const bundle = vi.fn(async () => ({ bundled: false }));

    await beforePackScript.runBeforePack(
      { electronPlatformName: "darwin", arch: 1 },
      { exec, bundle, log: () => {} },
    );
    expect(bundle).toHaveBeenCalledWith(
      expect.objectContaining({ platform: "darwin", arch: "x64" }),
    );

    exec.mockClear();
    bundle.mockClear();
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

  it("ships the bundled inference runtime in the macOS electron-builder config", () => {
    const config = readFileSync(path.join(desktopDir, "electron-builder.yml"), "utf8");

    expect(config).toMatch(/^beforePack:\s*\.\/scripts\/before-pack\.cjs$/m);
    expect(config).toMatch(/from:\s*resources\/tray\s*\n\s*to:\s*tray/);

    const macConfig = config.slice(config.indexOf("\nmac:"));
    expect(macConfig).toMatch(
      /from:\s*native\/macos\/build\/tranquility-macos-helper\s*\n\s*to:\s*native\/macos\/tranquility-macos-helper/,
    );
    expect(macConfig).toMatch(/from:\s*build\/inference\s*\n\s*to:\s*inference/);
    expect(macConfig).toMatch(
      /binaries:\s*\n\s*-\s*Contents\/Resources\/native\/macos\/tranquility-macos-helper/,
    );
  });

  it("declares electron-builder and a macOS distribute script", () => {
    const pkg = JSON.parse(readFileSync(path.join(desktopDir, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
      devDependencies: Record<string, string>;
    };

    expect(pkg.devDependencies["electron-builder"]).toBeTruthy();
    expect(pkg.scripts["dist:mac"]).toBe("electron-vite build && electron-builder --mac");
  });
});
