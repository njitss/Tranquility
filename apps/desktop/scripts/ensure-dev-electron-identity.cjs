/**
 * Dev-only macOS app identity: the Electron npm package ships dist/Electron.app
 * with Electron's bundle name and Info.plist, so dev runs show "Electron" in the
 * Dock, Cmd+Tab, and menu bar. Patch the local dev bundle once and point
 * path.txt at it; packaged builds get the name from electron-builder's productName.
 */
const { execFileSync } = require("node:child_process");
const { existsSync, readFileSync, renameSync, writeFileSync } = require("node:fs");
const path = require("node:path");

const APP_NAME = "Tranquility";
const DEV_BUNDLE_ID = "dev.tranquility.app.dev";
const LEGACY_BUNDLE_DIR = "Electron.app";
const BRANDED_BUNDLE_DIR = `${APP_NAME}.app`;
const BRANDED_PATH_ENTRY = `${BRANDED_BUNDLE_DIR}/Contents/MacOS/Electron`;
const LSREGISTER_PATH =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

function replacePlistValue(contents, key, value) {
  const pattern = new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`, "u");
  if (!pattern.test(contents)) {
    throw new Error(`Missing ${key} in Electron Info.plist.`);
  }
  return contents.replace(pattern, `$1${value}$2`);
}

function ensureDevElectronIdentity({
  desktopDir = path.resolve(__dirname, ".."),
  platform = process.platform,
  electronDir,
  fs = { existsSync, readFileSync, renameSync, writeFileSync },
  exec = execFileSync,
  log = console.log,
} = {}) {
  if (platform !== "darwin") {
    return { changed: false, reason: "not-darwin" };
  }

  const electronRoot =
    electronDir ?? path.dirname(require.resolve("electron/package.json", { paths: [desktopDir] }));
  const distDir = path.join(electronRoot, "dist");
  const legacyDir = path.join(distDir, LEGACY_BUNDLE_DIR);
  const brandedDir = path.join(distDir, BRANDED_BUNDLE_DIR);

  let identityChanged = false;
  if (!fs.existsSync(brandedDir)) {
    if (!fs.existsSync(legacyDir)) {
      return { changed: false, reason: "missing-bundle" };
    }
    fs.renameSync(legacyDir, brandedDir);
    identityChanged = true;
  }

  const plistPath = path.join(brandedDir, "Contents", "Info.plist");
  const currentPlist = fs.readFileSync(plistPath, "utf-8");
  let nextPlist = replacePlistValue(currentPlist, "CFBundleDisplayName", APP_NAME);
  nextPlist = replacePlistValue(nextPlist, "CFBundleName", APP_NAME);
  nextPlist = replacePlistValue(nextPlist, "CFBundleIdentifier", DEV_BUNDLE_ID);
  if (nextPlist !== currentPlist) {
    fs.writeFileSync(plistPath, nextPlist, "utf-8");
    identityChanged = true;
  }

  const pathFile = path.join(electronRoot, "path.txt");
  let pathChanged = false;
  if (!fs.existsSync(pathFile)) {
    fs.writeFileSync(pathFile, BRANDED_PATH_ENTRY, "utf-8");
    pathChanged = true;
  } else if (fs.readFileSync(pathFile, "utf-8").trim() !== BRANDED_PATH_ENTRY) {
    fs.writeFileSync(pathFile, BRANDED_PATH_ENTRY, "utf-8");
    pathChanged = true;
  }

  if (identityChanged) {
    log(`Branding dev Electron app as ${APP_NAME}...`);
    exec(LSREGISTER_PATH, ["-f", brandedDir], { stdio: "ignore" });
    exec("killall", ["Dock"], { stdio: "ignore" });
  }

  const changed = identityChanged || pathChanged;
  return { changed, reason: changed ? "patched" : "up-to-date" };
}

if (require.main === module) {
  ensureDevElectronIdentity();
}

module.exports = { ensureDevElectronIdentity };
