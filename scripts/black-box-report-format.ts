import { COVERAGE_MANIFEST_PATH } from "./check-black-box-coverage.ts";
import type {
  BlackBoxSnapshot,
  CoverageDelta,
  TestCounts,
} from "./black-box-report-snapshot.ts";

const MAX_LISTED = 50;
// GitHub caps one step summary at 1 MiB. The e2e page stays under 60,000
// characters, so this cap only stops a damaged file.
const MAX_REPORT_CHARS = 100_000;

const COUNT_ORDER: (keyof TestCounts)[] = [
  "failed",
  "interrupted",
  "flaky",
  "passed",
  "skipped",
];

const OUTCOME_WORDS: Record<string, string> = {
  success: "passed",
  failure: "failed",
  cancelled: "was cancelled",
  skipped: "was skipped",
};

function outcomeWord(outcome: string): string {
  return OUTCOME_WORDS[outcome] ?? `ended with "${outcome}"`;
}

function countText(counts: TestCounts): string {
  const parts = COUNT_ORDER.filter((key) => counts[key] > 0).map(
    (key) => `${counts[key]} ${key}`,
  );
  return parts.length > 0 ? parts.join(", ") : "no tests ran";
}

function signed(label: string, value: number): string {
  return value === 0
    ? `${label} unchanged`
    : `${label} ${value > 0 ? "+" : ""}${value}`;
}

function percentPoints(value: number): string {
  if (value === 0) {
    return "no change";
  }
  const unit = Math.abs(value) === 1 ? "point" : "points";
  return `${value > 0 ? "+" : ""}${value} percentage ${unit}`;
}

function markdownText(text: string): string {
  return text
    .replaceAll(/[\r\n]+/g, " ")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("|", "\\|")
    .replaceAll("`", "'");
}

function code(text: string): string {
  return `\`${markdownText(text)}\``;
}

function safeUrl(url: string | null): string | null {
  if (!url) {
    return null;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !/[\s|<>()]/.test(url) ? url : null;
  } catch {
    return null;
  }
}

function listed(items: string[], render: (item: string) => string): string {
  const shown = items.slice(0, MAX_LISTED).map(render).join(", ");
  const more = items.length - MAX_LISTED;
  return more > 0 ? `${shown} and ${more} more` : shown;
}

function earlierRun(delta: CoverageDelta): string {
  const sha = delta.previousSha
    ? ` (${code(delta.previousSha.slice(0, 12))})`
    : "";
  const url = safeUrl(delta.previousRunUrl);
  return url ? `[the earlier run](${url})${sha}` : `the earlier run${sha}`;
}

function testSection(snapshot: BlackBoxSnapshot, delta: CoverageDelta | null) {
  const lines = ["### Test results", ""];
  if (!snapshot.tests) {
    lines.push(
      `No test counts are available. ${snapshot.testsNote ?? ""}`.trim(),
      `The job outcome is ${code(snapshot.outcome)}.`,
    );
    return lines;
  }
  const { counts, failed } = snapshot.tests;
  const before = delta?.previousTests?.counts;
  lines.push(
    before ? "| Result | This run | Earlier run |" : "| Result | This run |",
    before ? "| --- | ---: | ---: |" : "| --- | ---: |",
  );
  for (const key of ["selected", ...COUNT_ORDER] as (keyof TestCounts)[]) {
    lines.push(
      before
        ? `| ${key} | ${counts[key]} | ${before[key]} |`
        : `| ${key} | ${counts[key]} |`,
    );
  }
  if (failed.length > 0) {
    lines.push(
      "",
      `#### Tests that failed, were interrupted or were flaky (${failed.length})`,
      "",
    );
    for (const test of failed.slice(0, MAX_LISTED)) {
      const file = test.file ? ` in ${code(test.file)}` : "";
      lines.push(`- ${markdownText(test.title)}${file}: ${test.status}`);
    }
    if (failed.length > MAX_LISTED) {
      lines.push(`- ${failed.length - MAX_LISTED} more in the run report.`);
    }
  }
  return lines;
}

