// The plan of a sync: the new template commits, and what `apply` does to each.
import {
  PATHS_FILE,
  VERSION_FILE,
  fail,
  git,
  isGate,
  isProjectPath,
  matchesPath,
  readVersionFile,
  sameRepository,
} from "./template-files.ts";
import {
  SYNC_TIP_REF,
  TEMPLATE_BRANCH,
  holds,
  list,
  read,
  readStopped,
  readTarget,
  root,
  short,
  writeTarget,
} from "./sync-template-common.ts";
import type {
  Plan,
  PlanCommit,
  TemplatePaths,
} from "./sync-template-common.ts";
import { currentPath, isRootMove } from "./sync-template-roots.ts";
import { pullRequestIntent } from "./pr-intent.ts";

const entryFor = ({ entries, file }: { entries: string[]; file: string }) =>
  entries.find((entry) => matchesPath({ entry, file }));

/**
 * The template commits that are new for this project, oldest first, each with
 * what `apply` does to it:
 *
 * - `take`: cherry-pick it.
 * - `have`: the project has the change already.
 * - `leave out`: it changes only files that the project is without.
 * - `skipped`: a person left it out, with a reason in the version file.
 */
export function loadPlan({
  fetch,
  before = readStopped()?.before ?? "HEAD",
  target,
}: {
  fetch: boolean;
  before?: string;
  target?: string;
}): Plan {
  const version = readVersionFile({ root });
  if (!version) {
    fail(
      `This repository has no ${VERSION_FILE}, so it is not a project that started from the template.`,
    );
  }
  const gates = (version.ownPaths ?? [])
    .map((entry) => entry.path)
    .filter(isGate);
  if (gates.length > 0) {
    fail(
      `"ownPaths" in ${VERSION_FILE} names ${gates.join(", ")}. Each project must get the template's fixes to these paths, so remove the entries.`,
    );
  }

  let remote = read("remote")
    .split("\n")
    .filter(Boolean)
    .find((name) =>
      sameRepository({
        left: read("remote", "get-url", name),
        right: version.template,
      }),
    );
  if (!remote && fetch) {
    // Git does not copy remotes into a clone. A clone of the project has
    // `origin`, and no remote for the template.
    read("remote", "add", "template", version.template);
    remote = "template";
  }
  if (!remote) {
    fail("No remote has the template's URL. Run `plan` first.");
  }
  // A step before the first plan, or a sync that an older script started, has
  // no ref of the sync yet.
  const saved = readTarget();
  if (saved && saved.template !== version.template) {
    fail(
      "The persisted target belongs to another template. Inspect template-sync-target.json in the Git directory.",
    );
  }
  if (target !== undefined && !/^[0-9a-f]{40}$/.test(target)) {
    fail("Use a full 40-character commit SHA with plan --target.");
  }
  if (
    saved &&
    target &&
    target !== saved.commit &&
    (version.commit !== saved.commit ||
      readStopped() ||
      read("status", "--porcelain"))
  ) {
    fail(
      "Finish the pinned sync at a clean checkpoint before choosing another target.",
    );
  }
  if (
    fetch ||
    !saved ||
    !holds("rev-parse", "--verify", "--quiet", SYNC_TIP_REF)
  ) {
    read(
      "fetch",
      "--quiet",
      remote,
      `+refs/heads/${TEMPLATE_BRANCH}:${SYNC_TIP_REF}`,
    );
  }

  const tipRef = SYNC_TIP_REF;
  if (!holds("rev-parse", "--verify", "--quiet", `${tipRef}^{commit}`)) {
    fail(
      `The remote "${remote}" has no "${TEMPLATE_BRANCH}" branch here. Run \`plan\` first.`,
    );
  }
  const tip = target ?? saved?.commit ?? read("rev-parse", tipRef);
  if (
    !holds("cat-file", "-e", `${tip}^{commit}`) ||
    !holds("merge-base", "--is-ancestor", tip, tipRef)
  ) {
    fail(
      `Commit ${short(tip)} is not in the "${TEMPLATE_BRANCH}" branch of the template.`,
    );
  }
  if (!holds("merge-base", "--is-ancestor", version.commit, tip)) {
    fail(
      `${VERSION_FILE} names commit ${short(version.commit)}, which is not in the "${TEMPLATE_BRANCH}" branch of the template.`,
    );
  }
  if (!saved || tip !== saved.commit) {
    writeTarget({ template: version.template, commit: tip });
  }

  // A cherry-pick with `-x` names its source in the message. The project's
  // commits name template commits, and a template commit names a project
  // commit when the change went the other way.
  const pickedAs = new Map<string, string>();
  for (const entry of read(
    "log",
    "--format=%H%n%B%x00",
    "--grep=cherry picked from commit",
    "HEAD",
  ).split("\0")) {
    const [commit = "", ...message] = entry.trim().split("\n");
    for (const [, source = ""] of message
      .join("\n")
      .matchAll(/^\(cherry picked from commit ([0-9a-f]{40})\)$/gm)) {
      pickedAs.set(source, commit);
    }
  }
  // `git cherry` marks a commit with `-` when the project has a commit with
  // the same patch. This finds a change that a person copied without `-x`.
  const samePatch = new Set(
    read("cherry", "HEAD", tip, version.commit)
      .split("\n")
      .filter((line) => line.startsWith("- "))
      .map((line) => line.slice(2)),
  );

  // The lists are the template's newest ones, not the project's. A template
  // commit can add a file and its entry in the list, and the project's own
  // list does not have that entry when `apply` takes the commit.
  const pathsFile = git({
    root,
    args: ["show", `${tip}:${PATHS_FILE}`],
    allowFailure: true,
  });
  if (pathsFile.status !== 0) {
    fail(`The template has no ${PATHS_FILE} at commit ${short(tip)}.`);
  }
  // Each path is compared in the layout after the rename of the roots, so a
  // template commit from before the rename and a project that has not moved
  // its roots yet get the same rules.
  const parsed = JSON.parse(pathsFile.stdout) as TemplatePaths;
  const paths = {
    templateOnly: parsed.templateOnly.map(currentPath),
    example: parsed.example.map(currentPath),
    withExample: parsed.withExample.map(currentPath),
    projectOwned: parsed.projectOwned.map(currentPath),
  };
  const ownPaths = version.ownPaths?.map((entry) => ({
    ...entry,
    path: currentPath(entry.path),
  }));
  // The files at the start of the sync. After a stop, HEAD also has the files
  // that this sync gave the project, and a later commit must still reach them.
  const projectFiles = list("ls-tree", "-r", "--name-only", before).map(
    currentPath,
  );
  const lastTemplateFiles = list(
    "ls-tree",
    "-r",
    "--name-only",
    version.commit,
  ).map(currentPath);
  const projectHas = (entry: string) =>
    projectFiles.some((file) => matchesPath({ entry, file }));

  // The directories of the example show if the project has the example. The
  // file itself cannot show it. A file that the template adds for the
  // example, such as a new migration, is in no project before the sync.
  const hasExample = paths.example.some(projectHas);

  const leftOut = (commitFile: string): boolean => {
    const file = currentPath(commitFile);
    if (isProjectPath({ ownPaths, file })) {
      return true;
    }
    if (entryFor({ entries: paths.projectOwned, file })) {
      // A file that is new in the template reaches a project that is without
      // it, because an owned file can depend on it. A file that the template
      // had at the last sync, and the project is without, is one that the
      // project deleted.
      return projectFiles.includes(file) || lastTemplateFiles.includes(file);
    }
    const templateOnly = entryFor({ entries: paths.templateOnly, file });
    if (templateOnly) {
      return !projectHas(templateOnly);
    }
    return (
      !hasExample &&
      entryFor({
        entries: [...paths.example, ...paths.withExample],
        file,
      }) !== undefined
    );
  };

  const commits = read(
    "rev-list",
    "--reverse",
    "--topo-order",
    "--no-merges",
    `${version.commit}..${tip}`,
  )
    .split("\n")
    .filter(Boolean)
    .map((commit): PlanCommit => {
      const message = read("log", "-1", "--format=%B", commit);
      const subject = message.split("\n")[0] ?? "";
      const files = list(
        "diff-tree",
        "--no-commit-id",
        "--name-only",
        "--no-renames",
        "-r",
        commit,
      );
      const base = { commit, subject, files };

      const source = [
        ...message.matchAll(/^\(cherry picked from commit ([0-9a-f]{40})\)$/gm),
      ]
        .map((match) => match[1] ?? "")
        .find((name) => holds("merge-base", "--is-ancestor", name, "HEAD"));
      const pickedCommit = pickedAs.get(commit);
      if (pickedCommit !== undefined) {
        const taken = list(
          "diff-tree",
          "--no-commit-id",
          "--name-only",
          "--no-renames",
          "-r",
          pickedCommit,
        );
        return {
          ...base,
          action: "have",
          detail: `commit ${short(pickedCommit)} of this project`,
          leftOutFiles: files.filter((file) => !taken.includes(file)),
        };
      }
      if (source) {
        return {
          ...base,
          action: "have",
          detail: `it came from commit ${short(source)} of this project`,
        };
      }
      if (
        samePatch.has(commit) ||
        holds("merge-base", "--is-ancestor", commit, "HEAD")
      ) {
        return { ...base, action: "have", detail: "the same change" };
      }
      if (version.unchanged?.includes(commit)) {
        return {
          ...base,
          action: "have",
          detail: "it changes nothing in this project",
        };
      }
      const skipped = version.skipped.find((entry) => entry.commit === commit);
      if (skipped) {
        return { ...base, action: "skipped", detail: skipped.reason };
      }
      if (isRootMove(commit)) {
        return {
          ...base,
          action: "take",
          detail:
            "it moves the template's roots, so the sync moves the project's roots, with each file in them",
        };
      }
      if (files.every(leftOut)) {
        return {
          ...base,
          action: "leave out",
          detail:
            files.length > 0
              ? `it changes only ${files.join(", ")}`
              : "it changes no file",
        };
      }
      // A commit that also changes other files gets no `leave out` line, so a
      // person needs this list to see what the project does not get.
      const leftOutFiles = files.filter(leftOut);
      return {
        ...base,
        action: "take",
        leftOutFiles,
        detail:
          leftOutFiles.length > 0
            ? `the project does not get ${leftOutFiles.join(", ")}`
            : undefined,
      };
    });

  return { version, remote, tip, commits, leftOut };
}

