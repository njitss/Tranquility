import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

interface EnsureDevElectronIdentityResult {
  changed: boolean;
  reason: string;
}

interface EnsureDevElectronIdentityScript {
  ensureDevElectronIdentity(options?: {
    desktopDir?: string;
    platform?: NodeJS.Platform;
    electronDir?: string;
    exec?: (...args: unknown[]) => unknown;
    log?: (message: string) => void;
  }): EnsureDevElectronIdentityResult;
}

const require = createRequire(import.meta.url);
const devElectronIdentityScript =
  require("../scripts/ensure-dev-electron-identity.cjs") as EnsureDevElectronIdentityScript;

const tempDirs: string[] = [];

function makeFakeElectronInstall(pathEntry = "Electron.app/Contents/MacOS/Electron") {
  const electronDir = mkdtempSync(join(tmpdir(), "tranquility-electron-dev-"));
  tempDirs.push(electronDir);
  const contentsDir = join(electronDir, "dist", "Electron.app", "Contents");
  mkdirSync(contentsDir, { recursive: true });
  writeFileSync(
    join(contentsDir, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>CFBundleDisplayName</key>
\t<string>Electron</string>
\t<key>CFBundleExecutable</key>
\t<string>Electron</string>
\t<key>CFBundleIdentifier</key>
\t<string>com.github.Electron</string>
\t<key>CFBundleName</key>
\t<string>Electron</string>
</dict>
</plist>
`,
  );
  writeFileSync(join(electronDir, "path.txt"), pathEntry);
  return {
    electronDir,
    brandedBundleDir: join(electronDir, "dist", "Tranquility.app"),
    plistPath: join(electronDir, "dist", "Tranquility.app", "Contents", "Info.plist"),
    pathFile: join(electronDir, "path.txt"),
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("dev Electron app identity", () => {
  it("renames the dev Electron bundle, patches its Info.plist, updates path.txt, and refreshes LaunchServices and Dock", () => {
    const install = makeFakeElectronInstall();
    const exec = vi.fn();
    const log = vi.fn();

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      electronDir: install.electronDir,
      platform: "darwin",
      exec,
      log,
    });

    expect(result).toEqual({ changed: true, reason: "patched" });
    expect(existsSync(install.brandedBundleDir)).toBe(true);
    expect(existsSync(join(install.electronDir, "dist", "Electron.app"))).toBe(false);
    const plist = readFileSync(install.plistPath, "utf-8");
    expect(plist).toContain("<key>CFBundleDisplayName</key>\n\t<string>Tranquility</string>");
    expect(plist).toContain("<key>CFBundleName</key>\n\t<string>Tranquility</string>");
    expect(plist).toContain(
      "<key>CFBundleIdentifier</key>\n\t<string>dev.tranquility.app.dev</string>",
    );
    expect(plist).toContain("<key>CFBundleExecutable</key>\n\t<string>Electron</string>");
    expect(readFileSync(install.pathFile, "utf-8")).toBe("Tranquility.app/Contents/MacOS/Electron");
    expect(exec).toHaveBeenCalledWith(
      "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister",
      ["-f", install.brandedBundleDir],
      { stdio: "ignore" },
    );
    expect(exec).toHaveBeenCalledWith("killall", ["Dock"], { stdio: "ignore" });
    expect(log).toHaveBeenCalledWith("Branding dev Electron app as Tranquility...");
  });

  it("is a no-op once the dev Electron bundle is already branded", () => {
    const install = makeFakeElectronInstall();
    const firstExec = vi.fn();
    devElectronIdentityScript.ensureDevElectronIdentity({
      electronDir: install.electronDir,
      platform: "darwin",
      exec: firstExec,
      log: vi.fn(),
    });

    const exec = vi.fn();
    const log = vi.fn();
    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      electronDir: install.electronDir,
      platform: "darwin",
      exec,
      log,
    });

    expect(result).toEqual({ changed: false, reason: "up-to-date" });
    expect(exec).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("repairs a stale path.txt without re-running Dock refresh when identity is already patched", () => {
    const install = makeFakeElectronInstall();
    devElectronIdentityScript.ensureDevElectronIdentity({
      electronDir: install.electronDir,
      platform: "darwin",
      exec: vi.fn(),
      log: vi.fn(),
    });
    writeFileSync(install.pathFile, "Electron.app/Contents/MacOS/Electron");

    const exec = vi.fn();
    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      electronDir: install.electronDir,
      platform: "darwin",
      exec,
      log: vi.fn(),
    });

    expect(result).toEqual({ changed: true, reason: "patched" });
    expect(readFileSync(install.pathFile, "utf-8")).toBe("Tranquility.app/Contents/MacOS/Electron");
    expect(exec).not.toHaveBeenCalled();
  });

  it("does nothing on non-macOS platforms", () => {
    const install = makeFakeElectronInstall();
    const exec = vi.fn();

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      electronDir: install.electronDir,
      platform: "linux",
      exec,
    });

    expect(result).toEqual({ changed: false, reason: "not-darwin" });
    expect(exec).not.toHaveBeenCalled();
    expect(existsSync(join(install.electronDir, "dist", "Electron.app"))).toBe(true);
  });

  it("reports a missing Electron bundle without throwing", () => {
    const electronDir = mkdtempSync(join(tmpdir(), "tranquility-electron-empty-"));
    tempDirs.push(electronDir);
    const exec = vi.fn();

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      electronDir,
      platform: "darwin",
      exec,
    });

    expect(result).toEqual({ changed: false, reason: "missing-bundle" });
    expect(exec).not.toHaveBeenCalled();
  });
});
