import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APP_NAME,
  applyAppIdentity,
  applyRuntimeAppIdentity,
  migrateLegacyDevUserData,
} from "../src/main/app-identity.js";

const tempDirs: string[] = [];

function makeTempAppDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tranquility-app-data-"));
  tempDirs.push(dir);
  return dir;
}

function createLegacyUserData(appDataDir: string): string {
  const legacyDir = join(appDataDir, "@tranquility/desktop");
  mkdirSync(legacyDir, { recursive: true });
  writeFileSync(join(legacyDir, "library.txt"), "preserved library data");
  return legacyDir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("application identity", () => {
  it("sets the app and process name to Tranquility", () => {
    const app = { setName: vi.fn() };
    const processLike = { title: "Electron" };

    applyAppIdentity(app, processLike);

    expect(APP_NAME).toBe("Tranquility");
    expect(app.setName).toHaveBeenCalledWith("Tranquility");
    expect(processLike.title).toBe("Tranquility");
  });

  it("configures the macOS Dock icon and About panel identity", () => {
    const app = {
      dock: { setIcon: vi.fn() },
      getVersion: () => "0.1.0",
      setAboutPanelOptions: vi.fn(),
    };
    const loadImage = vi.fn((path: string) => ({ path }));

    applyRuntimeAppIdentity({
      platform: "darwin",
      app,
      iconPath: "/app/resources/icon.png",
      loadImage,
    });

    expect(loadImage).toHaveBeenCalledWith("/app/resources/icon.png");
    expect(app.dock.setIcon).toHaveBeenCalledWith({ path: "/app/resources/icon.png" });
    expect(app.setAboutPanelOptions).toHaveBeenCalledWith({
      applicationName: "Tranquility",
      applicationVersion: "0.1.0",
    });
  });

  it("configures About identity without touching the Dock on non-macOS or when Dock is unavailable", () => {
    const nonMacApp = {
      dock: { setIcon: vi.fn() },
      getVersion: () => "0.2.0",
      setAboutPanelOptions: vi.fn(),
    };
    const nonMacLoadImage = vi.fn();
    applyRuntimeAppIdentity({
      platform: "linux",
      app: nonMacApp,
      iconPath: "/app/resources/icon.png",
      loadImage: nonMacLoadImage,
    });
    expect(nonMacLoadImage).not.toHaveBeenCalled();
    expect(nonMacApp.dock.setIcon).not.toHaveBeenCalled();
    expect(nonMacApp.setAboutPanelOptions).toHaveBeenCalledWith({
      applicationName: "Tranquility",
      applicationVersion: "0.2.0",
    });

    const noDockApp = {
      getVersion: () => "0.3.0",
      setAboutPanelOptions: vi.fn(),
    };
    const noDockLoadImage = vi.fn();
    applyRuntimeAppIdentity({
      platform: "darwin",
      app: noDockApp,
      iconPath: "/app/resources/icon.png",
      loadImage: noDockLoadImage,
    });
    expect(noDockLoadImage).not.toHaveBeenCalled();
    expect(noDockApp.setAboutPanelOptions).toHaveBeenCalledWith({
      applicationName: "Tranquility",
      applicationVersion: "0.3.0",
    });
  });
});

describe("legacy dev userData migration", () => {
  it("moves legacy @tranquility/desktop userData into Tranquility when the target does not exist", () => {
    const appDataDir = makeTempAppDataDir();
    const legacyDir = createLegacyUserData(appDataDir);

    const result = migrateLegacyDevUserData({
      isPackaged: false,
      env: {},
      appDataDir,
    });

    expect(result).toBe("migrated");
    expect(existsSync(legacyDir)).toBe(false);
    expect(existsSync(join(appDataDir, "Tranquility", "library.txt"))).toBe(true);
  });

  it("leaves both directories intact when the Tranquility target already exists", () => {
    const appDataDir = makeTempAppDataDir();
    const legacyDir = createLegacyUserData(appDataDir);
    const targetDir = join(appDataDir, "Tranquility");
    mkdirSync(targetDir, { recursive: true });
    writeFileSync(join(targetDir, "library.txt"), "current data");

    const result = migrateLegacyDevUserData({
      isPackaged: false,
      env: {},
      appDataDir,
    });

    expect(result).toBe("skipped-existing-target");
    expect(readFileSync(join(legacyDir, "library.txt"), "utf-8")).toBe("preserved library data");
    expect(readFileSync(join(targetDir, "library.txt"), "utf-8")).toBe("current data");
  });

  it("skips when there is no legacy directory", () => {
    const appDataDir = makeTempAppDataDir();

    expect(
      migrateLegacyDevUserData({
        isPackaged: false,
        env: {},
        appDataDir,
      }),
    ).toBe("skipped-missing-legacy");
    expect(existsSync(join(appDataDir, "Tranquility"))).toBe(false);
  });

  it("leaves an existing Tranquility directory untouched when there is no legacy directory", () => {
    const appDataDir = makeTempAppDataDir();
    const targetDir = join(appDataDir, "Tranquility");
    mkdirSync(targetDir, { recursive: true });
    writeFileSync(join(targetDir, "library.txt"), "current data");

    const result = migrateLegacyDevUserData({
      isPackaged: false,
      env: {},
      appDataDir,
    });

    expect(result).toBe("skipped-missing-legacy");
    expect(existsSync(join(appDataDir, "@tranquility/desktop"))).toBe(false);
    expect(readFileSync(join(targetDir, "library.txt"), "utf-8")).toBe("current data");
  });

  it("skips migration when the explicit userData override is set", () => {
    const appDataDir = makeTempAppDataDir();
    const legacyDir = createLegacyUserData(appDataDir);

    const result = migrateLegacyDevUserData({
      isPackaged: false,
      env: { TRANQUILITY_USER_DATA_DIR: "/custom/user-data" },
      appDataDir,
    });

    expect(result).toBe("skipped-override");
    expect(existsSync(join(legacyDir, "library.txt"))).toBe(true);
    expect(existsSync(join(appDataDir, "Tranquility"))).toBe(false);
  });

  it("does not migrate packaged builds", () => {
    const appDataDir = makeTempAppDataDir();
    const legacyDir = createLegacyUserData(appDataDir);

    const result = migrateLegacyDevUserData({
      isPackaged: true,
      env: {},
      appDataDir,
    });

    expect(result).toBe("skipped-packaged");
    expect(existsSync(join(legacyDir, "library.txt"))).toBe(true);
    expect(existsSync(join(appDataDir, "Tranquility"))).toBe(false);
  });

  it("keeps legacy data intact and logs when moving fails", () => {
    const appDataDir = makeTempAppDataDir();
    const legacyDir = createLegacyUserData(appDataDir);
    const logError = vi.fn();

    const result = migrateLegacyDevUserData({
      isPackaged: false,
      env: {},
      appDataDir,
      rename: () => {
        throw new Error("permission denied");
      },
      logError,
    });

    expect(result).toBe("failed");
    expect(existsSync(join(legacyDir, "library.txt"))).toBe(true);
    expect(existsSync(join(appDataDir, "Tranquility"))).toBe(false);
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining("could not migrate legacy dev userData"),
    );
    expect(logError).toHaveBeenCalledWith(expect.stringContaining("permission denied"));
  });

  it("logs non-Error migration failures without deleting legacy data", () => {
    const appDataDir = makeTempAppDataDir();
    const legacyDir = createLegacyUserData(appDataDir);
    const logError = vi.fn();
    const failure: unknown = "string failure";

    const result = migrateLegacyDevUserData({
      isPackaged: false,
      env: {},
      appDataDir,
      rename: () => {
        throw failure;
      },
      logError,
    });

    expect(result).toBe("failed");
    expect(existsSync(join(legacyDir, "library.txt"))).toBe(true);
    expect(logError).toHaveBeenCalledWith(expect.stringContaining("string failure"));
  });

  it("logs migration failures to stderr when no custom logger is supplied", () => {
    const appDataDir = makeTempAppDataDir();
    createLegacyUserData(appDataDir);
    const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const result = migrateLegacyDevUserData({
        isPackaged: false,
        env: {},
        appDataDir,
        rename: () => {
          throw new Error("disk full");
        },
      });

      expect(result).toBe("failed");
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining("disk full"));
    } finally {
      stderrWrite.mockRestore();
    }
  });
});
