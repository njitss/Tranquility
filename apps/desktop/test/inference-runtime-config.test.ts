import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  systemPreferences: {},
  session: {},
  globalShortcut: {},
  shell: {},
}));

import { resolveRuntimeConfig } from "../src/main/bootstrap.js";

const resourcesPath = "/Applications/Tranquility.app/Contents/Resources";

afterEach(() => {
  Reflect.deleteProperty(process.env, "TRANQUILITY_INFERENCE_DIR");
  Reflect.deleteProperty(process.env, "TRANQUILITY_PYTHON_BIN");
});

describe("resolveRuntimeConfig inference runtime paths", () => {
  it("resolves the bundled inference directory and Python for packaged macOS", () => {
    const config = resolveRuntimeConfig(
      "/Users/test/Library/Application Support/Tranquility",
      "/repo/apps/desktop",
      true,
      { platform: "darwin", resourcesPath },
    );

    expect(config.inferenceDir).toBe("/Applications/Tranquility.app/Contents/Resources/inference");
    expect(config.pythonBin).toBe(
      "/Applications/Tranquility.app/Contents/Resources/inference/python/bin/python3",
    );
  });

  it("keeps development mode on services/inference without forcing a bundled Python", () => {
    const config = resolveRuntimeConfig(
      "/Users/test/Library/Application Support/Tranquility",
      "/repo/apps/desktop",
      false,
      { platform: "darwin", resourcesPath },
    );

    expect(config.inferenceDir).toBe("/repo/services/inference");
    expect(config.pythonBin).toBeUndefined();
  });

  it("uses TRANQUILITY_INFERENCE_DIR alone without forcing the bundled Python", () => {
    process.env.TRANQUILITY_INFERENCE_DIR = "/custom/inference";

    const config = resolveRuntimeConfig(
      "/Users/test/Library/Application Support/Tranquility",
      "/repo/apps/desktop",
      true,
      { platform: "darwin", resourcesPath },
    );

    expect(config.inferenceDir).toBe("/custom/inference");
    expect(config.pythonBin).toBeUndefined();
  });

  it("uses TRANQUILITY_PYTHON_BIN alone while keeping the bundled inference directory", () => {
    process.env.TRANQUILITY_PYTHON_BIN = "/custom/python";

    const config = resolveRuntimeConfig(
      "/Users/test/Library/Application Support/Tranquility",
      "/repo/apps/desktop",
      true,
      { platform: "darwin", resourcesPath },
    );

    expect(config.inferenceDir).toBe("/Applications/Tranquility.app/Contents/Resources/inference");
    expect(config.pythonBin).toBe("/custom/python");
  });

  it("lets both environment overrides win over bundled macOS paths", () => {
    process.env.TRANQUILITY_INFERENCE_DIR = "/custom/inference";
    process.env.TRANQUILITY_PYTHON_BIN = "/custom/python";

    const config = resolveRuntimeConfig(
      "/Users/test/Library/Application Support/Tranquility",
      "/repo/apps/desktop",
      true,
      { platform: "darwin", resourcesPath },
    );

    expect(config.inferenceDir).toBe("/custom/inference");
    expect(config.pythonBin).toBe("/custom/python");
  });

  it("fails clearly when packaged macOS resolution lacks resourcesPath", () => {
    expect(() =>
      resolveRuntimeConfig(
        "/Users/test/Library/Application Support/Tranquility",
        "/repo/apps/desktop",
        true,
        { platform: "darwin", resourcesPath: "" },
      ),
    ).toThrow("resourcesPath is required");
  });
});
