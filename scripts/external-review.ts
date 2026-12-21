/* oxlint-disable no-console -- The result of the check goes to the job log. */
// The "External review" check of `.github/workflows/external-review.yml`.
// A maintainer, a person who can write to the repository, can merge an own
// pull request after the required checks. Another author's pull request also
// needs the approval of a maintainer at its head commit. A maintainer's
// request for changes blocks until that maintainer approves.
//
// It calls the GitHub API with `gh`, which reads its token from GH_TOKEN.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

export interface Review {
  user: { login: string } | null;
  state: string;
  commit_id: string | null;
}

/** True when the login can write to the repository, and so merge. */
export type IsMaintainer = (login: string) => boolean;

export function decide({
  author,
  head,
  reviews,
  isMaintainer,
}: {
  author: string;
  head: string;
  reviews: readonly Review[];
  isMaintainer: IsMaintainer;
}): { passed: boolean; message: string } {
  if (isMaintainer(author)) {
    return {
      passed: true,
      message: `${author} is a maintainer, so the pull request needs no other review.`,
    };
  }
  // GitHub lists reviews from the oldest. A comment does not change the
  // decision of its reviewer.
  const latest = new Map<string, Review>();
  for (const review of reviews) {
    const login = review.user?.login;
    if (login && login !== author && review.state !== "COMMENTED") {
      latest.set(login, review);
    }
  }
  const decisions = [...latest].filter(([login]) => isMaintainer(login));
  const blocking = decisions.filter(
    ([, review]) => review.state === "CHANGES_REQUESTED",
  );
  if (blocking.length) {
    return {
      passed: false,
      message: `${blocking.map(([login]) => login).join(", ")} requested changes.`,
    };
  }
  const approved = decisions.filter(
    ([, review]) => review.state === "APPROVED" && review.commit_id === head,
  );
  if (approved.length) {
    return {
      passed: true,
      message: `${approved.map(([login]) => login).join(", ")} approved ${head}.`,
    };
  }
  const older = decisions.filter(([, review]) => review.state === "APPROVED");
  return {
    passed: false,
    message:
      `A pull request from ${author} needs the approval of a maintainer at ${head}.` +
      (older.length
        ? ` The approval of ${older.map(([login]) => login).join(", ")} is for an earlier commit.`
        : ""),
  };
}

function api(route: string, { slurp = false } = {}) {
  return spawnSync(
    "gh",
    ["api", ...(slurp ? ["--paginate", "--slurp"] : []), route],
    { encoding: "utf8", maxBuffer: 64 << 20 },
  );
}

export function read<Result>(
  route: string,
  options?: { slurp: boolean },
): Result {
  const result = api(route, options);
  if (result.error || result.status !== 0) {
    throw new Error(`GitHub did not answer ${route}: ${result.stderr}`);
  }
  return JSON.parse(result.stdout) as Result;
}

function permission(repo: string, login: string): string {
  const route = `repos/${repo}/collaborators/${login}/permission`;
  const result = api(route);
  // A person or bot that is not a collaborator has no permission.
  if (result.status !== 0 && /HTTP 404/.test(result.stderr)) {
    return "none";
  }
  return read<{ permission: string }>(route).permission;
}

/** Asks GitHub once for each login whether it can write to `repo`. */
export function maintainersOf(repo: string): IsMaintainer {
  const known = new Map<string, boolean>();
  return (login) => {
    if (!known.has(login)) {
      known.set(login, ["admin", "write"].includes(permission(repo, login)));
    }
    return known.get(login)!;
  };
}

if (import.meta.main) {
  const repo = process.env.GITHUB_REPOSITORY;
  const file = process.env.GITHUB_EVENT_PATH;
  if (!repo || !file) {
    throw new Error("GitHub did not supply the repository or the event file.");
  }
  const event = JSON.parse(readFileSync(file, "utf8")) as {
    pull_request: { number: number };
  };
  // The event can be older than the pull request, so read it again.
  const route = `repos/${repo}/pulls/${event.pull_request.number}`;
  const pull = read<{ user: { login: string }; head: { sha: string } }>(route);
  const reviews = read<Review[][]>(`${route}/reviews?per_page=100`, {
    slurp: true,
  }).flat();
  const result = decide({
    author: pull.user.login,
    head: pull.head.sha,
    reviews,
    isMaintainer: maintainersOf(repo),
  });
  console.log(result.message);
  if (!result.passed) {
    process.exitCode = 1;
  }
}
