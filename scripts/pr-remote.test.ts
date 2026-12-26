import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  assertOnlyCheckedHead,
  git,
  setup,
  pullRequest,
  withPull,
} from "./pr-ship-fixture.ts";

function draft(root: string) {
  const head = git(root, "rev-parse", "HEAD");
  return {
    ...withPull,
    PULLS: JSON.stringify([
      {
        ...JSON.parse(pullRequest(true, head))[0],
        labels: [{ name: "remote-babysit" }],
      },
    ]),
    RUNS: JSON.stringify({
      workflow_runs: [
        {
          id: 11,
          display_title: "Draft CI",
          head_sha: head,
          run_number: 1,
          pull_requests: [{ number: 7 }],
        },
      ],
    }),
    JOBS: JSON.stringify({
      jobs: [{ name: "CI passed", status: "completed", conclusion: "success" }],
    }),
  };
}

function addProjectCheck(root: string) {
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ scripts: { "ci:local:project": "benchmark" } }),
  );
  git(root, "add", "package.json");
  git(root, "commit", "-m", "Add benchmark");

  // Give the fixture's project script the same rendezvous as ci:checks.
  const pnpm = path.join(root, "../bin/pnpm");
  const review = 'if [ "$*" = "run review:local" ]; then';
  writeFileSync(
    pnpm,
    readFileSync(pnpm, "utf8").replace(
      review,
      `
if [ "$*" = "run ci:local:project" ]; then
  meet check review
elif [ "$*" = "run review:local" ]; then
  meet review check
fi
if [ -n "$FAIL_FIRST" ]; then
  if [ "$*" = "$FAIL_FIRST" ]; then
    echo "Failure in $*"
    exit 1
  fi
  sleep 3
  echo "Unexpected completion" >> "$CALLS"
fi
if [ "$*" = "$FAIL_AFTER_PASS" ]; then
  i=0
  until grep -q '"status": "passed"' .git/pr-ready.json 2>/dev/null; do
    i=$((i + 1))
    [ "$i" -gt 100 ] && exit 3
    sleep 0.05
  done
  echo "Failure in $*"
  exit 1
fi
${review}`,
    ),
  );
}

test("the first push runs both local steps together and reuses both after waiting for draft CI", (t) => {
  const x = setup(t);
  addProjectCheck(x.root);
  const input = draft(x.root);
  const dir = path.join(x.root, ".git");
  writeFileSync(path.join(dir, "1"), pullRequest(true, "old"));
  const result = x.run("ship-all --remote", {
    ...input,
    PULLS_SEQ: dir,
    MEET: dir,
    BENCHMARK_FLAG: "slower",
    JOBS: input.JOBS.replace("completed", "in_progress"),
  });
  assert.equal(result.status, 2, result.output);
  assert.match(result.output, /\[render-benchmark\] REVIEW slower/);
  assert.match(
    x.calls(),
    /labels\[\]=remote-babysit[\s\S]*run review:local[\s\S]*head_sha=/,
  );
  assert.match(
    x.calls(),
    /labels\[\]=remote-babysit[\s\S]*run ci:local:project[\s\S]*head_sha=/,
  );
  assert.equal(
    git(x.origin, "rev-parse", "feature/trial"),
    git(x.root, "rev-parse", "HEAD"),
  );
  assert.doesNotMatch(x.calls(), /agent-review-local-pass|gh pr ready/);
  assert.equal(x.record().checks.check, undefined);
  const done = x.run("ship-all --remote", input);
  assert.equal(done.status, 0, done.output);
  assert.deepEqual(
    x
      .calls()
      .match(/^run .*$/gm)
      ?.toSorted(),
    ["run ci:local:project", "run review:local"],
  );
  assert.match(x.calls(), /agent-review-local-pass[\s\S]*gh pr ready 7/);

  git(x.root, "commit", "--allow-empty", "-m", "New head");
  assert.equal(x.run("ship-all --remote", draft(x.root)).status, 0);
  assert.equal(x.calls().match(/^run ci:local:project$/gm)?.length, 2);
  assert.equal(x.calls().match(/^run review:local$/gm)?.length, 2);
});

