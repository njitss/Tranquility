import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const defaultRepoRoot = resolve(pkgRoot, "../..");
const defaultAllowlistPath = join(pkgRoot, "ui-token-allowlist.json");

const RULES = [
  "unknown-token-utility",
  "arbitrary-pixel-value",
  "arbitrary-raw-value",
  "inline-pixel-style",
  "dynamic-style-expression",
  "raw-hex-color",
  "unknown-css-token-var",
  "dark-variant-swap",
  "raw-interactive-control",
  "css-raw-pixel-literal",
];

const SCAN_TARGETS = [
  {
    root: "apps/desktop/src/renderer/src",
    extensions: [".ts", ".tsx", ".css"],
    kinds: ["renderer"],
  },
  {
    root: "packages/design-system/src",
    extensions: [".ts", ".tsx", ".css"],
    kinds: ["design-system"],
  },
];

const EXCLUDED_PATH_SEGMENTS = new Set(["vendor", "generated", "node_modules", "dist", "coverage"]);
const EXCLUDED_RELATIVE_PATHS = new Set(["packages/design-system/src/styles/generated"]);

function parseArgs(argv) {
  const args = { root: defaultRepoRoot, allowlist: null, update: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") {
      args.root = resolve(argv[++i] ?? ".");
    } else if (arg === "--allowlist") {
      args.allowlist = resolve(argv[++i] ?? "");
    } else if (arg === "--update") {
      args.update = true;
    } else if (arg === "--json") {
      args.json = true;
    } else if (arg === "--help" || arg === "-h") {
      process.stdout.write(
        "Usage: check-ui-tokens [--root <repo>] [--allowlist <file>] [--update] [--json]\n",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  args.allowlist =
    args.allowlist ?? join(args.root, relative(defaultRepoRoot, defaultAllowlistPath));
  return args;
}

function walkFiles(dir, extensions, out = []) {
  if (!existsSync(dir)) {
    return out;
  }
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (EXCLUDED_PATH_SEGMENTS.has(name)) {
      continue;
    }
    const stats = statSync(full);
    if (stats.isDirectory()) {
      walkFiles(full, extensions, out);
    } else if (extensions.some((ext) => name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function extractStringLiterals(source) {
  const literals = [];
  const regex = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
  for (const match of source.matchAll(regex)) {
    const text = match[1] ?? match[2] ?? match[3] ?? "";
    literals.push({ text, index: match.index ?? 0 });
  }
  return literals;
}

function lineAt(source, index) {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source[i] === "\n") {
      line += 1;
    }
  }
  return line;
}

function loadTokenKnowledge(root) {
  const tailwindPath = join(root, "packages/design-system/src/styles/generated/tailwind-theme.css");
  const primitivesPath = join(root, "packages/design-system/src/styles/generated/primitives.css");
  const themesPath = join(root, "packages/design-system/src/styles/generated/themes.css");
  const tailwind = existsSync(tailwindPath) ? readFileSync(tailwindPath, "utf-8") : "";
  const primitives = existsSync(primitivesPath) ? readFileSync(primitivesPath, "utf-8") : "";
  const themes = existsSync(themesPath) ? readFileSync(themesPath, "utf-8") : "";
  const collect = (source, pattern) => {
    const values = new Set();
    for (const match of source.matchAll(pattern)) {
      values.add(match[1]);
    }
    return values;
  };
  return {
    colors: collect(tailwind, /--color-([a-z0-9-]+):/g),
    radii: collect(tailwind, /--radius-([a-z0-9-]+):/g),
    typography: collect(tailwind, /--text-([a-z0-9-]+):/g),
    fonts: collect(tailwind, /--font-([a-z0-9-]+):/g),
    cssVars: collect(`${primitives}\n${themes}\n${tailwind}`, /(--tq-[a-z0-9-]+)\s*:/g),
  };
}

const COLOR_SPECIAL = new Set(["transparent", "current", "inherit", "none"]);
const FONT_WEIGHTS = new Set([
  "thin",
  "extralight",
  "light",
  "normal",
  "medium",
  "semibold",
  "bold",
  "extrabold",
  "black",
]);
const TEXT_EXTRAS = new Set([
  "left",
  "center",
  "right",
  "justify",
  "start",
  "end",
  "balance",
  "pretty",
  "wrap",
  "nowrap",
  "ellipsis",
  "clip",
  "inherit",
  "top",
]);
const SHADOW_TOKENS = new Set(["ambient", "glass", "card", "control", "none"]);

function isAllowedUtilityToken(base, knowledge) {
  if (!base || base.includes("${") || base.includes("[")) {
    return true;
  }
  if (base === "rounded" || base === "shadow") {
    return false;
  }
  if (base === "border" || base === "outline") {
    return true;
  }
  const match =
    /^(bg|text|border|ring|outline|fill|stroke|accent|caret|decoration|divide|from|to|via|rounded|shadow|font)-(.+)$/.exec(
      base,
    );
  if (!match) {
    return true;
  }
  const [, family, rawRest] = match;
  const rest = rawRest.split("/")[0] ?? rawRest;

  switch (family) {
    case "text":
      return TEXT_EXTRAS.has(rest) || knowledge.colors.has(rest) || knowledge.typography.has(rest);
    case "font":
      return FONT_WEIGHTS.has(rest) || knowledge.fonts.has(rest);
    case "rounded": {
      const radius = rest.replace(/^(t|r|b|l|s|e|tl|tr|br|bl)-/, "");
      return knowledge.radii.has(radius) || radius === "none";
    }
    case "shadow":
      return SHADOW_TOKENS.has(rest);
    case "bg":
      return (
        COLOR_SPECIAL.has(rest) ||
        knowledge.colors.has(rest) ||
        /^(gradient|clip|origin|repeat|attachment|size|position|blend)-/.test(rest) ||
        ["cover", "contain", "center", "fixed", "local", "scroll", "no-repeat", "repeat"].includes(
          rest,
        )
      );
    case "border":
      return (
        COLOR_SPECIAL.has(rest) ||
        knowledge.colors.has(rest) ||
        /^\d+$/.test(rest) ||
        /^[trblxyse]$/.test(rest) ||
        /^[trblxyse]-\d+$/.test(rest) ||
        rest === "box" ||
        ["solid", "dashed", "dotted", "double", "hidden", "none", "collapse", "separate"].includes(
          rest,
        )
      );
    case "ring":
      if (rest.startsWith("offset-")) {
        const offset = rest.slice("offset-".length);
        return /^\d+$/.test(offset) || knowledge.colors.has(offset);
      }
      return (
        colorOrSpecial(rest, knowledge) || /^\d+$/.test(rest) || ["inset", "none"].includes(rest)
      );
    case "outline":
      if (rest.startsWith("offset-")) {
        return /^\d+$/.test(rest.slice("offset-".length));
      }
      return (
        colorOrSpecial(rest, knowledge) ||
        /^\d+$/.test(rest) ||
        ["none", "hidden", "dashed", "dotted", "double"].includes(rest)
      );
    case "divide":
      return (
        colorOrSpecial(rest, knowledge) ||
        /^([xy](?:-\d+)?)$/.test(rest) ||
        ["solid", "dashed", "dotted", "double", "none"].includes(rest)
      );
    case "fill":
    case "stroke":
    case "accent":
    case "caret":
    case "decoration":
    case "from":
    case "to":
    case "via":
      return colorOrSpecial(rest, knowledge);
    default:
      return true;
  }
}

function colorOrSpecial(value, knowledge) {
  return COLOR_SPECIAL.has(value) || knowledge.colors.has(value);
}

function scanFile(relativePath, absolutePath, kinds, knowledge) {
  const source = readFileSync(absolutePath, "utf-8");
  const ext = absolutePath.slice(absolutePath.lastIndexOf("."));
  const findings = [];
  const push = (rule, index, detail) => {
    findings.push({
      rule,
      path: relativePath,
      line: lineAt(source, index),
      detail,
    });
  };

  const isCss = ext === ".css";
  const isTsx = ext === ".tsx";
  const isRenderer = kinds.includes("renderer");

  // Raw hex/rgba colors in source and CSS.
  const hexRegex =
    /(?:["'`]#[0-9a-fA-F]{3,8}\b|(?:fill|stroke|color|background(?:-color)?|border(?:-color)?|outline|box-shadow|shadow|caret-color|accent-color)\s*:\s*#[0-9a-fA-F]{3,8}\b)/g;
  for (const match of source.matchAll(hexRegex)) {
    push("raw-hex-color", match.index ?? 0, match[0]);
  }
  const rgbaRegex = /\b(?:rgba?|hsla?)\([^)]*\)/g;
  for (const match of source.matchAll(rgbaRegex)) {
    push("raw-hex-color", match.index ?? 0, match[0]);
  }

  // Validate design-token CSS variable references.
  const cssVarRefRegex = /\(\s*(--tq-[a-z0-9-]+)\s*\)/g;
  for (const match of source.matchAll(cssVarRefRegex)) {
    const name = match[1];
    if (name && !knowledge.cssVars.has(name)) {
      push("unknown-css-token-var", match.index ?? 0, name);
    }
  }

  if (!isCss) {
    // Dark variant token swaps.
    const darkRegex = /(?:^|[\s"'`])dark:[a-z0-9-]+/g;
    for (const match of source.matchAll(darkRegex)) {
      push("dark-variant-swap", match.index ?? 0, match[0].trim());
    }

    // Arbitrary pixel utilities inside quoted class strings.
    const arbitraryRegex =
      /(?:^|[\s"'`])(?:[a-z0-9-]+:)*[a-z][a-z0-9-]*-\[[^\]\s"'`]*\d+(?:\.\d+)?px[^\]\s"'`]*\]/g;
    for (const match of source.matchAll(arbitraryRegex)) {
      push("arbitrary-pixel-value", match.index ?? 0, match[0].trim());
    }

    // Arbitrary non-token layout/typography values (e.g. w-[22rem]) outside CSS vars.
    const rawValueRegex =
      /(?:^|[\s"'`])(?:[a-z0-9-]+:)*[a-z][a-z0-9-]*-\[[^\]\s"'`]*(?:\d+(?:\.\d+)?)(?:rem|em|vh|vw|%)[^\]\s"'`]*\]/g;
    for (const match of source.matchAll(rawValueRegex)) {
      if (match[0].includes("var(--tq-")) {
        continue;
      }
      push("arbitrary-raw-value", match.index ?? 0, match[0].trim());
    }

    // Class-token validation.
    for (const literal of extractStringLiterals(source)) {
      if (!literal.text.includes("-") && !literal.text.includes(":")) {
        continue;
      }
      for (const rawToken of literal.text.split(/\s+/)) {
        const token = rawToken.trim();
        if (!token || token.includes("${") || token.includes("}")) {
          continue;
        }
        const base = token.split(":").pop() ?? token;
        if (base.includes("[")) {
          continue;
        }
        if (!isAllowedUtilityToken(base, knowledge)) {
          push("unknown-token-utility", literal.index, token);
        }
      }
    }

    // Unsupported dynamic style expressions (non-object style props).
    const dynamicStyleRegex = /style=\{\s*(?!\{)/g;
    for (const match of source.matchAll(dynamicStyleRegex)) {
      push("dynamic-style-expression", match.index ?? 0, "style={...}");
    }

    // Inline pixel style literals.
    const styleRegex = /style=\{\{([\s\S]*?)\}\}/g;
    for (const match of source.matchAll(styleRegex)) {
      const body = match[1] ?? "";
      const pxRegex = /\b\d+(?:\.\d+)?px\b/g;
      for (const pxMatch of body.matchAll(pxRegex)) {
        push("inline-pixel-style", (match.index ?? 0) + (pxMatch.index ?? 0) + 8, pxMatch[0]);
      }
    }

    if (isTsx && isRenderer) {
      const controlRegex = /<(button|input|select|textarea)\b/g;
      for (const match of source.matchAll(controlRegex)) {
        push("raw-interactive-control", match.index ?? 0, `<${match[1]}>`);
      }
    }
  }

  if (isCss) {
    const pxRegex = /\b(\d+(?:\.\d+)?)px\b/g;
    for (const match of source.matchAll(pxRegex)) {
      if (match[1] === "1") {
        continue;
      }
      push("css-raw-pixel-literal", match.index ?? 0, match[0]);
    }
  }

  return findings;
}

function collectFindings(root, knowledge) {
  const all = [];
  const scanFiles = [];
  const localVars = new Set();
  for (const target of SCAN_TARGETS) {
    const base = join(root, target.root);
    for (const file of walkFiles(base, target.extensions)) {
      const rel = relative(root, file).split("\\").join("/");
      if ([...EXCLUDED_RELATIVE_PATHS].some((excluded) => rel.startsWith(excluded))) {
        continue;
      }
      const source = readFileSync(file, "utf-8");
      for (const match of source.matchAll(/["'`]?(--tq-[a-z0-9-]+)["'`]?\s*:/g)) {
        if (match[1]) {
          localVars.add(match[1]);
        }
      }
      scanFiles.push({ rel, file, kinds: target.kinds });
    }
  }
  const enrichedKnowledge = {
    ...knowledge,
    cssVars: new Set([...knowledge.cssVars, ...localVars]),
  };
  for (const entry of scanFiles) {
    all.push(...scanFile(entry.rel, entry.file, entry.kinds, enrichedKnowledge));
  }
  return all;
}

function summarize(findings) {
  const counts = new Map();
  const samples = new Map();
  for (const finding of findings) {
    const key = `${finding.rule}::${finding.path}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (!samples.has(key)) {
      samples.set(key, []);
    }
    const list = samples.get(key);
    if (list.length < 3) {
      list.push(`${finding.line}: ${finding.detail}`);
    }
  }
  return { counts, samples };
}

function loadAllowlist(path) {
  if (!existsSync(path)) {
    return { version: 1, entries: [] };
  }
  const parsed = JSON.parse(readFileSync(path, "utf-8"));
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.entries)) {
    throw new Error(`Invalid UI token allowlist: ${path}`);
  }
  return parsed;
}

function validateAllowlist(allowlist) {
  const errors = [];
  const seen = new Set();
  for (const entry of allowlist.entries) {
    if (!entry || typeof entry !== "object") {
      errors.push("Allowlist entry must be an object.");
      continue;
    }
    if (!RULES.includes(entry.rule)) {
      errors.push(`Allowlist entry references unknown rule: ${entry.rule}`);
    }
    if (typeof entry.path !== "string" || entry.path.length === 0) {
      errors.push("Allowlist entry is missing path.");
    }
    if (!Number.isInteger(entry.count) || entry.count < 0) {
      errors.push(
        `Allowlist entry for ${entry.path} (${entry.rule}) must have non-negative count.`,
      );
    }
    if (typeof entry.reason !== "string" || entry.reason.trim().length < 8) {
      errors.push(`Allowlist entry for ${entry.path} (${entry.rule}) must include a reason.`);
    }
    const key = `${entry.rule}::${entry.path}`;
    if (seen.has(key)) {
      errors.push(`Duplicate allowlist entry: ${key}`);
    }
    seen.add(key);
  }
  return errors;
}

function buildAllowlistFromActual(allowlist, counts) {
  const existing = new Map(
    allowlist.entries.map((entry) => [`${entry.rule}::${entry.path}`, entry]),
  );
  const next = [];
  for (const [key, entry] of existing.entries()) {
    const actual = counts.get(key) ?? 0;
    if (actual <= 0) {
      continue;
    }
    if (actual > entry.count) {
      throw new Error(`Refusing to raise allowlist count for ${entry.path} (${entry.rule}).`);
    }
    next.push({ ...entry, count: actual });
  }
  for (const [key, count] of counts.entries()) {
    if (!existing.has(key) && count > 0) {
      throw new Error(
        `Refusing to add new allowlist entry for ${key.split("::")[1]} (${key.split("::")[0]}).`,
      );
    }
  }
  return { ...allowlist, entries: next };
}

function run() {
  const args = parseArgs(process.argv.slice(2));
  const knowledge = loadTokenKnowledge(args.root);
  const findings = collectFindings(args.root, knowledge);
  const { counts, samples } = summarize(findings);
  const allowlist = loadAllowlist(args.allowlist);
  const allowlistErrors = validateAllowlist(allowlist);

  if (args.update) {
    if (allowlistErrors.length > 0) {
      process.stderr.write(`${allowlistErrors.join("\n")}\n`);
      process.exit(1);
    }
    try {
      const next = buildAllowlistFromActual(allowlist, counts);
      writeFileSync(args.allowlist, `${JSON.stringify(next, null, 2)}\n`, "utf-8");
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(1);
    }
    return;
  }

  const allowed = new Map();
  for (const entry of allowlist.entries) {
    allowed.set(`${entry.rule}::${entry.path}`, entry.count);
  }
  const violations = [];
  for (const [key, actual] of counts.entries()) {
    const limit = allowed.get(key) ?? 0;
    if (actual > limit) {
      const [rule, path] = key.split("::");
      const over = actual - limit;
      const details = (samples.get(key) ?? []).join("; ");
      violations.push(
        `${rule}: ${path} has ${actual} occurrence(s), allowlist allows ${limit} (${over} new). ${details}`,
      );
    }
  }
  const stale = [];
  for (const [key, limit] of allowed.entries()) {
    const actual = counts.get(key) ?? 0;
    if (actual < limit) {
      const [rule, path] = key.split("::");
      stale.push(
        `Stale allowlist entry: ${rule}: ${path} allows ${limit}, actual is ${actual}. Lower or remove it.`,
      );
    }
  }

  const report = {
    ok: allowlistErrors.length === 0 && violations.length === 0 && stale.length === 0,
    allowlistErrors,
    violations,
    stale,
    findings: findings.length,
  };
  if (args.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    for (const line of allowlistErrors) {
      process.stderr.write(`${line}\n`);
    }
    for (const line of violations) {
      process.stderr.write(`${line}\n`);
    }
    for (const line of stale) {
      process.stderr.write(`${line}\n`);
    }
    if (report.ok) {
      process.stdout.write("UI token guardrail passed.\n");
    }
  }
  if (!report.ok) {
    process.exit(1);
  }
}

run();
