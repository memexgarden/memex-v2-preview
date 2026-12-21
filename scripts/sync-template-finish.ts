// The last command of a sync: compare the owned files, and record the version.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  PATHS_FILE,
  VERSION_FILE,
  fail,
  git,
  writeVersionFile,
} from "./template-files.ts";
import {
  LOCKFILE,
  SYNC_TIP_REF,
  TEMPLATE_BRANCH,
  changedFiles,
  holds,
  list,
  read,
  root,
  short,
  writeTarget,
} from "./sync-template-common.ts";
import type {
  Plan,
  PlanCommit,
  TemplatePaths,
} from "./sync-template-common.ts";
import { loadPlan, requireApplied } from "./sync-template-plan.ts";

/**
 * The template-owned files that differ from the template at the commit that
 * the sync reached. `apply` takes commits one by one, and the template merged
 * them in another order, so a file can end the sync with a text that no
 * conflict showed. The list is the project's `templateOwned`. `leftOut` is the
 * rule that `apply` uses, so a path in `ownPaths`, a file that only the
 * template needs, and a file of a removed example are not in the result.
 */
function differingOwnedFiles({
  plan,
}: {
  plan: Plan;
}): { file: string; problem: string }[] {
  const owned =
    (JSON.parse(read("show", `HEAD:${PATHS_FILE}`)) as TemplatePaths)
      .templateOwned ?? [];
  // With no path after `--`, `git diff` compares every file.
  if (owned.length === 0) {
    return [];
  }
  // HEAD is the old side of the diff, so `A` is a file that only the template
  // has. `--no-renames` gives a moved file as a `D` and an `A`, which the
  // messages below need.
  const problems: Record<string, string> = {
    A: "the project does not have it",
    D: "the template does not have it",
  };
  const fields = list(
    "diff",
    "--name-status",
    "--no-renames",
    "HEAD",
    plan.tip,
    "--",
    ...owned,
  );
  const differing: { file: string; problem: string }[] = [];
  for (let index = 0; index < fields.length; index += 2) {
    const [status = "", file = ""] = fields.slice(index, index + 2);
    if (!plan.leftOut(file)) {
      differing.push({ file, problem: problems[status] ?? "the file differs" });
    }
  }
  return differing;
}

const OLD_REASONS = "docs/agents/project/template-changes.json";
const OLD_BASELINE = "template-baseline.json";
const OLD_CHECK = "scripts/check-starter.ts";

/**
 * Stages the removal of the records of the shared starter check, which the
 * template dropped. The "Template-owned files" job runs the check of the
 * project's default branch, and the old check fails a pull request whose
 * baseline does not name the new template commit. So while `origin/main`
 * still has the old check, or is not there, the baseline names the new commit
 * and lists no files, which the old check accepts. A sync after the default
 * branch dropped the old check removes the baseline.
 */
function retireStarterRecords(tip: string): void {
  if (holds("ls-files", "--error-unmatch", "--", OLD_REASONS)) {
    read("rm", "--quiet", "--", OLD_REASONS);
  }
  if (!holds("ls-files", "--error-unmatch", "--", OLD_BASELINE)) {
    return;
  }
  if (
    holds("rev-parse", "--verify", "--quiet", "origin/main") &&
    !holds("cat-file", "-e", `origin/main:${OLD_CHECK}`)
  ) {
    read("rm", "--quiet", "--", OLD_BASELINE);
    return;
  }
  const file = path.join(root, OLD_BASELINE);
  writeFileSync(
    file,
    `${JSON.stringify({ commit: tip, files: {} }, null, 2)}\n`,
  );
  read("add", "--", OLD_BASELINE);
}

// `finish` records the version, so it fetches the template's branch again and
// does not trust the ref of `plan`: a ref that something else wrote would let
// the project record commits of an unmerged template branch.
function requireOnTemplateBranch(plan: Plan): void {
  const checkRef = `${SYNC_TIP_REF}-check`;
  read(
    "fetch",
    "--quiet",
    plan.remote,
    `+refs/heads/${TEMPLATE_BRANCH}:${checkRef}`,
  );
  const onBranch = holds("merge-base", "--is-ancestor", plan.tip, checkRef);
  read("update-ref", "-d", checkRef);
  if (!onBranch) {
    fail(
      `Commit ${short(plan.tip)} is not in the "${TEMPLATE_BRANCH}" branch of the template. ` +
        `A project takes template changes only from that branch. ` +
        `Merge the template's pull request first, then run the sync again.`,
    );
  }
}

