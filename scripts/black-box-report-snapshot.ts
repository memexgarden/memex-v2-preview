import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { analyzeBlackBoxCoverage } from "./check-black-box-coverage.ts";

// A snapshot with another version is not compared, so a format change never
// produces a wrong delta. Increase it when a field changes its meaning.
export const SNAPSHOT_VERSION = 1;

const COUNT_KEYS = [
  "discovered",
  "selected",
  "executed",
  "passed",
  "failed",
  "interrupted",
  "flaky",
  "skipped",
] as const;

export type TestCounts = Record<(typeof COUNT_KEYS)[number], number>;

export interface FailedTest {
  title: string;
  file: string;
  status: string;
}

export interface TestSnapshot {
  runStatus: string;
  counts: TestCounts;
  failed: FailedTest[];
}

export interface CoverageSnapshot {
  coveredCount: number;
  totalUnits: number;
  percent: number;
  covered: string[];
  unstable: { key: string; issue: string }[];
  missing: string[];
}

export interface BlackBoxSnapshot {
  version: typeof SNAPSHOT_VERSION;
  generatedAt: string;
  repository: string | null;
  sha: string | null;
  outcome: string;
  runUrl: string | null;
  scenario: string | null;
  tests: TestSnapshot | null;
  testsNote: string | null;
  coverage: CoverageSnapshot | null;
  coverageErrors: string[];
}

export interface CoverageDelta {
  previousSha: string | null;
  previousRunUrl: string | null;
  previousTests: TestSnapshot | null;
  coveredCount: number;
  totalUnits: number;
  percent: number;
  newlyCovered: string[];
  noLongerCovered: string[];
  newlyMissing: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function parseCounts(value: unknown): TestCounts | null {
  if (!isRecord(value)) {
    return null;
  }
  const counts = {} as TestCounts;
  for (const key of COUNT_KEYS) {
    const count = value[key];
    if (!isCount(count)) {
      return null;
    }
    counts[key] = count;
  }
  return counts;
}

function failedTests(results: unknown[]): FailedTest[] {
  const failed: FailedTest[] = [];
  for (const result of results) {
    if (!isRecord(result) || result.selected === false) {
      continue;
    }
    const status = typeof result.status === "string" ? result.status : "";
    if (status === "passed" || status === "skipped") {
      continue;
    }
    const titlePath = Array.isArray(result.titlePath)
      ? result.titlePath.filter(
          (part): part is string => typeof part === "string",
        )
      : [];
    failed.push({
      title: titlePath.join(" › ") || "(untitled test)",
      file: typeof result.file === "string" ? result.file : "",
      status: status || "unknown",
    });
  }
  return failed;
}

/**
 * Reads the counts from `report.json`, which the e2e runner writes beside
 * `summary.md`. The markdown page is for people and has no stable format.
 * Error messages stay out of the snapshot: they can hold page text or
 * values from the app, and the snapshot travels to the next run.
 */
export function readTestSnapshot(reportPath: string | null): {
  tests: TestSnapshot | null;
  note: string | null;
} {
  if (!reportPath) {
    return { tests: null, note: "BLACK_BOX_REPORT_PATH is not set." };
  }
  const jsonPath = path.join(path.dirname(reportPath), "report.json");
  if (!existsSync(jsonPath)) {
    return {
      tests: null,
      note: "The run wrote no `report.json`. The suite possibly stopped before the tests started.",
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(jsonPath, "utf8"));
  } catch {
    return { tests: null, note: "`report.json` is not valid JSON." };
  }
  const run = isRecord(parsed) ? parsed.run : undefined;
  const counts = isRecord(run) ? parseCounts(run.summary) : null;
  if (!isRecord(run) || !counts) {
    return {
      tests: null,
      note: "`report.json` has no test counts in a known format.",
    };
  }
  return {
    tests: {
      runStatus: typeof run.status === "string" ? run.status : "unknown",
      counts,
      failed: Array.isArray(run.results) ? failedTests(run.results) : [],
    },
    note: null,
  };
}

export function readCoverageSnapshot(root: string): {
  coverage: CoverageSnapshot | null;
  errors: string[];
} {
  const report = analyzeBlackBoxCoverage(root);
  if (report.errors.length > 0) {
    return { coverage: null, errors: report.errors };
  }
  return {
    coverage: {
      coveredCount: report.coveredCount,
      totalUnits: report.totalUnits,
      percent: report.percent,
      covered: report.covered
        .map(({ feature, workflow }) => `${feature}.${workflow}`)
        .toSorted(),
      unstable: report.unstable
        .map(({ feature, workflow, issue }) => ({
          key: workflow ? `${feature}.${workflow}` : feature,
          issue,
        }))
        .toSorted((left, right) => left.key.localeCompare(right.key)),
      missing: report.missing.toSorted(),
    },
    errors: [],
  };
}

/** A missing, unreadable or older snapshot means a first run, not a failure. */
export function readPreviousSnapshot(file: string): {
  previous: Record<string, unknown> | null;
  note: string;
} {
  if (!existsSync(file)) {
    return {
      previous: null,
      note: "No earlier report was found. This is the first run to compare against.",
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return {
      previous: null,
      note: "The earlier report is not valid JSON, so this run has no comparison.",
    };
  }
  if (
    !isRecord(parsed) ||
    parsed.version !== SNAPSHOT_VERSION ||
    typeof parsed.generatedAt !== "string"
  ) {
    return {
      previous: null,
      note: "The earlier report has another format version, so this run has no comparison.",
    };
  }
  return { previous: parsed, note: "" };
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function previousTests(value: unknown): TestSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }
  const counts = parseCounts(value.counts);
  return counts
    ? {
        runStatus: typeof value.runStatus === "string" ? value.runStatus : "",
        counts,
        failed: [],
      }
    : null;
}

export function computeCoverageDelta({
  previous,
  current,
}: {
  previous: Record<string, unknown> | null;
  current: BlackBoxSnapshot;
}): CoverageDelta | null {
  if (!previous || !current.coverage || !isRecord(previous.coverage)) {
    return null;
  }
  const before = previous.coverage;
  if (
    !isCount(before.coveredCount) ||
    !isCount(before.totalUnits) ||
    typeof before.percent !== "number"
  ) {
    return null;
  }
  const beforeCovered = new Set(stringList(before.covered));
  const beforeMissing = new Set(stringList(before.missing));
  const nowCovered = new Set(current.coverage.covered);
  return {
    previousSha: typeof previous.sha === "string" ? previous.sha : null,
    previousRunUrl:
      typeof previous.runUrl === "string" ? previous.runUrl : null,
    // Counts of a one-scenario run do not compare with a full run.
    previousTests:
      (previous.scenario ?? null) === current.scenario
        ? previousTests(previous.tests)
        : null,
    coveredCount: current.coverage.coveredCount - before.coveredCount,
    totalUnits: current.coverage.totalUnits - before.totalUnits,
    percent: current.coverage.percent - before.percent,
    newlyCovered: current.coverage.covered.filter(
      (key) => !beforeCovered.has(key),
    ),
    noLongerCovered: [...beforeCovered].filter((key) => !nowCovered.has(key)),
    newlyMissing: current.coverage.missing.filter(
      (feature) => !beforeMissing.has(feature),
    ),
  };
}
