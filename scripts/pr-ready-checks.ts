import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { LocalApproval } from "./agent-review-local-pass.ts";
import {
  analyzeBlackBoxCoverage,
  COVERAGE_MANIFEST_PATH,
  formatBlackBoxCoverageSummary,
} from "./check-black-box-coverage.ts";
import {
  computeRepoInputHashes,
  loadProjectCiInputs,
  matchesJobInput,
  type CiInputHashes,
  type CiJobName,
  type ProjectCiInputs,
} from "./ci-inputs.ts";
import { fail, git } from "./template-files.ts";

export type PassedInputs = Partial<CiInputHashes>;
/** The commit at which each job last passed. */
export type PassedHeads = Partial<Record<CiJobName, string>>;

export const HOSTED_ONLY_REASON =
  "hosted only: CI runs it on the ready pull request";

interface EvidenceResult {
  status: "passed";
  sourceHead: string;
  runId: number;
  runUrl: string;
}

// `pull` and `text` are the pull request and the hash of its title and
// description that the local review checked. They are null when the branch
// had no open pull request.
export interface ReviewResult {
  status: "passed";
  pull?: number | null;
  text?: string | null;
  base?: string;
  approved?: LocalApproval[];
}

export interface CheckRecord {
  head: string;
  checks: {
    check?: {
      status: "passed";
      commands?: string[];
      skipped?: string[];
      hostedOnly?: string[];
    } | null;
    project?: { status: "passed" };
    evidence?: EvidenceResult | null;
    review?: ReviewResult | null;
  };
  passedInputs?: PassedInputs;
  passedHeads?: PassedHeads;
}

export function readSavedRecord(file: string): CheckRecord | undefined {
  if (!existsSync(file)) {
    return undefined;
  }
  return JSON.parse(readFileSync(file, "utf8")) as CheckRecord;
}

export function writeSavedRecord<Name extends keyof CheckRecord["checks"]>({
  file,
  head,
  name,
  result,
  passedInputs,
  passedHeads,
}: {
  file: string;
  head: string;
  name: Name;
  result: CheckRecord["checks"][Name];
  passedInputs?: PassedInputs;
  passedHeads?: PassedHeads;
}) {
  const saved = readSavedRecord(file);
  const base: CheckRecord =
    saved?.head === head
      ? saved
      : {
          head,
          checks: {},
          ...(saved?.passedInputs ? { passedInputs: saved.passedInputs } : {}),
          ...(saved?.passedHeads ? { passedHeads: saved.passedHeads } : {}),
        };
  base.checks[name] = result;
  if (passedInputs !== undefined) {
    base.passedInputs = passedInputs;
  }
  if (passedHeads !== undefined) {
    base.passedHeads = passedHeads;
  }
  writeFileSync(file, JSON.stringify(base, null, 2) + "\n");
}

interface PlannedCommand {
  args: string[];
  job?: CiJobName;
}

interface SkippedJob {
  job: CiJobName;
  command: string;
  /** Only the merged base branch changed the inputs since the last pass. */
  merged?: boolean;
  /** The project leaves the job to hosted CI on the ready pull request. */
  hostedOnly?: boolean;
}

interface LocalCiPlan {
  hashes: CiInputHashes;
  commands: PlannedCommand[];
  skipped: SkippedJob[];
}

export function needsAppTests(
  changedFiles: readonly string[],
  project: ProjectCiInputs = {},
): boolean {
  return changedFiles.some((file) =>
    matchesJobInput("appTests", file, project),
  );
}

export function needsScriptTests(
  changedFiles: readonly string[],
  project: ProjectCiInputs = {},
): boolean {
  return changedFiles.some((file) =>
    matchesJobInput("scriptTests", file, project),
  );
}

export function needsBrowserTests(
  changedFiles: readonly string[],
  project: ProjectCiInputs = {},
): boolean {
  return changedFiles.some((file) => matchesJobInput("browser", file, project));
}

export function needsLiveStart(
  changedFiles: readonly string[],
  project: ProjectCiInputs = {},
): boolean {
  return changedFiles.some((file) =>
    matchesJobInput("liveStart", file, project),
  );
}