export function requireApplied({
  plan,
  command,
}: {
  plan: Plan;
  command: string;
}) {
  const stopped = readStopped();
  const next = plan.commits.find(({ action }) => action === "take");
  if (stopped || next) {
    fail(
      `\`${command}\` runs after \`apply\` took each commit. ${
        stopped
          ? `\`apply\` stopped at ${short(stopped.commit)}.`
          : `${short(next?.commit ?? "")} is not applied.`
      } Run \`apply\` first.`,
    );
  }
}

function showCommit({ commit, subject, action, detail }: PlanCommit) {
  console.log(
    `  ${action.padEnd(9)}  ${short(commit)}  ${subject}${detail ? `\n${" ".repeat(22)}(${detail})` : ""}`,
  );
}

// Review groups follow main. The order of plan.commits also accounts for
// dependencies between branches, so apply must keep that order.
function showGroups(plan: Plan) {
  const byId = new Map(plan.commits.map((entry) => [entry.commit, entry]));
  const history = list(
    "log",
    "--first-parent",
    "--reverse",
    "--format=%H%n%s%n%b",
    `${plan.version.commit}..${plan.tip}`,
  );
  for (const record of history) {
    const [id = "", subject = "", ...lines] = record.split("\n");
    const direct = byId.get(id);
    if (direct) {
      showCommit(direct);
      continue;
    }

    // The first parent already includes changes merged from main into the
    // feature branch. A previous sync can also end inside that branch.
    const members = read(
      "rev-list",
      "--reverse",
      "--topo-order",
      "--no-merges",
      `${id}^1..${id}`,
      `^${plan.version.commit}`,
    )
      .split("\n")
      .flatMap((sha) => byId.get(sha) ?? []);
    if (!members.length) {
      continue;
    }

    const body = lines.join("\n").trim();
    const oldTitle = /^Merge pull request (#\d+) from /.exec(subject);
    const title = oldTitle && body ? `${oldTitle[1]} ${lines[0]}` : subject;
    const intent = pullRequestIntent(body);
    const counts = Object.entries(
      Object.groupBy(members, (entry) => entry.action),
    ).map(([action, entries]) => `${action} ${entries.length}`);
    console.log(`\nMerge ${short(id)}  ${title} (${counts.join(", ")})`);
    if (intent) {
      console.log(`  Intent: ${intent}`);
    }
    for (const member of members) {
      showCommit(member);
    }
  }
}

export function showPlan(target?: string) {
  const plan = loadPlan({ fetch: true, ...(target ? { target } : {}) });
  console.log(
    `Template: ${plan.version.template} (remote "${plan.remote}", branch "${TEMPLATE_BRANCH}")`,
  );
  console.log(
    `Last template commit that this project has: ${short(plan.version.commit)} ${read("log", "-1", "--format=%s", plan.version.commit)}`,
  );
  console.log(
    `Pinned template target: ${plan.tip}. Later main updates do not change this target.`,
  );
  const latest = read("rev-parse", SYNC_TIP_REF);
  if (latest !== plan.tip) {
    console.log(
      `Template main is now ${latest}. After finalizing this sync, start a separately authorized update with \`pnpm run template:sync plan --target ${latest}\`.`,
    );
  }
  if (plan.commits.length === 0 && plan.tip === plan.version.commit) {
    console.log(
      "The project is up to date with the template at its pinned target.",
    );
    return;
  }
  console.log(`\nNew template commits: ${plan.commits.length}\n`);
  showGroups(plan);
  const stopped = readStopped();
  if (stopped) {
    console.log(
      `\n\`apply\` stopped at ${short(stopped.commit)}. Resolve its conflict, then run \`apply\` again.`,
    );
  }
  if (plan.commits.some(({ action }) => action === "take")) {
    console.log(
      '\nTo leave a "take" commit out: pnpm run template:sync skip <commit> "<reason>"',
    );
  }
}
