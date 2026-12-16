import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcRoot = path.join(root, "src");

/**
 * Allowed cross-module dependency matrix for `src/`.
 * - `runtime`: modules allowed in value/runtime imports or re-exports
 * - `typeOnly`: additional modules allowed strictly via `import type` / `export type`
 */
const MODULE_RULES = {
  shared: { runtime: [], typeOnly: [] },
  services: { runtime: ["shared"], typeOnly: [] },
  "release-notes": { runtime: ["shared"], typeOnly: [] },
  "window-chrome": { runtime: ["shared"], typeOnly: [] },
  aquarium: { runtime: ["shared"], typeOnly: [] },
  "ui-translator": { runtime: ["shared", "services"], typeOnly: [] },
  fingertip: { runtime: ["shared", "services"], typeOnly: [] },
  notes: { runtime: ["shared", "services", "(root)"], typeOnly: ["data"] },
  management: { runtime: ["shared", "notes", "release-notes"], typeOnly: ["data"] },
  data: {
    runtime: ["shared", "services", "fingertip", "management", "notes", "window-chrome", "aquarium"],
    typeOnly: [],
  },
  settings: {
    runtime: ["shared", "services", "notes", "ui-translator", "window-chrome", "fingertip", "aquarium"],
    typeOnly: ["data"],
  },
  "(root)": {
    runtime: [
      "shared",
      "services",
      "data",
      "notes",
      "release-notes",
      "window-chrome",
      "ui-translator",
      "fingertip",
      "management",
      "settings",
      "aquarium",
    ],
    typeOnly: [],
  },
};

function walkTsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

const topModuleDirs = new Set(
  fs
    .readdirSync(srcRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "styles")
    .map((entry) => entry.name),
);

function toPosixRel(absPath) {
  return path.relative(srcRoot, absPath).replace(/\\/g, "/");
}

function moduleOf(absPath) {
  const rel = toPosixRel(absPath);
  const head = rel.split("/")[0];
  return topModuleDirs.has(head) ? head : "(root)";
}

function resolveImportFile(fromFile, specifier) {
  const base = path.resolve(path.dirname(fromFile), specifier);
  for (const candidate of [`${base}.ts`, path.join(base, "index.ts"), base]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function isTypeOnlyImport(node) {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    if (!clause) return false;
    if (clause.isTypeOnly) return true;
    if (!clause.name && clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      const elements = clause.namedBindings.elements;
      return elements.length > 0 && elements.every((el) => el.isTypeOnly);
    }
    return false;
  }
  if (ts.isExportDeclaration(node)) {
    if (node.isTypeOnly) return true;
    if (node.exportClause && ts.isNamedExports(node.exportClause)) {
      const elements = node.exportClause.elements;
      return elements.length > 0 && elements.every((el) => el.isTypeOnly);
    }
    return false;
  }
  return false;
}

function extractRelativeImports(filePath) {
  const content = fs.readFileSync(filePath, "utf8");
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const imports = [];

  for (const stmt of sourceFile.statements) {
    if ((ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt)) && stmt.moduleSpecifier) {
      if (!ts.isStringLiteral(stmt.moduleSpecifier)) continue;
      const specifier = stmt.moduleSpecifier.text;
      if (!specifier.startsWith(".")) continue;
      const line = sourceFile.getLineAndCharacterOfPosition(stmt.moduleSpecifier.getStart(sourceFile)).line + 1;
      imports.push({
        specifier,
        typeOnly: isTypeOnlyImport(stmt),
        line,
      });
    }
  }
  return imports;
}

function findCycles(graph) {
  const visited = new Set();
  const stack = new Set();
  const cycles = [];

  function dfs(node, trail) {
    visited.add(node);
    stack.add(node);
    for (const next of graph.get(node) || []) {
      if (stack.has(next)) {
        const start = trail.indexOf(next);
        cycles.push([...trail.slice(start), next]);
      } else if (!visited.has(next)) {
        dfs(next, [...trail, next]);
      }
    }
    stack.delete(node);
  }

  for (const node of [...graph.keys()].sort()) {
    if (!visited.has(node)) dfs(node, [node]);
  }
  return cycles;
}

const files = walkTsFiles(srcRoot).sort();
const runtimeFileGraph = new Map();
const errors = [];

for (const file of files) {
  const fromRel = toPosixRel(file);
  const fromMod = moduleOf(file);
  runtimeFileGraph.set(fromRel, new Set());

  for (const imp of extractRelativeImports(file)) {
    const resolved = resolveImportFile(file, imp.specifier);
    if (!resolved) {
      errors.push(`[未解析导入] ${fromRel}:${imp.line} -> "${imp.specifier}"`);
      continue;
    }

    const toRel = toPosixRel(resolved);
    const toMod = moduleOf(resolved);

    if (!imp.typeOnly && resolved.endsWith(".ts") && toRel !== fromRel) {
      runtimeFileGraph.get(fromRel).add(toRel);
    }

    if (fromMod === toMod) continue;

    // 1. Cross-module deep import check: must import via module barrel `index.ts`.
    if (topModuleDirs.has(toMod)) {
      const targetBase = path.resolve(path.dirname(file), imp.specifier);
      const expectedDir = path.join(srcRoot, toMod);
      if (targetBase !== expectedDir) {
        errors.push(
          `[禁止跨模块深层导入] ${fromRel}:${imp.line} 导入 "${imp.specifier}"，请改为从 "../${toMod}" 桶入口导入`,
        );
      }
    }

    // 2. Layered dependency matrix check.
    const rule = MODULE_RULES[fromMod];
    if (!rule) {
      errors.push(`[未登记模块] ${fromMod}（文件 ${fromRel}:${imp.line}）未在 scripts/check-boundaries.mjs 中声明分层规则`);
      continue;
    }

    const allowedRuntime = rule.runtime.includes(toMod);
    const allowedType = allowedRuntime || rule.typeOnly.includes(toMod);

    if (imp.typeOnly) {
      if (!allowedType) {
        errors.push(`[违反分层边界(type)] ${fromRel}:${imp.line} (${fromMod}) 不允许导入 ${toMod}`);
      }
    } else if (!allowedRuntime) {
      const hint = rule.typeOnly.includes(toMod) ? "（仅允许 import type）" : "";
      errors.push(`[违反分层边界(runtime)] ${fromRel}:${imp.line} (${fromMod}) 不允许运行时导入 ${toMod}${hint}`);
    }
  }
}

// 3. File-level runtime cycle check.
const cycles = findCycles(runtimeFileGraph);
for (const cycle of cycles) {
  errors.push(`[存在文件级运行时循环依赖] ${cycle.join(" -> ")}`);
}

if (errors.length > 0) {
  console.error(`静态依赖边界校验失败（共 ${errors.length} 项问题）：\n`);
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `[check-boundaries] OK: scanned ${files.length} TS files across ${topModuleDirs.size} modules — 0 runtime cycles, 0 deep imports, 0 layer violations.`,
);
