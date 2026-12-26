import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  localPassBody,
  pullTextHash,
  type LocalReviewResult,
} from "./agent-review-local-pass.ts";
import {
  blackBoxCoverageLine,
  HOSTED_ONLY_REASON,
  readSavedRecord,
  runLocalCiCheck,
  waitForDraftPush,
  warnOpenBlackBoxFailure,
  type CheckRecord,
  type PassedHeads,
  type PassedInputs,
  type ReviewResult,
} from "./pr-ready-checks.ts";
import { evidence } from "./pr-ready-evidence.ts";
import {
  clean,
  command,
  conflictsWithMain,
  containsMain,
  head,
  recordAt,
  recordFile,
  recordOfHead,
  requireNoConflict,
  requireUnchanged,
  root,
} from "./pr-ready-state.ts";
import {
  repository,
  pullsRoute,
  openPull,
  publishedPull,
  remoteShip,
  mode,
  type Pull,
} from "./pr-remote.ts";
import { fail, git } from "./template-files.ts";

const resolveMessage =
  "Resolve the files, run git add on them, then git commit --no-edit. Run the merge step again.";
function run(args: string[]) {
  const result = spawnSync("pnpm", args, { stdio: "inherit" });
  if (result.error || result.status !== 0) {
    fail(`pnpm ${args.join(" ")} failed.`);
  }
}
function merge() {
  const branch = command("branch", "--show-current").stdout;
  if (!branch || branch === "main") {
    fail("Use a feature branch. HEAD must not be detached or on main.");
  }
  if (
    git({
      root,
      args: ["rev-parse", "-q", "--verify", "MERGE_HEAD"],
      allowFailure: true,
    }).status === 0
  ) {
    fail(resolveMessage);
  }
  clean();
  command("fetch", "origin", "main");
  if (containsMain()) {
    console.log("The branch has origin/main already.");
    return;
  }
  if (conflictsWithMain().length === 0) {
    console.log(
      "The branch has no conflict with origin/main, so it keeps its base.",
    );
    return;
  }
  const result = git({
    root,
    args: ["merge", "--no-edit", "origin/main"],
    allowFailure: true,
  });
  if (result.status !== 0) {
    fail(
      `${result.stderr}\n${command("diff", "--name-only", "--diff-filter=U").stdout}\n${resolveMessage}`,
    );
  }
  console.log(result.stdout);
}
function check() {
  clean();
  const sourceHead = head();
  // A concurrent run gives the HEAD at which it started. The commands of the
  // checks must not get it: a test of this script runs it in another project.
  const expected = process.env.PR_READY_HEAD;
  delete process.env.PR_READY_HEAD;
  if (expected) {
    requireUnchanged(expected);
  }
  const saved = readSavedRecord(recordFile());
  // An explicit rerun on a HEAD that already passed re-verifies against its
  // base; a new commit or retry after failure reuses earlier passes.
  const reuse = saved && (saved.head !== sourceHead || !saved.checks.check);
  const reusable: PassedInputs = reuse ? { ...saved.passedInputs } : {};
  const reusableHeads: PassedHeads = reuse ? { ...saved.passedHeads } : {};
  const save = (
    result: CheckRecord["checks"]["check"],
    passedInputs: PassedInputs,
    passedHeads: PassedHeads,
  ) =>
    recordAt({ sourceHead, name: "check", result, passedInputs, passedHeads });
  save(null, reusable, reusableHeads);
  const result = runLocalCiCheck({
    root,
    head: sourceHead,
    reusable,
    reusableHeads,
    runPnpm: run,
    onProgress: (passedInputs, passedHeads) => {
      requireUnchanged(sourceHead);
      save(null, passedInputs, passedHeads);
    },
  });
  requireUnchanged(sourceHead);
  save(
    {
      status: "passed",
      commands: result.commands,
      ...(result.skipped.length > 0 && { skipped: result.skipped }),
      ...(result.hostedOnly.length > 0 && { hostedOnly: result.hostedOnly }),
    },
    result.passedInputs,
    result.passedHeads,
  );
}
function localRecord() {
  clean();
  requireNoConflict();
  const file = command("rev-parse", "--git-path", "pr-ready.json").stdout;
  if (!existsSync(file)) {
    fail("Run check first. No check record exists.");
  }
  const value = JSON.parse(readFileSync(file, "utf8")) as CheckRecord;
  if (value.head !== head()) {
    fail("HEAD changed. Run check again.");
  }
  if (!value.checks.check) {
    fail("Run check first.");
  }
  return value;
}
function reportLocal() {
  const saved = localRecord();
  if (!saved.checks.review) {
    fail("Run the review step first. It has no pass for this commit.");
  }
  const checkLines = saved.checks.check?.commands?.length
    ? [
        ...saved.checks.check.commands.map((cmd) => `- \`${cmd}\`: passed`),
        ...(saved.checks.check.skipped ?? []).map(
          (cmd) => `- \`${cmd}\`: skipped (unchanged inputs)`,
        ),
        ...(saved.checks.check.hostedOnly ?? []).map(
          (cmd) => `- \`${cmd}\`: skipped (${HOSTED_ONLY_REASON})`,
        ),
      ].join("\n")
    : "- local CI checks: passed";
  console.log(
    `Checks at ${head().slice(0, 12)}, on base ${command("merge-base", "HEAD", "origin/main").stdout.slice(0, 12)}, with no conflict with origin/main (${command("rev-parse", "origin/main").stdout.slice(0, 12)}):\n- \`pnpm run review:local\`: passed\n${checkLines}${blackBoxCoverageLine(root)}\n- Ready to ship with \`pnpm run pr:ship\` (CI runs Checks, Tests, and Browser tests and live start once ready).`,
  );
}
function report() {
  localRecord();
  evidence();
  console.log(
    `Checks and remote browser evidence passed at source HEAD ${head()}.${blackBoxCoverageLine(root)}`,
  );
}
function review() {
  clean();
  const sourceHead = head();
  recordAt({ sourceHead, name: "review", result: null });
  const passed = runReview(sourceHead);
  if (typeof passed === "string") {
    fail(passed);
  }
  requireUnchanged(sourceHead);
  recordAt({ sourceHead, name: "review", result: passed });
}
// Gives the result of a passed review, or the reason of a failure.
function runReview(sourceHead: string): ReviewResult | string {
  const resultFile = command(
    "rev-parse",
    "--git-path",
    "agent-review-local-result.json",
  ).stdout;
  rmSync(resultFile, { force: true });
  const result = spawnSync("pnpm", ["run", "review:local"], {
    stdio: "inherit",
    env: { ...process.env, AGENT_REVIEW_RESULT: path.resolve(resultFile) },
  });
  if (result.status === 1) {
    return "The local review has open findings. Fix them, commit, and run the step again.";
  } else if (result.status !== 0) {
    return "The local review did not finish. Read its output, then run the step again.";
  }
  const local = existsSync(resultFile)
    ? (JSON.parse(readFileSync(resultFile, "utf8")) as LocalReviewResult)
    : undefined;
  return local?.head === sourceHead
    ? {
        status: "passed",
        pull: local.pull,
        text: local.text,
        base: local.base,
        ...(local.approved?.length && { approved: local.approved }),
      }
    : { status: "passed" };
}
// `ship-all` and the Swamp workflow `pr-ship` run the review and the check
// again only when no pass of them is for HEAD. A review that passed before the pull request existed, or
// before an edit of its title or description, did not check the description.
function reviewPassed() {
  const passed = recordOfHead()?.checks.review;
  const pull = passed?.pull ? openPull() : undefined;
  if (
    pull &&
    pull.number === passed?.pull &&
    pullTextHash(pull) === passed.text
  ) {
    console.log(
      "The local review passed at HEAD, with the same title and description. It does not run again.",
    );
    return true;
  }
  return false;
}
function reviewIfNeeded() {
  clean();
  if (!reviewPassed()) {
    review();
  }
}
function checkPassed() {
  if (recordOfHead()?.checks.check) {
    console.log("Local CI checks passed at HEAD. They do not run again.");
    return true;
  }
  return false;
}
function checkIfNeeded() {
  clean();
  if (!checkPassed()) {
    check();
  }
}
// The review waits for the models and the checks use this computer, so they
// run at the same time: the checks in a child process, the review in this
// one. Until the child exits, only it writes the record.
async function reviewAndCheck({ reuse }: { reuse: boolean }) {
  clean();
  if (reuse && checkPassed()) {
    return reviewIfNeeded();
  }
  if (reuse && reviewPassed()) {
    return check();
  }
  const sourceHead = head();
  recordAt({ sourceHead, name: "review", result: null });
  const log = command("rev-parse", "--git-path", "pr-ready-check.log").stdout;
  console.log(
    `The local CI checks run during the local review. Their output goes to ${log}.`,
  );
  const output = openSync(log, "w");
  const child = spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), "check"],
    {
      stdio: ["ignore", output, output],
      // Without this, a git status of the checks locks the index for a moment,
      // and a commit of the person at that moment fails.
      env: {
        ...process.env,
        PR_READY_HEAD: sourceHead,
        GIT_OPTIONAL_LOCKS: "0",
      },
    },
  );
  closeSync(output);
  const checked = new Promise<number | null>((resolve) => {
    child.on("error", () => resolve(null));
    child.on("close", resolve);
  });
  const reviewed = runReview(sourceHead);
  const status = await checked;
  requireUnchanged(sourceHead);
  const failures: string[] = [];
  if (typeof reviewed === "string") {
    failures.push(reviewed);
  } else {
    recordAt({ sourceHead, name: "review", result: reviewed });
  }
  const lines = readFileSync(log, "utf8").trimEnd().split("\n");
  if (status === 0) {
    lines
      .filter((line) => line.includes("[render-benchmark] REVIEW "))
      .forEach((line) => console.log(line));
    console.log(`The local CI checks passed. Their output is in ${log}.`);
  } else {
    console.error(lines.slice(-80).join("\n"));
    failures.push(
      `The local CI checks failed. The end of their output is above, and all of it is in ${log}.`,
    );
  }
  if (failures.length > 0) {
    fail(failures.join("\n"));
  }
}
function warnings() {
  const { owner, name } = repository();
  const coverageWarning = blackBoxCoverageLine(root);
  if (coverageWarning.startsWith("\n- Warning:")) {
    console.warn(coverageWarning.slice(3));
  }
  warnOpenBlackBoxFailure(`repos/${owner}/${name}`);
}
function ship() {
  clean();
  const branch = command("branch", "--show-current").stdout;
  if (!branch || branch === "main") {
    fail("Use a feature branch. HEAD must not be detached or on main.");
  }
  requireNoConflict();
  const file = command("rev-parse", "--git-path", "pr-ready.json").stdout;
  if (!existsSync(file)) {
    fail("Run the review and check steps first. No record exists.");
  }
  const value = JSON.parse(readFileSync(file, "utf8")) as CheckRecord;
  if (value.head !== head()) {
    fail("HEAD changed. Run the review and check steps again.");
  }
  for (const name of ["review", "check"] as const) {
    if (!value.checks[name]) {
      fail(`Run the ${name} step first. It has no pass for this commit.`);
    }
  }
  const { owner, name } = repository();
  const pull = publishedPull();
  warnings();
  // Before the push and readiness change, because a ready push starts the
  // agent review at once.
  signOff({ pull, passed: value.checks.review!, checkedHead: value.head });
  pushCommit({ branch, commit: value.head });
  if (pull.draft) {
    if (pull.head.sha !== value.head) {
      waitForDraftPush({
        repo: `repos/${owner}/${name}`,
        pullsRoute: pullsRoute(),
        sourceHead: value.head,
      });
    }
    const ready = spawnSync(
      "gh",
      ["pr", "ready", String(pull.number), "--repo", `${owner}/${name}`],
      { stdio: "inherit" },
    );
    if (ready.error || ready.status !== 0) {
      fail("gh could not mark the pull request ready. Run the step again.");
    }
  }
  console.log(pull.html_url);
}
// A full ref, with no -u, so that push.default cannot send the commits to
// another branch. The commit is the checked one, because HEAD can move during
// the GitHub calls before the push.
function pushCommit({ branch, commit }: { branch: string; commit: string }) {
  const pushed = spawnSync(
    "git",
    ["push", "origin", `${commit}:refs/heads/${branch}`],
    // The pre-push hook stops a plain push to a ready pull request. This push
    // comes after the sign-off.
    { stdio: "inherit", env: { ...process.env, PR_READY_PUSH: "1" } },
  );
  if (pushed.error || pushed.status !== 0) {
    fail("The push failed. Read its output, then run the step again.");
  }
}
// A push to a pull request that is ready starts the agent review at once, so
// the sign-off comes before the push. CI collects the browser evidence of the
// pushed head, so the push needs none.
function push() {
  clean();
  const branch = command("branch", "--show-current").stdout;
  if (!branch || branch === "main") {
    fail("Use a feature branch. HEAD must not be detached or on main.");
  }
  requireNoConflict();
  const saved = recordOfHead();
  if (!saved?.checks.review || !saved.checks.check) {
    fail("Run the review and the check first. They have no pass for HEAD.");
  }
  const pull = publishedPull();
  if (pull.draft) {
    fail(
      "The pull request is a draft. A draft push starts no agent review, so push it with git push, or ship it with pnpm run pr:ship.",
    );
  }
  if (
    !signOff({ pull, passed: saved.checks.review, checkedHead: saved.head })
  ) {
    fail(
      "Run the review step again, so that it checks the current title and description. A push with no sign-off starts the full agent review.",
    );
  }
  pushCommit({ branch, commit: saved.head });
  console.log(pull.html_url);
}
// The marker tells the agent review in CI that the review of this head passed
// on this computer. CI trusts it only from a login in TEMPLATE_MAINTAINERS,
// and then runs only the checks of its scripts.
const skip = (reason: string): false => {
  console.log(`No sign-off of the local review: ${reason}`);
  return false;
};
function signOff({
  pull,
  passed,
  checkedHead,
}: {
  pull: Pull;
  passed: ReviewResult;
  checkedHead: string;
}): boolean {
  if (head() !== checkedHead) {
    fail(
      `HEAD changed after the review and the checks passed at ${checkedHead}. Nothing was signed off. Run the command again to review and check the new commit.`,
    );
  }
  if (passed.pull !== pull.number || !passed.base || !passed.text) {
    return skip("the review did not check this pull request.");
  }
  if (passed.text !== pullTextHash(pull)) {
    return skip("the title or the description changed after the review.");
  }
  const { owner, name } = repository();
  const posted = spawnSync(
    "gh",
    [
      "api",
      "--method",
      "POST",
      `repos/${owner}/${name}/issues/${pull.number}/comments`,
      "-f",
      `body=${localPassBody({ head: checkedHead, base: passed.base, text: passed.text, ...(passed.approved?.length && { approved: passed.approved }) })}`,
    ],
    { encoding: "utf8" },
  );
  if (posted.error || posted.status !== 0) {
    return skip(
      `gh could not post it, so CI runs the full review. ${posted.error?.message ?? posted.stderr}`,
    );
  }
  console.log(
    "Posted the sign-off of the local review. CI uses it only when your gh login is in TEMPLATE_MAINTAINERS.",
  );
  return true;
}
const steps: Record<string, () => void> = { merge, check, evidence, report };
const others: Record<string, () => void | Promise<void>> = {
  browser: evidence,
  "report-local": reportLocal,
  draft: async () => {
    merge();
    await reviewAndCheck({ reuse: false });
    reportLocal();
  },
  review,
  "review-if-needed": reviewIfNeeded,
  "check-if-needed": checkIfNeeded,
  ship,
  push,
  "push-all": async () => {
    await reviewAndCheck({ reuse: true });
    push();
  },
  "ship-all": async () => {
    await reviewAndCheck({ reuse: true });
    ship();
  },
};
const [step = "all", flag, ...rest] = process.argv.slice(2);
const publishes = step === "ship-all" || step === "push-all";
if (
  rest.length > 0 ||
  (flag && !(publishes && (flag === "--local" || flag === "--remote")))
) {
  fail("Use one of --local or --remote, only with pr:ship or pr:push.");
}
if (step === "mode") {
  console.log(mode());
} else if (publishes) {
  // The merge can change the workflow, so the choice comes after it.
  merge();
  const selected = flag?.slice(2) ?? mode();
  if (!flag) {
    console.log(
      selected === "remote"
        ? "The checks run in draft CI on GitHub. Use --local to run them on this computer."
        : "The checks run on this computer.",
    );
  }
  if (selected === "remote") {
    remoteShip({
      update: step === "push-all",
      reviewIfNeeded,
      review: () => recordOfHead()?.checks.review,
      signOff,
      warnings,
    });
  } else {
    await others[step]?.();
  }
} else if (step === "all") {
  Object.values(steps).forEach((runStep) => runStep());
} else if (steps[step] ?? others[step]) {
  await (steps[step] ?? others[step])?.();
} else {
  fail(
    "Use mode, draft, report-local, merge, check, check-if-needed, evidence, browser, report, all, review, review-if-needed, push, push-all, ship, or ship-all.",
  );
}