export function hasProjectLocalCiScript(root: string): boolean {
  const packageFile = path.join(root, "package.json");
  if (!existsSync(packageFile)) {
    return false;
  }
  const parsed = JSON.parse(readFileSync(packageFile, "utf8")) as {
    scripts?: Record<string, unknown>;
  };
  return typeof parsed.scripts?.["ci:local:project"] === "string";
}

// A remote ship exits on the first failure. Stop the other pnpm process
// and its script together, including when the caller interrupts the command.
export function runLocalStep(
  script: "review:local" | "ci:local:project",
  env: NodeJS.ProcessEnv,
  output?: number,
): Promise<number | null> {
  const grouped = process.platform !== "win32";
  const child = spawn("pnpm", ["run", script], {
    env,
    detached: grouped,
    stdio: output === undefined ? "inherit" : ["ignore", output, output],
  });
  function stop() {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) {
      return;
    }
    try {
      if (grouped) {
        process.kill(-child.pid, "SIGTERM");
      } else {
        child.kill();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
        throw error;
      }
    }
  }
  const interrupt = () => process.exit(130);
  const terminate = () => process.exit(143);
  process.once("exit", stop);
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", terminate);
  return new Promise((resolve) => {
    child.once("error", (error) => console.error(error.message));
    child.once("close", (status) => {
      process.off("exit", stop);
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", terminate);
      resolve(status);
    });
  });
}

export function checkLogFailure(
  log: string,
  status: number | null,
  name: string,
) {
  const lines = readFileSync(log, "utf8").trimEnd().split("\n");
  if (status !== 0) {
    console.error(lines.slice(-80).join("\n"));
    return `${name} failed. The end of the output is above, and all of it is in ${log}.`;
  }
  lines
    .filter((line) => line.includes("[render-benchmark] REVIEW "))
    .forEach((line) => console.log(line));
  console.log(`${name} passed. The output is in ${log}.`);
}

export function runLocalCiCheck({
  root,
  head,
  reusable,
  reusableHeads = {},
  runPnpm,
  onProgress,
}: {
  root: string;
  head: string;
  reusable: PassedInputs;
  reusableHeads?: PassedHeads;
  runPnpm: (args: string[]) => void;
  onProgress: (passedInputs: PassedInputs, passedHeads: PassedHeads) => void;
}): {
  commands: string[];
  skipped: string[];
  hostedOnly: string[];
  passedInputs: PassedInputs;
  passedHeads: PassedHeads;
} {
  const plan = planLocalCi({
    root,
    passedInputs: reusable,
    passedHeads: reusableHeads,
  });
  for (const skipped of plan.skipped) {
    console.log(
      skipped.hostedOnly
        ? `Skipping ${skipped.command} (${HOSTED_ONLY_REASON}).`
        : skipped.merged
          ? `Skipping ${skipped.command} (since its last pass, only the merged base branch changed ${skipped.job} inputs).`
          : `Skipping ${skipped.command} (unchanged ${skipped.job} inputs).`,
    );
  }
  const passedInputs: PassedInputs = { ...reusable };
  const passedHeads: PassedHeads = { ...reusableHeads };
  // A pass from before the job became hosted only must not stay in the record.
  const hosted = plan.skipped.filter((entry) => entry.hostedOnly);
  for (const { job } of hosted) {
    delete passedInputs[job];
    delete passedHeads[job];
  }
  if (hosted.length > 0) {
    onProgress(passedInputs, passedHeads);
  }
  for (const step of plan.commands) {
    if (step.job) {
      delete passedInputs[step.job];
      delete passedHeads[step.job];
      onProgress(passedInputs, passedHeads);
    }
    runPnpm(step.args);
    if (step.job) {
      passedInputs[step.job] = plan.hashes[step.job];
      passedHeads[step.job] = head;
      onProgress(passedInputs, passedHeads);
    }
  }
  return {
    commands: plan.commands.map((step) => `pnpm ${step.args.join(" ")}`),
    skipped: plan.skipped
      .filter((entry) => !entry.hostedOnly)
      .map((entry) => entry.command),
    hostedOnly: hosted.map((entry) => entry.command),
    passedInputs,
    passedHeads,
  };
}

function names(root: string, ...args: string[]): string[] | undefined {
  const result = git({ root, args, allowFailure: true });
  return result.status === 0
    ? result.stdout.split("\n").filter(Boolean)
    : undefined;
}

