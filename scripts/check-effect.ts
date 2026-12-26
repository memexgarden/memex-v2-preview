// Checks that a branch adds no Promise factory to an async operation, and
// changes none that it leaves as one. `pnpm run check` and CI run it:
//
//   node scripts/check-effect.ts [--base <ref>]
//
// The rule `stack/effect-factory` in `lint/effect-factory.ts` finds the
// operations: an inline async function given to `executeTask` or to a save of
// `KeyedSavesPlugin`, and a `CachedLoad` with `run`. Old code has many, so the
// check runs the rule on the changed production files at the base and in the
// working tree, and reports an operation only when the base has none with the
// same syntax. So a change to another method, to a comment, to the layout or
// to a type passes, and so does a file that moved. A change inside the
// operation, also a deleted line, fails, as does a new operation or a copy.
//
// The base:
// - `--base <ref>`, when given.
// - A pull request in CI: the first parent of the merge commit that CI checks
//   out, or else the merge base with the base commit of the event.
// - A push in CI: the commit before the push. A push that makes the branch
//   has none, and the check says that it did not run.
// - Else the merge base with the default branch that `origin/HEAD` names, or
//   with `origin/main` or `main`. Without one, the check says that it did not
//   run, and fails in CI.
//
// The check reads the TypeScript files in `<workspace>/src/` and in the folders
// that `effectSourceRoots` of `lint.project.json` lists. It does not read
// tests, type declarations, or `features/core/tests/`.
//
// The working tree has the staged, the unstaged, and the new files. In a
// project, the check skips the files that the template owns: the project
// cannot change them, and the CI of the template checks them.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readProjectOptions } from "../lint/project-options.ts";
import {
  isProjectPath,
  matchesPath,
  VERSION_FILE,
  type VersionFile,
} from "./template-files.ts";

const toolRoot = fileURLToPath(new URL("..", import.meta.url));
const OXLINT = path.join(toolRoot, "node_modules/.bin/oxlint");
const RULE = "stack(effect-factory)";
const HASH = /\s*\[effect:([0-9a-f]+)\]$/;
const SOURCE = /^[^/]+\/src\/.+\.(?:ts|tsx|mts|cts)$/;
const NOT_PRODUCTION =
  /(?:\.d\.ts|\.(?:test|spec)\.[cm]?tsx?)$|\/features\/core\/tests\//;
const DOCUMENT = "docs/agents/code-architecture.md#effect-for-async-work";

class BaseError extends Error {}

interface Finding {
  file: string;
  line: number;
  column: number;
  message: string;
  hash: string;
}

function git(
  repo: string,
  args: string[],
): { status: number | null; stdout: string } {
  const result = spawnSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  return { status: result.status, stdout: result.stdout ?? "" };
}

function commitOf(repo: string, ref: string): string | null {
  const result = git(repo, [
    "rev-parse",
    "--verify",
    "--quiet",
    `${ref}^{commit}`,
  ]);
  return result.status === 0 ? result.stdout.trim() : null;
}

function mergeBase(repo: string, ref: string): string | null {
  const result = git(repo, ["merge-base", "HEAD", ref]);
  return result.status === 0 ? result.stdout.trim() : null;
}

function readEvent(env: NodeJS.ProcessEnv): Record<string, unknown> {
  if (!env.GITHUB_EVENT_PATH) {
    return {};
  }
  try {
    return JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")) as Record<
      string,
      unknown
    >;
  } catch {
    return {};
  }
}

const FETCH_HINT =
  "Check out the repository with `fetch-depth: 0`, or pass `--base <ref>`.";

function pullRequestBase(repo: string, env: NodeJS.ProcessEnv) {
  const pull = readEvent(env).pull_request as
    { base?: { sha?: string }; head?: { sha?: string } } | undefined;
  const head = commitOf(repo, "HEAD");
  const [, first, second] = git(repo, [
    "rev-list",
    "--parents",
    "-n",
    "1",
    "HEAD",
  ])
    .stdout.trim()
    .split(" ");
  if (first && second && second === pull?.head?.sha) {
    return { commit: first, from: "the base of the merge commit" };
  }
  const baseSha = pull?.base?.sha ?? "";
  const commit = commitOf(repo, baseSha) ? mergeBase(repo, baseSha) : null;
  if (!baseSha || !commit || commit === head) {
    throw new BaseError(
      `The check of a pull request found no base commit that differs from HEAD. ${FETCH_HINT}`,
    );
  }
  return { commit, from: `the merge base with ${baseSha.slice(0, 12)}` };
}

