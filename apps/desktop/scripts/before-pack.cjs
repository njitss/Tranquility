const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { bundleInferenceRuntime } = require("./bundle-inference-runtime.cjs");

function resolveArchName(arch) {
  if (typeof arch === "string") {
    return arch;
  }
  switch (arch) {
    case 0:
      return "ia32";
    case 1:
      return "x64";
    case 2:
      return "armv7l";
    case 3:
      return "arm64";
    case 4:
      return "universal";
    default:
      return process.arch;
  }
}

async function runBeforePack(context, deps = {}) {
  const { exec = execFileSync, bundle = bundleInferenceRuntime, log = console.log } = deps;
  if (context.electronPlatformName !== "darwin") {
    return;
  }

  exec("bash", [path.resolve(__dirname, "../native/macos/build-helper.sh")], {
    stdio: "inherit",
  });
  const result = await bundle({
    desktopDir: path.resolve(__dirname, ".."),
    platform: "darwin",
    arch: resolveArchName(context.arch),
    log,
  });
  if (!result?.bundled) {
    throw new Error(
      `Bundled inference runtime is required for macOS packaging: ${result?.reason ?? "bundler did not produce output"}`,
    );
  }
}

exports.runBeforePack = runBeforePack;
exports.default = async function beforePack(context) {
  await runBeforePack(context);
};