test("a local failure stops before the draft CI lookup and keeps the other pass", (t) => {
  for (const step of ["run ci:local:project", "run review:local"]) {
    const x = setup(t);
    addProjectCheck(x.root);
    const input = draft(x.root);
    const result = x.run("ship-all --remote", {
      ...input,
      PULLS: pullRequest(true, "old"),
      FAIL_AFTER_PASS: step,
    });
    assert.equal(result.status, 1, result.output);
    assert.ok(result.output.includes("Failure in " + step), result.output);
    assert.doesNotMatch(
      x.calls(),
      /ci.yml\/runs|agent-review-local-pass|gh pr ready/,
    );
    const done = x.run("ship-all --remote", input);
    assert.equal(done.status, 0, done.output);
    assert.deepEqual(
      x
        .calls()
        .match(/^run .*$/gm)
        ?.toSorted(),
      ["run ci:local:project", "run review:local", step].toSorted(),
    );
  }
});

test("either local failure cancels unfinished work without waiting for draft CI", (t) => {
  for (const step of ["run ci:local:project", "run review:local"]) {
    const x = setup(t);
    addProjectCheck(x.root);
    const result = x.run("ship-all --remote", {
      ...draft(x.root),
      FAIL_FIRST: step,
      MEET: path.join(x.root, ".git"),
    });
    assert.equal(result.status, 1, result.output);
    assert.ok(result.output.includes("Failure in " + step), result.output);
    assert.doesNotMatch(
      x.calls(),
      /Unexpected completion|ci.yml\/runs|gh pr ready/,
    );
    assert.ok(!x.record().checks.project && !x.record().checks.review);
  }
});

test("a commit or edit during project checks cannot sign off or pass a new state", (t) => {
  for (const change of ["COMMIT_DURING", "EDIT_DURING"]) {
    const x = setup(t);
    addProjectCheck(x.root);
    const input = draft(x.root);
    const result = x.run("ship-all --remote", {
      ...input,
      [change]: "run ci:local:project",
    });
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /HEAD or the working tree changed/);
    assert.doesNotMatch(x.calls(), /agent-review-local-pass|gh pr ready/);
    if (existsSync(path.join(x.root, ".git/pr-ready.json"))) {
      assert.ok(!x.record().checks.project);
      assert.equal(x.record().head, JSON.parse(input.PULLS)[0].head.sha);
    }
  }
});

test("remote readiness requires a current successful aggregate", (t) => {
  const x = setup(t);
  const input = draft(x.root);
  for (const patch of [
    { RUNS: input.RUNS.replace(git(x.root, "rev-parse", "HEAD"), "stale") },
    { JOBS: input.JOBS.replace("completed", "in_progress") },
    { RUNS: input.RUNS.replace("Draft CI", "Other") },
  ]) {
    assert.equal(x.run("ship-all --remote", { ...input, ...patch }).status, 2);
  }
  for (const state of ["failure", "cancelled", "skipped"]) {
    const JOBS = input.JOBS.replace("success", state);
    assert.equal(x.run("ship-all --remote", { ...input, JOBS }).status, 1);
  }
  assert.equal(x.calls().match(/^run review:local$/gm)?.length, 1);
  assert.doesNotMatch(x.calls(), /agent-review-local-pass|gh pr ready/);
});
test("remote publication reviews locally and requires sign-off before readiness", (t) => {
  const x = setup(t);
  const input = draft(x.root);
  assert.equal(
    x.run("ship-all --remote", { ...input, REVIEW_STATUS: "1" }).status,
    1,
  );
  assert.equal(
    x.run("ship-all --remote", { ...input, FAIL_POST: "1" }).status,
    1,
  );
  assert.doesNotMatch(x.calls(), /gh pr ready/);
  const result = x.run("ship-all --remote", input);
  assert.equal(result.status, 0, result.output);
  assert.match(
    x.calls(),
    /run review:local[\s\S]*jobs\?[\s\S]*agent-review-local-pass[\s\S]*gh pr ready 7/,
  );
  assert.doesNotMatch(x.calls(), /run ci:checks|run test:/);
});

test("remote publication never signs off a commit made during its GitHub calls", (t) => {
  // The second read of the jobs comes after the last check of HEAD.
  for (const during of [
    { COMMIT_GH: "/jobs?", COMMIT_GH_CALL: "2" },
    { COMMIT_GH: "/comments " },
  ]) {
    const x = setup(t);
    const checked = git(x.root, "rev-parse", "HEAD");
    git(x.root, "push", "origin", "HEAD:refs/heads/feature/trial");
    const result = x.run("ship-all --remote", { ...draft(x.root), ...during });
    assertOnlyCheckedHead({
      x,
      result,
      checked,
      refused: during.COMMIT_GH === "/jobs?",
      published: checked,
    });
    assert.equal(
      /gh pr ready 7/.test(x.calls()),
      during.COMMIT_GH === "/comments ",
    );
  }
});