/**
 * The files that changed after `since`, without the files that only a merge
 * of the base branch after `since` changed: those are the same as on the base
 * branch. A file of the merge that the branch changes too, such as a resolved
 * conflict, stays, and so does each change of the branch's own commits, also
 * a revert or a deletion. Without a merge after `since`, each file stays.
 */
function ownChangesSince(root: string, since: string): string[] | undefined {
  if (
    git({
      root,
      args: ["merge-base", "--is-ancestor", since, "HEAD"],
      allowFailure: true,
    }).status !== 0
  ) {
    return undefined;
  }
  const changed = names(
    root,
    "diff",
    "--name-only",
    "--no-renames",
    since,
    "HEAD",
  );
  const own = names(
    root,
    "diff",
    "--name-only",
    "--no-renames",
    "origin/main...HEAD",
  );
  const earlierBase = names(root, "merge-base", since, "origin/main")?.[0];
  const base = names(root, "merge-base", "HEAD", "origin/main")?.[0];
  const merged =
    earlierBase &&
    base &&
    names(root, "diff", "--name-only", "--no-renames", earlierBase, base);
  if (!changed || !own || !merged) {
    return undefined;
  }
  const ownFiles = new Set(own);
  const mergedFiles = new Set(merged);
  return changed.filter((file) => ownFiles.has(file) || !mergedFiles.has(file));
}

// The base of the branch, not the tip of origin/main: a change that only main
// got after the base must not make a job of this branch run.
function baseInputHashes(root: string): CiInputHashes | undefined {
  const base = names(root, "merge-base", "HEAD", "origin/main")?.[0];
  return base ? computeRepoInputHashes(root, base) : undefined;
}

function planLocalCi({
  root,
  passedInputs,
  passedHeads,
}: {
  root: string;
  passedInputs?: PassedInputs;
  passedHeads?: PassedHeads;
}): LocalCiPlan {
  const hashes = computeRepoInputHashes(root);
  const baseHashes = baseInputHashes(root);
  const project = loadProjectCiInputs(root);
  // After a merge of the base branch, a job that passed runs again only when
  // the branch's own changes since that pass reach its inputs.
  const onlyMergedSince = (job: CiJobName) => {
    const since = passedHeads?.[job];
    if (!since || passedInputs?.[job] === undefined) {
      return false;
    }
    const own = ownChangesSince(root, since);
    return (
      own !== undefined &&
      !own.some((file) => matchesJobInput(job, file, project))
    );
  };
  const merged = new Set<CiJobName>();
  const skippedJob = (job: CiJobName) => {
    if (
      hashes[job] === baseHashes?.[job] ||
      hashes[job] === passedInputs?.[job]
    ) {
      return true;
    }
    if (onlyMergedSince(job)) {
      merged.add(job);
      return true;
    }
    return false;
  };

  const commands: PlannedCommand[] = [];
  const skipped: SkippedJob[] = [];

  if (skippedJob("scriptTests")) {
    commands.push({ args: ["run", "ci:checks:fast"] });
    skipped.push({ job: "scriptTests", command: "pnpm run check:scripts" });
  } else {
    commands.push({ args: ["run", "ci:checks"], job: "scriptTests" });
  }

  const hostedOnly = new Set<CiJobName>(project.hostedOnly);
  for (const [job, args] of [
    ["appTests", ["run", "test:app"]],
    ["browser", ["run", "test:browser", "--forbid-only"]],
    ["liveStart", ["run", "test:live-start"]],
  ] as const) {
    const command = `pnpm ${args.join(" ")}`;
    if (hostedOnly.has(job)) {
      skipped.push({ job, command, hostedOnly: true });
    } else if (skippedJob(job)) {
      skipped.push({ job, command });
    } else {
      commands.push({ args: [...args], job });
    }
  }

  if (hasProjectLocalCiScript(root)) {
    commands.push({ args: ["run", "ci:local:project"] });
  }

  return {
    hashes,
    commands,
    skipped: skipped.map((entry) =>
      merged.has(entry.job) ? { ...entry, merged: true } : entry,
    ),
  };
}