/** `skipped` when a local checkout has no branch to compare with. */
function findBase(
  repo: string,
  env: NodeJS.ProcessEnv,
  explicit?: string,
): { commit: string; from: string } | { skipped: string } {
  if (env.PROJECT_PUBLISH_ROOT === repo) {
    explicit ??= env.PROJECT_PUBLISH_BASE;
  }
  if (explicit) {
    const commit = commitOf(repo, explicit);
    if (!commit) {
      throw new BaseError(
        `The base ${explicit} is not a commit of this repository.`,
      );
    }
    return { commit, from: explicit };
  }
  const event = env.GITHUB_EVENT_NAME;
  if (event === "pull_request" || event === "pull_request_target") {
    return pullRequestBase(repo, env);
  }
  if (event === "push") {
    const before = readEvent(env).before;
    if (typeof before === "string" && /^0+$/.test(before)) {
      return {
        skipped: "this push made the branch, so it has no earlier commit.",
      };
    }
    const commit = typeof before === "string" ? commitOf(repo, before) : null;
    if (!commit) {
      throw new BaseError(
        `The check of a push found no commit from before the push. ${FETCH_HINT}`,
      );
    }
    return { commit, from: "the commit before the push" };
  }
  const tracked = git(repo, [
    "symbolic-ref",
    "--quiet",
    "--short",
    "refs/remotes/origin/HEAD",
  ]).stdout.trim();
  for (const ref of new Set([tracked, "origin/main", "main"])) {
    const commit = ref && commitOf(repo, ref) ? mergeBase(repo, ref) : null;
    if (commit) {
      return { commit, from: `the merge base with ${ref}` };
    }
  }
  if (env.CI) {
    throw new BaseError(`CI found no base to compare with. ${FETCH_HINT}`);
  }
  return {
    skipped: `this checkout has no \`origin/main\` or \`main\` to compare with. ${FETCH_HINT}`,
  };
}

const TYPESCRIPT = /\.(?:ts|tsx|mts|cts)$/;

function isProduction({ roots }: { roots: string[] }) {
  const prefixes = roots.map((root) => `${root.replace(/\/$/, "")}/`);
  return (file: string) =>
    (SOURCE.test(file) ||
      (TYPESCRIPT.test(file) &&
        prefixes.some((prefix) => file.startsWith(prefix)))) &&
    !NOT_PRODUCTION.test(file);
}

function isTemplateFile(repo: string): (file: string) => boolean {
  const versionPath = path.join(repo, VERSION_FILE);
  if (!existsSync(versionPath)) {
    return () => false;
  }
  const { templateOwned } = JSON.parse(
    readFileSync(path.join(repo, "scripts/template-paths.json"), "utf8"),
  ) as { templateOwned: string[] };
  const { ownPaths } = JSON.parse(
    readFileSync(versionPath, "utf8"),
  ) as VersionFile;
  return (file) =>
    templateOwned.some((entry) => matchesPath({ entry, file })) &&
    !isProjectPath({ ownPaths, file });
}

/** The changed production files, in the working tree and at the base. */
function changedFiles({
  repo,
  base,
  roots,
}: {
  repo: string;
  base: string;
  roots: string[];
}): { current: string[]; previous: string[] } {
  const diff = git(repo, [
    "-c",
    "core.quotePath=false",
    "diff",
    "--name-status",
    "-z",
    "-M",
    "--no-ext-diff",
    base,
    "--",
  ]);
  if (diff.status !== 0) {
    throw new BaseError(`git diff with ${base} failed.`);
  }
  const current = new Set<string>();
  const previous = new Set<string>();
  const fields = diff.stdout.split("\0");
  for (let index = 0; index < fields.length - 1;) {
    const status = fields[index++] ?? "";
    const first = fields[index++] ?? "";
    if (status.startsWith("R") || status.startsWith("C")) {
      const second = fields[index++] ?? "";
      previous.add(first);
      current.add(second);
    } else if (status === "D") {
      previous.add(first);
    } else if (status === "A") {
      current.add(first);
    } else {
      previous.add(first);
      current.add(first);
    }
  }
  const untracked = git(repo, [
    "ls-files",
    "-z",
    "--others",
    "--exclude-standard",
  ]);
  for (const file of untracked.stdout.split("\0").filter(Boolean)) {
    current.add(file);
  }
  const fromTemplate = isTemplateFile(repo);
  const inScope = isProduction({ roots });
  const checked = (files: Set<string>) =>
    [...files]
      .filter((file) => inScope(file) && !fromTemplate(file))
      .toSorted();
  return { current: checked(current), previous: checked(previous) };
}

