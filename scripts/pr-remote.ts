import { spawnSync } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  githubRepository,
  type GithubRepository,
} from "./github-repository.ts";
import { fail, git } from "./template-files.ts";
import {
  checkLogFailure,
  hasProjectLocalCiScript,
  runLocalStep,
  type ReviewResult,
} from "./pr-ready-checks.ts";
import {
  recordAt,
  recordOfHead,
  requireNoConflict,
  requireUnchanged,
} from "./pr-ready-state.ts";
const root = process.cwd();
const command = (...args: string[]) => git({ root, args });
export interface Pull {
  number: number;
  draft: boolean;
  labels: { name: string }[];
  html_url: string;
  title: string;
  body: string | null;
  head: { sha: string };
}

let cachedRepository: GithubRepository | undefined;
export function repository() {
  cachedRepository ??= githubRepository(root);
  if (!cachedRepository) {
    fail("The origin remote is not a GitHub repository.");
  }
  return cachedRepository;
}
export function github<Result>(endpoint: string): Result {
  const result = spawnSync("gh", ["api", "--method", "GET", endpoint], {
    encoding: "utf8",
  });
  if (result.error || result.status !== 0) {
    fail(
      `Remote browser evidence blocked: authenticated gh read failed. ${result.error?.message ?? result.stderr}`,
    );
  }
  try {
    return JSON.parse(result.stdout) as Result;
  } catch {
    fail("Remote browser evidence blocked: gh returned invalid JSON.");
  }
}
export const pullsRoute = () => {
  const { owner, name } = repository();
  const branch = command("branch", "--show-current").stdout;
  if (!branch || branch === "main") {
    fail("Use a feature branch. HEAD must not be detached or on main.");
  }
  return `repos/${owner}/${name}/pulls?head=${owner}:${encodeURIComponent(branch)}&state=open`;
};
// A failed read gives nothing, so that the caller runs its step again.
export function openPull(): Pull | undefined {
  const result = spawnSync("gh", ["api", "--method", "GET", pullsRoute()], {
    encoding: "utf8",
  });
  try {
    return result.status === 0
      ? (JSON.parse(result.stdout) as Pull[])[0]
      : undefined;
  } catch {
    return undefined;
  }
}
export function publishedPull() {
  const [pull] = github<Pull[]>(pullsRoute());
  if (!pull) {
    fail("No open pull request exists for this branch. Open one first.");
  }
  return pull;
}

