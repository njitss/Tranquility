const { execFileSync } = require("node:child_process");
const { existsSync, statSync } = require("node:fs");
const path = require("node:path");

const HELPER_SOURCES = [
  "native/macos/build-helper.sh",
  "native/macos/tranquility-macos-helper.swift",
  "native/macos/tranquility-modern-dictation.swift",
];
const HELPER_BINARY = "native/macos/build/tranquility-macos-helper";

function shouldBuildMacosHelper(desktopDir) {
  const binaryPath = path.join(desktopDir, HELPER_BINARY);
  if (!existsSync(binaryPath)) {
    return true;
  }
  const binaryMtimeMs = statSync(binaryPath).mtimeMs;
  return HELPER_SOURCES.some(
    (relativePath) => statSync(path.join(desktopDir, relativePath)).mtimeMs > binaryMtimeMs,
  );
}

function ensureMacosHelper({
  desktopDir = path.resolve(__dirname, ".."),
  platform = process.platform,
  exec = execFileSync,
  log = console.log,
} = {}) {
  if (platform !== "darwin") {
    return { built: false, reason: "not-darwin" };
  }
  if (!shouldBuildMacosHelper(desktopDir)) {
    return { built: false, reason: "up-to-date" };
  }
  log("Building macOS helper...");
  exec("bash", [path.join(desktopDir, "native/macos/build-helper.sh")], { stdio: "inherit" });
  return { built: true };
}

if (require.main === module) {
  ensureMacosHelper();
}

module.exports = { ensureMacosHelper };