function coverageSection(
  snapshot: BlackBoxSnapshot,
  delta: CoverageDelta | null,
  previousNote: string,
) {
  const lines = ["### Black box coverage", ""];
  const coverage = snapshot.coverage;
  if (!coverage) {
    lines.push(
      `Coverage is not available because ${code(COVERAGE_MANIFEST_PATH)} is not valid:`,
      "",
      ...snapshot.coverageErrors
        .slice(0, MAX_LISTED)
        .map((error) => `- ${markdownText(error)}`),
    );
    return lines;
  }
  lines.push(
    `${coverage.coveredCount} of ${coverage.totalUnits} workflows and features have black box tests (${coverage.percent}%).`,
  );
  if (delta) {
    lines.push(
      "",
      `Since ${earlierRun(delta)}: ${percentPoints(delta.percent)}, ${signed("covered", delta.coveredCount)}, ${signed("total", delta.totalUnits)}.`,
    );
    if (delta.newlyCovered.length > 0) {
      lines.push(
        "",
        `Newly covered (${delta.newlyCovered.length}): ${listed(delta.newlyCovered, code)}.`,
      );
    }
    if (delta.noLongerCovered.length > 0) {
      lines.push(
        "",
        `No longer covered (${delta.noLongerCovered.length}): ${listed(delta.noLongerCovered, code)}.`,
      );
    }
    if (delta.newlyMissing.length > 0) {
      lines.push(
        "",
        `New features without a manifest entry (${delta.newlyMissing.length}): ${listed(delta.newlyMissing, code)}.`,
      );
    }
  } else {
    lines.push(
      "",
      previousNote || "The earlier run has no coverage counts to compare.",
    );
  }
  if (coverage.missing.length > 0 || coverage.unstable.length > 0) {
    lines.push("", "| Feature or workflow | Status |", "| --- | --- |");
    for (const feature of coverage.missing.slice(0, MAX_LISTED)) {
      lines.push(`| ${code(feature)} | Missing from the manifest |`);
    }
    for (const item of coverage.unstable.slice(0, MAX_LISTED)) {
      lines.push(`| ${code(item.key)} | Unstable (${code(item.issue)}) |`);
    }
    const hidden =
      Math.max(0, coverage.missing.length - MAX_LISTED) +
      Math.max(0, coverage.unstable.length - MAX_LISTED);
    if (hidden > 0) {
      lines.push(
        `| ${hidden} more | Run \`pnpm run check:black-box-coverage\` |`,
      );
    }
  }
  return lines;
}

export function formatGithubSummary({
  snapshot,
  delta,
  previousNote,
  reportMarkdown,
}: {
  snapshot: BlackBoxSnapshot;
  delta: CoverageDelta | null;
  previousNote: string;
  reportMarkdown: string | null;
}): string {
  const runUrl = safeUrl(snapshot.runUrl);
  const lines = [`## Black box suite ${outcomeWord(snapshot.outcome)}`, ""];
  if (snapshot.scenario) {
    lines.push(
      `This run tested only ${code(snapshot.scenario)}. The counts are not for the full suite.`,
      "",
    );
  }
  lines.push(
    ...testSection(snapshot, delta),
    "",
    ...coverageSection(snapshot, delta, previousNote),
  );
  if (reportMarkdown) {
    const text =
      reportMarkdown.length > MAX_REPORT_CHARS
        ? `${reportMarkdown.slice(0, MAX_REPORT_CHARS)}\n\n_The report is longer than this page allows. The run artifact has the full report._`
        : reportMarkdown;
    lines.push(
      "",
      "<details>",
      "<summary>Full e2e report</summary>",
      "",
      text.trim(),
      "",
      "</details>",
    );
  }
  if (runUrl) {
    lines.push("", `[Open the workflow run](${runUrl})`);
  }
  return `${lines.join("\n")}\n`;
}

function slackText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * A short message for one channel that all projects share, so the
 * repository name comes first. It holds no test titles or error text:
 * the channel can have more readers than the repository.
 */
export function formatSlackMessage({
  snapshot,
  delta,
}: {
  snapshot: BlackBoxSnapshot;
  delta: CoverageDelta | null;
}): { text: string } {
  const repository = slackText(snapshot.repository ?? "Unknown repository");
  const scope = snapshot.scenario ? " (one scenario)" : "";
  const lines = [
    `*${repository}*: black box suite ${slackText(outcomeWord(snapshot.outcome))}${scope}`,
    snapshot.tests
      ? `Tests: ${countText(snapshot.tests.counts)}`
      : "Tests: no report",
  ];
  if (snapshot.coverage) {
    const { coveredCount, totalUnits, percent } = snapshot.coverage;
    let line = `Coverage: ${coveredCount} of ${totalUnits} (${percent}%)`;
    if (delta) {
      line += `, ${percentPoints(delta.percent)} since the earlier run`;
      if (delta.newlyCovered.length > 0) {
        line += `, ${delta.newlyCovered.length} newly covered`;
      }
      if (delta.noLongerCovered.length > 0) {
        line += `, ${delta.noLongerCovered.length} no longer covered`;
      }
    } else {
      line += ", no earlier run to compare";
    }
    lines.push(line);
  } else {
    lines.push("Coverage: the manifest is not valid");
  }
  const runUrl = safeUrl(snapshot.runUrl);
  if (runUrl) {
    lines.push(`<${runUrl}|Open the workflow run>`);
  }
  return { text: lines.join("\n") };
}
