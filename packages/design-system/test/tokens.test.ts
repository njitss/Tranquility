import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { tokens } from "../src/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");

function withTempTokensBuild(
  run: (ctx: { tempDir: string; scriptPath: string; tokensDir: string }) => void,
) {
  const tempDir = mkdtempSync(join(tmpdir(), "tq-tokens-cli-"));
  try {
    mkdirSync(join(tempDir, "scripts"), { recursive: true });
    const scriptPath = join(tempDir, "scripts/build-tokens.mjs");
    const tokensDir = join(tempDir, "tokens");
    cpSync(resolve(pkgRoot, "scripts/build-tokens.mjs"), scriptPath);
    cpSync(resolve(pkgRoot, "tokens"), tokensDir, { recursive: true });
    run({ tempDir, scriptPath, tokensDir });
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, "utf-8")) as T;
}

function writeJson(filePath: string, data: unknown): void {
  writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
}

describe("@tranquility/design-system tokens", () => {
  it("exposes all 27 canonical Tranquility palette colors", () => {
    const counts = {
      greens: Object.keys(tokens.palette.greens).length,
      blues: Object.keys(tokens.palette.blues).length,
      yellows: Object.keys(tokens.palette.yellows).length,
      pinks: Object.keys(tokens.palette.pinks).length,
      purples: Object.keys(tokens.palette.purples).length,
      terracottas: Object.keys(tokens.palette.terracottas).length,
      neutrals: Object.keys(tokens.palette.neutrals).length,
    };

    expect(counts).toEqual({
      greens: 6,
      blues: 4,
      yellows: 3,
      pinks: 4,
      purples: 2,
      terracottas: 2,
      neutrals: 6,
    });
    const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
    expect(total).toBe(27);
  });

  it("maintains strict key parity across light and dark semantic themes", () => {
    expect(Object.keys(tokens.light)).toEqual(Object.keys(tokens.dark));
    expect(tokens.light.primary).toBe("#597D58");
    expect(tokens.dark.primary).toBe("#A9D1A6");
    expect(tokens.light["surface-low"]).toBe("#FAF9F6");
    expect(tokens.dark["surface-low"]).toBe("#212221");
    expect(tokens.light["surface-card"]).toBe("#FFFFFF");
    expect(tokens.dark["surface-card"]).toBe("#212221");
    expect(tokens.light["on-surface-muted"]).toBe("#494949");
    expect(tokens.dark["on-surface-muted"]).toBe("#C8C6BE");
    expect(tokens.light.selection).toBe("#597D58");
    expect(tokens.dark.selection).toBe("#A9D1A6");
    expect(tokens.light.track).toBe("#E4E6DE");
    expect(tokens.dark.track).toBe("#363835");
    expect(tokens.light["switch-off"]).toBe("#DFDDD6");
    expect(tokens.dark["switch-off"]).toBe("#35353A");
    expect(tokens.light["glass-bg"]).toBe("rgba(254, 254, 252, 0.86)");
    expect(tokens.dark["glass-bg"]).toBe("rgba(33, 34, 33, 0.86)");
    expect(tokens.light["glass-shadow"]).toContain("rgba(29, 29, 31, 0.10)");
    expect(tokens.dark["glass-shadow"]).toContain("rgba(0, 0, 0, 0.54)");
    expect(tokens.light["card-shadow"]).toContain("rgba(29, 29, 31, 0.05)");
    expect(tokens.dark["card-shadow"]).toContain("rgba(0, 0, 0, 0.35)");
  });

  it("emits .light and .dark selector parity and Zen radii, glass, and FAB geometry CSS tokens", () => {
    const themesCss = readFileSync(resolve(pkgRoot, "src/styles/generated/themes.css"), "utf-8");
    expect(themesCss).toContain(':root,\n[data-theme="light"],\n.light {');
    expect(themesCss).toContain('[data-theme="dark"],\n.dark {');
    expect(themesCss).toContain("--tq-surface-card: #FFFFFF;");
    expect(themesCss).toContain("--tq-surface-card: #212221;");
    expect(themesCss).toContain("--tq-switch-off: #DFDDD6;");
    expect(themesCss).toContain("--tq-switch-off: #35353A;");
    expect(themesCss).toContain("--tq-selection: #597D58;");
    expect(themesCss).toContain("--tq-selection: #A9D1A6;");

    const primitivesCss = readFileSync(
      resolve(pkgRoot, "src/styles/generated/primitives.css"),
      "utf-8",
    );
    expect(primitivesCss).toContain("--tq-radius-control: 0.75rem;");
    expect(primitivesCss).toContain("--tq-radius-card: 1rem;");
    expect(primitivesCss).toContain("--tq-radius-shell: 1.375rem;");
    expect(primitivesCss).toContain("--tq-radius-pill: 9999px;");
    expect(primitivesCss).toContain("--tq-fab-rest-size: 2.875rem;");
    expect(primitivesCss).toContain("--tq-fab-open-width: 19rem;");
    expect(primitivesCss).toContain("--tq-fab-open-width-wide: 21.25rem;");
    expect(primitivesCss).toContain("--tq-fab-open-width-wider: 23rem;");
    expect(primitivesCss).toContain("--tq-fab-open-width-widest: 25.25rem;");
    expect(primitivesCss).toContain("--tq-fab-open-height: 3.125rem;");
    const utilitiesCss = readFileSync(resolve(pkgRoot, "src/styles/utilities.css"), "utf-8");
    expect(utilitiesCss).toContain("width: min(var(--tq-fab-open-width), calc(100vw - 2.5rem));");
    expect(utilitiesCss).toContain("max-width: calc(100vw - 2.5rem);");
  });

  it("exposes Warm reader surface tokens aligned with the canonical palette", () => {
    expect(tokens.light["reader-warm-surface"]).toBe("#EFEAD6");
    expect(tokens.light["reader-warm-surface-elevated"]).toBe("#F4F0E6");
    expect(tokens.light["reader-warm-on-surface"]).toBe("#242524");
    expect(tokens.light["reader-warm-on-surface-variant"]).toBe("#494949");
    expect(tokens.light["reader-warm-border"]).toBe("#D8D0B8");
    expect(tokens.dark["reader-warm-surface"]).toBe("#EFEAD6");

    const themesCss = readFileSync(resolve(pkgRoot, "src/styles/generated/themes.css"), "utf-8");
    expect(themesCss).toContain("--tq-reader-warm-surface: #EFEAD6;");
    expect(themesCss).toContain("--tq-reader-warm-on-surface: #242524;");
    expect(themesCss).toContain("--tq-reader-warm-border: #D8D0B8;");

    const utilitiesCss = readFileSync(resolve(pkgRoot, "src/styles/utilities.css"), "utf-8");
    expect(utilitiesCss).toContain('[data-reader-surface="warm"]');
    expect(utilitiesCss).toContain("@utility tq-nested-card");
  });

  it("defines typography, spacing, radii, fab, voiceOrb, and motion token scales", () => {
    expect(Object.keys(tokens.typography)).toHaveLength(15);
    expect(Object.keys(tokens.spacing)).toHaveLength(7);
    expect(Object.keys(tokens.radii)).toHaveLength(10);
    expect(Object.keys(tokens.motion)).toHaveLength(5);
    expect(tokens.typography["body-lg"].fontSize).toBe("1.125rem");
    expect(tokens.typography["ui-sm"].fontSize).toBe("0.75rem");
    expect(tokens.layout.reader["breakpoint-single-column"]).toBe("60rem");
    expect(tokens.layout.window["titlebar-height"]).toBe("38px");
    expect(tokens.radii.full).toBe("9999px");
    expect(tokens.radii.control).toBe("0.75rem");
    expect(tokens.radii.card).toBe("1rem");
    expect(tokens.radii.shell).toBe("1.375rem");
    expect(tokens.radii.pill).toBe("9999px");
    expect(tokens.fab).toEqual({
      "rest-size": "2.875rem",
      "open-width": "19rem",
      "open-width-wide": "21.25rem",
      "open-width-wider": "23rem",
      "open-width-widest": "25.25rem",
      "open-height": "3.125rem",
    });
    expect(Object.keys(tokens.voiceOrb)).toEqual(["sage", "slate", "terra", "plum", "eucalyptus"]);
    for (const palette of Object.values(tokens.voiceOrb)) {
      expect(Object.keys(palette)).toEqual(["deep", "mid", "bright", "accent", "core"]);
      for (const stop of Object.values(palette)) {
        expect(stop).toHaveLength(3);
      }
    }
  });

  it("exposes the shared dark-mode image dim brightness token and generated CSS variable", () => {
    expect(tokens.layout.image["dark-dim-brightness"]).toBe(0.7);
    const primitivesCss = readFileSync(
      resolve(pkgRoot, "src/styles/generated/primitives.css"),
      "utf-8",
    );
    expect(primitivesCss).toContain("--tq-layout-image-dark-dim-brightness: 0.7;");
  });

  it("removes fixed highlight-* semantic tokens and generated Tailwind utilities", () => {
    const removedKeys = [
      "highlight-sage",
      "highlight-teal",
      "highlight-cerulean",
      "highlight-iris",
      "highlight-coral",
    ] as const;
    for (const key of removedKeys) {
      expect(tokens.light).not.toHaveProperty(key);
      expect(tokens.dark).not.toHaveProperty(key);
    }
    const themesCss = readFileSync(resolve(pkgRoot, "src/styles/generated/themes.css"), "utf-8");
    const tailwindCss = readFileSync(
      resolve(pkgRoot, "src/styles/generated/tailwind-theme.css"),
      "utf-8",
    );
    for (const key of removedKeys) {
      expect(themesCss).not.toContain(`--tq-${key}`);
      expect(tailwindCss).not.toContain(`--color-${key}`);
    }
    const lightJson = readJson<{ semantic: { light: Record<string, unknown> } }>(
      resolve(pkgRoot, "tokens/semantic.light.tokens.json"),
    );
    const darkJson = readJson<{ semantic: { dark: Record<string, unknown> } }>(
      resolve(pkgRoot, "tokens/semantic.dark.tokens.json"),
    );
    for (const key of removedKeys) {
      expect(lightJson.semantic.light).not.toHaveProperty(key);
      expect(darkJson.semantic.dark).not.toHaveProperty(key);
    }
  });

  it("has zero drift between W3C DTCG JSON tokens and generated files", () => {
    expect(() =>
      execFileSync(process.execPath, [resolve(pkgRoot, "scripts/build-tokens.mjs"), "--check"], {
        cwd: pkgRoot,
        stdio: "pipe",
      }),
    ).not.toThrow();
  });

  it("treats light and dark semantic token parity as order-independent and errors on missing keys", () => {
    withTempTokensBuild(({ tempDir, scriptPath, tokensDir }) => {
      const darkPath = join(tokensDir, "semantic.dark.tokens.json");
      const darkJson = readJson<{ semantic: { dark: Record<string, unknown> } }>(darkPath);
      darkJson.semantic.dark = Object.fromEntries(Object.entries(darkJson.semantic.dark).reverse());
      writeJson(darkPath, darkJson);

      const okResult = spawnSync(process.execPath, [scriptPath], {
        cwd: tempDir,
        encoding: "utf-8",
      });
      expect(okResult.status).toBe(0);

      const themesCss = readFileSync(join(tempDir, "src/styles/generated/themes.css"), "utf-8");
      expect(themesCss).toContain("--tq-primary: #597D58;");
      expect(themesCss).toContain("--tq-primary: #A9D1A6;");

      const lightPath = join(tokensDir, "semantic.light.tokens.json");
      const lightJson = readJson<{ semantic: { light: Record<string, unknown> } }>(lightPath);
      lightJson.semantic.light.onlyLight = { $type: "color", $value: "#222222" };
      darkJson.semantic.dark.onlyDark = { $type: "color", $value: "#333333" };
      writeJson(lightPath, lightJson);
      writeJson(darkPath, darkJson);

      const errResult = spawnSync(process.execPath, [scriptPath], {
        cwd: tempDir,
        encoding: "utf-8",
      });
      expect(errResult.status).not.toBe(0);
      expect(errResult.stderr).toMatch(
        /Missing in dark: \[onlyLight\]\. Missing in light: \[onlyDark\]/,
      );
    });
  });

  it("overrides existing token values cleanly through the CLI", () => {
    withTempTokensBuild(({ tempDir, scriptPath, tokensDir }) => {
      const palettePath = join(tokensDir, "palette.tokens.json");
      const lightPath = join(tokensDir, "semantic.light.tokens.json");
      const paletteJson = readJson<{
        palette: { greens: Record<string, unknown> };
      }>(palettePath);
      const lightJson = readJson<Record<string, unknown>>(lightPath);

      paletteJson.palette.greens["forest-green"] = { $value: { a: 1, b: 2 } };
      lightJson.palette = {
        greens: {
          "forest-green": { $value: { a: 9 } },
        },
      };
      writeJson(palettePath, paletteJson);
      writeJson(lightPath, lightJson);

      const result = spawnSync(process.execPath, [scriptPath], {
        cwd: tempDir,
        encoding: "utf-8",
      });
      expect(result.status).toBe(0);

      const tokensTs = readFileSync(join(tempDir, "src/generated/tokens.ts"), "utf-8");
      const generated = JSON.parse(
        tokensTs.slice(tokensTs.indexOf("{"), tokensTs.lastIndexOf("}") + 1),
      ) as { palette: { greens: Record<string, unknown> } };
      expect(generated.palette.greens["forest-green"]).toEqual({ a: 9 });
      expect(generated.palette.greens["sage-green"]).toBe("#71866D");
    });
  });

  it("throws an explicit error when resolving circular token aliases", () => {
    withTempTokensBuild(({ tempDir, scriptPath, tokensDir }) => {
      const lightPath = join(tokensDir, "semantic.light.tokens.json");
      const lightJson = readJson<{ semantic: { light: Record<string, { $value: unknown }> } }>(
        lightPath,
      );
      lightJson.semantic.light.primary.$value = "{semantic.light.surface}";
      lightJson.semantic.light.surface.$value = "{semantic.light.primary}";
      writeJson(lightPath, lightJson);

      const result = spawnSync(process.execPath, [scriptPath], {
        cwd: tempDir,
        encoding: "utf-8",
      });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(
        /Circular token alias detected: semantic\.light\.primary -> semantic\.light\.surface -> semantic\.light\.primary/,
      );
    });
  });

  it("exits with code 1 on --check when generated token outputs are stale", () => {
    withTempTokensBuild(({ tempDir, scriptPath }) => {
      execFileSync(process.execPath, [scriptPath], { cwd: tempDir, stdio: "pipe" });
      writeFileSync(join(tempDir, "src/generated/tokens.ts"), "// stale\n", "utf-8");

      const result = spawnSync(process.execPath, [scriptPath, "--check"], {
        cwd: tempDir,
        encoding: "utf-8",
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("Design tokens are out of date");
    });
  });
});