test("only a public repository with active draft CI selects hosted checks", (t) => {
  const x = setup(t);
  const mode = (extra: NodeJS.ProcessEnv) => {
    const result = x.run("mode", extra);
    assert.equal(result.status, 0, result.output);
    return result.output.trim();
  };
  assert.equal(mode({ VISIBILITY: "PUBLIC" }), "local");
  x.addDraftCI();
  assert.equal(mode({ VISIBILITY: "PUBLIC" }), "remote");
  for (const extra of [
    { VISIBILITY: "PRIVATE" },
    { VISIBILITY: "INTERNAL" },
    { VISIBILITY: "" },
    { VISIBILITY: "OTHER" },
    { VISIBILITY: "PUBLIC", FAIL_VISIBILITY: "1" },
    { VISIBILITY: "PUBLIC", CI_STATE: "disabled_manually" },
    { VISIBILITY: "PUBLIC", CI_STATE: "" },
  ]) {
    assert.equal(mode(extra), "local", JSON.stringify(extra));
  }
  // A comment about the label does not make drafts run the workflow.
  const file = path.join(x.root, ".github/workflows/ci.yml");
  const workflow = readFileSync(file, "utf8");
  for (const name of ["CI", "CI # 'remote-babysit' selects 'Draft CI'"]) {
    writeFileSync(
      file,
      workflow.replace(/^run-name:.*$/m, `run-name: ${name}`),
    );
    assert.equal(mode({ VISIBILITY: "PUBLIC" }), "local", name);
  }
  git(x.root, "remote", "set-url", "origin", "git@example.test:acme/app.git");
  git(x.root, "checkout", "--", ".github");
  assert.equal(mode({ VISIBILITY: "PUBLIC" }), "local");
});

test("the first publication uses the selected checks", (t) => {
  const x = setup(t);
  x.addDraftCI();
  const PULLS = pullRequest(true, "old");
  const hosted = x.run("ship-all", {
    ...withPull,
    PULLS,
    VISIBILITY: "PUBLIC",
  });
  assert.equal(hosted.status, 2, hosted.output);
  assert.match(hosted.output, /Use --local/);
  assert.match(x.calls(), /labels\[\]=remote-babysit/);
  assert.match(x.calls(), /run review:local/);
  assert.doesNotMatch(x.calls(), /run ci:checks|gh pr ready/);
  const again = x.run("ship-all", {
    PULLS: pullRequest(false, "old"),
    VISIBILITY: "PUBLIC",
  });
  assert.equal(again.status, 1);
  assert.match(again.output, /requires a draft.*Use --local/);
  const done = x.run("ship-all", { ...draft(x.root), VISIBILITY: "PUBLIC" });
  assert.equal(done.status, 0, done.output);
  assert.match(x.calls(), /agent-review-local-pass[\s\S]*gh pr ready 7/);
  assert.doesNotMatch(x.calls(), /run ci:checks/);
});

test("an update of a ready pull request uses the selected checks", (t) => {
  const x = setup(t);
  x.addDraftCI();
  const ready = {
    ...withPull,
    PULLS: pullRequest(false, "old"),
  };
  const local = x.run("push-all", { ...ready, VISIBILITY: "PRIVATE" });
  assert.equal(local.status, 0, local.output);
  assert.match(x.calls(), /run ci:checks/);
  assert.doesNotMatch(x.calls(), /--undo|remote-babysit/);
  const dir = path.join(x.root, ".git");
  writeFileSync(path.join(dir, "1"), ready.PULLS);
  const hosted = x.run("push-all", {
    VISIBILITY: "PUBLIC",
    PULLS: pullRequest(true, "old"),
    PULLS_SEQ: dir,
  });
  assert.equal(hosted.status, 2, hosted.output);
  assert.match(x.calls(), /gh pr ready 7 --undo[\s\S]*remote-babysit/);
});

