/**
 * Build a branded copy of the local macOS Electron.app for dev runs so the
 * Dock, Cmd+Tab, and menu bar show Tranquility's name and icon instead of
 * Electron's. Packaged builds get these from electron-builder already.
 */
const { execFileSync } = require("node:child_process");
const {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  writeFileSync,
} = require("node:fs");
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

function readFrameworkSymlink(appDir, relativeLinkPath) {
  try {
    return readlinkSync(path.join(appDir, relativeLinkPath));
  } catch {
    return null;
  }
}

function readElectronVersion(electronRoot) {
  try {
    const fromDist = readFileSync(path.join(electronRoot, "dist", "version"), "utf-8").trim();
    if (fromDist) {
      return fromDist;
    }
  } catch {
    // Fall through to package metadata.
  }
  let fromPackage = "";
  try {
    const pkg = JSON.parse(readFileSync(path.join(electronRoot, "package.json"), "utf-8"));
    fromPackage = typeof pkg.version === "string" ? pkg.version.trim() : "";
  } catch {
    fromPackage = "";
  }
  if (!fromPackage) {
    throw new Error("Unable to determine the installed Electron version.");
  }
  return fromPackage;
}

function patchBundleContents(appDir, iconSource) {
  const plistPath = path.join(appDir, "Contents", "Info.plist");
  const currentPlist = readFileSync(plistPath, "utf-8");
  let nextPlist = setPlistValue(currentPlist, "CFBundleDisplayName", APP_NAME);
  nextPlist = setPlistValue(nextPlist, "CFBundleName", APP_NAME);
  nextPlist = setPlistValue(nextPlist, "CFBundleIdentifier", DEV_BUNDLE_ID);
  nextPlist = setPlistValue(nextPlist, "CFBundleIconFile", DEV_BUNDLE_ICON);
  const plistChanged = nextPlist !== currentPlist;
  if (plistChanged) {
    writeFileSync(plistPath, nextPlist, "utf-8");
  }

  const iconPath = path.join(appDir, "Contents", "Resources", DEV_BUNDLE_ICON);
  const iconChanged = !existsSync(iconPath) || !readFileSync(iconPath).equals(iconSource);
  if (iconChanged) {
    writeFileSync(iconPath, iconSource);
  }

  const executablePath = path.join(appDir, "Contents", "MacOS", "Electron");
  if (!existsSync(executablePath)) {
    throw new Error(`Dev Electron executable is missing at ${executablePath}.`);
  }
  return { plistChanged, iconChanged, executablePath };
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

  let stagingAppDir = null;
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
    const iconSource = readFileSync(iconSourcePath);
    const devRoot = path.join(buildDir, "dev-electron");
    const targetAppDir = path.join(devRoot, `${APP_NAME}.app`);
    const versionFile = path.join(devRoot, "version");
    const markerPath = path.join(devRoot, REFRESH_MARKER);
    const targetPlistPath = path.join(targetAppDir, "Contents", "Info.plist");
    const targetExecutablePath = path.join(targetAppDir, "Contents", "MacOS", "Electron");

    const installedVersion = existsSync(versionFile)
      ? readFileSync(versionFile, "utf-8").trim()
      : "";
    const frameworkResourcesLink = path.join(
      "Contents",
      "Frameworks",
      "Electron Framework.framework",
      "Resources",
    );
    const expectedFrameworkResourcesTarget = readFrameworkSymlink(
      sourceAppDir,
      frameworkResourcesLink,
    );
    const targetSymlinkValid =
      expectedFrameworkResourcesTarget === null ||
      readFrameworkSymlink(targetAppDir, frameworkResourcesLink) ===
        expectedFrameworkResourcesTarget;
    const targetComplete =
      existsSync(targetPlistPath) &&
      existsSync(targetExecutablePath) &&
      existsSync(path.join(targetAppDir, "Contents", "Resources", DEV_BUNDLE_ICON)) &&
      targetSymlinkValid;
    const needsCopy = !targetComplete || installedVersion !== version;

    let announced = false;
    const announce = () => {
      if (!announced) {
        log(`Branding dev Electron app as ${APP_NAME}...`);
        announced = true;
      }
    };

    let bundleCopied = false;
    let plistChanged = false;
    let iconChanged = false;

    if (needsCopy) {
      announce();
      stagingAppDir = path.join(devRoot, `${APP_NAME}.app.staging-${process.pid}`);
      rmSync(stagingAppDir, { recursive: true, force: true });
      mkdirSync(devRoot, { recursive: true });
      cpSync(sourceAppDir, stagingAppDir, { recursive: true, verbatimSymlinks: true });
      const staged = patchBundleContents(stagingAppDir, iconSource);
      rmSync(targetAppDir, { recursive: true, force: true });
      renameSync(stagingAppDir, targetAppDir);
      stagingAppDir = null;
      writeFileSync(versionFile, `${version}\n`, "utf-8");
      bundleCopied = true;
      plistChanged = staged.plistChanged;
      iconChanged = staged.iconChanged;
    } else {
      const patched = patchBundleContents(targetAppDir, iconSource);
      plistChanged = patched.plistChanged;
      iconChanged = patched.iconChanged;
      if (plistChanged || iconChanged) {
        announce();
      }
    }

    const identityChanged = bundleCopied || plistChanged || iconChanged;
    if (identityChanged) {
      rmSync(markerPath, { force: true });
    }

    let refreshChanged = false;
    if (identityChanged || !existsSync(markerPath)) {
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
      executablePath: targetExecutablePath,
    };
  } catch (error) {
    log(`Tranquility dev app identity setup skipped (${formatError(error)}).`);
    return { changed: false, reason: "failed", executablePath: null };
  } finally {
    if (stagingAppDir) {
      rmSync(stagingAppDir, { recursive: true, force: true });
    }
  }
}

if (require.main === module) {
  ensureDevElectronIdentity();
}

module.exports = { ensureDevElectronIdentity };
