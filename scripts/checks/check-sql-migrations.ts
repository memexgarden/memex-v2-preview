// Checks that a branch keeps each SQL migration of its base. `pnpm run
// check:migrations` and CI run it:
//
//   node scripts/checks/check-sql-migrations.ts [--base <ref>]
//
// `server/scripts/database/migrate.mjs` records the SHA-256 of the complete
// text of each file in `memex_migrations.ledger`, on hosted, self-hosted and
// local databases, and stops when a recorded file changes. A database that ran
// a file never runs it again. So each `.sql` file that the base has in
// `server/database/migrations/` must stay at its path with the same bytes:
// a new comment or whitespace is a change too. A new file must sort after the
// newest file of the base: migrate.mjs runs the files by name, so an existing
// and a new database would else run them in a different order.
//
// The base follows `scripts/check-effect.ts`:
// - `--base <ref>`, or `PROJECT_PUBLISH_BASE` when `PROJECT_PUBLISH_ROOT` is
//   this checkout.
// - A pull request in CI: the first parent of the merge commit that CI checks
//   out, or else the merge base with the base commit of the event.
// - A push in CI: the commit before the push.
// - Else the merge base with the default branch that `origin/HEAD` names, or
//   with `origin/main` or `main`.
// Unlike the Effect check, it never skips: without a base it cannot know which
// files a database recorded, so it fails.
//
// The working tree has the staged, the unstaged and the new files.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const MIGRATIONS = "server/database/migrations";
const FETCH_HINT =
  "Check out the repository with `fetch-depth: 0`, or pass `--base <ref>`.";

class BaseError extends Error {}

function git(repo: string, args: string[]) {
  const result = spawnSync("git", args, {
    cwd: repo,
    maxBuffer: 1 << 28,
  });
  return { status: result.status, stdout: result.stdout ?? Buffer.alloc(0) };
}

function commitOf(repo: string, ref: string): string | null {
  const result = git(repo, [
    "rev-parse",
    "--verify",
    "--quiet",
    `${ref}^{commit}`,
  ]);
  return result.status === 0 ? result.stdout.toString().trim() : null;
}

function mergeBase(repo: string, ref: string): string | null {
  const result = git(repo, ["merge-base", "HEAD", ref]);
  return result.status === 0 ? result.stdout.toString().trim() : null;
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
  const [, first, second] = git(repo, [
    "rev-list",
    "--parents",
    "-n",
    "1",
    "HEAD",
  ])
    .stdout.toString()
    .trim()
    .split(" ");
  if (first && second && second === pull?.head?.sha) {
    return { commit: first, from: "the base of the merge commit" };
  }
  const baseSha = pull?.base?.sha ?? "";
  const commit =
    baseSha && commitOf(repo, baseSha) ? mergeBase(repo, baseSha) : null;
  if (!commit) {
    throw new BaseError(
      `The check of a pull request found no base commit. ${FETCH_HINT}`,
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
  ])
    .stdout.toString()
    .trim();
  for (const ref of new Set([tracked, "origin/main", "main"])) {
    const commit = ref && commitOf(repo, ref) ? mergeBase(repo, ref) : null;
    if (commit) {
      return { commit, from: `the merge base with ${ref}` };
    }
  }
  throw new BaseError(
    `The check found no \`origin/main\` or \`main\` to compare with. ${FETCH_HINT}`,
  );
}

function findBase({
  repo,
  env,
  explicit,
}: {
  repo: string;
  env: NodeJS.ProcessEnv;
  explicit?: string;
}): { commit: string; from: string } {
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
    // A push that makes a branch has no earlier commit; its branch point
    // with the default branch is the base.
    if (typeof before === "string" && /^0+$/.test(before)) {
      return defaultBranchBase(repo);
    }
    const commit = typeof before === "string" ? commitOf(repo, before) : null;
    if (!commit) {
      throw new BaseError(
        `The check of a push found no commit from before the push. ${FETCH_HINT}`,
      );
    }
    return { commit, from: "the commit before the push" };
  }
  return defaultBranchBase(repo);
}

