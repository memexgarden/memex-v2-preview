#!/usr/bin/env node
/* oxlint-disable no-console -- Check results go to the terminal. */
// Verifies that every runtime feature-folder import from a share-receptor file
// is covered by MOBILE_SHARE_RECEPTOR_PATHSPECS so local mobile review does not
// miss a dependency that affects the share flow.

import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MOBILE_SHARE_RECEPTOR_PATHSPECS } from "../deploy/release/mobile-inputs.mjs";

const SOURCE_FILE_RE = /\.(?:[cm]?[jt]sx?)$/;
const TEST_FILE_RE = /(?:^|\/)__tests__\/|\.(?:test|spec|e2e)\.[cm]?[jt]sx?$/;

// Shared foundation folders that do not require share-receptor E2E coverage on
// every change (`core` and `ui-theme` per contract; `icons` and `cancellation`
// are shared UI/abort primitives already imported by mobile-saved-page on main).
export const DEFAULT_IGNORED_FEATURES = new Set([
  "core",
  "ui-theme",
  "icons",
  "cancellation",
]);

// Narrow pre-existing imports on main:
// - bridge-protocol.ts reads MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT from
//   common/src/features/mobile-browser/types.ts (already covered by
//   MOBILE_APP_BUNDLE_PATHSPECS via common/src/**).
// - mobile-bottom-sheet/lazy.ts is a desktop-only lazy portal wrapper not
//   imported by mobile-saved-page-main.tsx.
export const DEFAULT_ALLOWED_IMPORTS = new Set([
  "common/src/features/mobile-saved-page/bridge-protocol.ts->common/src/features/mobile-browser",
  "client/src/features/mobile-bottom-sheet/lazy.ts->client/src/features/global-ui-state",
]);

function tokenize(source) {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch <= " ") {
      i++;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (
        i < source.length &&
        !(source[i] === "*" && source[i + 1] === "/")
      ) {
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let value = "";
      i++;
      while (i < source.length) {
        const current = source[i];
        i++;
        if (current === "\\" && i < source.length) {
          value += source[i];
          i++;
          continue;
        }
        if (current === quote) break;
        value += current;
      }
      tokens.push({ kind: "string", value });
      continue;
    }
    if (ch === "`") {
      i++;
      let depth = 0;
      while (i < source.length) {
        const current = source[i];
        if (current === "\\" && depth === 0) {
          i += 2;
          continue;
        }
        if (current === "$" && source[i + 1] === "{") {
          depth++;
          i += 2;
          continue;
        }
        if (current === "}" && depth > 0) {
          depth--;
          i++;
          continue;
        }
        if (current === "`" && depth === 0) {
          i++;
          break;
        }
        i++;
      }
      tokens.push({ kind: "punct", value: "`" });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < source.length && /[\w$]/.test(source[end])) end++;
      tokens.push({ kind: "word", value: source.slice(i, end) });
      i = end;
      continue;
    }
    tokens.push({ kind: "punct", value: ch });
    i++;
  }
  return tokens;
}

function clauseHasRuntimeValue(clause) {
  if (clause.length === 0) return false;
  const openBrace = clause.findIndex(
    (token) => token.kind === "punct" && token.value === "{",
  );
  if (openBrace === -1 || openBrace > 0) return true;
  const closeBrace = clause.findLastIndex(
    (token) => token.kind === "punct" && token.value === "}",
  );
  if (closeBrace === -1) return true;
  const inner = clause.slice(openBrace + 1, closeBrace);
  const parts = [[]];
  for (const token of inner) {
    if (token.kind === "punct" && token.value === ",") {
      parts.push([]);
    } else {
      parts.at(-1).push(token);
    }
  }
  const specifiers = parts.filter((part) => part.length > 0);
  if (specifiers.length === 0) return true;
  return specifiers.some(
    (part) =>
      !(
        part[0]?.kind === "word" &&
        part[0].value === "type" &&
        part.length > 1
      ),
  );
}

export function extractRuntimeSpecifiers(source) {
  const tokens = tokenize(source);
  const specifiers = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const prev = tokens[i - 1];
    if (token.kind !== "word" || prev?.value === ".") continue;

    if (token.value === "require") {
      const open = tokens[i + 1];
      const arg = tokens[i + 2];
      const close = tokens[i + 3];
      if (
        open?.kind === "punct" &&
        open.value === "(" &&
        arg?.kind === "string" &&
        close?.kind === "punct" &&
        close.value === ")"
      ) {
        specifiers.push(arg.value);
        i += 3;
      }
      continue;
    }

    if (token.value === "import") {
      const next = tokens[i + 1];
      if (!next) continue;
      if (next.kind === "string") {
        specifiers.push(next.value);
        i++;
        continue;
      }
      if (next.kind === "punct" && next.value === "(") {
        const arg = tokens[i + 2];
        const close = tokens[i + 3];
        if (
          arg?.kind === "string" &&
          close?.kind === "punct" &&
          close.value === ")"
        ) {
          specifiers.push(arg.value);
          i += 3;
        }
        continue;
      }
      const isTypeOnly =
        next.kind === "word" &&
        next.value === "type" &&
        !(tokens[i + 2]?.kind === "word" && tokens[i + 2]?.value === "from");
      let j = i + 1;
      while (
        j < tokens.length &&
        !(tokens[j].kind === "word" && tokens[j].value === "from") &&
        !(tokens[j].kind === "punct" && tokens[j].value === ";")
      ) {
        j++;
      }
      if (
        tokens[j]?.kind === "word" &&
        tokens[j]?.value === "from" &&
        tokens[j + 1]?.kind === "string"
      ) {
        const clause = tokens.slice(i + 1, j);
        if (!isTypeOnly && clauseHasRuntimeValue(clause)) {
          specifiers.push(tokens[j + 1].value);
        }
        i = j + 1;
      }
      continue;
    }

    if (token.value === "export") {
      const next = tokens[i + 1];
      if (!next) continue;
      const isTypeOnly = next.kind === "word" && next.value === "type";
      const startsReExport =
        (next.kind === "punct" && (next.value === "{" || next.value === "*")) ||
        (isTypeOnly &&
          tokens[i + 2]?.kind === "punct" &&
          (tokens[i + 2]?.value === "{" || tokens[i + 2]?.value === "*"));
      if (!startsReExport) continue;
      let j = i + 1;
      while (
        j < tokens.length &&
        !(tokens[j].kind === "word" && tokens[j].value === "from") &&
        !(tokens[j].kind === "punct" && tokens[j].value === ";")
      ) {
        j++;
      }
      if (
        tokens[j]?.kind === "word" &&
        tokens[j]?.value === "from" &&
        tokens[j + 1]?.kind === "string"
      ) {
        const clause = tokens.slice(i + 1, j);
        if (!isTypeOnly && clauseHasRuntimeValue(clause)) {
          specifiers.push(tokens[j + 1].value);
        }
        i = j + 1;
      }
    }
  }

  return specifiers;
}

