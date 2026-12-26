// The input of `pnpm run review:local --pr <number>`. The pull request can be
// the work of a stranger, so its files go to an own repository in a temporary
// directory. The scripts, the rules and the settings come from the checkout
// that runs the command.

import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { root } from "./agent-review-constants.ts";
import { pullTextHash } from "./agent-review-local-pass.ts";
import { Refusal } from "./agent-review-maintainer.ts";
import { git, readOne } from "./agent-review-shared.ts";

export interface PullInfo {
  number: number;
  state: string;
  title: string;
  body: string | null;
  draft: boolean;
  html_url: string;
  user: { login: string };
  labels: { name: string }[];
  base: { ref: string; sha: string };
  head: { sha: string };
}

export interface PullCheckout {
  pull: PullInfo;
  directory: string;
  /** The tip of the base branch. */
  base: string;
}

/** The local state of a pull request. No branch can have this name. */
export const pullStateName = (number: number): string => `pr~${number}`;

export function readOpenPull(repository: string, number: number): PullInfo {
  const pull = readOne<PullInfo>(`repos/${repository}/pulls/${number}`);
  if (pull.state !== "open") {
    throw new Refusal(`Pull request ${number} is not open.`);
  }
  return pull;
}

/** Why a review of `before` does not count for `now`, or nothing. */
export function changeOf(before: PullInfo, now: PullInfo): string | undefined {
  if (before.head.sha !== now.head.sha) {
    return `its head is now ${now.head.sha}`;
  }
  if (before.base.ref !== now.base.ref) {
    return `its base branch is now ${now.base.ref}`;
  }
  return pullTextHash(before) === pullTextHash(now)
    ? undefined
    : "its title or description changed";
}

// Without the configuration of the user, no filter and no hook runs on the
// files of the pull request. A hook directory such as `.husky` is one of them.
function isolatedGit(directory: string, ...args: string[]): void {
  const result = spawnSync(
    "git",
    ["-C", directory, "-c", "core.hooksPath=/dev/null", ...args],
    {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        HOME: directory,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
      },
    },
  );
  if (result.status !== 0) {
    throw new Error(
      `git ${args[0]} failed: ${result.error?.message ?? result.stderr}`,
    );
  }
}

export function checkOutPull(repository: string, number: number): PullCheckout {
  const pull = readOpenPull(repository, number);
  const { ref } = pull.base;
  const headRef = `refs/agent-review/${number}/head`;
  const baseRef = `refs/remotes/origin/${ref}`;
  git(
    "fetch",
    "--quiet",
    "--no-tags",
    "origin",
    `+refs/pull/${number}/head:${headRef}`,
    `+refs/heads/${ref}:${baseRef}`,
  );
  const directory = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "agent-review-pull-")),
  );
  try {
    const head = git("rev-parse", headRef);
    if (head !== pull.head.sha) {
      throw new Refusal(
        `The head of pull request ${number} changed during the fetch. Run the command again.`,
      );
    }
    // With commits of the pull request in this checkout, its scripts and rules
    // can be those of the pull request.
    const shared = git("merge-base", "HEAD", head);
    if (git("rev-list", "--max-count=1", shared, `^${baseRef}`) !== "") {
      throw new Refusal(
        `This checkout has commits of pull request ${number}, so its scripts are not trusted. Run the command from a checkout of ${ref}.`,
      );
    }
    isolatedGit(directory, "init", "--quiet", "--template=");
    isolatedGit(
      directory,
      "fetch",
      "--quiet",
      "--no-tags",
      path.resolve(root),
      `${headRef}:refs/heads/pull-request`,
      `${baseRef}:refs/heads/base`,
    );
    isolatedGit(directory, "checkout", "--quiet", "--detach", head);
    return { pull, directory, base: git("rev-parse", baseRef) };
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  } finally {
    git("update-ref", "-d", headRef);
  }
}
