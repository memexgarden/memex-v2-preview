import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const workflow = await readFile(
  new URL("../.github/workflows/repo-activity.yml", import.meta.url),
  "utf8",
);

test("the workflow runs only for the agreed events", () => {
  const triggers = workflow.slice(
    workflow.indexOf("\non:\n"),
    workflow.indexOf("\npermissions:"),
  );
  assert.equal(
    triggers,
    "\non:\n" +
      "  pull_request_target:\n" +
      "    types: [opened, reopened, closed]\n" +
      "  release:\n" +
      "    types: [published]\n",
  );
});

// `pull_request_target` gives the job the secret. Code from the pull request
// or the release tag must not run in it.
test("the job runs only the script of the default branch", () => {
  assert.match(workflow, /permissions:\n {2}contents: read\n/);
  assert.doesNotMatch(workflow, /\w+: write/);
  assert.equal(workflow.match(/uses: actions\/checkout@/g)?.length, 1);
  assert.match(
    workflow,
    /ref: \$\{\{ github\.event\.repository\.default_branch \}\}\n +persist-credentials: false\n/,
  );
  assert.doesNotMatch(
    workflow,
    /pull_request\.head|github\.head_ref|repository:/,
  );
  assert.match(
    workflow,
    /SLACK_REPO_ACTIVITY_WEBHOOK_URL: \$\{\{ secrets\.SLACK_REPO_ACTIVITY_WEBHOOK_URL \}\}\n +run: node scripts\/repo-activity\.ts\n/,
  );
  assert.deepEqual(
    [...workflow.matchAll(/secrets\.(\w+)/g)].map((match) => match[1]),
    ["SLACK_REPO_ACTIVITY_WEBHOOK_URL"],
  );
});
