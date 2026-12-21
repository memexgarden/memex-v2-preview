import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const FAILURE_ISSUE_LABEL = "black-box-failure";
export const FAILURE_ISSUE_MARKER = "<!-- black-box-nightly-failure -->";

interface GitHubIssue {
  number: number;
  body?: string;
  html_url?: string;
  pull_request?: unknown;
  user?: { login?: string; type?: string };
}

export interface FailureIssueOptions {
  repository: string;
  outcome: string;
  sha: string;
  runId: string;
  runUrl: string;
  reportPath?: string;
  gh?: (
    args: string[],
    input?: string,
    allowFailure?: boolean,
  ) => {
    status: number;
    stdout: string;
    stderr: string;
  };
}

function defaultGh(
  args: string[],
  input?: string,
  allowFailure = false,
): { status: number; stdout: string; stderr: string } {
  const result = spawnSync("gh", args, {
    encoding: "utf8",
    ...(input !== undefined ? { input } : {}),
  });
  const status = result.status ?? 1;
  if ((result.error || status !== 0) && !allowFailure) {
    throw new Error(
      `gh ${args.join(" ")} failed: ${result.error?.message ?? result.stderr}`,
    );
  }
  return {
    status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function flattenPages<Item>(raw: string): Item[] {
  const parsed = JSON.parse(raw) as Item[] | Item[][];
  return Array.isArray(parsed) && parsed.every((entry) => Array.isArray(entry))
    ? (parsed as Item[][]).flat()
    : (parsed as Item[]);
}

function isBotAuthor(user: GitHubIssue["user"]): boolean {
  return user?.type === "Bot" || user?.login === "github-actions[bot]";
}

function readReportExcerpt(reportPath?: string): string | null {
  if (!reportPath || !existsSync(reportPath)) {
    return null;
  }
  const text = readFileSync(reportPath, "utf8").trim();
  if (!text) {
    return null;
  }
  const limit = 4000;
  return text.length > limit
    ? `${text.slice(0, limit)}\n\n...(truncated, see run artifacts for full report)`
    : text;
}

export function buildFailureIssueBody(options: {
  sha: string;
  outcome: string;
  runId: string;
  runUrl: string;
  reportExcerpt: string | null;
}): string {
  const shortSha = options.sha.slice(0, 12);
  const lines = [
    FAILURE_ISSUE_MARKER,
    "> [!CAUTION]",
    `> **The scheduled black box suite did not pass on \`main\` (\`${shortSha}\`).**`,
    "> Full-project rewrite coverage is degraded until the suite passes again.",
    "",
    `- **Outcome:** \`${options.outcome}\``,
    `- **Commit:** \`${options.sha}\``,
    `- **Workflow run:** ${options.runUrl}`,
    "",
    "## Fix with an agent",
    "",
    "Paste this prompt into an agent session to investigate and fix the failure:",
    "",
    "```text",
    `Investigate and fix the failing scheduled black box suite from ${options.runUrl} (commit ${options.sha}). Inspect failed logs with \`gh run view ${options.runId} --log-failed\` and download artifacts with \`gh run download ${options.runId}\`. Reproduce failing scenarios locally with \`pnpm run test:e2e testing/e2e/scenarios/<file>.e2e.ts\`, fix the regression or page object, and open a draft pull request.`,
    "```",
  ];
  if (options.reportExcerpt) {
    lines.push("", "## Run report", "", options.reportExcerpt);
  }
  return lines.join("\n") + "\n";
}

export function syncBlackBoxFailureIssue(
  options: FailureIssueOptions,
): "created" | "updated" | "closed" | "none" {
  const gh = options.gh ?? defaultGh;
  const listed = gh([
    "api",
    "--method",
    "GET",
    "--paginate",
    "--slurp",
    `repos/${options.repository}/issues?state=open&labels=${FAILURE_ISSUE_LABEL}&per_page=100`,
  ]);
  const issues = flattenPages<GitHubIssue>(listed.stdout);
  const existing = issues.find(
    (issue) =>
      !issue.pull_request &&
      isBotAuthor(issue.user) &&
      (issue.body ?? "").includes(FAILURE_ISSUE_MARKER),
  );
  const shortSha = options.sha.slice(0, 12);

  if (options.outcome === "success") {
    if (!existing) {
      return "none";
    }
    gh(
      [
        "api",
        "--method",
        "POST",
        `repos/${options.repository}/issues/${existing.number}/comments`,
        "--input",
        "-",
      ],
      JSON.stringify({
        body: `The scheduled black box suite passed at \`${shortSha}\` (${options.runUrl}). Closing this tracking issue.`,
      }),
    );
    gh(
      [
        "api",
        "--method",
        "PATCH",
        `repos/${options.repository}/issues/${existing.number}`,
        "--input",
        "-",
      ],
      JSON.stringify({ state: "closed" }),
    );
    return "closed";
  }

  const labelResult = gh(
    [
      "api",
      "--method",
      "POST",
      `repos/${options.repository}/labels`,
      "--input",
      "-",
    ],
    JSON.stringify({
      name: FAILURE_ISSUE_LABEL,
      color: "b60205",
      description: "Scheduled black box test suite failure on main",
    }),
    true,
  );
  if (labelResult.status !== 0) {
    const combined = `${labelResult.stdout}\n${labelResult.stderr}`;
    if (!/already_exists|HTTP 422/i.test(combined)) {
      throw new Error(
        `Could not ensure label ${FAILURE_ISSUE_LABEL}: ${combined}`,
      );
    }
  }

  const body = buildFailureIssueBody({
    sha: options.sha,
    outcome: options.outcome,
    runId: options.runId,
    runUrl: options.runUrl,
    reportExcerpt: readReportExcerpt(options.reportPath),
  });

  if (existing) {
    gh(
      [
        "api",
        "--method",
        "PATCH",
        `repos/${options.repository}/issues/${existing.number}`,
        "--input",
        "-",
      ],
      JSON.stringify({ body }),
    );
    gh(
      [
        "api",
        "--method",
        "POST",
        `repos/${options.repository}/issues/${existing.number}/comments`,
        "--input",
        "-",
      ],
      JSON.stringify({
        body: `Black box suite still failing (\`${options.outcome}\`) at \`${shortSha}\`: ${options.runUrl}`,
      }),
    );
    return "updated";
  }

  gh(
    [
      "api",
      "--method",
      "POST",
      `repos/${options.repository}/issues`,
      "--input",
      "-",
    ],
    JSON.stringify({
      title: "Black box suite failed on main",
      body,
      labels: [FAILURE_ISSUE_LABEL],
    }),
  );
  return "created";
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const repository = process.env.GITHUB_REPOSITORY ?? "";
  const outcome = process.env.BLACK_BOX_OUTCOME ?? "";
  const sha = process.env.BLACK_BOX_SHA ?? "";
  const runId = process.env.BLACK_BOX_RUN_ID ?? "";
  const runUrl = process.env.BLACK_BOX_RUN_URL ?? "";
  const reportPath = process.env.BLACK_BOX_REPORT_PATH;
  if (!repository || !outcome || !sha || !runId || !runUrl) {
    throw new Error(
      "Set GITHUB_REPOSITORY, BLACK_BOX_OUTCOME, BLACK_BOX_SHA, BLACK_BOX_RUN_ID, and BLACK_BOX_RUN_URL.",
    );
  }
  const action = syncBlackBoxFailureIssue({
    repository,
    outcome,
    sha,
    runId,
    runUrl,
    ...(reportPath ? { reportPath } : {}),
  });
  console.log(`Black box failure issue: ${action}.`);
}
