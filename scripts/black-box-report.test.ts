import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { COVERAGE_MANIFEST_PATH } from "./check-black-box-coverage.ts";
import {
  formatGithubSummary,
  formatSlackMessage,
} from "./black-box-report-format.ts";
import {
  type BlackBoxSnapshot,
  computeCoverageDelta,
  readCoverageSnapshot,
  readPreviousSnapshot,
  readTestSnapshot,
  SNAPSHOT_VERSION,
} from "./black-box-report-snapshot.ts";

const SCRIPT = fileURLToPath(new URL("black-box-report.ts", import.meta.url));
const RUN_URL = "https://github.com/acme/app/actions/runs/20";
const SECRET_TITLE = "signs in with <secret> & token|value";

function makeRoot(t: TestContext, files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "black-box-report-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return root;
}

// The shape that the e2e runner writes to `report.json`: `run.summary` with
// the counts and one row in `run.results` for each test.
function reportJson(
  rows: { title: string; status: string; selected?: boolean }[],
) {
  const selected = rows.filter((row) => row.selected !== false);
  const count = (...statuses: string[]) =>
    selected.filter((row) => statuses.includes(row.status)).length;
  return JSON.stringify({
    run: {
      status: count("failed", "timed-out") > 0 ? "failed" : "passed",
      summary: {
        discovered: rows.length,
        selected: selected.length,
        executed: count("passed", "failed", "timed-out", "flaky"),
        passed: count("passed"),
        failed: count("failed", "timed-out"),
        interrupted: count("interrupted"),
        flaky: count("flaky"),
        skipped: count("skipped"),
      },
      results: rows.map((row) => ({
        titlePath: ["auth", row.title],
        file: "testing/e2e/scenarios/session.e2e.ts",
        selected: row.selected ?? true,
        status: row.status,
      })),
    },
  });
}

// Two features: `auth` has one covered and one unstable workflow, and `notes`
// has no manifest entry.
const COVERAGE_FILES = {
  "client/src/features/auth/ui/page.tsx": "export {};\n",
  "client/src/features/notes/ui/page.tsx": "export {};\n",
  "testing/e2e/scenarios/session.e2e.ts": "export {};\n",
  [COVERAGE_MANIFEST_PATH]: JSON.stringify({
    features: {
      auth: {
        workflows: {
          "sign-in": {
            status: "covered",
            scenarios: ["testing/e2e/scenarios/session.e2e.ts"],
          },
          "sign-up": { status: "unstable", issue: "app-7" },
        },
      },
    },
  }),
};

function snapshotOf(root: string, overrides: Partial<BlackBoxSnapshot> = {}) {
  const { tests, note } = readTestSnapshot(
    path.join(root, "web", "summary.md"),
  );
  const { coverage, errors } = readCoverageSnapshot(root);
  return {
    version: SNAPSHOT_VERSION,
    generatedAt: "2026-12-20T00:00:00.000Z",
    repository: "acme/app",
    sha: "b".repeat(40),
    outcome: "failure",
    runUrl: RUN_URL,
    scenario: null,
    tests,
    testsNote: note,
    coverage,
    coverageErrors: errors,
    ...overrides,
  } satisfies BlackBoxSnapshot;
}

test("reads the counts and the tests that did not pass from report.json", (t) => {
  const root = makeRoot(t, {
    "web/report.json": reportJson([
      { title: "signs in", status: "passed" },
      { title: SECRET_TITLE, status: "failed" },
      { title: "signs out", status: "flaky" },
      { title: "resets", status: "skipped" },
      { title: "not selected", status: "failed", selected: false },
    ]),
  });

  const { tests, note } = readTestSnapshot(path.join(root, "web/summary.md"));

  assert.equal(note, null);
  assert.equal(tests?.runStatus, "failed");
  assert.equal(tests?.counts.selected, 4);
  assert.equal(tests?.counts.failed, 1);
  assert.deepEqual(
    tests?.failed.map(({ title, status }) => [title, status]),
    [
      [`auth › ${SECRET_TITLE}`, "failed"],
      ["auth › signs out", "flaky"],
    ],
  );
});

test("gives a note and no counts when report.json is missing or not valid", (t) => {
  const root = makeRoot(t, { "bad/report.json": "{" });

  assert.match(
    readTestSnapshot(path.join(root, "none/summary.md")).note ?? "",
    /wrote no `report.json`/,
  );
  assert.match(
    readTestSnapshot(path.join(root, "bad/summary.md")).note ?? "",
    /not valid JSON/,
  );
});

test("compares with no earlier report when it is missing, not valid or of another version", (t) => {
  const root = makeRoot(t, {
    "bad.json": "{",
    "old.json": JSON.stringify({ version: 0, generatedAt: "x" }),
  });

  for (const [file, note] of [
    ["none.json", /No earlier report/],
    ["bad.json", /not valid JSON/],
    ["old.json", /another format version/],
  ] as const) {
    const result = readPreviousSnapshot(path.join(root, file));
    assert.equal(result.previous, null);
    assert.match(result.note, note);
  }
});

