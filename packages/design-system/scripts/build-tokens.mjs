import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const tokensDir = join(pkgRoot, "tokens");
const stylesGeneratedDir = join(pkgRoot, "src/styles/generated");
const tsGeneratedDir = join(pkgRoot, "src/generated");

const BANNER =
  "/* AUTO-GENERATED from packages/design-system/tokens/*.tokens.json — do not edit directly */";
const TS_BANNER =
  "// AUTO-GENERATED from packages/design-system/tokens/*.tokens.json — do not edit directly";

const TOKEN_FILES = [
  "palette.tokens.json",
  "semantic.light.tokens.json",
  "semantic.dark.tokens.json",
  "typography.tokens.json",
  "spacing.tokens.json",
  "radii.tokens.json",
  "motion.tokens.json",
  "fab.tokens.json",
  "layout.tokens.json",
  "voice-orb.tokens.json",
];

function flattenLayoutTokens(group, prefix = []) {
  const entries = [];
  for (const [key, node] of Object.entries(group)) {
    if (key.startsWith("$")) {
      continue;
    }
    const path = [...prefix, key];
    if (isPlainObject(node) && "value" in node && "type" in node) {
      entries.push({ key: path.join("-"), value: node.value, type: node.type });
    } else if (isPlainObject(node)) {
      entries.push(...flattenLayoutTokens(node, path));
    }
  }
  return entries;
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepMerge(target, source) {
  for (const [key, val] of Object.entries(source)) {
    if (key.startsWith("$")) {
      continue;
    }
    if (
      isPlainObject(val) &&
      isPlainObject(target[key]) &&
      !isTokenNode(val) &&
      !isTokenNode(target[key])
    ) {
      deepMerge(target[key], val);
    } else {
      target[key] = val;
    }
  }
  return target;
}

function loadMergedTokenTree() {
  const available = new Set(readdirSync(tokensDir));
  const merged = {};
  for (const filename of TOKEN_FILES) {
    if (!available.has(filename)) {
      throw new Error(`Missing required token file: ${join(tokensDir, filename)}`);
    }
    const raw = readFileSync(join(tokensDir, filename), "utf-8");
    const parsed = JSON.parse(raw);
    deepMerge(merged, parsed);
  }
  return merged;
}

function lookupPath(tree, dotPath) {
  const parts = dotPath.split(".");
  let current = tree;
  for (const part of parts) {
    if (!isPlainObject(current) || !(part in current)) {
      return undefined;
    }
    current = current[part];
  }
  return current;
}

function isTokenNode(node) {
  return isPlainObject(node) && "$value" in node;
}

function resolveValue(tree, rawValue, visiting) {
  if (typeof rawValue === "string") {
    const exactAlias = rawValue.match(/^\{([^}]+)\}$/);
    if (exactAlias) {
      const targetPath = exactAlias[1];
      return resolveTokenByPath(tree, targetPath, visiting).value;
    }
    return rawValue.replace(/\{([^}]+)\}/g, (_, refPath) => {
      const resolved = resolveTokenByPath(tree, refPath, visiting).value;
      return String(resolved);
    });
  }

  if (isPlainObject(rawValue)) {
    const out = {};
    for (const [key, val] of Object.entries(rawValue)) {
      out[key] = resolveValue(tree, val, visiting);
    }
    return out;
  }

  return rawValue;
}

function resolveTokenByPath(tree, dotPath, visiting = new Set()) {
  if (visiting.has(dotPath)) {
    throw new Error(`Circular token alias detected: ${[...visiting, dotPath].join(" -> ")}`);
  }
  const node = lookupPath(tree, dotPath);
  if (!isTokenNode(node)) {
    throw new Error(`Token alias "{${dotPath}}" does not point to a token with "$value".`);
  }

  const nextVisiting = new Set(visiting);
  nextVisiting.add(dotPath);
  const resolvedValue = resolveValue(tree, node.$value, nextVisiting);
  return {
    type: node.$type ?? inferInheritedType(tree, dotPath),
    value: resolvedValue,
  };
}

