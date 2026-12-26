// Run with pnpm run test:scripts. Exercise real Git merges and saved results.
import assert from "node:assert/strict";
import { existsSync, writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { setup } from "./pr-ready-fixture.ts";
test("refuses main and a dirty working tree", (t) => {
  const x = setup(t);
  x.git(x.root, "switch", "main");
  // The script was committed only on the feature branch.
  x.git(x.root, "merge", "feature/trial");
  assert.match(x.run("merge").output, /feature branch/);
  x.git(x.root, "switch", "feature/trial");
  writeFileSync(path.join(x.root, "dirty"), "x");
  assert.equal(x.run("merge").status, 1);
});
test("merge keeps the branch when main moved without a conflict, and keeps conflicts for the person to resolve", (t) => {
  const x = setup(t);
  const before = x.git(x.root, "rev-parse", "HEAD");
  x.commit(x.upstream, "new", "new");
  x.git(x.upstream, "push", "origin", "main");
  assert.equal(x.run("merge").status, 0);
  assert.equal(x.git(x.root, "rev-parse", "HEAD"), before);
  x.commit(x.root, "file.txt", "feature\n");
  x.commit(x.upstream, "file.txt", "main\n");
  x.git(x.upstream, "push", "origin", "main");
  const result = x.run("merge");
  assert.equal(result.status, 1);
  assert.match(result.output, /file.txt/);
  assert.ok(x.git(x.root, "rev-parse", "MERGE_HEAD"));
  assert.match(x.run("merge").output, /git commit --no-edit/);
});
test("draft preparation reports local checks without requiring remote evidence", (t) => {
  const x = setup(t);
  x.commit(x.root, "server/change", "x");
  assert.equal(x.run("draft").status, 0);
  assert.equal(x.record().checks.review.status, "passed");
  assert.equal(x.record().checks.check.status, "passed");
  const result = x.run("report-local");
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Checks at [a-f0-9]{12}/);
  assert.match(result.output, /review:local`: passed/);
  assert.match(result.output, /ci:checks`: passed/);
  assert.match(result.output, /test:app`: passed/);
  assert.match(result.output, /test:browser --forbid-only`: passed/);
  assert.match(result.output, /test:live-start`: passed/);
  assert.match(result.output, /Ready to ship with `pnpm run pr:ship`/);
  // The review runs during the checks, so its place in the calls can change.
  assert.deepEqual(readFileSync(x.calls, "utf8").split("\n").toSorted(), [
    "",
    "run ci:checks",
    "run review:local",
    "run test:app",
    "run test:browser --forbid-only",
    "run test:live-start",
  ]);
  assert.throws(() => readFileSync(x.ghCalls), { code: "ENOENT" });
  assert.equal(x.run("report").status, 1);
  x.commit(x.root, "server/change", "y");
  assert.equal(x.run("report").status, 1);
});
test("draft runs the review during the checks and keeps its pass when a check fails", (t) => {
  const x = setup(t);
  const result = x.run("draft", { FAIL_CHECK: "1" });
  assert.equal(result.status, 1);
  assert.match(result.output, /local CI checks failed/);
  assert.deepEqual(readFileSync(x.calls, "utf8").split("\n").toSorted(), [
    "",
    "run ci:checks",
    "run review:local",
  ]);
  assert.equal(x.record().checks.review.status, "passed");
  assert.equal(x.record().checks.check, null);
  assert.equal(x.run("report-local").status, 1);
});
test("review-if-needed waits for review and records only a successful retry", (t) => {
  const x = setup(t);
  const failed = x.run("review-if-needed", { REVIEW_STATUS: "1" });
  assert.equal(failed.status, 1, failed.output);
  assert.match(failed.output, /open findings/);
  assert.equal(x.record().checks.review, null);
  const retry = x.run("review-if-needed");
  assert.equal(retry.status, 0, retry.output);
  assert.equal(x.record().checks.review.status, "passed");
  assert.equal(x.record().head, x.git(x.root, "rev-parse", "HEAD"));
});

test("report-local needs a local review of the head", (t) => {
  const x = setup(t);
  assert.equal(x.run("check").status, 0);
  const result = x.run("report-local");
  assert.equal(result.status, 1);
  assert.match(result.output, /Run the review step first/);
});
test("consumes named source-head evidence on a draft without confusing the merge SHA", (context) => {
  const fixture = setup(context);
  assert.equal(fixture.run("check").status, 0);
  fixture.publish();
  const result = fixture.run("browser");
  assert.equal(result.status, 0, result.output);
  assert.equal(
    fixture.record().checks.evidence.sourceHead,
    fixture.git(fixture.root, "rev-parse", "HEAD"),
  );
  assert.equal(fixture.record().checks.evidence.runId, 11);
  assert.equal(fixture.run("report").status, 0);
  assert.equal(
    readFileSync(fixture.calls, "utf8"),
    "run ci:checks\nrun test:app\nrun test:browser --forbid-only\nrun test:live-start\n",
  );
  assert.ok(
    readFileSync(fixture.ghCalls, "utf8")
      .split("\n")
      .filter(Boolean)
      .every((call) => call.startsWith("api --method GET ")),
  );
});

for (const conclusion of [
  "failure",
  "cancelled",
  "skipped",
  "neutral",
  "timed_out",
  "action_required",
]) {
  test(`refuses ${conclusion} evidence and clears a previous pass`, (context) => {
    const fixture = setup(context);
    fixture.publish();
    assert.equal(fixture.run("evidence").status, 0);
    const result = JSON.parse(readFileSync(fixture.jobs, "utf8"));
    result.jobs[0].conclusion = conclusion;
    writeFileSync(fixture.jobs, JSON.stringify(result));
    const refused = fixture.run("evidence");
    assert.equal(refused.status, 1);
    assert.match(refused.output, /failed or blocked/);
    assert.equal(fixture.record().checks.evidence, null);
  });
}

test("refuses pending, absent, and stale evidence, including an unpublished new head", (context) => {
  const fixture = setup(context);
  const refused = (state: string) => {
    const result = fixture.run("evidence");
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, new RegExp(state));
    assert.equal(fixture.record().checks.evidence, null);
  };
  fixture.publish();
  const result = JSON.parse(readFileSync(fixture.jobs, "utf8"));
  result.jobs[0].status = "in_progress";
  writeFileSync(fixture.jobs, JSON.stringify(result));
  refused("pending");
  writeFileSync(fixture.jobs, JSON.stringify({ jobs: [] }));
  refused("pending");
  fixture.publish();
  const oldJobs = readFileSync(fixture.jobs, "utf8");
  fixture.commit(fixture.root, "server/change", "new head");
  refused("stale");
  fixture.publish();
  writeFileSync(fixture.jobs, oldJobs);
  refused("stale");
  writeFileSync(fixture.runs, JSON.stringify({ workflow_runs: [] }));
  refused("pending");
});

test("authentication failure cannot authorize ship", (context) => {
  const fixture = setup(context);
  fixture.publish();
  assert.equal(fixture.run("check").status, 0);
  assert.equal(fixture.run("review").status, 0);
  const result = fixture.run("ship", { FAIL_GH: "1" });
  assert.equal(result.status, 1);
  assert.match(result.output, /blocked/);
  assert.doesNotMatch(
    existsSync(fixture.ghCalls) ? readFileSync(fixture.ghCalls, "utf8") : "",
    /pr ready/,
  );
});

test("a failed latest PR run cannot borrow an earlier successful run", (context) => {
  const fixture = setup(context);
  fixture.publish();
  const { workflow_runs: runs } = JSON.parse(
    readFileSync(fixture.runs, "utf8"),
  );
  writeFileSync(
    fixture.runs,
    JSON.stringify({
      workflow_runs: [runs[0], { ...runs[0], id: 12, run_number: 13 }],
    }),
  );
  const result = JSON.parse(readFileSync(fixture.jobs, "utf8"));
  result.jobs[0].conclusion = "failure";
  writeFileSync(fixture.jobs, JSON.stringify(result));
  assert.equal(fixture.run("evidence").status, 1);
  assert.match(
    readFileSync(fixture.ghCalls, "utf8"),
    /actions\/runs\/12\/jobs/,
  );
  assert.doesNotMatch(
    readFileSync(fixture.ghCalls, "utf8"),
    /actions\/runs\/11\/jobs/,
  );
});

test("only explicit ship marks a draft ready after local review and checks", (context) => {
  const fixture = setup(context);
  fixture.publish();
  assert.equal(fixture.run("check").status, 0);
  assert.equal(fixture.run("review").status, 0);
  assert.doesNotMatch(
    existsSync(fixture.ghCalls) ? readFileSync(fixture.ghCalls, "utf8") : "",
    /pr ready/,
  );
  const result = fixture.run("ship");
  assert.equal(result.status, 0, result.output);
  assert.match(readFileSync(fixture.ghCalls, "utf8"), /pr ready 1/);
});
test("report refuses an earlier pass after a failed run at the same commit", (t) => {
  const x = setup(t);
  x.commit(x.root, "server/change", "x");
  assert.equal(x.run("check").status, 0);
  x.publish();
  assert.equal(x.run("evidence").status, 0);
  assert.equal(x.run("check", { FAIL_CHECK: "1" }).status, 1);
  assert.equal(x.run("report").status, 1);
});
test("all stops at a failed check", (t) => {
  const x = setup(t);
  x.commit(x.root, "client/src/features/core/ui/routes.tsx", "change");
  assert.equal(x.run("all", { FAIL_CHECK: "1" }).status, 1);
  assert.equal(readFileSync(x.calls, "utf8"), "run ci:checks\n");
});
test("surfaces open scheduled black box failure issues without blocking evidence", (t) => {
  const x = setup(t);
  x.publish();
  const result = x.run("evidence", {
    OPEN_ISSUES: JSON.stringify([
      { number: 99, html_url: "https://github.com/example/project/issues/99" },
    ]),
  });
  assert.equal(result.status, 0, result.output);
  assert.match(
    result.output,
    /Warning: The scheduled black box suite is failing on main \(#99/,
  );
});

test("a run that skipped the browser job for a passed head uses the pass of an earlier run", (t) => {
  const x = setup(t);
  x.publish();
  const { workflow_runs: runs } = JSON.parse(readFileSync(x.runs, "utf8"));
  writeFileSync(
    x.runs,
    JSON.stringify({
      workflow_runs: [runs[0], { ...runs[0], id: 12, run_number: 13 }],
    }),
  );
  const skipped = JSON.parse(readFileSync(x.jobs, "utf8"));
  skipped.jobs[0].conclusion = "skipped";
  writeFileSync(`${x.jobs}.12`, JSON.stringify(skipped));
  const result = x.run("evidence");
  assert.equal(result.status, 0, result.output);
  assert.equal(x.record().checks.evidence.runId, 11);
  // Without an earlier pass or a passed CI aggregation job, a skip is not evidence.
  writeFileSync(x.jobs, JSON.stringify(skipped));
  const refused = x.run("evidence");
  assert.equal(refused.status, 1);
  assert.match(refused.output, /failed or blocked: .* is skipped/);

  const skippedWhileRunning = {
    jobs: [
      ...skipped.jobs,
      { name: "CI passed", status: "in_progress", conclusion: null },
    ],
  };
  writeFileSync(`${x.jobs}.12`, JSON.stringify(skippedWhileRunning));
  writeFileSync(x.jobs, JSON.stringify(skippedWhileRunning));
  const pendingAggregate = x.run("evidence");
  assert.equal(pendingAggregate.status, 1);
  assert.match(pendingAggregate.output, /pending/);

  const skippedWithAggregate = {
    jobs: [
      ...skipped.jobs,
      { name: "CI passed", status: "completed", conclusion: "success" },
    ],
  };
  writeFileSync(`${x.jobs}.12`, JSON.stringify(skippedWithAggregate));
  writeFileSync(x.jobs, JSON.stringify(skippedWithAggregate));
  const cached = x.run("evidence");
  assert.equal(cached.status, 0, cached.output);
  assert.equal(x.record().checks.evidence.runId, 12);
});
test("a newer run with no browser job yet stays pending, also after an earlier pass", (t) => {
  const x = setup(t);
  x.publish();
  const { workflow_runs: runs } = JSON.parse(readFileSync(x.runs, "utf8"));
  writeFileSync(
    x.runs,
    JSON.stringify({
      workflow_runs: [runs[0], { ...runs[0], id: 12, run_number: 13 }],
    }),
  );
  writeFileSync(`${x.jobs}.12`, JSON.stringify({ jobs: [] }));
  const result = x.run("evidence");
  assert.equal(result.status, 1);
  assert.match(result.output, /pending/);
  assert.doesNotMatch(readFileSync(x.ghCalls, "utf8"), /runs\/11\/jobs/);
});

// GitHub does not resolve the expression in the name of a skipped job.
const skipped = (headSha: string) =>
  JSON.stringify({
    jobs: [
      {
        name: "Browser tests and live start (${{ (github.event.pull_request.head.sha || github.sha) }})",
        status: "completed",
        conclusion: "skipped",
        head_sha: headSha,
      },
    ],
  });
test("a skipped browser job with an unresolved name uses the pass of an earlier run of the head", (t) => {
  const x = setup(t);
  x.publish();
  const sourceHead = x.git(x.root, "rev-parse", "HEAD");
  const { workflow_runs: runs } = JSON.parse(readFileSync(x.runs, "utf8"));
  writeFileSync(
    x.runs,
    JSON.stringify({
      workflow_runs: [runs[0], { ...runs[0], id: 12, run_number: 13 }],
    }),
  );
  writeFileSync(`${x.jobs}.12`, skipped(sourceHead));
  const result = x.run("evidence");
  assert.equal(result.status, 0, result.output);
  assert.equal(x.record().checks.evidence.runId, 11);
  writeFileSync(`${x.jobs}.12`, skipped("f".repeat(40)));
  assert.equal(x.run("evidence").status, 1);
});
