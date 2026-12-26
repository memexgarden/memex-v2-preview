// Run with pnpm run test:scripts. pr:ship and pr:push run the local review and
// the local checks at the same time, and bind each result to the HEAD at
// which it started.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  assertOnlyCheckedHead,
  git,
  pullRequest,
  setup,
  withPull,
} from "./pr-ship-fixture.ts";

const meeting = (t: TestContext) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pr-ship-meet-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { MEET: dir };
};
const count = (calls: string, line: string) =>
  calls.split("\n").filter((entry) => entry === line).length;
const commitPackage = (root: string, scripts: Record<string, string>) => {
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ scripts }) + "\n",
  );
  git(root, "add", ".");
  git(root, "commit", "-m", "Add package");
};

test("ship-all runs the review and the checks at the same time and records both passes", (t) => {
  const x = setup(t);
  const result = x.run("ship-all", { ...withPull, ...meeting(t) });
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /pr-ready-check\.log/);
  const saved = x.record();
  assert.equal(saved.head, git(x.root, "rev-parse", "HEAD"));
  assert.equal(saved.checks.review.status, "passed");
  assert.equal(saved.checks.review.pull, 7);
  assert.equal(saved.checks.check.status, "passed");
  assert.ok(saved.passedInputs.scriptTests, JSON.stringify(saved));
  assert.match(x.calls(), /gh pr ready 7/);
});

test("push-all runs the review and the checks at the same time", (t) => {
  const x = setup(t);
  const result = x.run("push-all", {
    ...withPull,
    ...meeting(t),
    PULLS: pullRequest(false, git(x.root, "rev-parse", "origin/main")),
  });
  assert.equal(result.status, 0, result.output);
  assert.equal(
    git(x.origin, "rev-parse", "feature/trial"),
    git(x.root, "rev-parse", "HEAD"),
  );
});

test("a check failure keeps the review pass, and the next run runs only the checks", (t) => {
  const x = setup(t);
  const failed = x.run("ship-all", {
    ...withPull,
    ...meeting(t),
    FAIL_CHECK: "1",
  });
  assert.equal(failed.status, 1);
  assert.match(failed.output, /A check failed\./);
  assert.match(failed.output, /local CI checks failed.*pr-ready-check\.log/s);
  assert.doesNotMatch(failed.output, /open findings/);
  assert.equal(x.record().checks.review.status, "passed");
  assert.equal(x.record().checks.check, null);
  assert.doesNotMatch(x.calls(), /gh pr ready/);

  const retried = x.run("ship-all", withPull);
  assert.equal(retried.status, 0, retried.output);
  assert.equal(count(x.calls(), "run review:local"), 1, x.calls());
  assert.equal(count(x.calls(), "run ci:checks"), 2, x.calls());
});

test("a review failure keeps the check pass, and the next run runs only the review", (t) => {
  const x = setup(t);
  const failed = x.run("ship-all", {
    ...withPull,
    ...meeting(t),
    REVIEW_STATUS: "1",
  });
  assert.equal(failed.status, 1);
  assert.match(failed.output, /open findings/);
  assert.doesNotMatch(failed.output, /checks failed/);
  assert.equal(x.record().checks.check.status, "passed");
  assert.equal(x.record().checks.review, null);

  const retried = x.run("ship-all", withPull);
  assert.equal(retried.status, 0, retried.output);
  assert.equal(count(x.calls(), "run review:local"), 2, x.calls());
  assert.equal(count(x.calls(), "run ci:checks"), 1, x.calls());
});

test("both failures are reported together", (t) => {
  const x = setup(t);
  const failed = x.run("ship-all", {
    ...meeting(t),
    REVIEW_STATUS: "1",
    FAIL_CHECK: "1",
  });
  assert.equal(failed.status, 1);
  assert.match(failed.output, /open findings/);
  assert.match(failed.output, /local CI checks failed/);
  assert.equal(x.record().checks.review, null);
  assert.equal(x.record().checks.check, null);
});

// No pass may reach a HEAD that the step did not check.
const noPassFor = (x: ReturnType<typeof setup>) => {
  const now = git(x.root, "rev-parse", "HEAD");
  const saved = x.record();
  assert.ok(
    saved.head !== now || (!saved.checks.review && !saved.checks.check),
    JSON.stringify(saved),
  );
  assert.equal(x.run("ship").status, 1);
  assert.equal(git(x.origin, "branch", "--list", "feature/trial"), "");
};

test("a commit during the review and the checks gives the new HEAD no pass", (t) => {
  const x = setup(t);
  const result = x.run("ship-all", {
    ...withPull,
    COMMIT_DURING: "run review:local",
  });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /HEAD or the working tree changed/);
  noPassFor(x);
});

test("the checks do not lock the index, so a commit during them cannot fail", (t) => {
  const x = setup(t);
  const result = x.run("ship-all", {
    ...withPull,
    ...meeting(t),
    STALE_INDEX: "1",
  });
  assert.equal(result.status, 0, result.output);
});

test("a commit or an edit during the checks gives the new HEAD no check pass", (t) => {
  const x = setup(t);
  const committed = x.run("check", { COMMIT_DURING: "run test:app" });
  assert.equal(committed.status, 1);
  assert.match(committed.output, /HEAD or the working tree changed/);
  noPassFor(x);
  assert.doesNotMatch(x.calls(), /test:browser/);

  const edited = setup(t);
  const result = edited.run("check", { EDIT_DURING: "run test:app" });
  assert.equal(result.status, 1);
  assert.match(result.output, /HEAD or the working tree changed/);
  assert.equal(edited.record().checks.check, null);
});

