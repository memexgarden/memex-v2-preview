/* oxlint-disable no-console -- The result of a check goes to the terminal. */
// Checks that a branch leaves each file it adds or changes formatted as
// Prettier formats it. `pnpm run check` and CI run it:
//
//   node scripts/checks/check-format.ts [--base <ref>]
//
// Old files that the branch does not touch can stay as they are, so no one has
// to reformat the whole repository at once. When the branch changes what
// Prettier does (a config or ignore file, or the pinned Prettier version), the
// check reads all tracked files.
//
// The base is the one that `scripts/check-effect.ts` finds: `--base`, the
// publication base, the base of the pull request, the commit before a push or
// the merge base with the default branch. Without one the check fails.
//
// The check reads the working tree and writes nothing. It skips untracked,
// deleted, generated (`linguist-generated`) and template-owned files. Prettier
// skips its ignored files and the file types it does not know.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  isProjectPath,
  matchesPath,
  VERSION_FILE,
  type VersionFile,
} from "../template-files.ts";

const toolRoot = fileURLToPath(new URL("../..", import.meta.url));
const PRETTIER = path.join(toolRoot, "node_modules/prettier/bin/prettier.cjs");
// Prettier reads the root `.gitignore` and `.prettierignore`, and finds its
// config and `.editorconfig` in each folder.
const ROOT_SETTINGS = new Set([".gitignore", ".prettierignore"]);
const SETTINGS =
  /(?:^|\/)(?:\.prettierrc(?:\.[^/]+)?|prettier\.config\.[^/]+|\.editorconfig)$/;
// The command line has a length limit.
const BATCH = 400;
const FETCH_HINT =
  "Check out the repository with `fetch-depth: 0`, or pass `--base <ref>`.";

class BaseError extends Error {}