export async function finish() {
  const plan = loadPlan({ fetch: false });
  requireApplied({ plan, command: "finish" });
  requireOnTemplateBranch(plan);

  const changed = changedFiles();
  const other = changed.filter((file) => file !== LOCKFILE);
  if (other.length > 0) {
    fail(
      `Commit these changes, or discard them, before \`finish\`:\n  ${other.join("\n  ")}`,
    );
  }
  // A difference stops `finish`, as an unfinished `apply` and a change with no
  // commit do. A person who finds it after the push, as issue 96 reports, has
  // a project with a wrong file in its history. A person who accepts a
  // difference has a way to say so: `own` for the path, which the check then
  // leaves out. A warning would pass in the workflow, where no person reads it.
  const differing =
    plan.tip === plan.version.commit ? [] : differingOwnedFiles({ plan });
  if (differing.length > 0) {
    fail(
      `These template-owned files are not the same as the template at ${short(plan.tip)}:\n` +
        differing
          .map(({ file, problem }) => `  ${file} (${problem})`)
          .join("\n") +
        `\n\nThe cause can be the order of the template's merges, or a commit that the project skipped. ` +
        `\`git diff ${short(plan.tip)} -- <path>\` shows a difference. ` +
        `To take the template's file, run \`git checkout ${short(plan.tip)} -- <path>\` ` +
        `(\`git rm <path>\` for a file that the template does not have), commit it, and run \`finish\` again. ` +
        `To keep the project's file, ask the person to run \`pnpm run template:sync own <path> -- "<reason>"\`.`,
    );
  }
  if (changed.includes(LOCKFILE)) {
    read("add", "--", LOCKFILE);
    git({
      root,
      args: ["commit", "--quiet", "--file=-", "--", LOCKFILE],
      input:
        "Bring the lockfile up to date with the template\n\n- The template commits changed dependencies, and `pnpm install` wrote the lockfile again.\n",
    });
    console.log(`Committed ${LOCKFILE}.`);
  }

  if (plan.tip === plan.version.commit) {
    console.log("The project is up to date with the template.");
    recordFinalized(plan);
    return;
  }
  const labels: [PlanCommit["action"], string][] = [
    ["have", "New template commits in the project"],
    [
      "leave out",
      "Left out, because they change only files that the project is without",
    ],
    ["skipped", "Left out by a person"],
  ];
  const counts = labels
    .map(([wanted, label]) => ({
      label,
      count: plan.commits.filter(({ action }) => action === wanted).length,
    }))
    .filter(({ count }) => count > 0);
  const leftOutFiles = new Set(
    plan.commits.flatMap((commit) => commit.leftOutFiles ?? []),
  );
  if (leftOutFiles.size > 0) {
    counts.push({
      label: "Files left out of the commits that the project took",
      count: leftOutFiles.size,
    });
  }
  // The new version is past each commit in `unchanged` and `conflicts`, so
  // those lists end. A project's other fields stay, also a field that this
  // script does not know.
  const { unchanged: _unchanged, conflicts = [], ...version } = plan.version;
  const versionText = readFileSync(path.join(root, VERSION_FILE), "utf8");
  await writeVersionFile({ root, version: { ...version, commit: plan.tip } });
  read("add", "--", VERSION_FILE);
  retireStarterRecords(plan.tip);
  const committed = git({
    root,
    allowFailure: true,
    args: ["commit", "--quiet", "--file=-"],
    input:
      `Record template version ${short(plan.tip)}\n\n` +
      `- The project has the template up to: ${read("log", "-1", "--format=%s", plan.tip)}\n` +
      counts.map(({ label, count }) => `- ${label}: ${count}\n`).join("") +
      conflicts
        .map(
          ({ commit, files }) =>
            `- Conflict at ${short(commit)}: ${files.join(", ")}\n`,
        )
        .join(""),
  });
  if (committed.status !== 0) {
    // `plan` reads the version from the working tree. With the new commit
    // there, the next `finish` says that the project is up to date, and the
    // version file stays without a commit.
    const records = [OLD_REASONS, OLD_BASELINE].filter((file) =>
      holds("cat-file", "-e", `HEAD:${file}`),
    );
    read("restore", "--staged", "--", VERSION_FILE);
    if (records.length > 0) {
      read(
        "restore",
        "--source=HEAD",
        "--staged",
        "--worktree",
        "--",
        ...records,
      );
    }
    writeFileSync(path.join(root, VERSION_FILE), versionText);
    fail(
      `git commit failed:\n${`${committed.stdout}\n${committed.stderr}`.trim()}\n\n` +
        `\`finish\` put back ${VERSION_FILE} as it was. Fix the cause, then run \`finish\` again.`,
    );
  }
  console.log(`The project has the template up to ${short(plan.tip)}.`);
  recordFinalized(plan);
}

function recordFinalized(plan: Plan): void {
  const finalizedHead = read("rev-parse", "HEAD");
  writeTarget({
    template: plan.version.template,
    commit: plan.tip,
    finalizedHead,
  });
  console.log(
    `Sync finalized locally at ${finalizedHead}. Ship as a ready pull request with \`pnpm run pr:ship\` when authorized.`,
  );
}
