// Enforces the boundary that allows `appTests` in `scripts/ci-inputs.ts` to
// exclude `.tsx`, `.css`, `screens/`, and `tests/browser/` files (except
// `*.test.tsx` and the six core UI files Vitest loads): no Vitest entry point
// may reach an excluded file through runtime imports.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadProjectCiInputs,
  matchesJobInput,
  type ProjectCiInputs,
} from "./ci-inputs.ts";

const VITEST_ENTRY = /^client\/src\/.*\.test\.tsx?$/;
const EXTRA_VITEST_ENTRIES = [
  "client/vite.config.ts",
  "client/src/features/core/tests/global-setup.ts",
  "server/src/features/core/tests/api.ts",
] as const;

interface Token {
  kind: "word" | "string" | "punct";
  value: string;
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (ch <= " ") {
      i++;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") {
        i++;
      }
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
        const current = source[i]!;
        i++;
        if (current === "\\" && i < source.length) {
          value += source[i]!;
          i++;
          continue;
        }
        if (current === quote) {
          break;
        }
        value += current;
      }
      tokens.push({ kind: "string", value });
      continue;
    }
    if (ch === "`") {
      i++;
      let depth = 0;
      while (i < source.length) {
        const current = source[i]!;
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
      while (end < source.length && /[\w$]/.test(source[end]!)) {
        end++;
      }
      tokens.push({ kind: "word", value: source.slice(i, end) });
      i = end;
      continue;
    }
    tokens.push({ kind: "punct", value: ch });
    i++;
  }
  return tokens;
}

function clauseHasRuntimeValue(clause: readonly Token[]): boolean {
  if (clause.length === 0) {
    return false;
  }
  const openBrace = clause.findIndex(
    (token) => token.kind === "punct" && token.value === "{",
  );
  if (openBrace === -1) {
    return true;
  }
  // A default binding before `{` is always a runtime import.
  if (openBrace > 0) {
    return true;
  }
  const closeBrace = clause.findLastIndex(
    (token) => token.kind === "punct" && token.value === "}",
  );
  if (closeBrace === -1) {
    return true;
  }
  const inner = clause.slice(openBrace + 1, closeBrace);
  const parts: Token[][] = [[]];
  for (const token of inner) {
    if (token.kind === "punct" && token.value === ",") {
      parts.push([]);
    } else {
      parts.at(-1)!.push(token);
    }
  }
  const specifiers = parts.filter((part) => part.length > 0);
  if (specifiers.length === 0) {
    return true;
  }
  return specifiers.some(
    (part) =>
      !(
        part[0]?.kind === "word" &&
        part[0].value === "type" &&
        part.length > 1
      ),
  );
}

export function extractRuntimeSpecifiers(source: string): string[] {
  const tokens = tokenize(source);
  const specifiers: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const prev = tokens[i - 1];
    if (token.kind !== "word" || prev?.value === ".") {
      continue;
    }
    if (token.value === "import") {
      const next = tokens[i + 1];
      if (!next) {
        continue;
      }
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
        !(tokens[j]!.kind === "word" && tokens[j]!.value === "from") &&
        !(tokens[j]!.kind === "punct" && tokens[j]!.value === ";")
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
          specifiers.push(tokens[j + 1]!.value);
        }
        i = j + 1;
      }
      continue;
    }

    if (token.value === "export") {
      const next = tokens[i + 1];
      if (!next) {
        continue;
      }
      const isTypeOnly = next.kind === "word" && next.value === "type";
      const startsReExport =
        (next.kind === "punct" && (next.value === "{" || next.value === "*")) ||
        (isTypeOnly &&
          tokens[i + 2]?.kind === "punct" &&
          (tokens[i + 2]?.value === "{" || tokens[i + 2]?.value === "*"));
      if (!startsReExport) {
        continue;
      }
      let j = i + 1;
      while (
        j < tokens.length &&
        !(tokens[j]!.kind === "word" && tokens[j]!.value === "from") &&
        !(tokens[j]!.kind === "punct" && tokens[j]!.value === ";")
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
          specifiers.push(tokens[j + 1]!.value);
        }
        i = j + 1;
      }
    }
  }

  return specifiers;
}