function inferInheritedType(tree, dotPath) {
  const parts = dotPath.split(".");
  let current = tree;
  let lastType;
  for (const part of parts) {
    if (!isPlainObject(current)) {
      break;
    }
    if (typeof current.$type === "string") {
      lastType = current.$type;
    }
    current = current[part];
  }
  if (isPlainObject(current) && typeof current.$type === "string") {
    lastType = current.$type;
  }
  return lastType;
}

function resolveGroup(tree, dotPath) {
  const group = lookupPath(tree, dotPath);
  if (!isPlainObject(group)) {
    throw new Error(`Missing token group "${dotPath}".`);
  }
  const resolved = {};
  for (const [key, entry] of Object.entries(group)) {
    if (key.startsWith("$")) {
      continue;
    }
    const childPath = `${dotPath}.${key}`;
    if (isTokenNode(entry)) {
      resolved[key] = resolveTokenByPath(tree, childPath);
    } else if (isPlainObject(entry)) {
      resolved[key] = resolveGroup(tree, childPath);
    }
  }
  return resolved;
}

function unwrapValues(resolvedGroup) {
  const out = {};
  for (const [key, val] of Object.entries(resolvedGroup)) {
    if (isPlainObject(val) && "value" in val && "type" in val && Object.keys(val).length === 2) {
      out[key] = val.value;
    } else if (isPlainObject(val)) {
      out[key] = unwrapValues(val);
    }
  }
  return out;
}

function buildPrimitivesCss(resolved) {
  const lines = [BANNER, "", ":root {"];

  lines.push("  /* Canonical 27-color Tranquility Palette */");
  for (const [groupName, groupTokens] of Object.entries(resolved.palette)) {
    for (const [tokenName, token] of Object.entries(groupTokens)) {
      lines.push(`  --tq-palette-${groupName}-${tokenName}: ${token.value};`);
    }
  }

  lines.push("", "  /* Font Families */");
  for (const [name, token] of Object.entries(resolved.fontFamily)) {
    lines.push(`  --tq-font-${name}: ${token.value};`);
  }

  lines.push("", "  /* Spatial Rhythm (4px base grid) */");
  for (const [name, token] of Object.entries(resolved.spacing)) {
    lines.push(`  --tq-space-${name}: ${token.value};`);
  }

  lines.push("", "  /* Continuous Squircle & Stadium Pill Radii */");
  for (const [name, token] of Object.entries(resolved.radii)) {
    lines.push(`  --tq-radius-${name}: ${token.value};`);
  }

  lines.push("", "  /* Shared FAB Pill Geometry */");
  for (const [name, token] of Object.entries(resolved.fab)) {
    lines.push(`  --tq-fab-${name}: ${token.value};`);
  }

  lines.push("", "  /* Shared Responsive Layout & Geometry */");
  for (const token of flattenLayoutTokens(resolved.layout)) {
    lines.push(`  --tq-layout-${token.key}: ${token.value};`);
  }

  lines.push("", "  /* Damped Motion Timings */");
  for (const [name, motionToken] of Object.entries(resolved.motion)) {
    lines.push(`  --tq-duration-${name}: ${motionToken.duration.value};`);
    lines.push(`  --tq-delay-${name}: ${motionToken.delay.value};`);
    lines.push(`  --tq-ease-${name}: ${motionToken.timingFunction.value};`);
  }

  lines.push("", "  /* Proportional Editorial Typography Scale */");
  for (const [name, token] of Object.entries(resolved.typography)) {
    const v = token.value;
    lines.push(`  --tq-text-${name}-family: ${v.fontFamily};`);
    lines.push(`  --tq-text-${name}-size: ${v.fontSize};`);
    lines.push(`  --tq-text-${name}-weight: ${v.fontWeight};`);
    lines.push(`  --tq-text-${name}-line-height: ${v.lineHeight};`);
    lines.push(`  --tq-text-${name}-tracking: ${v.letterSpacing};`);
  }

  lines.push("}", "");
  return lines.join("\n");
}

