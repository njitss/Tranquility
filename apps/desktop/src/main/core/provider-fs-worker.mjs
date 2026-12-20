import { promises as fs } from "node:fs";
import { parentPort } from "node:worker_threads";

if (!parentPort) {
  throw new Error("Provider filesystem worker requires a parent port.");
}

function serializeError(error) {
  let code = "EUNKNOWN";
  if (error && typeof error === "object" && "code" in error) {
    const rawCode = error.code;
    if (typeof rawCode === "string" && rawCode.length > 0) {
      code = rawCode;
    } else if (typeof rawCode === "number") {
      code = String(rawCode);
    }
  }
  return {
    code,
    message: error instanceof Error ? error.message : String(error),
  };
}

function toStats(stats) {
  return {
    isDirectory: stats.isDirectory(),
    isFile: stats.isFile(),
    isSymbolicLink: stats.isSymbolicLink(),
    size: stats.size,
  };
}

async function handle(method, args) {
  switch (method) {
    case "realpath":
      return fs.realpath(args[0]);
    case "lstat":
      return toStats(await fs.lstat(args[0]));
    case "stat":
      return toStats(await fs.stat(args[0]));
    case "readdir":
      return fs.readdir(args[0]);
    case "mkdir": {
      const options = args[1] && typeof args[1] === "object" ? args[1] : {};
      await fs.mkdir(args[0], { recursive: options.recursive === true });
      return undefined;
    }
    case "readFile": {
      const data = await fs.readFile(args[0]);
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    case "writeFile":
      await fs.writeFile(args[0], args[1]);
      return undefined;
    case "rename":
      await fs.rename(args[0], args[1]);
      return undefined;
    case "unlink":
      await fs.unlink(args[0]);
      return undefined;
    default:
      throw Object.assign(new Error(`Unsupported provider filesystem method: ${String(method)}`), {
        code: "EINVAL",
      });
  }
}

parentPort.on("message", (request) => {
  if (!request || typeof request !== "object") {
    return;
  }
  const { id, method, args } = request;
  if (typeof id !== "number" || typeof method !== "string") {
    return;
  }
  const callArgs = Array.isArray(args) ? args : [];
  Promise.resolve()
    .then(() => handle(method, callArgs))
    .then(
      (value) => {
        parentPort?.postMessage({ id, ok: true, value });
      },
      (error) => {
        parentPort?.postMessage({ id, ok: false, error: serializeError(error) });
      },
    );
});