function featureFromRepoPath(repoPath) {
  const match =
    /^(client\/src\/features|common\/src\/features)\/([^/]+)(?:\/|$)/.exec(
      repoPath,
    );
  if (!match) return null;
  return {
    root: match[1],
    feature: match[2],
    featureDir: `${match[1]}/${match[2]}`,
  };
}

export function resolveFeatureTarget(fromFile, specifier) {
  if (specifier.startsWith("@/features/")) {
    const normalized = path.posix.normalize(
      `client/src/features/${specifier.slice("@/features/".length)}`,
    );
    return featureFromRepoPath(normalized);
  }
  if (specifier.startsWith("@app/common/features/")) {
    const normalized = path.posix.normalize(
      `common/src/features/${specifier.slice("@app/common/features/".length)}`,
    );
    return featureFromRepoPath(normalized);
  }
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const normalized = path.posix.normalize(
      path.posix.join(path.posix.dirname(fromFile), specifier),
    );
    return featureFromRepoPath(normalized);
  }
  return null;
}

function normalizePathspecEntry(spec) {
  return spec.replace(/\/\*\*$/, "").replace(/\/$/, "");
}

function isFeatureDirCovered(featureDir, pathspecs) {
  for (const spec of pathspecs) {
    if (spec.startsWith(":")) continue;
    const base = normalizePathspecEntry(spec);
    if (featureDir === base || featureDir.startsWith(`${base}/`)) {
      return true;
    }
  }
  return false;
}

function walkSourceFiles(root, relDir, out) {
  const absDir = path.join(root, relDir);
  if (!existsSync(absDir)) return;
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "__tests__") continue;
    const relPath = path.posix.join(relDir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(root, relPath, out);
    } else if (SOURCE_FILE_RE.test(relPath) && !TEST_FILE_RE.test(relPath)) {
      out.push(relPath);
    }
  }
}

export function collectReceptorFiles(root, pathspecs) {
  const files = new Set();
  for (const spec of pathspecs) {
    if (spec.startsWith(":")) continue;
    const rel = normalizePathspecEntry(spec);
    const abs = path.join(root, rel);
    if (!existsSync(abs)) continue;
    const stat = statSync(abs);
    if (stat.isFile()) {
      if (SOURCE_FILE_RE.test(rel) && !TEST_FILE_RE.test(rel)) {
        files.add(rel);
      }
    } else if (stat.isDirectory()) {
      const found = [];
      walkSourceFiles(root, rel, found);
      for (const file of found) files.add(file);
    }
  }
  return [...files].sort();
}

export function checkShareReceptorPaths({
  root,
  pathspecs = MOBILE_SHARE_RECEPTOR_PATHSPECS,
  ignoredFeatures = DEFAULT_IGNORED_FEATURES,
  allowedImports = DEFAULT_ALLOWED_IMPORTS,
}) {
  const files = collectReceptorFiles(root, pathspecs);
  const violations = [];

  for (const file of files) {
    const source = readFileSync(path.join(root, file), "utf8");
    const specifiers = extractRuntimeSpecifiers(source);
    const seen = new Set();
    for (const specifier of specifiers) {
      const target = resolveFeatureTarget(file, specifier);
      if (!target) continue;
      if (ignoredFeatures.has(target.feature)) continue;
      if (isFeatureDirCovered(target.featureDir, pathspecs)) continue;
      if (allowedImports.has(`${file}->${target.featureDir}`)) continue;
      const dedupeKey = `${target.featureDir}\0${specifier}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      violations.push({
        file,
        specifier,
        feature: target.feature,
        featureDir: target.featureDir,
      });
    }
  }

  return { files, violations };
}

export function formatShareReceptorViolations(violations) {
  const lines = [
    "Share-receptor files import feature folders not covered by MOBILE_SHARE_RECEPTOR_PATHSPECS:",
    ...violations.map(
      (v) => `  ${v.file} -> ${v.featureDir} (via "${v.specifier}")`,
    ),
    "Add the feature pathspec to MOBILE_SHARE_RECEPTOR_PATHSPECS in scripts/deploy/release/mobile-inputs.mjs, or remove the dependency.",
  ];
  return lines.join("\n");
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
  const { files, violations } = checkShareReceptorPaths({ root: repoRoot });
  if (violations.length > 0) {
    console.error(formatShareReceptorViolations(violations));
    process.exit(1);
  }
  console.log(
    `Checked ${files.length} share-receptor files: all feature imports are covered.`,
  );
}