function buildThemesCss(resolved) {
  const lightKeys = Object.keys(resolved.semantic.light);
  const darkKeys = Object.keys(resolved.semantic.dark);
  const darkKeySet = new Set(darkKeys);
  const lightKeySet = new Set(lightKeys);
  const missingInDark = lightKeys.filter((k) => !darkKeySet.has(k));
  const missingInLight = darkKeys.filter((k) => !lightKeySet.has(k));
  if (missingInDark.length > 0 || missingInLight.length > 0) {
    throw new Error(
      `Light/Dark semantic token parity mismatch. Missing in dark: [${missingInDark.join(", ")}]. Missing in light: [${missingInLight.join(", ")}].`,
    );
  }

  const lines = [BANNER, ""];

  lines.push(":root,", '[data-theme="light"],', ".light {", "  color-scheme: light;");
  for (const [key, token] of Object.entries(resolved.semantic.light)) {
    lines.push(`  --tq-${key}: ${token.value};`);
  }
  lines.push("}", "");

  lines.push('[data-theme="dark"],', ".dark {", "  color-scheme: dark;");
  for (const [key, token] of Object.entries(resolved.semantic.dark)) {
    lines.push(`  --tq-${key}: ${token.value};`);
  }
  lines.push("}", "");

  lines.push(
    "@media (prefers-color-scheme: dark) {",
    '  :root:not([data-theme="light"]):not(.light) {',
    "    color-scheme: dark;",
  );
  for (const [key, token] of Object.entries(resolved.semantic.dark)) {
    lines.push(`    --tq-${key}: ${token.value};`);
  }
  lines.push("  }", "}", "");

  return lines.join("\n");
}

function buildTailwindThemeCss(resolved) {
  const lines = [BANNER, "", "@theme inline {"];

  lines.push("  /* Semantic Surface & Role Colors (runtime theme-aware) */");
  for (const [key, token] of Object.entries(resolved.semantic.light)) {
    if (token.type === "color") {
      lines.push(`  --color-${key}: var(--tq-${key});`);
    }
  }

  lines.push("", "  /* Named Tranquility Palette Colors */");
  for (const [groupName, groupTokens] of Object.entries(resolved.palette)) {
    for (const tokenName of Object.keys(groupTokens)) {
      lines.push(`  --color-tq-${tokenName}: var(--tq-palette-${groupName}-${tokenName});`);
    }
  }

  lines.push("", "  /* Elevation Shadows */");
  lines.push("  --shadow-ambient: var(--tq-shadow-ambient);");
  lines.push("  --shadow-glass: var(--tq-glass-shadow);");
  lines.push("  --shadow-card: var(--tq-card-shadow);");
  lines.push("  --shadow-control: var(--tq-control-shadow);");

  lines.push("", "  /* Font Families */");
  lines.push("  --font-display: var(--tq-font-serif);");
  lines.push("  --font-headline: var(--tq-font-serif);");
  lines.push("  --font-body: var(--tq-font-serif);");
  lines.push("  --font-title: var(--tq-font-sans);");
  lines.push("  --font-ui: var(--tq-font-sans);");
  lines.push("  --font-label: var(--tq-font-sans);");
  lines.push("  --font-mono: var(--tq-font-mono);");
  lines.push("  --font-dyslexic: var(--tq-font-dyslexic);");

  lines.push("", "  /* Editorial Type Scale */");
  for (const name of Object.keys(resolved.typography)) {
    lines.push(`  --text-${name}: var(--tq-text-${name}-size);`);
    lines.push(`  --text-${name}--line-height: var(--tq-text-${name}-line-height);`);
    lines.push(`  --text-${name}--letter-spacing: var(--tq-text-${name}-tracking);`);
    lines.push(`  --text-${name}--font-weight: var(--tq-text-${name}-weight);`);
  }

  lines.push("", "  /* Spacing Scale */");
  for (const name of Object.keys(resolved.spacing)) {
    lines.push(`  --spacing-${name}: var(--tq-space-${name});`);
  }

  lines.push("", "  /* Responsive Layout & Geometry Utilities */");
  for (const token of flattenLayoutTokens(resolved.layout)) {
    lines.push(`  --spacing-layout-${token.key}: var(--tq-layout-${token.key});`);
  }

  lines.push("", "  /* Squircle & Pill Radii */");
  for (const name of Object.keys(resolved.radii)) {
    lines.push(`  --radius-${name}: var(--tq-radius-${name});`);
  }

  lines.push("", "  /* Damped Motion Curves */");
  for (const name of Object.keys(resolved.motion)) {
    lines.push(`  --ease-${name}: var(--tq-ease-${name});`);
  }

  lines.push("}", "");
  return lines.join("\n");
}

