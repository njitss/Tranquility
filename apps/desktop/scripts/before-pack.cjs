const { execFileSync } = require("node:child_process");
const path = require("node:path");

exports.default = async function beforePack(context) {
  if (context.electronPlatformName !== "darwin") {
    return;
  }
  execFileSync("bash", [path.resolve(__dirname, "../native/macos/build-helper.sh")], {
    stdio: "inherit",
  });
};
