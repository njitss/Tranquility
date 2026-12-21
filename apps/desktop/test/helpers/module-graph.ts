import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";

const SYNC_FS_NAMES = new Set([
  "readFileSync",
  "writeFileSync",
  "renameSync",
  "unlinkSync",
  "mkdirSync",
  "readdirSync",
  "realpathSync",
  "lstatSync",
  "statSync",
  "existsSync",
  "rmSync",
  "copyFileSync",
]);

export interface SourceModule {
  filePath: string;
  imports: string[];
  syncFsIdentifiers: string[];
  newExpressions: string[];
}

export interface ModuleGraph {
  modules: Map<string, SourceModule>;
  externalSpecifiers: Set<string>;
}

interface WorkspacePackage {
  name: string;
  srcDir: string;
}

function scriptKind(filePath: string): ts.ScriptKind {
  if (filePath.endsWith(".tsx")) {
    return ts.ScriptKind.TSX;
  }
  if (filePath.endsWith(".ts")) {
    return ts.ScriptKind.TS;
  }
  if (filePath.endsWith(".jsx")) {
    return ts.ScriptKind.JSX;
  }
  return ts.ScriptKind.JS;
}

function hasRuntimeImport(node: ts.ImportDeclaration): boolean {
  const clause = node.importClause;
  if (!clause) {
    return true;
  }
  if (clause.isTypeOnly) {
    return false;
  }
  if (clause.name) {
    return true;
  }
  const bindings = clause.namedBindings;
  if (!bindings) {
    return false;
  }
  if (ts.isNamespaceImport(bindings)) {
    return true;
  }
  return bindings.elements.some((element) => !element.isTypeOnly);
}

function hasRuntimeExport(node: ts.ExportDeclaration): boolean {
  if (node.isTypeOnly) {
    return false;
  }
  const clause = node.exportClause;
  if (!clause || !ts.isNamedExports(clause)) {
    return true;
  }
  return clause.elements.some((element) => !element.isTypeOnly);
}

function collectModule(filePath: string): SourceModule {
  const sourceFile = ts.createSourceFile(
    filePath,
    readFileSync(filePath, "utf-8"),
    ts.ScriptTarget.Latest,
    true,
    scriptKind(filePath),
  );
  const imports: string[] = [];
  const syncFsIdentifiers = new Set<string>();
  const newExpressions = new Set<string>();

  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      hasRuntimeImport(node)
    ) {
      imports.push(node.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      hasRuntimeExport(node)
    ) {
      imports.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node)) {
      if (
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length === 1 &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        imports.push(node.arguments[0].text);
      } else if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === "require" &&
        node.arguments.length === 1 &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        imports.push(node.arguments[0].text);
      }
    }
    if (ts.isIdentifier(node) && SYNC_FS_NAMES.has(node.text)) {
      syncFsIdentifiers.add(node.text);
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
      newExpressions.add(node.expression.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return {
    filePath,
    imports,
    syncFsIdentifiers: [...syncFsIdentifiers].sort(),
    newExpressions: [...newExpressions].sort(),
  };
}

function existingFile(basePath: string, specifier: string): string | null {
  let candidates: string[];
  if (specifier.endsWith(".js")) {
    const withoutJs = basePath.slice(0, -3);
    candidates = [`${withoutJs}.ts`, `${withoutJs}.tsx`, basePath];
  } else if (specifier.endsWith(".mjs")) {
    candidates = [basePath];
  } else {
    candidates = [
      basePath,
      `${basePath}.ts`,
      `${basePath}.tsx`,
      `${basePath}.js`,
      `${basePath}.mjs`,
      join(basePath, "index.ts"),
      join(basePath, "index.tsx"),
    ];
  }
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function discoverWorkspacePackages(repoRoot: string): WorkspacePackage[] {
  const packagesDir = join(repoRoot, "packages");
  if (!existsSync(packagesDir)) {
    return [];
  }
  const packages: WorkspacePackage[] = [];
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const dir = join(packagesDir, entry.name);
    const packageJsonPath = join(dir, "package.json");
    if (!existsSync(packageJsonPath)) {
      continue;
    }
    const manifest = JSON.parse(readFileSync(packageJsonPath, "utf-8")) as { name?: unknown };
    if (typeof manifest.name === "string") {
      packages.push({ name: manifest.name, srcDir: join(dir, "src") });
    }
  }
  return packages;
}

function resolveImport(
  fromFile: string,
  specifier: string,
  packages: readonly WorkspacePackage[],
): string | null {
  if (specifier.startsWith(".")) {
    const base = resolve(dirname(fromFile), specifier);
    return existingFile(base, specifier);
  }
  for (const pkg of packages) {
    if (specifier === pkg.name) {
      return existingFile(join(pkg.srcDir, "index"), ".ts");
    }
    if (specifier.startsWith(`${pkg.name}/`)) {
      const subpath = specifier.slice(pkg.name.length + 1);
      return existingFile(join(pkg.srcDir, subpath), ".ts");
    }
  }
  return null;
}

/**
 * Walks runtime imports/exports (skipping type-only declarations) from the given
 * TypeScript/JavaScript entry modules and records source-level AST facts.
 */
export function traceModuleGraph(
  entryFiles: string | readonly string[],
  options: { repoRoot: string },
): ModuleGraph {
  const roots = typeof entryFiles === "string" ? [entryFiles] : [...entryFiles];
  const packages = discoverWorkspacePackages(options.repoRoot);
  const queue = roots.map((file) => resolve(file));
  const modules = new Map<string, SourceModule>();
  const externalSpecifiers = new Set<string>();

  while (queue.length > 0) {
    const filePath = queue.shift();
    if (!filePath || modules.has(filePath)) {
      continue;
    }
    const sourceModule = collectModule(filePath);
    modules.set(filePath, sourceModule);
    for (const specifier of sourceModule.imports) {
      const resolved = resolveImport(filePath, specifier, packages);
      if (resolved) {
        if (!modules.has(resolved)) {
          queue.push(resolved);
        }
      } else {
        externalSpecifiers.add(specifier);
      }
    }
  }
  return { modules, externalSpecifiers };
}