test("a commit during the review alone gives the new HEAD no review pass", (t) => {
  const x = setup(t);
  const result = x.run("review", {
    ...withPull,
    COMMIT_DURING: "run review:local",
  });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /HEAD or the working tree changed/);
  noPassFor(x);
});

test("ship-all runs only the part that has no pass at HEAD, in this process", (t) => {
  const x = setup(t);
  assert.equal(x.run("check").status, 0);
  const reviewOnly = x.run("ship-all", withPull);
  assert.equal(reviewOnly.status, 0, reviewOnly.output);
  assert.doesNotMatch(reviewOnly.output, /pr-ready-check\.log/);
  assert.equal(count(x.calls(), "run ci:checks"), 1);

  const other = setup(t);
  assert.equal(other.run("review", withPull).status, 0);
  const checkOnly = other.run("ship-all", { ...withPull, FAIL_CHECK: "1" });
  assert.equal(checkOnly.status, 1);
  assert.doesNotMatch(checkOnly.output, /pr-ready-check\.log/);
  assert.match(checkOnly.output, /pnpm run ci:checks failed/);
  assert.equal(count(other.calls(), "run review:local"), 1);
});

test("the benchmark REVIEW lines of the checks reach the output", (t) => {
  const x = setup(t);
  commitPackage(x.root, { "ci:local:project": "true" });
  const flag = '{"metric":"commits","change":0.5}';
  const result = x.run("ship-all", { ...withPull, BENCHMARK_FLAG: flag });
  assert.equal(result.status, 0, result.output);
  assert.ok(
    result.output.includes(`[render-benchmark] REVIEW ${flag}`),
    result.output,
  );
});

test("ship-all and push-all keep the HEAD, its review and its checks when main moves without a conflict", (t) => {
  for (const step of ["ship-all", "push-all"]) {
    const x = setup(t);
    const head = git(x.root, "rev-parse", "HEAD");
    const base = git(x.root, "rev-parse", "origin/main");
    const result = x.run(step, {
      ...withPull,
      MOVE_FILE: "main.txt",
      PULLS: pullRequest(false, head),
    });
    assert.equal(result.status, 0, result.output);
    assert.notEqual(git(x.root, "rev-parse", "origin/main"), base);
    assert.equal(git(x.root, "rev-parse", "HEAD"), head);
    assert.equal(git(x.origin, "rev-parse", "feature/trial"), head);
    assert.equal(count(x.calls(), "run review:local"), 1, x.calls());
    assert.equal(x.calls().match(/^run ci:checks/gm)?.length, 1, x.calls());
    // CI accepts the sign-off only for the merge base of the pull request.
    assert.match(x.calls(), new RegExp(`head=${head} base=${base} `));

    const later = x.run(step, { PULLS: pullRequest(false, head) });
    assert.equal(later.status, 0, later.output);
    assert.match(later.output, /no conflict with origin\/main/);
    assert.equal(count(x.calls(), "run review:local"), 1, x.calls());
  }
});

test("ship-all pushes nothing when main moves to a conflict, and the next run merges it", (t) => {
  const x = setup(t);
  writeFileSync(path.join(x.root, "file.txt"), "branch\n");
  git(x.root, "commit", "-am", "Change the file");
  const refused = x.run("ship-all", { ...withPull, MOVE_FILE: "file.txt" });
  assert.equal(refused.status, 1);
  assert.match(refused.output, /conflicts with origin\/main:\nfile\.txt\n/);
  assert.equal(git(x.origin, "branch", "--list", "feature/trial"), "");
  assert.doesNotMatch(x.calls(), /--method POST|gh pr ready/);

  const merged = x.run("ship-all", withPull);
  assert.equal(merged.status, 1);
  assert.match(merged.output, /file\.txt\nResolve the files/);
  assert.ok(git(x.root, "rev-parse", "MERGE_HEAD"));
  assert.equal(count(x.calls(), "run review:local"), 1, x.calls());
});

test("ship never signs off or pushes a commit made during its GitHub calls", (t) => {
  // The first call comes before the sign-off, and the second one posts it.
  for (const COMMIT_GH of ["/issues?", "/comments "]) {
    const x = setup(t);
    const checked = git(x.root, "rev-parse", "HEAD");
    assert.equal(x.run("review", withPull).status, 0);
    assert.equal(x.run("check").status, 0);
    const result = x.run("ship", { COMMIT_GH });
    assertOnlyCheckedHead({
      x,
      result,
      checked,
      refused: COMMIT_GH !== "/comments ",
    });
  }
});

test("push never signs off or pushes a commit made during its GitHub calls", (t) => {
  // The first call comes before the sign-off, and the second one posts it.
  for (const COMMIT_GH of ["/pulls?", "/comments "]) {
    const x = setup(t);
    const checked = git(x.root, "rev-parse", "HEAD");
    assert.equal(x.run("review", withPull).status, 0);
    assert.equal(x.run("check").status, 0);
    const result = x.run("push", {
      COMMIT_GH,
      PULLS: pullRequest(false, "old"),
    });
    assertOnlyCheckedHead({
      x,
      result,
      checked,
      refused: COMMIT_GH !== "/comments ",
    });
  }
});
