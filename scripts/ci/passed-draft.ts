import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

interface Run {
  id: number;
  run_number: number;
  head_sha: string;
  display_title: string;
  conclusion: string | null;
  pull_requests: { number: number }[];
}

interface Result {
  name: string;
  conclusion: string | null;
}

function api<T>(path: string): T {
  return JSON.parse(
    execFileSync(
      "gh",
      ["api", `repos/${process.env.GITHUB_REPOSITORY}/actions/${path}`],
      {
        encoding: "utf8",
        timeout: 10_000,
      },
    ),
  );
}

function passedDraft(): number | undefined {
  const { HEAD_SHA, PR_NUMBER, GITHUB_RUN_ID, GITHUB_SHA } = process.env;
  const { workflow_runs } = api<{ workflow_runs: Run[] }>(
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
    .sort((a, b) => b.run_number - a.run_number)[0];
  if (latest?.display_title !== "Draft CI" || latest.conclusion !== "success") {
    return;
  }

  // The runs API lists the branch head. The Checks step names the merge
  // commit that Actions tested, which also identifies the base revision.
  const { jobs } = api<{ jobs: (Result & { steps: Result[] })[] }>(
    `runs/${latest.id}/jobs?filter=latest&per_page=100`,
  );
  const passed = jobs.filter((job) => job.conclusion === "success");
  if (
    passed.some((job) => job.name === "CI passed") &&
    passed.some((job) => job.name === "Rendering benchmark") &&
    passed.some(
      (job) =>
        job.name === "Checks" &&
        job.steps.some(
          (step) =>
            step.name === `Run checks on ${GITHUB_SHA}` &&
            step.conclusion === "success",
        ),
    )
  ) {
    return latest.id;
  }
}

try {
  const run = passedDraft();
  if (run) {
    process.stdout.write(
      `Reusing Checks and Rendering benchmark from Draft CI run ${run}.\n`,
    );
    appendFileSync(process.env.GITHUB_OUTPUT!, "passed=true\n");
  }
} catch {
  process.stdout.write("Could not confirm Draft CI. Running both jobs.\n");
}