const sha256 = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

// migrate.mjs reads only the `.sql` files directly in the folder, so the
// listing is not recursive.
function baseMigrations(repo: string, base: string): Map<string, Buffer> {
  const listing = git(repo, ["ls-tree", "-z", base, "--", `${MIGRATIONS}/`]);
  if (listing.status !== 0) {
    throw new BaseError(`git could not list ${MIGRATIONS} at ${base}.`);
  }
  const files = new Map<string, Buffer>();
  for (const entry of listing.stdout.toString().split("\0").filter(Boolean)) {
    const [details = "", file = ""] = entry.split("\t");
    if (details.split(" ")[1] !== "blob" || !file.endsWith(".sql")) {
      continue;
    }
    const blob = git(repo, ["cat-file", "blob", `${base}:${file}`]);
    if (blob.status !== 0) {
      throw new BaseError(`git could not read ${file} at ${base}.`);
    }
    files.set(path.posix.basename(file), blob.stdout);
  }
  return files;
}

function readOrNull(file: string): Buffer | null {
  try {
    return readFileSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

function problemsOf({ repo, base }: { repo: string; base: string }): string[] {
  const directory = path.join(repo, MIGRATIONS);
  let names: string[] = [];
  try {
    names = readdirSync(directory).filter((name) => name.endsWith(".sql"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  const protectedFiles = baseMigrations(repo, base);
  const newByHash = new Map<string, string>();
  for (const name of names) {
    if (!protectedFiles.has(name)) {
      const bytes = readOrNull(path.join(directory, name));
      if (bytes) {
        newByHash.set(sha256(bytes), name);
      }
    }
  }
  const problems: string[] = [];
  const newest = [...protectedFiles.keys()].sort().at(-1) ?? "";
  for (const name of names.sort()) {
    if (!protectedFiles.has(name) && name < newest) {
      problems.push(
        `${MIGRATIONS}/${name} is new but sorts before ${newest}. Give it a later timestamp.`,
      );
    }
  }
  for (const [name, bytes] of protectedFiles) {
    const now = readOrNull(path.join(directory, name));
    if (now === null) {
      const movedTo = newByHash.get(sha256(bytes));
      problems.push(
        movedTo
          ? `${MIGRATIONS}/${name} moved to ${MIGRATIONS}/${movedTo}.`
          : `${MIGRATIONS}/${name} is deleted or moved.`,
      );
    } else if (!now.equals(bytes)) {
      problems.push(`${MIGRATIONS}/${name} changed.`);
    }
  }
  return problems;
}

function main(): number {
  const { values } = parseArgs({ options: { base: { type: "string" } } });
  const repo = process.cwd();
  let base: { commit: string; from: string };
  let problems: string[];
  try {
    base = findBase({ repo, env: process.env, explicit: values.base });
    problems = problemsOf({ repo, base: base.commit });
  } catch (error) {
    if (error instanceof BaseError) {
      console.error(`The SQL migration check failed: ${error.message}`);
      return 1;
    }
    throw error;
  }
  if (problems.length === 0) {
    process.stdout.write(
      `The SQL migrations of ${base.from} (${base.commit.slice(0, 12)}) are unchanged, and new ones come after them.\n`,
    );
    return 0;
  }
  console.error(
    [
      `The SQL migrations do not fit those of ${base.from} (${base.commit.slice(0, 12)}):`,
      ...problems.map((problem) => `  ${problem}`),
      "A database records the SHA-256 of the complete text of each migration it runs and refuses a changed file. Restore each changed, deleted or moved file from the base with `git checkout <base> -- <file>`, and put the change in a new migration.",
    ].join("\n"),
  );
  return 1;
}

process.exitCode = main();
