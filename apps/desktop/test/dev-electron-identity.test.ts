import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

interface EnsureDevElectronIdentityResult {
  changed: boolean;
  reason: string;
  executablePath: string | null;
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

const DEFAULT_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>CFBundleDisplayName</key>
\t<string>Electron</string>
\t<key>CFBundleExecutable</key>
\t<string>Electron</string>
\t<key>CFBundleIconFile</key>
\t<string>electron.icns</string>
\t<key>CFBundleIdentifier</key>
\t<string>com.github.Electron</string>
\t<key>CFBundleName</key>
\t<string>Electron</string>
</dict>
</plist>
`;

function makeFakeElectronInstall(options: { version?: string; plist?: string } = {}) {
  const version = options.version ?? "34.5.8";
  const root = mkdtempSync(join(tmpdir(), "tranquility-electron-dev-"));
  tempDirs.push(root);
  const desktopDir = join(root, "desktop");
  const buildDir = join(desktopDir, "build");
  mkdirSync(buildDir, { recursive: true });
  writeFileSync(join(buildDir, "icon.icns"), Buffer.from("brand-icon-bytes"));

  const electronDir = join(root, "electron");
  const distDir = join(electronDir, "dist");
  const sourceAppDir = join(distDir, "Electron.app");
  const contentsDir = join(sourceAppDir, "Contents");
  mkdirSync(join(contentsDir, "MacOS"), { recursive: true });
  mkdirSync(join(contentsDir, "Resources"), { recursive: true });
  const sourcePlistPath = join(contentsDir, "Info.plist");
  writeFileSync(sourcePlistPath, options.plist ?? DEFAULT_PLIST);
  writeFileSync(join(contentsDir, "MacOS", "Electron"), "electron-binary");
  writeFileSync(join(contentsDir, "Resources", "electron.icns"), "electron-icon");
  writeFileSync(join(distDir, "version"), version);
  writeFileSync(join(electronDir, "package.json"), JSON.stringify({ version }));

  const devElectronDir = join(buildDir, "dev-electron");
  const targetAppDir = join(devElectronDir, "Tranquility.app");
  return {
    desktopDir,
    electronDir,
    sourceAppDir,
    sourcePlistPath,
    targetAppDir,
    targetPlistPath: join(targetAppDir, "Contents", "Info.plist"),
    targetIconPath: join(targetAppDir, "Contents", "Resources", "tranquility.icns"),
    executablePath: join(targetAppDir, "Contents", "MacOS", "Electron"),
    versionFile: join(devElectronDir, "version"),
    markerPath: join(devElectronDir, ".launchservices-refreshed"),
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("dev Electron app identity", () => {
  it("creates a branded Tranquility.app dev bundle with patched plist and icon while leaving Electron.app untouched", () => {
    const install = makeFakeElectronInstall();
    const exec = vi.fn();
    const log = vi.fn();

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec,
      log,
    });

    expect(result).toEqual({
      changed: true,
      reason: "patched",
      executablePath: install.executablePath,
    });
    expect(existsSync(install.targetAppDir)).toBe(true);
    expect(readFileSync(install.sourcePlistPath, "utf-8")).toBe(DEFAULT_PLIST);
    const plist = readFileSync(install.targetPlistPath, "utf-8");
    expect(plist).toContain("<key>CFBundleDisplayName</key>\n\t<string>Tranquility</string>");
    expect(plist).toContain("<key>CFBundleName</key>\n\t<string>Tranquility</string>");
    expect(plist).toContain(
      "<key>CFBundleIdentifier</key>\n\t<string>dev.tranquility.app.dev</string>",
    );
    expect(plist).toContain("<key>CFBundleIconFile</key>\n\t<string>tranquility.icns</string>");
    expect(plist).toContain("<key>CFBundleExecutable</key>\n\t<string>Electron</string>");
    expect(readFileSync(install.targetIconPath, "utf-8")).toBe("brand-icon-bytes");
    expect(readFileSync(install.versionFile, "utf-8").trim()).toBe("34.5.8");
    expect(existsSync(install.markerPath)).toBe(true);
    expect(exec).toHaveBeenCalledWith(LSREGISTER_PATH, ["-f", install.targetAppDir], {
      stdio: "ignore",
    });
    expect(exec).toHaveBeenCalledWith("killall", ["Dock"], { stdio: "ignore" });
    expect(log).toHaveBeenCalledWith("Branding dev Electron app as Tranquility...");
  });

  it("preserves relative framework symlinks in the branded dev bundle", () => {
    const install = makeFakeElectronInstall();
    const frameworkDir = join(
      install.sourceAppDir,
      "Contents",
      "Frameworks",
      "Electron Framework.framework",
    );
    const resourcesDir = join(frameworkDir, "Versions", "A", "Resources");
    mkdirSync(resourcesDir, { recursive: true });
    writeFileSync(join(resourcesDir, "icudtl.dat"), "icu-data");
    symlinkSync("A", join(frameworkDir, "Versions", "Current"));
    symlinkSync("Versions/Current/Resources", join(frameworkDir, "Resources"));

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec: vi.fn(),
      log: vi.fn(),
    });

    expect(result.reason).toBe("patched");
    const targetFrameworkDir = join(
      install.targetAppDir,
      "Contents",
      "Frameworks",
      "Electron Framework.framework",
    );
    expect(readlinkSync(join(targetFrameworkDir, "Resources"))).toBe("Versions/Current/Resources");
    expect(readlinkSync(join(targetFrameworkDir, "Versions", "Current"))).toBe("A");
    expect(readFileSync(join(targetFrameworkDir, "Resources", "icudtl.dat"), "utf-8")).toBe(
      "icu-data",
    );
  });

  it("rebuilds a dev bundle whose framework symlink was rewritten to an absolute path", () => {
    const install = makeFakeElectronInstall();
    const frameworkDir = join(
      install.sourceAppDir,
      "Contents",
      "Frameworks",
      "Electron Framework.framework",
    );
    const resourcesDir = join(frameworkDir, "Versions", "A", "Resources");
    mkdirSync(resourcesDir, { recursive: true });
    symlinkSync("A", join(frameworkDir, "Versions", "Current"));
    symlinkSync("Versions/Current/Resources", join(frameworkDir, "Resources"));
    devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec: vi.fn(),
      log: vi.fn(),
    });

    const targetResources = join(
      install.targetAppDir,
      "Contents",
      "Frameworks",
      "Electron Framework.framework",
      "Resources",
    );
    rmSync(targetResources, { force: true });
    symlinkSync(resourcesDir, targetResources);
    const exec = vi.fn();

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec,
      log: vi.fn(),
    });

    expect(result).toEqual({
      changed: true,
      reason: "patched",
      executablePath: install.executablePath,
    });
    expect(readlinkSync(targetResources)).toBe("Versions/Current/Resources");
    expect(exec).toHaveBeenCalledWith(LSREGISTER_PATH, ["-f", install.targetAppDir], {
      stdio: "ignore",
    });
  });

  it("is a no-op once the branded dev bundle is current and registered", () => {
    const install = makeFakeElectronInstall();
    devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec: vi.fn(),
      log: vi.fn(),
    });

    const exec = vi.fn();
    const log = vi.fn();
    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec,
      log,
    });

    expect(result).toEqual({
      changed: false,
      reason: "up-to-date",
      executablePath: install.executablePath,
    });
    expect(exec).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("rebuilds the branded bundle when the installed Electron version changes", () => {
    const install = makeFakeElectronInstall();
    devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec: vi.fn(),
      log: vi.fn(),
    });
    writeFileSync(join(install.electronDir, "dist", "version"), "35.0.0");
    writeFileSync(join(install.electronDir, "dist", "Electron.app", "Contents", "marker"), "new");

    const exec = vi.fn();
    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec,
      log: vi.fn(),
    });

    expect(result).toEqual({
      changed: true,
      reason: "patched",
      executablePath: install.executablePath,
    });
    expect(readFileSync(install.versionFile, "utf-8").trim()).toBe("35.0.0");
    expect(readFileSync(join(install.targetAppDir, "Contents", "marker"), "utf-8")).toBe("new");
    expect(exec).toHaveBeenCalledWith(LSREGISTER_PATH, ["-f", install.targetAppDir], {
      stdio: "ignore",
    });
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

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec: vi.fn(),
      log: vi.fn(),
    });

    expect(result.changed).toBe(true);
    const plist = readFileSync(install.targetPlistPath, "utf-8");
    expect(plist).toContain("<key>CFBundleDisplayName</key>\n\t<string>Tranquility</string>");
    expect(plist).toContain("<key>CFBundleName</key>\n\t<string>Tranquility</string>");
    expect(plist).toContain(
      "<key>CFBundleIdentifier</key>\n\t<string>dev.tranquility.app.dev</string>",
    );
    expect(plist).toContain("<key>CFBundleIconFile</key>\n\t<string>tranquility.icns</string>");
    expect(plist).toContain("<key>CFBundleExecutable</key>\n\t<string>Electron</string>");
  });

  it("keeps dev launching and retries LaunchServices/Dock refresh when exec fails", () => {
    const install = makeFakeElectronInstall();
    const failingExec = vi.fn(() => {
      throw new Error("Dock unavailable");
    });
    const log = vi.fn();

    const first = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec: failingExec,
      log,
    });

    expect(first).toEqual({
      changed: true,
      reason: "patched",
      executablePath: install.executablePath,
    });
    expect(existsSync(install.markerPath)).toBe(false);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("LaunchServices/Dock refresh failed (Dock unavailable)"),
    );

    const retryExec = vi.fn();
    const retry = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec: retryExec,
      log: vi.fn(),
    });

    expect(retry).toEqual({
      changed: true,
      reason: "patched",
      executablePath: install.executablePath,
    });
    expect(retryExec).toHaveBeenCalledWith(LSREGISTER_PATH, ["-f", install.targetAppDir], {
      stdio: "ignore",
    });
    expect(retryExec).toHaveBeenCalledWith("killall", ["Dock"], { stdio: "ignore" });
    expect(existsSync(install.markerPath)).toBe(true);
  });

  it("leaves the source Electron.app intact and reports failure when Info.plist cannot be patched", () => {
    const install = makeFakeElectronInstall({ plist: "<not-a-plist>" });
    const exec = vi.fn();
    const log = vi.fn();

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec,
      log,
    });

    expect(result).toEqual({ changed: false, reason: "failed", executablePath: null });
    expect(readFileSync(install.sourcePlistPath, "utf-8")).toBe("<not-a-plist>");
    expect(existsSync(install.markerPath)).toBe(false);
    expect(exec).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("setup skipped"));
  });

  it("fails safely when build/icon.icns is missing", () => {
    const install = makeFakeElectronInstall();
    rmSync(join(install.desktopDir, "build", "icon.icns"), { force: true });
    const exec = vi.fn();
    const log = vi.fn();

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec,
      log,
    });

    expect(result).toEqual({ changed: false, reason: "failed", executablePath: null });
    expect(readFileSync(install.sourcePlistPath, "utf-8")).toBe(DEFAULT_PLIST);
    expect(existsSync(install.targetAppDir)).toBe(false);
    expect(exec).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("Missing build/icon.icns for the dev Electron bundle"),
    );
  });

  it("fails safely when the Electron bundle has no executable", () => {
    const install = makeFakeElectronInstall();
    rmSync(join(install.electronDir, "dist", "Electron.app", "Contents", "MacOS", "Electron"), {
      force: true,
    });
    const exec = vi.fn();
    const log = vi.fn();

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec,
      log,
    });

    expect(result).toEqual({ changed: false, reason: "failed", executablePath: null });
    expect(existsSync(install.targetAppDir)).toBe(false);
    expect(exec).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Dev Electron executable is missing"));
  });

  it("refreshes the branded icon when build/icon.icns changes", () => {
    const install = makeFakeElectronInstall();
    devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec: vi.fn(),
      log: vi.fn(),
    });
    writeFileSync(join(install.desktopDir, "build", "icon.icns"), "updated-brand-icon");
    const exec = vi.fn();

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec,
      log: vi.fn(),
    });

    expect(result).toEqual({
      changed: true,
      reason: "patched",
      executablePath: install.executablePath,
    });
    expect(readFileSync(install.targetIconPath, "utf-8")).toBe("updated-brand-icon");
    expect(exec).toHaveBeenCalledWith(LSREGISTER_PATH, ["-f", install.targetAppDir], {
      stdio: "ignore",
    });
    expect(exec).toHaveBeenCalledWith("killall", ["Dock"], { stdio: "ignore" });
  });

  it("rebuilds a corrupted current-version target bundle", () => {
    const install = makeFakeElectronInstall();
    devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec: vi.fn(),
      log: vi.fn(),
    });
    rmSync(install.executablePath, { force: true });
    const exec = vi.fn();

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec,
      log: vi.fn(),
    });

    expect(result).toEqual({
      changed: true,
      reason: "patched",
      executablePath: install.executablePath,
    });
    expect(existsSync(install.executablePath)).toBe(true);
    expect(exec).toHaveBeenCalledWith(LSREGISTER_PATH, ["-f", install.targetAppDir], {
      stdio: "ignore",
    });
  });

  it("preserves the previous bundle when a rebuild fails and succeeds on retry", () => {
    const install = makeFakeElectronInstall();
    devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec: vi.fn(),
      log: vi.fn(),
    });
    writeFileSync(join(install.electronDir, "dist", "version"), "35.0.0");
    writeFileSync(install.sourcePlistPath, "<broken>");

    const failed = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec: vi.fn(),
      log: vi.fn(),
    });

    expect(failed).toEqual({ changed: false, reason: "failed", executablePath: null });
    expect(readFileSync(install.targetPlistPath, "utf-8")).toContain(
      "<key>CFBundleName</key>\n\t<string>Tranquility</string>",
    );
    expect(readFileSync(install.versionFile, "utf-8").trim()).toBe("34.5.8");
    expect(existsSync(install.executablePath)).toBe(true);

    writeFileSync(install.sourcePlistPath, DEFAULT_PLIST);
    const exec = vi.fn();
    const retried = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec,
      log: vi.fn(),
    });

    expect(retried).toEqual({
      changed: true,
      reason: "patched",
      executablePath: install.executablePath,
    });
    expect(readFileSync(install.versionFile, "utf-8").trim()).toBe("35.0.0");
    expect(readFileSync(install.targetPlistPath, "utf-8")).toContain(
      "<key>CFBundleDisplayName</key>\n\t<string>Tranquility</string>",
    );
    expect(exec).toHaveBeenCalledWith(LSREGISTER_PATH, ["-f", install.targetAppDir], {
      stdio: "ignore",
    });
  });

  it("falls back to package.json when the Electron dist version file is absent", () => {
    const install = makeFakeElectronInstall({ version: "36.1.2" });
    rmSync(join(install.electronDir, "dist", "version"), { force: true });

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "darwin",
      exec: vi.fn(),
      log: vi.fn(),
    });

    expect(result.changed).toBe(true);
    expect(readFileSync(install.versionFile, "utf-8").trim()).toBe("36.1.2");
  });

  it("does nothing on non-macOS platforms", () => {
    const install = makeFakeElectronInstall();
    const exec = vi.fn();

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir: install.desktopDir,
      electronDir: install.electronDir,
      platform: "linux",
      exec,
    });

    expect(result).toEqual({ changed: false, reason: "not-darwin", executablePath: null });
    expect(exec).not.toHaveBeenCalled();
    expect(existsSync(join(install.desktopDir, "build", "dev-electron"))).toBe(false);
  });

  it("reports a missing source Electron bundle without throwing", () => {
    const root = mkdtempSync(join(tmpdir(), "tranquility-electron-empty-"));
    tempDirs.push(root);
    const desktopDir = join(root, "desktop");
    mkdirSync(join(desktopDir, "build"), { recursive: true });
    writeFileSync(join(desktopDir, "build", "icon.icns"), "brand");
    const electronDir = join(root, "electron");
    mkdirSync(join(electronDir, "dist"), { recursive: true });
    writeFileSync(join(electronDir, "dist", "version"), "34.5.8");
    const exec = vi.fn();

    const result = devElectronIdentityScript.ensureDevElectronIdentity({
      desktopDir,
      electronDir,
      platform: "darwin",
      exec,
    });

    expect(result).toEqual({ changed: false, reason: "missing-bundle", executablePath: null });
    expect(exec).not.toHaveBeenCalled();
  });
});
