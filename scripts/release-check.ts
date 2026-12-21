// Lists the open steps of the next release, in the order to do them, and
// fails while a step that the release needs is open:
//
//   pnpm run release:check [--ref <commit to deploy>]
//
// "Release steps" in docs/agents/beads.md describes the milestone, the
// step tasks, and their labels. The ref defaults to HEAD.
import { spawnSync } from "node:child_process";
import { fail, git } from "./template-files.ts";

export const MILESTONE_LABEL = "release:next";
export const STEP_LABEL = "release-step";

export interface Issue {
  id: string;
  title: string;
  status: string;
  issue_type: string;
  created_at?: string;
  labels?: string[];
  dependencies?: { depends_on_id: string; type: string }[];
}

// `onRef` has the commits on the release ref that name the step. `elsewhere`
// is true when only commits on other refs name it: its change is not in this
// release yet.
export interface StepCommits {
  onRef: string[];
  elsewhere: boolean;
}

const BY_HAND: Record<string, string> = {
  env: "Check by hand that the target has each variable that the step names. The template has no command that lists the variable names of a host.",
  migration:
    "pnpm run db:migrate applies the migrations at the deploy. The template has no read-only check of the migration ledger, so check by hand.",
};

const kindOf = (issue: Issue) =>
  issue.labels
    ?.find((label) => label.startsWith("step:"))
    ?.slice("step:".length) ?? "";

const blockers = (issue: Issue) =>
  (issue.dependencies ?? [])
    .filter((dependency) => dependency.type === "blocks")
    .map((dependency) => dependency.depends_on_id);

// Kahn's algorithm. Steps with no order between them keep the order in which
// they were filed.
function inOrder(steps: Issue[]): Issue[] {
  const ids = new Set(steps.map((step) => step.id));
  const done = new Set<string>();
  const left = steps.toSorted(
    (a, b) =>
      (a.created_at ?? "").localeCompare(b.created_at ?? "") ||
      a.id.localeCompare(b.id),
  );
  const ordered: Issue[] = [];
  while (left.length > 0) {
    const index = left.findIndex((step) =>
      blockers(step).every((id) => !ids.has(id) || done.has(id)),
    );
    // bd refuses a cycle, but a cycle must not stop the report.
    const [next] = left.splice(index === -1 ? 0 : index, 1);
    if (next) {
      ordered.push(next);
      done.add(next.id);
    }
  }
  return ordered;
}

// `issues` are the open issues and gates, as `bd list --include-gates` gives
// them. A closed issue is absent, so a blocker that is absent is done.
export function releaseReport({
  issues,
  ref,
  commitsOf,
}: {
  issues: Issue[];
  ref: string;
  commitsOf: (id: string) => StepCommits;
}): { lines: string[]; required: number } {
  const open = new Map(issues.map((issue) => [issue.id, issue]));
  const milestones = issues.filter(
    (issue) =>
      issue.issue_type === "milestone" &&
      issue.labels?.includes(MILESTONE_LABEL),
  );
  if (milestones.length > 1) {
    return {
      lines: [
        `More than one open milestone has the label ${MILESTONE_LABEL}: ${milestones.map((m) => m.id).join(", ")}. Keep one, and move the steps of the others to it.`,
      ],
      required: milestones.length,
    };
  }
  const milestone = milestones[0];
  const linked = new Set(milestone ? blockers(milestone) : []);
  const steps = issues.filter(
    (issue) =>
      linked.has(issue.id) ||
      (issue.labels?.includes(STEP_LABEL) && issue.issue_type !== "milestone"),
  );
  const lines = [
    milestone
      ? `Next release: ${milestone.id} ${milestone.title}`
      : `No open milestone has the label ${MILESTONE_LABEL}. Make one: pnpm exec bd create --type milestone --title "Next release" --labels ${MILESTONE_LABEL}`,
  ];
  const later: string[] = [];
  let required = 0;
  for (const step of inOrder(steps)) {
    const kind = kindOf(step);
    const commits = commitsOf(step.id);
    if (commits.onRef.length === 0 && commits.elsewhere) {
      later.push(`- ${step.id} ${step.title}`);
      continue;
    }
    required += 1;
    const notes: string[] = [];
    const waits = blockers(step).filter((id) => open.has(id));
    const gates = waits.filter((id) => open.get(id)?.issue_type === "gate");
    const after = waits.filter((id) => !gates.includes(id));
    if (after.length > 0) {
      notes.push(`Do after ${after.join(", ")}.`);
    }
    if (step.issue_type === "gate" || gates.length > 0) {
      notes.push(
        `Waits for a person to resolve the gate ${[...gates, ...(step.issue_type === "gate" ? [step.id] : [])].join(", ")}.`,
      );
    }
    if (commits.onRef.length > 0) {
      notes.push(`Needed by ${commits.onRef.join(", ")}.`);
    }
    if (milestone && !linked.has(step.id)) {
      notes.push(
        `Not linked to the milestone: pnpm exec bd dep add ${milestone.id} ${step.id}`,
      );
    }
    notes.push(BY_HAND[kind] ?? "Check by hand.");
    lines.push(
      `${required}. ${step.id} ${step.title}${kind ? ` [${kind}]` : ""}`,
      ...notes.map((note) => `   ${note}`),
    );
  }
  if (later.length > 0) {
    lines.push(
      `Not needed yet: no commit on ${ref} names these steps, but commits on other branches do.`,
      ...later,
    );
  }
  lines.push(
    required === 0
      ? "No release step is open."
      : `${required} release step(s) are open. Close each one when it is done: pnpm exec bd close <id>`,
  );
  return { lines, required };
}

function findCommits(ref: string, id: string): StepCommits {
  const root = process.cwd();
  const naming = (...range: string[]) =>
    git({
      root,
      args: ["log", ...range, "--format=%h", "-F", `--grep=(${id})`],
    })
      .stdout.split("\n")
      .filter(Boolean);
  const onRef = naming(ref);
  return {
    onRef,
    elsewhere: onRef.length === 0 && naming("--all").length > 0,
  };
}

if (import.meta.main) {
  const flag = process.argv.indexOf("--ref");
  const ref = flag === -1 ? "HEAD" : process.argv[flag + 1];
  if (!ref) {
    fail("Give the commit to deploy after --ref.");
  }
  git({
    root: process.cwd(),
    args: ["rev-parse", "--verify", `${ref}^{commit}`],
  });
  const result = spawnSync(
    "pnpm",
    [
      "exec",
      "bd",
      "list",
      "--include-gates",
      "--brief",
      "--json",
      "--limit",
      "0",
    ],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  if (result.error || result.status !== 0) {
    fail(`pnpm exec bd list failed:\n${result.stderr.trim()}`);
  }
  const report = releaseReport({
    issues: JSON.parse(result.stdout || "[]") as Issue[],
    ref,
    commitsOf: (id) => findCommits(ref, id),
  });
  console.log(report.lines.join("\n"));
  process.exitCode = report.required > 0 ? 1 : 0;
}
