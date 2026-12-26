// Reuses passing Draft CI results for Checks and Rendering benchmark on
// ready_for_review when the latest non-ignored CI run for this PR head was a
// passing Draft CI on the exact same merge commit (GITHUB_SHA). Uses only
// built-in Node modules so the `plan` job can run it without installing deps.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

interface WorkflowRun {
  id: number;
  run_number: number;
  head_sha: string;
  display_title: string;
  conclusion: string | null;
  pull_requests: { number: number }[];
}

interface JobStep {
  name: string;
  conclusion: string | null;
}

interface WorkflowJob {
  name: string;
  conclusion: string | null;
  steps?: JobStep[];
}

function api<T>(endpoint: string): T {
  return JSON.parse(
    execFileSync(
      "gh",
      ["api", `repos/${process.env.GITHUB_REPOSITORY}/actions/${endpoint}`],
      {
        encoding: "utf8",
        timeout: 10_000,
      },
    ),
  ) as T;
}

function passedDraft(): number | undefined {
  const { HEAD_SHA, PR_NUMBER, GITHUB_RUN_ID, GITHUB_SHA } = process.env;
  if (!HEAD_SHA || !PR_NUMBER || !GITHUB_SHA) {
    return undefined;
  }
  const { workflow_runs } = api<{ workflow_runs: WorkflowRun[] }>(
    `workflows/ci.yml/runs?event=pull_request&head_sha=${HEAD_SHA}&per_page=100`,
  );
  // Do not search past a newer failure for an older passing draft.
  const latest = workflow_runs
    .filter(
      (run) =>
        run.id !== Number(GITHUB_RUN_ID) &&
        run.head_sha === HEAD_SHA &&
        run.display_title !== "Ignored label" &&
        run.pull_requests.some((pr) => pr.number === Number(PR_NUMBER)),
    )
    .toSorted((a, b) => b.run_number - a.run_number)[0];
  if (latest?.display_title !== "Draft CI" || latest.conclusion !== "success") {
    return undefined;
  }

  // The runs API lists only the branch head. The Checks step names the merge
  // commit that Actions tested, which also proves the base revision matches.
  const { jobs } = api<{ jobs: WorkflowJob[] }>(
    `runs/${latest.id}/jobs?filter=latest&per_page=100`,
  );
  const passed = jobs.filter((job) => job.conclusion === "success");
  const hasChecksStep = passed.some(
    (job) =>
      job.name === "Checks" &&
      (job.steps ?? []).some(
        (step) =>
          step.name === `Run checks on ${GITHUB_SHA}` &&
          step.conclusion === "success",
      ),
  );
  if (
    hasChecksStep &&
    passed.some((job) => job.name === "Rendering benchmark") &&
    passed.some((job) => job.name === "CI passed")
  ) {
    return latest.id;
  }
  return undefined;
}

try {
  const run = passedDraft();
  if (run !== undefined) {
    process.stdout.write(
      `Reusing Checks and Rendering benchmark from Draft CI run ${run}.\n`,
    );
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, "passed=true\n");
    }
  }
} catch {
  process.stdout.write(
    "Could not confirm Draft CI. Running Checks and Rendering benchmark.\n",
  );
}