export function localCiCommands({
  root,
  changedFiles,
}: {
  root: string;
  changedFiles: readonly string[] | undefined;
}): string[][] {
  const project = loadProjectCiInputs(root);
  const hostedOnly = new Set<CiJobName>(project.hostedOnly);
  const runScripts =
    changedFiles === undefined || needsScriptTests(changedFiles, project);
  const runAppTests =
    !hostedOnly.has("appTests") &&
    (changedFiles === undefined || needsAppTests(changedFiles, project));
  const runBrowser =
    !hostedOnly.has("browser") &&
    (changedFiles === undefined || needsBrowserTests(changedFiles, project));
  const runLiveStart =
    !hostedOnly.has("liveStart") &&
    (changedFiles === undefined || needsLiveStart(changedFiles, project));
  const commands: string[][] = [
    ["run", runScripts ? "ci:checks" : "ci:checks:fast"],
  ];
  if (runAppTests) {
    commands.push(["run", "test:app"]);
  }
  if (runBrowser) {
    commands.push(["run", "test:browser", "--forbid-only"]);
  }
  if (runLiveStart) {
    commands.push(["run", "test:live-start"]);
  }
  if (hasProjectLocalCiScript(root)) {
    commands.push(["run", "ci:local:project"]);
  }
  return commands;
}

const sleepSync = (ms: number) => {
  if (ms > 0) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  }
};

function getJson<Result>(endpoint: string): Result | undefined {
  const result = spawnSync("gh", ["api", "--method", "GET", endpoint], {
    encoding: "utf8",
  });
  if (result.error || result.status !== 0) {
    return undefined;
  }
  try {
    return JSON.parse(result.stdout) as Result;
  } catch {
    return undefined;
  }
}

// Marking a draft ready right after `git push` can race GitHub's async
// `synchronize` handling, causing GitHub to drop `ready_for_review` and leave
// all checks `skipped` from the draft push.
export function waitForDraftPush({
  repo,
  pullsRoute,
  sourceHead,
  timeoutMs = Number(process.env.PR_READY_SYNC_TIMEOUT_MS ?? 30_000),
  pollMs = Number(process.env.PR_READY_SYNC_POLL_MS ?? 1_000),
}: {
  repo: string;
  pullsRoute: string;
  sourceHead: string;
  timeoutMs?: number;
  pollMs?: number;
}) {
  const deadline = Date.now() + timeoutMs;
  let headSynced = false;
  while (true) {
    if (!headSynced) {
      const pulls = getJson<{ head: { sha: string } }[]>(pullsRoute);
      headSynced = pulls?.[0]?.head.sha === sourceHead;
    }
    if (headSynced) {
      const runs = getJson<{ workflow_runs: { status: string }[] }>(
        `${repo}/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${sourceHead}&per_page=10`,
      );
      if (runs?.workflow_runs.some((entry) => entry.status === "completed")) {
        return;
      }
    }
    if (Date.now() >= deadline) {
      if (!headSynced) {
        fail(
          `GitHub did not update the pull request head to ${sourceHead} in time. Run the ship step again.`,
        );
      }
      console.warn(
        `Warning: Draft CI synchronize run for ${sourceHead} did not finish within ${timeoutMs} ms; marking ready anyway.`,
      );
      return;
    }
    sleepSync(Math.min(pollMs, Math.max(0, deadline - Date.now())));
  }
}

export function warnOpenBlackBoxFailure(repo: string) {
  const issues = getJson<{ number: number; html_url: string }[]>(
    `${repo}/issues?state=open&labels=black-box-failure&per_page=10`,
  );
  if (issues && issues.length > 0) {
    console.warn(
      `Warning: The scheduled black box suite is failing on main (${issues.map((issue) => `#${issue.number} ${issue.html_url}`).join(", ")}). Tell the person and offer to fix it.`,
    );
  }
}

export function blackBoxCoverageLine(root: string): string {
  if (!existsSync(path.join(root, COVERAGE_MANIFEST_PATH))) {
    return "";
  }
  const coverage = analyzeBlackBoxCoverage(root);
  if (coverage.errors.length > 0) {
    return "";
  }
  const summary = formatBlackBoxCoverageSummary(coverage);
  return coverage.hasWarnings ? `\n- Warning: ${summary}` : `\n- ${summary}`;
}