test("an explicit choice wins and local publication adds no label", (t) => {
  const x = setup(t);
  x.addDraftCI();
  const local = x.run("ship-all --local", {
    ...withPull,
    VISIBILITY: "PUBLIC",
  });
  assert.equal(local.status, 0, local.output);
  assert.match(x.calls(), /run ci:checks/);
  assert.doesNotMatch(x.calls(), /remote-babysit|repo view/);
  const remote = x.run("ship-all --remote", {
    PULLS: pullRequest(true, "old"),
    VISIBILITY: "PRIVATE",
  });
  assert.equal(remote.status, 2, remote.output);
  assert.match(x.calls(), /labels\[\]=remote-babysit/);
  assert.doesNotMatch(x.calls(), /repo view/);
  for (const step of [
    "ship-all --other",
    "ship-all --local --remote",
    "mode --remote",
    "check --local",
  ]) {
    assert.match(x.run(step).output, /Use one of --local or --remote/);
  }
});

test("a changed description blocks remote publication", (t) => {
  const x = setup(t);
  const input = draft(x.root);
  const result = x.run("ship-all --remote", {
    ...input,
    PULLS: input.PULLS.replace("The reason.", "Edited"),
  });
  assert.equal(result.status, 1);
  assert.doesNotMatch(x.calls(), /agent-review-local-pass|gh pr ready/);
});
test("remote publication stops only when main moves to a conflict during the review", (t) => {
  for (const file of ["main.txt", "file.txt"]) {
    const x = setup(t);
    writeFileSync(path.join(x.root, "file.txt"), "branch\n");
    git(x.root, "commit", "-am", "Change the file");
    const result = x.run("ship-all --remote", {
      ...draft(x.root),
      MOVE_FILE: file,
      MOVE_DURING: "run review:local",
    });
    if (file === "main.txt") {
      assert.equal(result.status, 0, result.output);
      assert.match(x.calls(), /gh pr ready 7/);
    } else {
      assert.equal(result.status, 1);
      assert.match(result.output, /conflicts with origin\/main:\nfile\.txt/);
      assert.doesNotMatch(x.calls(), /--method POST|gh pr ready/);
    }
  }
});

test("a ready update requires confirmed draft status before pushing", (t) => {
  const x = setup(t);
  const result = x.run("push-all --remote", {
    PULLS: pullRequest(false, "old"),
  });
  assert.equal(result.status, 1);
  assert.match(x.calls(), /gh pr ready 7 --undo/);
  assert.equal(git(x.origin, "branch", "--list", "feature/trial"), "");
  assert.doesNotMatch(x.calls(), /run review|agent-review-local-pass/);
});

test("a ready fix returns to draft and completes in one call when draft CI passes during local work", (t) => {
  const x = setup(t);
  const old = git(x.root, "rev-parse", "HEAD");
  addProjectCheck(x.root);
  const input = draft(x.root);
  const dir = path.join(x.root, ".git");
  writeFileSync(path.join(dir, "1"), pullRequest(false, old));
  writeFileSync(
    path.join(dir, "2"),
    input.PULLS.replace(git(x.root, "rev-parse", "HEAD"), old),
  );
  const result = x.run("push-all --remote", {
    ...input,
    PULLS_SEQ: dir,
    MEET: dir,
  });
  assert.equal(result.status, 0, result.output);
  assert.match(
    x.calls(),
    /gh pr ready 7 --undo[\s\S]*run review:local[\s\S]*agent-review-local-pass[\s\S]*gh pr ready 7/,
  );
  assert.equal(
    git(x.origin, "rev-parse", "feature/trial"),
    git(x.root, "rev-parse", "HEAD"),
  );
});

test("an explicitly skipped render benchmark is not cached as a project pass", (t) => {
  const x = setup(t);
  addProjectCheck(x.root);
  const input = draft(x.root);
  const first = x.run("ship-all --remote", {
    ...input,
    JOBS: input.JOBS.replace("completed", "in_progress"),
    RENDER_BENCHMARK: "skip",
  });
  assert.equal(first.status, 2, first.output);
  assert.equal(x.record().checks.project, undefined);
  assert.equal(x.calls().match(/^run ci:local:project$/gm)?.length, 1);
  assert.equal(x.calls().match(/^run review:local$/gm)?.length, 1);
  const second = x.run("ship-all --remote", input);
  assert.equal(second.status, 0, second.output);
  assert.equal(x.calls().match(/^run ci:local:project$/gm)?.length, 2);
  assert.equal(x.calls().match(/^run review:local$/gm)?.length, 1);
});
