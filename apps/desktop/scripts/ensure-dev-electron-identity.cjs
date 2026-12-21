/**
 * Patch the local macOS Electron.app Info.plist so dev runs show "Tranquility"
 * in the Dock, Cmd+Tab, and menu bar instead of "Electron". Packaged builds
 * get the name from electron-builder's productName already.
 */
const { execFileSync } = require("node:child_process");
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");

const APP_NAME = "Tranquility";
const DEV_BUNDLE_ID = "dev.tranquility.app.dev";
const LSREGISTER_PATH =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
const REFRESH_MARKER = ".tranquility-dev-identity-refreshed";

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

function ensureDevElectronIdentity({
  desktopDir = path.resolve(__dirname, ".."),
  platform = process.platform,
  electronDir,
  exec = execFileSync,
  log = console.log,
} = {}) {
  if (platform !== "darwin") {
    return { changed: false, reason: "not-darwin" };
  }

  const electronRoot =
    electronDir ?? path.dirname(require.resolve("electron/package.json", { paths: [desktopDir] }));
  const distDir = path.join(electronRoot, "dist");
  const appDir = path.join(distDir, "Electron.app");
  const plistPath = path.join(appDir, "Contents", "Info.plist");
  const markerPath = path.join(distDir, REFRESH_MARKER);

  if (!existsSync(plistPath)) {
    return { changed: false, reason: "missing-bundle" };
  }

  try {
    const currentPlist = readFileSync(plistPath, "utf-8");
    let nextPlist = setPlistValue(currentPlist, "CFBundleDisplayName", APP_NAME);
    nextPlist = setPlistValue(nextPlist, "CFBundleName", APP_NAME);
    nextPlist = setPlistValue(nextPlist, "CFBundleIdentifier", DEV_BUNDLE_ID);

    const plistChanged = nextPlist !== currentPlist;
    if (plistChanged) {
      writeFileSync(plistPath, nextPlist, "utf-8");
    }

    let refreshChanged = false;
    if (plistChanged || !existsSync(markerPath)) {
      if (plistChanged) {
        log(`Branding dev Electron app as ${APP_NAME}...`);
      }
      try {
        exec(LSREGISTER_PATH, ["-f", appDir], { stdio: "ignore" });
        exec("killall", ["Dock"], { stdio: "ignore" });
        writeFileSync(markerPath, `${APP_NAME}\n`, "utf-8");
        refreshChanged = true;
      } catch (error) {
        log(
          `Tranquility dev app identity: LaunchServices/Dock refresh failed (${formatError(error)}).`,
        );
      }
    }

    const changed = plistChanged || refreshChanged;
    return { changed, reason: changed ? "patched" : "up-to-date" };
  } catch (error) {
    log(`Tranquility dev app identity setup skipped (${formatError(error)}).`);
    return { changed: false, reason: "failed" };
  }
}

if (require.main === module) {
  ensureDevElectronIdentity();
}

module.exports = { ensureDevElectronIdentity };
