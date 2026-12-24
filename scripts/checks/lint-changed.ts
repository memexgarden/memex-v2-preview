/* oxlint-disable no-console -- The command reports in the terminal what it lints. */
// The local form of `pnpm run lint`. The rules of oxlint itself check every
// file in about a second. The JavaScript rules of this project take most of
// the time and memory of a full lint, so they check only the files that the
// branch changed and the files that depend on them.
//
// A type that TypeScript infers through several files can still change the
// result of a file outside this list. CI lints every file with every rule.
import { spawnSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { builtInConfig, LINT_ROOTS, lintScope } from "./lint-scope.ts";

const root = path.join(import.meta.dirname, "../..");
// Its file patterns are relative to its folder, so it must be in the root.
const BUILT_IN_CONFIG = ".oxlintrc.built-in.json";
const TARGET = process.env.MEMEX_PUBLISH_BASE || "origin/main";

function git(...args: string[]) {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 << 20,
  });
  return result.status === 0 ? result.stdout : undefined;
}

const lines = (text: string) => text.split("\0").filter(Boolean);

function changedFiles() {
  const base = git("merge-base", TARGET, "HEAD")?.trim();
  const tracked = base
    ? git("diff", "--name-only", "--no-renames", "-z", base)
    : undefined;
  const untracked = git("ls-files", "--others", "--exclude-standard", "-z");
  return tracked === undefined || untracked === undefined
    ? undefined
    : [...lines(tracked), ...lines(untracked)];
}

function lint(...args: string[]) {
  const { status } = spawnSync(
    process.execPath,
    ["lint/run-oxlint.ts", ...args],
    { cwd: root, stdio: "inherit" },
  );
  return status === 0;
}

// One after the other, because one run over every file needs much more memory.
const lintAll = () =>
  [["client"], ["server"], LINT_ROOTS.slice(2)]
    .map((roots) => lint(...roots))
    .every(Boolean);

function lintBuiltIn() {
  const config = JSON.parse(
    readFileSync(path.join(root, ".oxlintrc.json"), "utf8"),
  );
  const file = path.join(root, BUILT_IN_CONFIG);
  const temporary = `${file}.${process.pid}`;
  writeFileSync(temporary, JSON.stringify(builtInConfig(config)));
  renameSync(temporary, file);
  return lint("-c", BUILT_IN_CONFIG, ...LINT_ROOTS);
}

function run() {
  const changed = changedFiles();
  if (!changed) {
    console.error(
      `Git cannot compare this branch with ${TARGET}. Fetch it, or run \`pnpm run lint all\`.`,
    );
    return false;
  }
  const scope = lintScope({
    root,
    changed,
    sources: [
      ...lines(git("ls-files", "-z", "--", ...LINT_ROOTS) ?? ""),
      ...changed,
    ],
  });
  if ("all" in scope) {
    console.log(`Lint checks every file: ${scope.all}.`);
    return lintAll();
  }
  console.log(
    `Lint checks every file with the built-in rules, and ${scope.files.length} changed or dependent files with every rule.`,
  );
  const builtIn = lintBuiltIn();
  const project =
    scope.files.length === 0 ||
    lint("--no-error-on-unmatched-pattern", ...scope.files);
  return builtIn && project;
}

process.exitCode = run() ? 0 : 1;
