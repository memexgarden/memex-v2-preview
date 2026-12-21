import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { decide, type Review } from "./external-review.ts";

const HEAD = "b".repeat(40);
const OLDER = "a".repeat(40);
const maintainers = new Set(["maintainer", "other-maintainer"]);
const isMaintainer = (login: string) => maintainers.has(login);
const review = (login: string, state: string, commit = HEAD): Review => ({
  user: { login },
  state,
  commit_id: commit,
});
const check = (author: string, reviews: Review[]) =>
  decide({ author, head: HEAD, reviews, isMaintainer });

test("a maintainer's own pull request needs no other review", () => {
  assert.deepEqual(check("maintainer", []), {
    passed: true,
    message:
      "maintainer is a maintainer, so the pull request needs no other review.",
  });
});

test("an external pull request needs a maintainer's approval at the head", () => {
  assert.equal(check("contributor", []).passed, false);
  assert.deepEqual(check("contributor", [review("maintainer", "APPROVED")]), {
    passed: true,
    message: `maintainer approved ${HEAD}.`,
  });
});

test("an approval of an earlier commit does not count after a new push", () => {
  const result = check("contributor", [
    review("maintainer", "APPROVED", OLDER),
  ]);
  assert.equal(result.passed, false);
  assert.match(
    result.message,
    /approval of maintainer is for an earlier commit/,
  );
});

test("only a maintainer, not the author, can approve", () => {
  assert.equal(
    check("contributor", [review("helper", "APPROVED")]).passed,
    false,
  );
  assert.equal(
    check("contributor", [review("contributor", "APPROVED")]).passed,
    false,
  );
});

test("a request for changes blocks until its reviewer approves", () => {
  const changes = review("other-maintainer", "CHANGES_REQUESTED");
  assert.deepEqual(
    check("contributor", [review("maintainer", "APPROVED"), changes]),
    { passed: false, message: "other-maintainer requested changes." },
  );
  assert.equal(
    check("contributor", [
      changes,
      review("other-maintainer", "COMMENTED"),
      review("maintainer", "APPROVED"),
    ]).passed,
    false,
  );
  assert.equal(
    check("contributor", [changes, review("other-maintainer", "APPROVED")])
      .passed,
    true,
  );
});

test("a dismissed approval does not count", () => {
  assert.equal(
    check("contributor", [
      review("maintainer", "APPROVED"),
      review("maintainer", "DISMISSED"),
    ]).passed,
    false,
  );
});

test("a bot or a deleted account is not a maintainer", () => {
  assert.equal(check("renovate[bot]", []).passed, false);
  assert.equal(
    check("contributor", [{ user: null, state: "APPROVED", commit_id: HEAD }])
      .passed,
    false,
  );
});

// The token of `pull_request_target` could write if a later edit asked for it,
// and a review runs the file of the pull request.
test("the workflow runs only the script of the default branch with a read token", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/external-review.yml", import.meta.url),
    "utf8",
  );
  assert.match(
    workflow,
    /\non:\n {2}pull_request_target:\n {4}types: \[opened, reopened, synchronize, ready_for_review\]\n {2}pull_request_review:\n {4}types: \[submitted, edited, dismissed\]\n\npermissions:\n {2}contents: read\n {2}pull-requests: read\n\n/,
  );
  assert.doesNotMatch(
    workflow,
    /: write|secrets\.|pull_request\.head|head_ref/,
  );
  assert.equal(workflow.match(/uses: actions\/checkout@/g)?.length, 1);
  assert.match(
    workflow,
    /ref: \$\{\{ github\.event\.repository\.default_branch \}\}\n +persist-credentials: false\n/,
  );
  assert.match(workflow, /name: External review\n +runs-on: ubuntu-latest\n/);
});
