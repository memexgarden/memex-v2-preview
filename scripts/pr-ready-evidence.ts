import {
  blackBoxCoverageLine,
  warnOpenBlackBoxFailure,
} from "./pr-ready-checks.ts";
import { clean, command, head, record, root } from "./pr-ready-state.ts";
import { github, publishedPull, repository } from "./pr-remote.ts";
import { fail } from "./template-files.ts";

interface Job {
  name: string;
  status: string;
  conclusion: string | null;
  head_sha?: string;
}

export function evidence() {
  clean();
  record("evidence", null);
  const sourceHead = head();
  const { owner, name } = repository();
  const repo = `repos/${owner}/${name}`;
  const branch = encodeURIComponent(command("branch", "--show-current").stdout);
  const pull = publishedPull();
  if (pull.head.sha !== sourceHead) {
    fail(
      `Remote browser evidence stale: publish HEAD ${sourceHead} on the ready pull request first.`,
    );
  }
  const { workflow_runs: runs } = github<{
    workflow_runs: {
      id: number;
      run_number: number;
      display_title: string;
      html_url: string;
      pull_requests: { number: number }[];
    }[];
  }>(
    `${repo}/actions/workflows/ci.yml/runs?event=pull_request&branch=${branch}&per_page=100`,
  );
  // A run can skip the browser job via an earlier pass of the same head or
  // via input-hash cache markers verified by `CI passed`. Walk newest runs
  // first so a newer failed run can never borrow an earlier pass.
  const pullRuns = runs
    .filter(
      (entry) =>
        entry.display_title !== "Ignored label" &&
        entry.pull_requests.some((pr) => pr.number === pull.number),
    )
    .toSorted((left, right) => right.run_number - left.run_number)
    .slice(0, 10);
  const newest = pullRuns[0];
  if (!newest) {
    fail(
      `Remote browser evidence pending for ${sourceHead}: no PR CI run exists yet.`,
    );
  }
  const label = "Browser tests and live start";
  const expected = `${label} (${sourceHead})`;
  let chosen:
    | { run: typeof newest; job: Job; ciPassed: boolean; ciPending: boolean }
    | undefined;
  let stale = false;
  for (const entry of pullRuns) {
    const { jobs } = github<{ jobs: Job[] }>(
      `${repo}/actions/runs/${entry.id}/jobs?filter=latest&per_page=100`,
    );
    // GitHub does not resolve the expression in the name of a skipped job,
    // so a skip of this head is known by its head_sha.
    const found = jobs.find(
      (item) =>
        item.name === expected ||
        (item.conclusion === "skipped" &&
          item.head_sha === sourceHead &&
          item.name.startsWith(`${label} (`)),
    );
    const aggregate = jobs.find((item) => item.name === "CI passed");
    const ciPassed =
      aggregate?.status === "completed" && aggregate.conclusion === "success";
    const ciPending =
      (aggregate !== undefined && aggregate.status !== "completed") ||
      jobs.some((item) => item.status !== "completed");
    stale ||=
      entry === newest &&
      jobs.some((item) => item.name.startsWith(`${label} (`));
    // A run with no job for the head yet is pending, and an older pass does
    // not replace it.
    if (!found) {
      break;
    }
    if (!chosen || found.conclusion !== "skipped") {
      chosen = { run: entry, job: found, ciPassed, ciPending };
    }
    if (found.conclusion !== "skipped") {
      break;
    }
  }
  if (!chosen) {
    fail(
      `Remote browser evidence ${stale ? "stale" : "pending"}: ${expected} is missing. ${newest.html_url}`,
    );
  }
  const { run: latest, job, ciPassed, ciPending } = chosen;
  if (
    job.status !== "completed" ||
    (job.conclusion === "skipped" && ciPending)
  ) {
    fail(
      `Remote browser evidence pending: ${expected} is ${job.status === "completed" ? "waiting on CI passed" : job.status}. ${latest.html_url}`,
    );
  }
  // A skipped browser job counts as evidence only when `CI passed` succeeded
  // on that same run, proving the input-hash cache markers matched.
  if (
    job.conclusion !== "success" &&
    !(job.conclusion === "skipped" && ciPassed)
  ) {
    fail(
      `Remote browser evidence failed or blocked: ${expected} is ${job.conclusion}. ${latest.html_url}`,
    );
  }
  clean();
  if (head() !== sourceHead || publishedPull().head.sha !== sourceHead) {
    fail(
      "Remote browser evidence stale: the local or published head changed during verification.",
    );
  }
  record("evidence", {
    status: "passed",
    sourceHead,
    runId: latest.id,
    runUrl: latest.html_url,
  });
  console.log(
    `Remote browser evidence passed for source HEAD ${sourceHead}: ${latest.html_url}`,
  );
  const coverageWarning = blackBoxCoverageLine(root);
  if (coverageWarning.startsWith("\n- Warning:")) {
    console.warn(coverageWarning.slice(3));
  }
  warnOpenBlackBoxFailure(repo);
}