function lintFindings(cwd: string, files: string[], config: string): Finding[] {
  if (files.length === 0) {
    return [];
  }
  const result = spawnSync(
    OXLINT,
    // Without the flag, oxlint prints no JSON when it ignores each file.
    ["-c", config, "-f", "json", "--no-error-on-unmatched-pattern", ...files],
    { cwd, encoding: "utf8", maxBuffer: 1 << 28 },
  );
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(`oxlint failed: ${result.stderr || result.error?.message}`);
  }
  const output = JSON.parse(result.stdout) as {
    diagnostics: {
      code: string;
      message: string;
      filename: string;
      labels?: { span: { line: number; column: number } }[];
    }[];
  };
  return output.diagnostics
    .filter((problem) => problem.code === RULE)
    .map((problem) => {
      const span = problem.labels?.[0]?.span;
      return {
        file: path.relative(cwd, path.resolve(cwd, problem.filename)),
        line: span?.line ?? 0,
        column: span?.column ?? 0,
        message: problem.message.replace(HASH, ""),
        hash: HASH.exec(problem.message)?.[1] ?? "",
      };
    });
}

/** The operations of the working tree that the base does not have. */
function newOperations(
  repo: string,
  base: string,
  files: { current: string[]; previous: string[] },
): Finding[] {
  const directory = mkdtempSync(path.join(os.tmpdir(), "check-effect-"));
  try {
    const config = path.join(directory, "oxlintrc.json");
    writeFileSync(
      config,
      JSON.stringify({
        plugins: [],
        categories: { correctness: "off", suspicious: "off" },
        jsPlugins: [path.join(toolRoot, "lint/stack-plugin.ts")],
        rules: { "stack/effect-factory": "error" },
      }),
    );
    const baseDirectory = path.join(directory, "base");
    for (const file of files.previous) {
      const blob = spawnSync("git", ["cat-file", "blob", `${base}:${file}`], {
        cwd: repo,
        maxBuffer: 1 << 28,
      });
      if (blob.status !== 0) {
        throw new BaseError(`git could not read ${file} at ${base}.`);
      }
      mkdirSync(path.dirname(path.join(baseDirectory, file)), {
        recursive: true,
      });
      writeFileSync(path.join(baseDirectory, file), blob.stdout);
    }
    const pool = new Map<string, number>();
    for (const { hash } of lintFindings(
      baseDirectory,
      files.previous,
      config,
    )) {
      pool.set(hash, (pool.get(hash) ?? 0) + 1);
    }
    return lintFindings(repo, files.current, config)
      .toSorted(
        (a, b) =>
          a.file.localeCompare(b.file) ||
          a.line - b.line ||
          a.column - b.column,
      )
      .filter(({ hash }) => {
        const count = pool.get(hash) ?? 0;
        pool.set(hash, count - 1);
        return count <= 0;
      });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function main(): number {
  const { values } = parseArgs({ options: { base: { type: "string" } } });
  const repo = process.cwd();
  let base: ReturnType<typeof findBase>;
  try {
    base = findBase(repo, process.env, values.base);
  } catch (error) {
    if (error instanceof BaseError) {
      console.error(error.message);
      return 1;
    }
    throw error;
  }
  if ("skipped" in base) {
    console.log(`The Effect check did not run: ${base.skipped}`);
    return 0;
  }
  let roots: string[];
  try {
    roots = readProjectOptions(repo).effectSourceRoots;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
  const files = changedFiles({ repo, base: base.commit, roots });
  const findings = newOperations(repo, base.commit, files);
  const compared = `${files.current.length} changed production file(s) with ${base.from} (${base.commit.slice(0, 12)})`;
  if (findings.length === 0) {
    console.log(`Effect check: compared ${compared}. No new Promise factory.`);
    return 0;
  }
  for (const { file, line, column, message } of findings) {
    console.error(`${file}:${line}:${column}: ${message}`);
  }
  console.error(
    [
      "",
      `Compared ${compared}. Each operation above is new or changed. Use Effect for it, as ${DOCUMENT} says.`,
      "When a caller needs the Promise, or the change to Effect needs a separate risky change, put",
      "`// oxlint-disable-next-line stack/effect-factory -- <reason and follow-up issue>` above the call.",
    ].join("\n"),
  );
  return 1;
}

process.exitCode = main();