const label = "remote-babysit";
const read = (args: string) => {
  const result = spawnSync("gh", args.split(" "), { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : undefined;
};
/**
 * Where the checks of a publication run when the caller does not choose.
 * `requireCI` finds its run by the title "Draft CI", so the workflow must give
 * labeled drafts that title. A file in the checkout can still be disabled on
 * GitHub, so its state counts too. Each failed read gives "local".
 */
export function mode(): "remote" | "local" {
  const workflow = path.join(root, ".github/workflows/ci.yml");
  if (
    !existsSync(workflow) ||
    !/^run-name:[^#\n]*'remote-babysit'[^#\n]*'Draft CI'/m.test(
      readFileSync(workflow, "utf8"),
    )
  ) {
    return "local";
  }
  cachedRepository ??= githubRepository(root);
  if (!cachedRepository) {
    return "local";
  }
  const repo = `${cachedRepository.owner}/${cachedRepository.name}`;
  return read(`repo view ${repo} --json visibility --jq .visibility`) ===
    "PUBLIC" &&
    read(
      `api --method GET repos/${repo}/actions/workflows/ci.yml --jq .state`,
    ) === "active"
    ? "remote"
    : "local";
}

function execute(program: string, ...args: string[]) {
  const result = spawnSync(program, args, { stdio: "inherit" });
  if (result.status !== 0) {
    fail(`${program} ${args.join(" ")} failed.`);
  }
}
function waiting(message: string): never {
  console.log(message);
  process.exit(2);
}
function requireCI(number: number, head: string) {
  const { owner, name } = repository();
  const repo = `repos/${owner}/${name}`;
  const { workflow_runs } = github<{
    workflow_runs: {
      id: number;
      head_sha: string;
      run_number: number;
      pull_requests: { number: number }[];
      html_url: string;
      display_title: string;
    }[];
  }>(
    `${repo}/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${head}&per_page=100`,
  );
  const run = workflow_runs
    .filter(
      (r) =>
        r.head_sha === head &&
        r.display_title === "Draft CI" &&
        r.pull_requests.some((p) => p.number === number),
    )
    .toSorted((a, b) => b.run_number - a.run_number)[0];
  if (!run) {
    waiting("Wait for draft CI on this commit, then repeat the command.");
  }
  const { jobs } = github<{
    jobs: { name: string; status: string; conclusion: string | null }[];
  }>(`${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
  const gate = jobs.find((j) => j.name === "CI passed");
  if (gate?.status !== "completed") {
    waiting(`Wait for draft CI at ${run.html_url} and repeat this command.`);
  }
  if (gate.conclusion !== "success") {
    fail(
      `Draft CI: ${gate?.conclusion ?? "pending"}. Check ${run.html_url} before retrying.`,
    );
  }
  return run.id;
}

async function projectCheck(sourceHead: string) {
  if (!hasProjectLocalCiScript(root) || recordOfHead()?.checks.project) {
    return;
  }
  const log = command("rev-parse", "--git-path", "pr-ready-project.log").stdout;
  console.log(`Running ci:local:project. Its output goes to ${log}.`);
  const output = openSync(log, "w");
  const checked = runLocalStep(
    "ci:local:project",
    {
      ...process.env,
      GIT_OPTIONAL_LOCKS: "0",
    },
    output,
  );
  closeSync(output);
  const failure = checkLogFailure(log, await checked, "ci:local:project");
  if (failure) {
    fail(failure);
  }
  requireUnchanged(sourceHead);
  if (process.env.RENDER_BENCHMARK !== "skip") {
    recordAt({ sourceHead, name: "project", result: { status: "passed" } });
  }
}

export async function remoteShip({
  update,
  reviewIfNeeded,
  review,
  signOff,
  warnings,
}: {
  update: boolean;
  reviewIfNeeded: (sourceHead: string) => Promise<void>;
  review: () => ReviewResult | null | undefined;
  signOff: (input: {
    pull: Pull;
    passed: ReviewResult;
    checkedHead: string;
  }) => boolean;
  warnings: () => void;
}) {
  const { owner, name } = repository();
  const repo = `${owner}/${name}`;
  const branch = command("branch", "--show-current").stdout;
  const head = command("rev-parse", "HEAD").stdout;
  let pull = publishedPull();
  if (!pull.draft) {
    if (!update || pull.head.sha === head) {
      fail(
        "Remote preparation requires a draft or a new commit for pr:push. Use --local to publish this commit with local checks.",
      );
    }
    execute("gh", "pr", "ready", String(pull.number), "--undo", "--repo", repo);
    const draft = publishedPull();
    if (!draft.draft || draft.number !== pull.number) {
      fail("Could not confirm draft status.");
    }
    pull = draft;
  }
  const needsLabel = !pull.labels.some((l) => l.name === label);
  if (needsLabel) {
    const exists = spawnSync("gh", ["api", `repos/${repo}/labels/${label}`], {
      stdio: "ignore",
    });
    if (exists.status !== 0) {
      execute(
        "gh",
        "label",
        "create",
        label,
        "--repo",
        repo,
        "--color",
        "1D76DB",
      );
    }
    execute(
      "gh",
      "api",
      "--silent",
      "--method",
      "POST",
      `repos/${repo}/issues/${pull.number}/labels`,
      "-f",
      `labels[]=${label}`,
    );
  }
  if (pull.head.sha !== head) {
    execute("git", "push", "origin", `${head}:refs/heads/${branch}`);
  }
  requireUnchanged(head);
  await Promise.all([projectCheck(head), reviewIfNeeded(head)]);
  requireUnchanged(head);
  // The pull read before the push can still name the previous commit.
  const run = requireCI(pull.number, head);
  warnings();
  // Main can move to a conflict during the wait for CI or the review.
  requireNoConflict();
  const current = publishedPull();
  const passed = review();
  if (
    !current.draft ||
    current.number !== pull.number ||
    current.head.sha !== head ||
    command("rev-parse", "HEAD").stdout !== head ||
    command("status", "--porcelain").stdout ||
    !passed ||
    passed.base !== command("merge-base", "HEAD", "origin/main").stdout ||
    requireCI(current.number, current.head.sha) !== run ||
    !signOff({ pull: current, passed, checkedHead: head })
  ) {
    fail(
      "Remote publication stopped. Check the draft, CI and local review sign-off.",
    );
  }
  execute("gh", "pr", "ready", String(current.number), "--repo", repo);
  console.log(current.html_url);
}