function resolveSpecifier(
  fromFile: string,
  specifier: string,
  tracked: ReadonlySet<string>,
): string | undefined {
  let base: string;
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    base = path.posix.normalize(
      path.posix.join(path.posix.dirname(fromFile), specifier),
    );
  } else if (specifier.startsWith("@/") && fromFile.startsWith("client/src/")) {
    base = path.posix.normalize(
      path.posix.join("client/src", specifier.slice(2)),
    );
  } else if (specifier.startsWith("@app/common/")) {
    base = path.posix.normalize(
      path.posix.join("common/src", specifier.slice("@app/common/".length)),
    );
  } else if (specifier === "server/testing") {
    base = "server/src/features/core/tests/api";
  } else {
    return undefined;
  }

  if (tracked.has(base)) {
    return base;
  }
  const stem = base.replace(/\.(?:[cm]?js|jsx)$/, "");
  const candidates = [
    `${stem}.ts`,
    `${stem}.tsx`,
    `${stem}.mts`,
    `${stem}.js`,
    `${stem}.jsx`,
    `${stem}.mjs`,
    `${stem}/index.ts`,
    `${stem}/index.tsx`,
    `${stem}/index.js`,
  ];
  for (const candidate of candidates) {
    if (tracked.has(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

export interface BoundaryViolation {
  entry: string;
  file: string;
  target: string;
  specifier: string;
}

export function checkAppTestInputs(
  root: string,
  project: ProjectCiInputs = loadProjectCiInputs(root),
): BoundaryViolation[] {
  const trackedList = execFileSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  })
    .split("\0")
    .filter(Boolean);
  const tracked = new Set(trackedList);
  const violations: BoundaryViolation[] = [];
  const entries = [
    ...trackedList.filter((file) => VITEST_ENTRY.test(file)),
    ...EXTRA_VITEST_ENTRIES.filter((file) => tracked.has(file)),
  ];
  // Remember which entry first reached each module so a violation points back
  // to the Vitest file that pulled the excluded target in.
  const ownerOf = new Map<string, string>();
  const queue: string[] = [];
  for (const entry of entries) {
    if (!matchesJobInput("appTests", entry, project)) {
      violations.push({ entry, file: entry, target: entry, specifier: entry });
      continue;
    }
    if (!ownerOf.has(entry)) {
      ownerOf.set(entry, entry);
      queue.push(entry);
    }
  }
  const reported = new Set<string>();

  while (queue.length > 0) {
    const file = queue.pop()!;
    const entry = ownerOf.get(file)!;
    if (!/\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/.test(file)) {
      continue;
    }
    const source = readFileSync(path.join(root, file), "utf8");
    for (const specifier of extractRuntimeSpecifiers(source)) {
      const target = resolveSpecifier(file, specifier, tracked);
      if (!target) {
        continue;
      }
      if (!matchesJobInput("appTests", target, project)) {
        const key = `${file}\0${target}`;
        if (!reported.has(key)) {
          reported.add(key);
          violations.push({ entry, file, target, specifier });
        }
        continue;
      }
      if (!ownerOf.has(target)) {
        ownerOf.set(target, entry);
        queue.push(target);
      }
    }
  }
  return violations;
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const violations = checkAppTestInputs(root);
  if (violations.length > 0) {
    console.error(
      "Vitest tests load files at runtime that are excluded from appTests CI inputs:",
    );
    for (const violation of violations) {
      const chain =
        violation.entry === violation.file
          ? violation.file
          : `${violation.entry} -> ... -> ${violation.file}`;
      console.error(
        `  ${chain} -> ${violation.target} (via "${violation.specifier}")`,
      );
    }
    console.error(
      "Move the shared runtime helper to a .ts file, change the import to `import type`, or include the target in scripts/ci-inputs.project.json.",
    );
    process.exit(1);
  }
  console.log("Checked appTests CI input boundary.");
}
