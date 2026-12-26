import { execFileSync, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  GUARDED_FILES,
  isProjectPath,
  matchesPath,
  PATHS_FILE,
  VERSION_FILE,
} from "../template-files.ts";
import { mergeBase } from "./publication-base.ts";

const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });

export function branchPoint(ref) {
  const base = !ref.startsWith("-") && mergeBase(process.cwd(), ref);
  if (!base) {
    throw new Error(
      `Cannot find a merge base with ${ref}. Fetch the branch or pass --base <ref>.`,
    );
  }
  return base;
}

// The CI command reads a pull request event and can remove an approval label.
// Locally check both sides of renames against the rules before the change.
function checkTemplateFiles(base) {
  const read = (file) => JSON.parse(git("show", `${base}:${file}`));
  const { templateOwned, personOnly = [] } = read(PATHS_FILE);
  const { ownPaths } = read(VERSION_FILE);
  const files = git("diff", "--no-renames", "--name-only", "-z", base, "HEAD")
    .split("\0")
    .filter(Boolean);
  const protectedFiles = files.filter((file) => {
    const listed = (entries) =>
      entries.some((entry) => matchesPath({ entry, file }));
    return (
      GUARDED_FILES.includes(file) ||
      listed(personOnly) ||
      (listed(templateOwned) && !isProjectPath({ ownPaths, file }))
    );
  });
  for (const file of protectedFiles) {
    process.stderr.write(
      `${file}: protected file. Revert this edit or obtain maintainer approval before shipping.\n`,
    );
  }
  return protectedFiles.length === 0;
}

export function runShipGates(base, { checkSize = true } = {}) {
  const gates = [
    ["instructions", "dev/memex-instructions.mjs", "--verify"],
    ...(checkSize
      ? [["touched-file-size", "checks/check-touched-file-size.mjs"]]
      : []),
    ["effect", "check-effect.ts", "--base", base],
    ["secrets", "checks/check-secrets.ts", "--base", base],
  ];
  const failed = [];
  for (const [name, script, ...args] of gates) {
    const result = spawnSync(
      process.execPath,
      [resolve(import.meta.dirname, "..", script), ...args],
      {
        env: { ...process.env, MEMEX_PUBLISH_BASE: base },
        encoding: "utf8",
      },
    );
    if (result.status !== 0) {
      failed.push(`check:${name}`);
      process.stderr.write(
        result.error?.message ?? result.stdout + result.stderr,
      );
    }
  }
  if (!checkTemplateFiles(base)) failed.push("check:template-owned-files");
  if (failed.length) process.stderr.write(`Failed: ${failed.join(", ")}\n`);
  return failed.length === 0;
}

function restatesCode(comment, code) {
  const words = comment.match(/^\s*\/\/\s*([a-z]+(?: [a-z]+)+)\.?\s*$/i)?.[1];
  if (!words) return false;
  const action = words
    .toLowerCase()
    .replace(/\b(the|a|an)\b/g, "")
    .replaceAll(" ", "");
  const statement = code
    .trim()
    .replace(/^(?:const|let|var)\s+\w+\s*=\s*/, "")
    .replace(/^await\s+/, "");
  return (
    statement
      .match(/^[\w ]+/)?.[0]
      .replaceAll(" ", "")
      .toLowerCase() === action
  );
}

export function reviewWarnings(patch) {
  const warnings = [];
  let file;
  let line;
  let comment;
  for (const text of patch.split("\n")) {
    if (text.startsWith("diff --git ")) {
      file = undefined;
      line = undefined;
    } else if (line === undefined && text.startsWith("+++ b/")) {
      const path = text.slice(6).split("\t")[0];
      if (/\.[cm]?[jt]sx?$/.test(path) && !/(^|\/)scripts\//.test(path))
        file = path;
    } else if (file && text.startsWith("@@ ")) {
      line = Number(/\+(\d+)/.exec(text)?.[1]);
      comment = undefined;
    } else if (file && line !== undefined && /^[+ ]/.test(text)) {
      const code = text.slice(1);
      if (comment && restatesCode(comment, code)) {
        warnings.push(
          `${file}:${line - 1}: comment-restates-code. Remove the comment or explain why.`,
        );
      }
      comment = undefined;
      if (text.startsWith("+")) {
        if (/^\s*\/\//.test(code)) comment = code;
        const debug = /^\s*(console\.log\s*\(|debugger\b)/.exec(code);
        if (debug) {
          const kind = debug[1].startsWith("console")
            ? "console.log"
            : "debugger";
          warnings.push(
            `${file}:${line}: Remove the ${kind} statement if it was for debugging.`,
          );
        }
      }
      line++;
    }
  }
  return warnings;
}

function main() {
  const { values } = parseArgs({
    options: { base: { type: "string", default: "origin/main" } },
  });
  const base = branchPoint(values.base);
  const passed = runShipGates(base);
  const patch = git(
    "-c",
    "core.quotePath=false",
    "diff",
    "--no-color",
    "--no-ext-diff",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "-U1",
    base,
    "HEAD",
    "--",
    "*.ts",
    "*.tsx",
    "*.mts",
    "*.cts",
    "*.js",
    "*.jsx",
    "*.mjs",
    "*.cjs",
  );
  const warnings = reviewWarnings(patch);
  for (const warning of warnings) process.stderr.write(`Warning: ${warning}\n`);
  if (!passed) return 1;
  process.stdout.write(
    `Pre-review passed all 5 checks against ${values.base} (${warnings.length} warnings).\n`,
  );
  return 0;
}

if (import.meta.main) {
  try {
    process.exitCode = main();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
