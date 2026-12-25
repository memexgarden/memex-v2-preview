/* oxlint-disable no-console */
// Joins the reports of the black box groups into one, in the format that
// scripts/black-box-report.ts and scripts/black-box-failure-issue.ts read:
//
//   node scripts/ci/black-box-results.mjs <group>...
//
// Reads testing/e2e/.artifacts/groups/, writes testing/e2e/.artifacts/web/, and
// fails when a test failed, a group has no report, or a scenario file of a
// complete run is in no report.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { blackBoxGroups, exclusions } from "./black-box-groups.mjs";

const COUNTS = [
  "discovered",
  "selected",
  "executed",
  "passed",
  "failed",
  "interrupted",
  "flaky",
  "skipped",
];

const readJson = (file) =>
  existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;

const zero = () => Object.fromEntries(COUNTS.map((name) => [name, 0]));

/** The backend tests, in the format of the browser runner. */
function vitestRun(report) {
  const summary = {
    ...zero(),
    passed: report.numPassedTests,
    failed: report.numFailedTests,
    skipped: report.numPendingTests + (report.numTodoTests ?? 0),
  };
  const results = report.testResults.flatMap(({ name, assertionResults }) => {
    const file = name.slice(Math.max(0, name.indexOf("server/src/")));
    // A file that does not load has no test and counts nowhere else.
    if (assertionResults.length === 0) {
      summary.failed += 1;
      return [
        { file, titlePath: ["the file does not load"], status: "failed" },
      ];
    }
    return assertionResults.map((test) => ({
      file,
      titlePath: [...test.ancestorTitles, test.title],
      status: test.status === "pending" ? "skipped" : test.status,
    }));
  });
  summary.executed = summary.passed + summary.failed;
  summary.selected = summary.executed + summary.skipped;
  return { summary, results };
}

// A browser report also lists the scenarios of the other groups, as skipped.
// The extension runner names files from testing/e2e, the other from the root.
/**
 * @param {string} directory
 * @returns {{
 *   runs: {
 *     summary: Record<string, number>,
 *     results: { file: string, titlePath: string[], status: string }[],
 *   }[],
 *   computer?: { passed: boolean },
 * }}
 */
export function readGroup(directory) {
  const runs = [];
  if (!existsSync(directory)) return { runs };
  for (const entry of readdirSync(directory).toSorted()) {
    const run = readJson(path.join(directory, entry, "report.json"))?.run;
    if (!run) continue;
    runs.push({
      summary: run.summary,
      results: run.results
        .filter(({ selected }) => selected !== false)
        .map((result) => ({
          ...result,
          file: result.file.replace(/^scenarios\//, "testing/e2e/scenarios/"),
        })),
    });
  }
  const vitest = readJson(path.join(directory, "vitest.json"));
  if (vitest) runs.push(vitestRun(vitest));
  return { runs, computer: readJson(path.join(directory, "computer.json")) };
}

export function joinGroups({ groups, scenarioFiles }) {
  const summary = zero();
  const results = [];
  const rows = [];
  const problems = [];
  for (const { name, runs, computer } of groups) {
    const counts = zero();
    for (const run of runs) {
      for (const key of COUNTS) counts[key] += run.summary[key] ?? 0;
      results.push(...run.results);
    }
    for (const key of COUNTS) summary[key] += counts[key];
    if (runs.length === 0) problems.push(`The group ${name} has no report.`);
    // The backend or the cleanup can also fail after each test passed.
    else if (!computer?.passed && counts.failed + counts.interrupted === 0) {
      problems.push(`The group ${name} ended with an error. See its job.`);
    }
    rows.push({ name, counts, computer });
  }
  // Each browser run discovers the scenarios of all groups.
  summary.discovered = summary.selected;
  const ran = new Set(results.map(({ file }) => file));
  for (const file of scenarioFiles) {
    if (!ran.has(file)) problems.push(`${file} did not run.`);
  }
  const passed =
    problems.length === 0 && summary.failed + summary.interrupted === 0;
  return { passed, summary, results, rows, problems };
}

export function formatSummary({ passed, summary, results, rows, problems }) {
  const bad = results.filter(
    ({ status }) => !["passed", "skipped", "flaky"].includes(status),
  );
  const expected = results.filter(
    ({ status, expectedFailure }) => status === "passed" && expectedFailure,
  );
  return [
    `### ${passed ? "Passed" : "Failed"}: ${summary.passed} passed, ${summary.failed + summary.interrupted} failed, ${summary.flaky} flaky, ${summary.skipped} skipped`,
    "",
    "| Group | Passed | Failed | Flaky | Skipped | Minutes | Peak RAM | Peak disk (added) | Runner |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map(({ name, counts, computer }) =>
      [
        "",
        name,
        counts.passed,
        counts.failed + counts.interrupted,
        counts.flaky,
        counts.skipped,
        computer ? (computer.seconds / 60).toFixed(1) : "-",
        computer ? `${computer.peakMemoryGb} GB` : "-",
        computer
          ? `${computer.peakDiskGb} GB (${computer.addedDiskGb} GB)`
          : "-",
        computer?.runner ?? "-",
        "",
      ]
        .join(" | ")
        .trim(),
    ),
    "",
    ...(problems.length
      ? ["**Not complete**", "", ...problems.map((line) => `- ${line}`), ""]
      : []),
    ...(bad.length
      ? [
          "**Failed tests**",
          "",
          ...bad.map(
            ({ file, titlePath }) => `- \`${file}\`: ${titlePath.join(" › ")}`,
          ),
          "",
        ]
      : []),
    ...(expected.length
      ? [
          "**Known failures**, counted as passed because they still fail",
          "",
          ...expected.map(
            ({ file, titlePath, expectedFailure }) =>
              `- \`${file}\`: ${titlePath.join(" › ")} (${expectedFailure.reason})`,
          ),
          "",
        ]
      : []),
    "**Left out**",
    "",
    ...exclusions.map(({ what, reason }) => `- \`${what}\`: ${reason}`),
    "",
  ].join("\n");
}

function main(names) {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const artifacts = path.join(root, "testing/e2e/.artifacts");
  const complete = blackBoxGroups.every((name) => names.includes(name));
  const joined = joinGroups({
    groups: names.map((name) => ({
      name,
      ...readGroup(path.join(artifacts, "groups", name)),
    })),
    scenarioFiles: complete
      ? execFileSync(
          "git",
          ["ls-files", "--", "testing/e2e/scenarios/**/*.e2e.ts"],
          { cwd: root, encoding: "utf8" },
        )
          .split("\n")
          .filter(Boolean)
      : [],
  });
  const text = formatSummary(joined);
  mkdirSync(path.join(artifacts, "web"), { recursive: true });
  writeFileSync(path.join(artifacts, "web/summary.md"), text);
  writeFileSync(
    path.join(artifacts, "web/report.json"),
    `${JSON.stringify({
      run: {
        status: joined.passed ? "passed" : "failed",
        summary: joined.summary,
        results: joined.results,
      },
    })}\n`,
  );
  console.log(text);
  if (!joined.passed) process.exitCode = 1;
}

if (import.meta.main) {
  const names = process.argv.slice(2);
  main(names.length > 0 ? names : blackBoxGroups);
}
