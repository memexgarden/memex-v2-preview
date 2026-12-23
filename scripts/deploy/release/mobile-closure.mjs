import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export const mobileRoot = "client/touchpoints/mobile";

function filesUnder(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

// Files outside the mobile folder that the shell's JS bundle reads: the
// import closure from the mobile sources through the Metro aliases
// (metro.config.js: `~/`, `@/`, `@app/common/`) and relative imports.
// Type-only imports are left out (Metro strips them).
export function shellClosure(repoRoot) {
  return readShell(repoRoot).files;
}

/**
 * `files` is the closure. `missing` has each path that an import could mean
 * but that does not exist, to find a deleted file that the app still imports.
 */
export function readShell(repoRoot) {
  const missing = new Set();
  const aliases = [
    ["~/", `${mobileRoot}/src/`],
    ["@/", "client/src/"],
    ["@app/common/", "common/src/"],
  ];
  const exts = [
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mjs",
    ".json",
    ".native.ts",
    ".native.tsx",
    ".ios.ts",
    ".ios.tsx",
    ".android.ts",
    ".android.tsx",
  ];
  const patterns = [
    /(?:^|[\s;])(?:import|export)\s+(?!type\s)[^'";]*?from\s*['"]([^'"]+)['"]/g,
    /(?:^|[\s;])import\s*['"]([^'"]+)['"]/g,
    /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  const isFile = (p) => {
    try {
      return statSync(p).isFile();
    } catch {
      return false;
    }
  };
  const resolve = (from, spec) => {
    let base;
    const alias = aliases.find(([prefix]) => spec.startsWith(prefix));
    if (alias)
      base = path.join(repoRoot, alias[1], spec.slice(alias[0].length));
    else if (spec.startsWith("."))
      base = path.resolve(path.dirname(from), spec);
    else return [];
    const stems = [base];
    if (/\.[cm]?js$/.test(base)) stems.push(base.replace(/\.[cm]?js$/, ""));
    const found = [];
    for (const stem of stems) {
      if (isFile(stem)) found.push(stem);
      for (const ext of exts) {
        if (isFile(stem + ext)) found.push(stem + ext);
        if (isFile(path.join(stem, `index${ext}`)))
          found.push(path.join(stem, `index${ext}`));
      }
    }
    // Also when a file was found: without `value.ios.ts`, Metro silently uses
    // `value.ts`.
    for (const stem of stems) {
      for (const ext of ["", ...exts]) {
        for (const file of [stem + ext, path.join(stem, `index${ext}`)])
          if (!isFile(file)) missing.add(path.relative(repoRoot, file));
      }
    }
    return found;
  };
  const roots = [
    `${mobileRoot}/index.js`,
    ...filesUnder(path.join(repoRoot, mobileRoot, "app")).map((f) =>
      path.relative(repoRoot, f),
    ),
    ...filesUnder(path.join(repoRoot, mobileRoot, "src")).map((f) =>
      path.relative(repoRoot, f),
    ),
  ];
  const seen = new Set();
  const queue = roots.map((f) => path.join(repoRoot, f));
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file) || file.includes(`${path.sep}node_modules${path.sep}`))
      continue;
    seen.add(file);
    if (!/\.([cm]?[jt]sx?)$/.test(file) || /\.(test|spec)\./.test(file))
      continue;
    const text = readFileSync(file, "utf8");
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        for (const target of resolve(file, match[1])) {
          if (!seen.has(target)) queue.push(target);
        }
      }
    }
  }
  const files = [...seen]
    .map((f) => path.relative(repoRoot, f))
    .filter((f) => !f.startsWith("..") && !f.startsWith(mobileRoot));
  return { files, missing };
}
