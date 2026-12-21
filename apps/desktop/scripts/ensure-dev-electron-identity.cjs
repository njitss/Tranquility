/**
 * Build a branded copy of the local macOS Electron.app for dev runs so the
 * Dock, Cmd+Tab, and menu bar show Tranquility's name and icon instead of
 * Electron's. Packaged builds get these from electron-builder already.
 */
const { execFileSync } = require("node:child_process");
const { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const path = require("node:path");

const APP_NAME = "Tranquility";
const DEV_BUNDLE_ID = "dev.tranquility.app.dev";
const DEV_BUNDLE_ICON = "tranquility.icns";
const LSREGISTER_PATH =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
const REFRESH_MARKER = ".launchservices-refreshed";

function setPlistValue(contents, key, value) {
  const pattern = new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`, "u");
  if (pattern.test(contents)) {
    return contents.replace(pattern, `$1${value}$2`);
  }
  const dictClose = contents.lastIndexOf("</dict>");
  if (dictClose === -1) {
    throw new Error(`Invalid Electron Info.plist: missing </dict> for ${key}.`);
  }
  const insertion = `\t<key>${key}</key>\n\t<string>${value}</string>\n`;
  return contents.slice(0, dictClose) + insertion + contents.slice(dictClose);
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}

function readElectronVersion(electronRoot) {
  try {
    return readFileSync(path.join(electronRoot, "dist", "version"), "utf-8").trim();
  } catch {
    return "";
  }
}

function ensureDevElectronIdentity({
  desktopDir = path.resolve(__dirname, ".."),
  platform = process.platform,
  electronDir,
  exec = execFileSync,
  log = console.log,
} = {}) {
  if (platform !== "darwin") {
    return { changed: false, reason: "not-darwin", executablePath: null };
  }

  try {
    const electronRoot =
      electronDir ??
      path.dirname(require.resolve("electron/package.json", { paths: [desktopDir] }));
    const sourceAppDir = path.join(electronRoot, "dist", "Electron.app");
    const sourcePlistPath = path.join(sourceAppDir, "Contents", "Info.plist");
    if (!existsSync(sourcePlistPath)) {
      return { changed: false, reason: "missing-bundle", executablePath: null };
    }

    const buildDir = path.join(desktopDir, "build");
    const iconSourcePath = path.join(buildDir, "icon.icns");
    if (!existsSync(iconSourcePath)) {
      throw new Error("Missing build/icon.icns for the dev Electron bundle.");
    }

    const version = readElectronVersion(electronRoot);
    const devRoot = path.join(buildDir, "dev-electron");
    const targetAppDir = path.join(devRoot, `${APP_NAME}.app`);
    const versionFile = path.join(devRoot, "version");
    const markerPath = path.join(devRoot, REFRESH_MARKER);
    const targetPlistPath = path.join(targetAppDir, "Contents", "Info.plist");
    const targetIconPath = path.join(targetAppDir, "Contents", "Resources", DEV_BUNDLE_ICON);
    const executablePath = path.join(targetAppDir, "Contents", "MacOS", "Electron");

    const installedVersion = existsSync(versionFile)
      ? readFileSync(versionFile, "utf-8").trim()
      : "";
    const bundleCopied = !existsSync(targetAppDir) || installedVersion !== version;
    if (bundleCopied) {
      rmSync(targetAppDir, { recursive: true, force: true });
      mkdirSync(devRoot, { recursive: true });
      cpSync(sourceAppDir, targetAppDir, { recursive: true });
      writeFileSync(versionFile, `${version}\n`, "utf-8");
    }

    const currentPlist = readFileSync(targetPlistPath, "utf-8");
    let nextPlist = setPlistValue(currentPlist, "CFBundleDisplayName", APP_NAME);
    nextPlist = setPlistValue(nextPlist, "CFBundleName", APP_NAME);
    nextPlist = setPlistValue(nextPlist, "CFBundleIdentifier", DEV_BUNDLE_ID);
    nextPlist = setPlistValue(nextPlist, "CFBundleIconFile", DEV_BUNDLE_ICON);
    const plistChanged = nextPlist !== currentPlist;
    if (plistChanged) {
      writeFileSync(targetPlistPath, nextPlist, "utf-8");
    }

    const iconSource = readFileSync(iconSourcePath);
    const iconChanged =
      !existsSync(targetIconPath) || !readFileSync(targetIconPath).equals(iconSource);
    if (iconChanged) {
      writeFileSync(targetIconPath, iconSource);
    }

    if (!existsSync(executablePath)) {
      throw new Error(`Dev Electron executable is missing at ${executablePath}.`);
    }

    const identityChanged = bundleCopied || plistChanged || iconChanged;
    if (identityChanged) {
      rmSync(markerPath, { force: true });
    }

    let refreshChanged = false;
    if (identityChanged || !existsSync(markerPath)) {
      if (identityChanged) {
        log(`Branding dev Electron app as ${APP_NAME}...`);
      }
      try {
        exec(LSREGISTER_PATH, ["-f", targetAppDir], { stdio: "ignore" });
        exec("killall", ["Dock"], { stdio: "ignore" });
        writeFileSync(markerPath, `${version}\n`, "utf-8");
        refreshChanged = true;
      } catch (error) {
        log(
          `Tranquility dev app identity: LaunchServices/Dock refresh failed (${formatError(error)}).`,
        );
      }
    }

    const changed = identityChanged || refreshChanged;
    return {
      changed,
      reason: changed ? "patched" : "up-to-date",
      executablePath,
    };
  } catch (error) {
    log(`Tranquility dev app identity setup skipped (${formatError(error)}).`);
    return { changed: false, reason: "failed", executablePath: null };
  }
}

if (require.main === module) {
  ensureDevElectronIdentity();
}

module.exports = { ensureDevElectronIdentity };
