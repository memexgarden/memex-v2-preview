// The base commit that a check of a branch compares with:
//
// - `explicit` (`--base <ref>`), or the publication base when
//   `PROJECT_PUBLISH_ROOT` is this repository.
// - A pull request in CI: the first parent of the merge commit that CI checks
//   out, or else the merge base with the base commit of the event.
// - A push in CI: the commit before the push.
// - Else the merge base with the default branch that `origin/HEAD` names, or
//   with `origin/main`, `origin/master`, `main` or `master`.
//
// Without one it throws `BaseError`, because a check that reads nothing passes.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const FETCH_HINT =
  "Check out the repository with `fetch-depth: 0`, or pass `--base <ref>`.";

export class BaseError extends Error {}

export function git(repo: string, args: string[]) {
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

export function mergeBase(repo: string, ref: string): string | null {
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
  for (const ref of new Set([
    tracked,
    "origin/main",
    "origin/master",
    "main",
    "master",
  ])) {
    const commit = ref && commitOf(repo, ref) ? mergeBase(repo, ref) : null;
    if (commit) {
      return { commit, from: `the merge base with ${ref}` };
    }
  }
  return null;
}

export function findBase(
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
      `The check found no base to compare with: no \`origin/main\`, \`origin/master\`, \`main\` or \`master\`. ${FETCH_HINT}`,
    );
  }
  return found;
}
