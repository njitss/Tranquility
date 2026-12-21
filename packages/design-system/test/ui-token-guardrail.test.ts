import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));
const scriptPath = resolve(__dirname, "../scripts/check-ui-tokens.mjs");
const pkgRoot = resolve(__dirname, "..");

function makeWorkspace() {
  const root = mkdtempSync(join(tmpdir(), "tq-ui-guardrail-"));
  mkdirSync(join(root, "packages/design-system/src/styles/generated"), { recursive: true });
  mkdirSync(join(root, "apps/desktop/src/renderer/src"), { recursive: true });
  writeFileSync(
    join(root, "packages/design-system/src/styles/generated/tailwind-theme.css"),
    `@theme inline {
      --color-primary: var(--tq-primary);
      --color-surface-container: var(--tq-surface-container);
      --color-on-surface: var(--tq-on-surface);
      --color-outline-variant: var(--tq-outline-variant);
      --radius-default: var(--tq-radius-default);
      --radius-full: var(--tq-radius-full);
      --text-ui-sm: var(--tq-text-ui-sm-size);
      --text-label-md: var(--tq-text-label-md-size);
      --font-ui: var(--tq-font-sans);
    }`,
  );
  writeFileSync(
    join(root, "packages/design-system/src/styles/generated/primitives.css"),
    ":root { --tq-primary: #597D58; --tq-layout-icon-md: 1.125rem; }",
  );
  const allowlistPath = join(root, "allowlist.json");
  writeFileSync(allowlistPath, JSON.stringify({ version: 1, entries: [] }));
  return { root, allowlistPath };
}