function git(repo: string, args: string[]) {
  const result = spawnSync("git", ["-c", "core.quotePath=false", ...args], {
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

function defaultBranchBase(repo: string) {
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
  return null;
}

// Unlike the Effect check, this check fails when it finds no base, because a
// skipped run would pass unformatted files.
function findBase(
  repo: string,
  env: NodeJS.ProcessEnv,
  explicit?: string,
): { commit: string; from: string } {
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
    // A push that makes the branch has no earlier commit.
    if (typeof before === "string" && !/^0+$/.test(before)) {
      const commit = commitOf(repo, before);
      if (!commit) {
        throw new BaseError(
          `The check of a push found no commit from before the push. ${FETCH_HINT}`,
        );
      }
      return { commit, from: "the commit before the push" };
    }
  }
  const found = defaultBranchBase(repo);
  if (!found) {
    throw new BaseError(
      `The format check found no base to compare with: no \`origin/main\` or \`main\`. ${FETCH_HINT}`,
    );
  }
  return found;
}

/** Changed paths: `checked` are the files to check, `all` also has deleted and old paths. */
function changes(repo: string, base: string) {
  const diff = git(repo, [
    "diff",
    "--name-status",
    "-z",
    "-M",
    "-C",
    "--no-ext-diff",
    base,
    "--",
  ]);
  if (diff.status !== 0) {
    throw new BaseError(`git diff with ${base} failed.`);
  }
  const checked: string[] = [];
  const all: string[] = [];
  const fields = diff.stdout.split("\0");
  for (let index = 0; index < fields.length - 1;) {
    const status = fields[index++] ?? "";
    const first = fields[index++] ?? "";
    const pair = status.startsWith("R") || status.startsWith("C");
    const file = pair ? (fields[index++] ?? "") : first;
    all.push(first, file);
    if (/^[ACMR]/.test(status)) {
      checked.push(file);
    }
  }
  return { checked, all };
}

function readPrettierPins(text: string | null): string {
  if (text === null) {
    return "none";
  }
  try {
    const manifest = JSON.parse(text) as Record<
      string,
      Record<string, unknown> | undefined
    >;
    return JSON.stringify([
      manifest.devDependencies?.prettier,
      manifest.dependencies?.prettier,
      manifest.prettier,
    ]);
  } catch {
    return `unreadable ${text}`;
  }
}

/** The reason to check all files, or null. */
function settingsChange(
  repo: string,
  base: string,
  paths: string[],
): string | null {
  const setting = paths.find(
    (file) => ROOT_SETTINGS.has(file) || SETTINGS.test(file),
  );
  if (setting) {
    return `${setting} changed`;
  }
  if (paths.includes("package.json")) {
    const before = git(repo, ["show", `${base}:package.json`]);
    const manifest = path.join(repo, "package.json");
    const now = existsSync(manifest) ? readFileSync(manifest, "utf8") : null;
    if (
      readPrettierPins(before.status === 0 ? before.stdout : null) !==
      readPrettierPins(now)
    ) {
      return "the Prettier version or config in package.json changed";
    }
  }
  return null;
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

function generatedFiles(repo: string, files: string[]): Set<string> {
  const result = spawnSync(
    "git",
    ["check-attr", "-z", "--stdin", "linguist-generated"],
    {
      cwd: repo,
      encoding: "utf8",
      input: files.map((file) => `${file}\0`).join(""),
      maxBuffer: 1 << 28,
    },
  );
  if (result.status !== 0) {
    throw new Error(`git check-attr failed.\n${result.stderr}`);
  }
  const generated = new Set<string>();
  const fields = result.stdout.split("\0");
  for (let index = 0; index + 2 < fields.length; index += 3) {
    if (fields[index + 2] === "set" || fields[index + 2] === "true") {
      generated.add(fields[index] ?? "");
    }
  }
  return generated;
}

/** Tracked regular files in the working tree, without generated and template files. */
function eligible(repo: string, files: string[]): string[] {
  const tracked = new Set(
    git(repo, ["ls-files", "-z"]).stdout.split("\0").filter(Boolean),
  );
  const fromTemplate = isTemplateFile(repo);
  const present = [...new Set(files)].filter((file) => {
    if (!tracked.has(file) || fromTemplate(file)) {
      return false;
    }
    try {
      // Prettier stops on a symbolic link, and a submodule is a folder.
      return lstatSync(path.join(repo, file)).isFile();
    } catch {
      return false;
    }
  });
  const generated = generatedFiles(repo, present);
  return present.filter((file) => !generated.has(file)).sort();
}

/** Runs `prettier --check`; true when each file is formatted. */
function prettierCheck(repo: string, files: string[]): boolean {
  let formatted = true;
  for (let start = 0; start < files.length; start += BATCH) {
    const result = spawnSync(
      process.execPath,
      [
        PRETTIER,
        "--check",
        "--ignore-unknown",
        "--log-level",
        "warn",
        // Prettier reads an existing path as a path, not as a pattern. `./`
        // keeps a name that starts with `-` from looking like an option.
        ...files.slice(start, start + BATCH).map((file) => `./${file}`),
      ],
      { cwd: repo, stdio: "inherit" },
    );
    if (result.status !== 0) {
      formatted = false;
    }
  }
  return formatted;
}

function main(): number {
  const { values } = parseArgs({ options: { base: { type: "string" } } });
  const repo = process.cwd();
  let base: ReturnType<typeof findBase>;
  let changed: ReturnType<typeof changes>;
  try {
    base = findBase(repo, process.env, values.base);
    changed = changes(repo, base.commit);
  } catch (error) {
    if (error instanceof BaseError) {
      console.error(error.message);
      return 1;
    }
    throw error;
  }
  const reason = settingsChange(repo, base.commit, changed.all);
  const files = eligible(
    repo,
    reason
      ? git(repo, ["ls-files", "-z"]).stdout.split("\0").filter(Boolean)
      : changed.checked,
  );
  const scope = reason
    ? `all ${files.length} tracked file(s), because ${reason}`
    : `${files.length} changed file(s)`;
  const compared = `${scope}, compared with ${base.from} (${base.commit.slice(0, 12)})`;
  if (files.length === 0 || prettierCheck(repo, files)) {
    console.log(`Format check: read ${compared}. Each file is formatted.`);
    return 0;
  }
  console.error(
    [
      "",
      `Format check: read ${compared}. Prettier formats each file above in a different way.`,
      "Run `pnpm exec prettier --write <file>` on each one. The pre-commit hook formats staged files.",
    ].join("\n"),
  );
  return 1;
}

process.exitCode = main();