function buildTokensTs(resolved) {
  const payload = {
    palette: unwrapValues(resolved.palette),
    light: unwrapValues(resolved.semantic.light),
    dark: unwrapValues(resolved.semantic.dark),
    fontFamily: unwrapValues(resolved.fontFamily),
    typography: unwrapValues(resolved.typography),
    spacing: unwrapValues(resolved.spacing),
    radii: unwrapValues(resolved.radii),
    motion: unwrapValues(resolved.motion),
    fab: unwrapValues(resolved.fab),
    layout: unwrapValues(resolved.layout),
    voiceOrb: unwrapValues(resolved.voiceOrb),
  };

  return `${TS_BANNER}\n\nexport const tokens = ${JSON.stringify(payload, null, 2)} as const;\n\nexport type TranquilityTokens = typeof tokens;\n`;
}

function syncOutputs(checkOnly) {
  const tree = loadMergedTokenTree();
  const resolved = {
    palette: resolveGroup(tree, "palette"),
    semantic: {
      light: resolveGroup(tree, "semantic.light"),
      dark: resolveGroup(tree, "semantic.dark"),
    },
    fontFamily: resolveGroup(tree, "fontFamily"),
    typography: resolveGroup(tree, "typography"),
    spacing: resolveGroup(tree, "spacing"),
    radii: resolveGroup(tree, "radii"),
    motion: resolveGroup(tree, "motion"),
    fab: resolveGroup(tree, "fab"),
    layout: resolveGroup(tree, "layout"),
    voiceOrb: resolveGroup(tree, "voiceOrb"),
  };

  const outputs = [
    {
      path: join(stylesGeneratedDir, "primitives.css"),
      content: buildPrimitivesCss(resolved),
    },
    {
      path: join(stylesGeneratedDir, "themes.css"),
      content: buildThemesCss(resolved),
    },
    {
      path: join(stylesGeneratedDir, "tailwind-theme.css"),
      content: buildTailwindThemeCss(resolved),
    },
    {
      path: join(tsGeneratedDir, "tokens.ts"),
      content: buildTokensTs(resolved),
    },
  ];

  const stale = [];
  for (const file of outputs) {
    if (checkOnly) {
      const existing = existsSync(file.path) ? readFileSync(file.path, "utf-8") : null;
      if (existing !== file.content) {
        stale.push(file.path);
      }
    } else {
      mkdirSync(dirname(file.path), { recursive: true });
      writeFileSync(file.path, file.content, "utf-8");
    }
  }

  if (checkOnly && stale.length > 0) {
    process.stderr.write(
      `Design tokens are out of date. Run "pnpm --filter @tranquility/design-system build:tokens".\nStale files:\n${stale.map((p) => `  - ${p}`).join("\n")}\n`,
    );
    process.exit(1);
  }
}

function main() {
  const checkOnly = process.argv.includes("--check");
  syncOutputs(checkOnly);
}

main();
