import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const draft = {
  id: 11,
  run_number: 1,
  display_title: "Draft CI",
  head_sha: "branch",
  conclusion: "success",
  pull_requests: [{ number: 7 }],
};
const success = { conclusion: "success" };
const checks = {
  name: "Checks",
  ...success,
  steps: [{ name: "Run checks on merge", ...success }],
};
const lintClient = {
  name: "Lint (ci-client)",
  ...success,
  steps: [{ name: "Run lint on merge", ...success }],
};
const lintWorkspace = {
  name: "Lint (ci-workspace)",
  ...success,
  steps: [{ name: "Run lint on merge", ...success }],
};
const benchmark = { name: "Rendering benchmark", ...success };
const gate = { name: "CI passed", ...success };

function reuse({
  runs = [draft],
  jobs = [checks, lintClient, lintWorkspace, benchmark, gate],
  merge = "merge",
  unavailable = false,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "draft-ci-"));
  const output = join(dir, "output");
  try {
    writeFileSync(output, "");
    writeFileSync(
      join(dir, "gh"),
      `#!/bin/sh
case "$2" in
  repos/org/repo/actions/workflows/ci.yml/runs[?]*) echo "$RUNS" ;;
  repos/org/repo/actions/runs/11/jobs[?]*) echo "$JOBS" ;;
  *) exit 1 ;;
esac
`,
      { mode: 0o755 },
    );
    execFileSync(process.execPath, ["scripts/ci/passed-draft.ts"], {
      env: {
        PATH: dir,
        GITHUB_REPOSITORY: "org/repo",
        GITHUB_RUN_ID: "13",
        PR_NUMBER: "7",
        HEAD_SHA: "branch",
        GITHUB_SHA: merge,
        GITHUB_OUTPUT: output,
        RUNS: JSON.stringify({ workflow_runs: runs }),
        JOBS: unavailable ? "" : JSON.stringify({ jobs }),
      },
    });
    return readFileSync(output, "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a passing draft covers its exact merge, ignoring the current run and unrelated labels", () => {
  assert.equal(
    reuse({
      runs: [
        {
          ...draft,
          id: 13,
          run_number: 3,
          display_title: "CI for refs/pull/7/merge",
        },
        draft,
        { ...draft, id: 12, run_number: 2, display_title: "Ignored label" },
      ],
    }),
    "passed=true\n",
  );
  assert.equal(reuse({ merge: "new-base" }), "");
  assert.equal(reuse({ runs: [{ ...draft, head_sha: "different" }] }), "");
  assert.equal(
    reuse({ runs: [{ ...draft, pull_requests: [{ number: 8 }] }] }),
    "",
  );
});

test("a later failed run or missing proof keeps both jobs enabled", () => {
  assert.equal(
    reuse({
      runs: [draft, { ...draft, id: 12, run_number: 2, conclusion: "failure" }],
    }),
    "",
  );
  assert.equal(reuse({ jobs: [checks, lintClient, lintWorkspace, gate] }), "");
  assert.equal(reuse({ jobs: [checks, lintClient, benchmark, gate] }), "");
  assert.equal(
    reuse({
      jobs: [
        checks,
        lintClient,
        lintWorkspace,
        benchmark,
        { ...gate, conclusion: "skipped" },
      ],
    }),
    "",
  );
  assert.equal(
    reuse({
      jobs: [
        { ...checks, conclusion: "failure" },
        lintClient,
        lintWorkspace,
        benchmark,
        gate,
      ],
    }),
    "",
  );
  assert.equal(reuse({ unavailable: true }), "");
});