test("lists the workflows that became covered, lost coverage or became missing", (t) => {
  const root = makeRoot(t, COVERAGE_FILES);
  const current = snapshotOf(root);
  const previous = {
    ...current,
    scenario: null,
    coverage: {
      coveredCount: 1,
      totalUnits: 2,
      percent: 50,
      covered: ["auth.sign-out"],
      unstable: [],
      missing: [],
    },
  };

  const delta = computeCoverageDelta({ previous, current });

  assert.deepEqual(current.coverage?.covered, ["auth.sign-in"]);
  assert.deepEqual(current.coverage?.missing, ["notes"]);
  assert.deepEqual(delta?.newlyCovered, ["auth.sign-in"]);
  assert.deepEqual(delta?.noLongerCovered, ["auth.sign-out"]);
  assert.deepEqual(delta?.newlyMissing, ["notes"]);
  assert.equal(delta?.totalUnits, 1);
  // The counts of a one-scenario run do not compare with a full run.
  assert.equal(
    computeCoverageDelta({
      previous: { ...previous, scenario: "session.e2e.ts" },
      current,
    })?.previousTests,
    null,
  );
});

test("keeps test titles out of the Slack message and escapes its control characters", (t) => {
  const root = makeRoot(t, {
    ...COVERAGE_FILES,
    "web/report.json": reportJson([{ title: SECRET_TITLE, status: "failed" }]),
  });
  const snapshot = snapshotOf(root, { repository: "acme/<app>&co" });

  const { text } = formatSlackMessage({ snapshot, delta: null });

  assert.ok(
    text.startsWith("*acme/&lt;app&gt;&amp;co*: black box suite failed"),
  );
  assert.match(text, /Tests: 1 failed/);
  assert.match(text, /Coverage: 1 of 3 \(33%\), no earlier run to compare/);
  assert.ok(text.endsWith(`<${RUN_URL}|Open the workflow run>`));
  assert.doesNotMatch(text, /secret|token/);
});

test("escapes test titles in the GitHub summary and shortens long lists", (t) => {
  const rows = Array.from({ length: 52 }, (_, index) => ({
    title: index === 0 ? SECRET_TITLE : `test ${index}`,
    status: "failed",
  }));
  const root = makeRoot(t, {
    ...COVERAGE_FILES,
    "web/report.json": reportJson(rows),
  });

  const summary = formatGithubSummary({
    snapshot: snapshotOf(root),
    delta: null,
    previousNote: "No earlier report was found.",
    reportMarkdown: null,
  });

  assert.match(summary, /^## Black box suite failed/);
  assert.ok(
    summary.includes("signs in with &lt;secret&gt; &amp; token\\|value"),
  );
  assert.doesNotMatch(summary, /<secret>/);
  assert.match(summary, /\(52\)/);
  assert.match(summary, /- 2 more in the run report\./);
  assert.match(summary, /\| `notes` \| Missing from the manifest \|/);
  assert.match(summary, /\| `auth\.sign-up` \| Unstable \(`app-7`\) \|/);
  assert.ok(summary.trimEnd().endsWith(`[Open the workflow run](${RUN_URL})`));
});

function runScript(root: string, env: Record<string, string>) {
  const summaryFile = path.join(root, "step-summary.md");
  const result = spawnSync(process.execPath, [SCRIPT], {
    cwd: root,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "",
      BLACK_BOX_OUTCOME: "success",
      BLACK_BOX_RUN_URL: RUN_URL,
      BLACK_BOX_REPORT_PATH: "web/summary.md",
      GITHUB_REPOSITORY: "acme/app",
      GITHUB_SHA: "c".repeat(40),
      GITHUB_STEP_SUMMARY: summaryFile,
      ...env,
    },
  });
  return { ...result, output: `${result.stdout}${result.stderr}`, summaryFile };
}

test("writes the snapshot and the step summary, and sends nothing without a webhook", (t) => {
  const root = makeRoot(t, {
    ...COVERAGE_FILES,
    "web/report.json": reportJson([{ title: "signs in", status: "passed" }]),
    "web/summary.md": "# E2E report\n",
  });

  const result = runScript(root, {});

  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /BLACK_BOX_WEBHOOK_URL is not set/);
  const snapshot = JSON.parse(
    readFileSync(path.join(root, ".black-box-report/current.json"), "utf8"),
  ) as BlackBoxSnapshot;
  assert.equal(snapshot.sha, "c".repeat(40));
  assert.equal(snapshot.tests?.counts.passed, 1);
  assert.deepEqual(snapshot.coverage?.covered, ["auth.sign-in"]);
  const summary = readFileSync(result.summaryFile, "utf8");
  assert.match(summary, /^## Black box suite passed/);
  assert.match(summary, /<summary>Full e2e report<\/summary>\n\n# E2E report/);
});

test("fails the step for a webhook URL that it refuses, and never prints the URL", (t) => {
  const root = makeRoot(t, COVERAGE_FILES);

  for (const [webhook, line] of [
    ["http://hooks.example.test/services/T0/B0/hidden-key", /must use https/],
    ["not a url hidden-key", /is not a valid URL/],
  ] as const) {
    const result = runScript(root, { BLACK_BOX_WEBHOOK_URL: webhook });

    assert.equal(result.status, 1, result.output);
    assert.match(result.output, line);
    assert.doesNotMatch(result.output, /hidden-key/);
    // The report is written before the message is sent.
    assert.ok(existsSync(path.join(root, ".black-box-report/current.json")));
  }
});