function runGuardrail(root: string, allowlistPath: string, extraArgs: string[] = []) {
  return execFileSync(
    process.execPath,
    [scriptPath, "--root", root, "--allowlist", allowlistPath, ...extraArgs],
    { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

function runGuardrailStatus(
  root: string,
  allowlistPath: string,
  extraArgs: string[] = [],
): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = runGuardrail(root, allowlistPath, extraArgs);
    return { status: 0, stdout, stderr: "" };
  } catch (error) {
    const e = error as { status?: number; stdout?: string; stderr?: string };
    return {
      status: e.status ?? 1,
      stdout: String(e.stdout ?? ""),
      stderr: String(e.stderr ?? ""),
    };
  }
}

const workspaces: string[] = [];
function track(ws: { root: string }) {
  workspaces.push(ws.root);
  return ws;
}

afterEach(() => {
  while (workspaces.length > 0) {
    const dir = workspaces.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("check-ui-tokens guardrail CLI", () => {
  it("passes for clean renderer and design-system sources", () => {
    const ws = track(makeWorkspace());
    writeFileSync(
      join(ws.root, "apps/desktop/src/renderer/src/Clean.tsx"),
      `export function Clean() {
        return <span className="font-ui text-ui-sm text-on-surface rounded-default shadow-card">Okay</span>;
      }`,
    );
    const result = runGuardrailStatus(ws.root, ws.allowlistPath);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("UI token guardrail passed.");
  });

  it("detects every violation class and reports failing status", () => {
    const ws = track(makeWorkspace());
    mkdirSync(join(ws.root, "packages/design-system/src/components"), { recursive: true });
    writeFileSync(
      join(ws.root, "apps/desktop/src/renderer/src/Bad.tsx"),
      `export function Bad() {
        return (
          <div className="text-ink-muted bg-surface-hover text-[11px] h-[38px] rounded shadow-sm dark:bg-surface-container" style={{ width: "12px", color: "#ff00aa" }}><span style={dynamicStyle} /><span className="w-[22rem] pt-(--tq-layout-window-titlebar-heigth)" /></div>
            <button className="text-on-surface">Click</button>
            <input />
          </div>
        );
      }`,
    );
    writeFileSync(
      join(ws.root, "packages/design-system/src/components/Bad.css"),
      ".x { padding: 12px; color: #fff; background: rgb(0 0 0 / 0.5); }",
    );

    const result = runGuardrailStatus(ws.root, ws.allowlistPath);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("unknown-token-utility");
    expect(result.stderr).toContain("arbitrary-pixel-value");
    expect(result.stderr).toContain("inline-pixel-style");
    expect(result.stderr).toContain("dynamic-style-expression");
    expect(result.stderr).toContain("raw-hex-color");
    expect(result.stderr).toContain("unknown-css-token-var");
    expect(result.stderr).toContain("dark-variant-swap");
    expect(result.stderr).toContain("raw-interactive-control");
    expect(result.stderr).toContain("css-raw-pixel-literal");
  });

  it("requires scoped allowlist reasons and ratchets counts downward only", () => {
    const ws = track(makeWorkspace());
    writeFileSync(
      join(ws.root, "apps/desktop/src/renderer/src/Bad.tsx"),
      `export function Bad() { return <span className="text-[11px]">Bad</span>; }`,
    );
    writeFileSync(
      ws.allowlistPath,
      JSON.stringify({
        version: 1,
        entries: [
          {
            rule: "arbitrary-pixel-value",
            path: "apps/desktop/src/renderer/src/Bad.tsx",
            count: 2,
            reason: "Legacy fixture pending migration",
          },
        ],
      }),
    );
    const stale = runGuardrailStatus(ws.root, ws.allowlistPath);
    expect(stale.status).toBe(1);
    expect(stale.stderr).toContain("Stale allowlist entry");

    runGuardrail(ws.root, ws.allowlistPath, ["--update"]);
    const updated = JSON.parse(readFileSync(ws.allowlistPath, "utf-8"));
    expect(updated.entries[0].count).toBe(1);
    expect(updated.entries[0].reason).toBe("Legacy fixture pending migration");
    expect(runGuardrailStatus(ws.root, ws.allowlistPath).status).toBe(0);
  });

  it("rejects missing reasons and refuses to add new allowlist entries in update mode", () => {
    const ws = track(makeWorkspace());
    writeFileSync(
      join(ws.root, "apps/desktop/src/renderer/src/Bad.tsx"),
      `export function Bad() { return <span className="text-[11px]">Bad</span>; }`,
    );
    writeFileSync(
      ws.allowlistPath,
      JSON.stringify({
        version: 1,
        entries: [
          {
            rule: "arbitrary-pixel-value",
            path: "apps/desktop/src/renderer/src/Bad.tsx",
            count: 1,
            reason: "",
          },
        ],
      }),
    );
    const invalid = runGuardrailStatus(ws.root, ws.allowlistPath);
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toContain("must include a reason");

    writeFileSync(ws.allowlistPath, JSON.stringify({ version: 1, entries: [] }));
    const update = runGuardrailStatus(ws.root, ws.allowlistPath, ["--update"]);
    expect(update.status).toBe(1);
    expect(update.stderr).toContain("Refusing to add new allowlist entry");
  });

  it("excludes generated and vendor paths and permits 1px CSS hairlines", () => {
    const ws = track(makeWorkspace());
    mkdirSync(join(ws.root, "apps/desktop/src/renderer/src/vendor"), { recursive: true });
    mkdirSync(join(ws.root, "packages/design-system/src/styles/generated"), { recursive: true });
    writeFileSync(
      join(ws.root, "apps/desktop/src/renderer/src/vendor/raw.tsx"),
      `export const x = <button className="text-[11px] dark:bg-surface-container" />;`,
    );
    writeFileSync(
      join(ws.root, "packages/design-system/src/styles/generated/raw.css"),
      ".x { width: 12px; color: #fff; }",
    );
    writeFileSync(
      join(ws.root, "apps/desktop/src/renderer/src/Hairline.css"),
      ".hairline { border: 1px solid var(--tq-primary); }",
    );
    const result = runGuardrailStatus(ws.root, ws.allowlistPath);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("UI token guardrail passed.");
  });
});
