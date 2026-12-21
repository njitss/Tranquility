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
const LSREGISTER_PATH =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

function makeFakeElectronInstall({
  plist = `<?xml version="1.0" encoding="UTF-8"?>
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
}: { plist?: string } = {}) {
  const electronDir = mkdtempSync(join(tmpdir(), "tranquility-electron-dev-"));
  tempDirs.push(electronDir);
  const appDir = join(electronDir, "dist", "Electron.app");
  const contentsDir = join(appDir, "Contents");
  mkdirSync(contentsDir, { recursive: true });
  const plistPath = join(contentsDir, "Info.plist");
  writeFileSync(plistPath, plist);
  const pathFile = join(electronDir, "path.txt");
  writeFileSync(pathFile, "Electron.app/Contents/MacOS/Electron");
  return {
    electronDir,
    appDir,
    plistPath,
    pathFile,
    markerPath: join(electronDir, "dist", ".tranquility-dev-identity-refreshed"),
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("dev Electron app identity", () => {
  it("patches Electron.app's Info.plist and refreshes LaunchServices and Dock without touching path.txt", () => {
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
    expect(existsSync(install.appDir)).toBe(true);
    expect(readFileSync(install.pathFile, "utf-8")).toBe("Electron.app/Contents/MacOS/Electron");
    const plist = readFileSync(install.plistPath, "utf-8");
    expect(plist).toContain("<key>CFBundleDisplayName</key>\n\t<string>Tranquility</string>");
    expect(plist).toContain("<key>CFBundleName</key>\n\t<string>Tranquility</string>");
    expect(plist).toContain(
      "<key>CFBundleIdentifier</key>\n\t<string>dev.tranquility.app.dev</string>",
    );
    expect(plist).toContain("<key>CFBundleExecutable</key>\n\t<string>Electron</string>");
    expect(exec).toHaveBeenCalledWith(LSREGISTER_PATH, ["-f", install.appDir], {
      stdio: "ignore",
    });
    expect(exec).toHaveBeenCalledWith("killall", ["Dock"], { stdio: "ignore" });
    expect(existsSync(install.markerPath)).toBe(true);
    expect(log).toHaveBeenCalledWith("Branding dev Electron app as Tranquility...");
  });

  it("inserts missing plist keys while keeping the existing Info.plist entries", () => {
    const install = makeFakeElectronInstall({
      plist: `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
\t<key>CFBundleExecutable</key>
\t<string>Electron</string>
</dict>
</plist>
`,
    });
    const exec = vi.fn();

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      electronDir: install.electronDir,
      platform: "darwin",
      exec,
      log: vi.fn(),
    });

    expect(result).toEqual({ changed: true, reason: "patched" });
    const plist = readFileSync(install.plistPath, "utf-8");
    expect(plist).toContain("<key>CFBundleDisplayName</key>\n\t<string>Tranquility</string>");
    expect(plist).toContain("<key>CFBundleName</key>\n\t<string>Tranquility</string>");
    expect(plist).toContain(
      "<key>CFBundleIdentifier</key>\n\t<string>dev.tranquility.app.dev</string>",
    );
    expect(plist).toContain("<key>CFBundleExecutable</key>\n\t<string>Electron</string>");
  });

  it("is a no-op once the dev Info.plist and LaunchServices/Dock refresh are complete", () => {
    const install = makeFakeElectronInstall();
    devElectronIdentityScript.ensureDevElectronIdentity({
      electronDir: install.electronDir,
      platform: "darwin",
      exec: vi.fn(),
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

  it("keeps dev launching and retries the LaunchServices/Dock refresh when exec fails", () => {
    const install = makeFakeElectronInstall();
    const failingExec = vi.fn(() => {
      throw new Error("Dock unavailable");
    });
    const log = vi.fn();

    const first = devElectronIdentityScript.ensureDevElectronIdentity({
      electronDir: install.electronDir,
      platform: "darwin",
      exec: failingExec,
      log,
    });

    expect(first).toEqual({ changed: true, reason: "patched" });
    expect(existsSync(install.markerPath)).toBe(false);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("LaunchServices/Dock refresh failed (Dock unavailable)"),
    );

    const retryExec = vi.fn();
    const retry = devElectronIdentityScript.ensureDevElectronIdentity({
      electronDir: install.electronDir,
      platform: "darwin",
      exec: retryExec,
      log: vi.fn(),
    });

    expect(retry).toEqual({ changed: true, reason: "patched" });
    expect(retryExec).toHaveBeenCalledWith(LSREGISTER_PATH, ["-f", install.appDir], {
      stdio: "ignore",
    });
    expect(retryExec).toHaveBeenCalledWith("killall", ["Dock"], { stdio: "ignore" });
    expect(existsSync(install.markerPath)).toBe(true);
  });

  it("leaves Electron.app intact and reports failure when Info.plist cannot be patched", () => {
    const install = makeFakeElectronInstall({ plist: "<not-a-plist>" });
    const exec = vi.fn();
    const log = vi.fn();

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      electronDir: install.electronDir,
      platform: "darwin",
      exec,
      log,
    });

    expect(result).toEqual({ changed: false, reason: "failed" });
    expect(existsSync(install.appDir)).toBe(true);
    expect(readFileSync(install.plistPath, "utf-8")).toBe("<not-a-plist>");
    expect(existsSync(install.markerPath)).toBe(false);
    expect(exec).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("setup skipped"));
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
    expect(readFileSync(install.plistPath, "utf-8")).toContain(
      "<key>CFBundleName</key>\n\t<string>Electron</string>",
    );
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
