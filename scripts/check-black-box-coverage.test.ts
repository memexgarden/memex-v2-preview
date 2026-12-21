import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import {
  analyzeBlackBoxCoverage,
  COVERAGE_COMMENT_MARKER,
  COVERAGE_MANIFEST_PATH,
  formatBlackBoxCoverageMarkdown,
  formatBlackBoxCoverageSummary,
} from "./check-black-box-coverage.ts";
import { pruneBlackBoxCoverageManifest } from "./sync-template-apply.ts";

const scriptPath = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  "check-black-box-coverage.ts",
);

function makeRepo(t: TestContext, files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "black-box-coverage-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [relative, content] of Object.entries(files)) {
    const full = path.join(dir, relative);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

test("reports 100% coverage with no warnings when all workflows use testing/e2e/", (t) => {
  const root = makeRepo(t, {
    "client/src/features/auth/ui/sign-in-page.tsx": "export {};\n",
    "client/src/features/core/ui/routes.tsx": "export {};\n",
    "client/src/features/api/client/api-client.ts": "export {};\n",
    "testing/e2e/scenarios/session.e2e.ts": "export {};\n",
    [COVERAGE_MANIFEST_PATH]: JSON.stringify({
      features: {
        auth: {
          workflows: {
            "sign-in": {
              status: "covered",
              scenarios: ["testing/e2e/scenarios/session.e2e.ts"],
            },
          },
        },
        core: {
          status: "not-applicable",
          reason: "Shared shell.",
        },
      },
    }),
  });

  const report = analyzeBlackBoxCoverage(root);
  assert.deepEqual(report.errors, []);
  assert.equal(report.coveredCount, 1);
  assert.equal(report.totalUnits, 1);
  assert.equal(report.percent, 100);
  assert.equal(report.hasGaps, false);
  assert.equal(report.hasWarnings, false);
  assert.match(
    formatBlackBoxCoverageSummary(report),
    /1 of 1 workflows\/features covered \(100%\)/,
  );
  assert.match(formatBlackBoxCoverageMarkdown(report), /> \[!NOTE\]/);
});

test("warns in red for missing features and tracks unstable workflows", (t) => {
  const root = makeRepo(t, {
    "client/src/features/auth/ui/sign-in-page.tsx": "export {};\n",
    "client/src/features/notes/ui/notes-page.tsx": "export {};\n",
    "client/src/features/billing/ui/billing-page.tsx": "export {};\n",
    "testing/e2e/scenarios/session.e2e.ts": "export {};\n",
    [COVERAGE_MANIFEST_PATH]: JSON.stringify({
      features: {
        auth: {
          workflows: {
            "sign-in": {
              status: "covered",
              scenarios: ["testing/e2e/scenarios/session.e2e.ts"],
            },
            "two-factor": {
              status: "unstable",
              issue: "app-12",
            },
          },
        },
        notes: {
          status: "unstable",
          issue: "app-42",
          note: "Workflow still changing.",
        },
      },
    }),
  });

  const summaryFile = path.join(root, "summary.md");
  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      GITHUB_ACTIONS: "true",
      GITHUB_STEP_SUMMARY: summaryFile,
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /1 of 4 workflows\/features covered \(25%\)/);
  assert.match(result.stdout, /::warning .*billing/);
  assert.match(result.stdout, /::warning .*auth\.two-factor.*app-12/);
  assert.match(result.stdout, /::warning .*notes.*app-42/);
  const summary = readFileSync(summaryFile, "utf8");
  assert.ok(summary.includes(COVERAGE_COMMENT_MARKER));
  assert.match(summary, /> \[!CAUTION\]/);
  assert.match(summary, /`billing`/);
  assert.match(summary, /`auth\.two-factor`.*`app-12`/);
});

test("uses orange WARNING when all features are tracked but a workflow is unstable", (t) => {
  const root = makeRepo(t, {
    "client/src/features/auth/ui/sign-in-page.tsx": "export {};\n",
    [COVERAGE_MANIFEST_PATH]: JSON.stringify({
      features: {
        auth: {
          workflows: {
            "sign-up": { status: "unstable", issue: "app-7" },
          },
        },
      },
    }),
  });

  const report = analyzeBlackBoxCoverage(root);
  assert.equal(report.hasGaps, true);
  assert.equal(report.hasWarnings, true);
  assert.match(formatBlackBoxCoverageMarkdown(report), /> \[!WARNING\]/);
});

test("ignores old Playwright specs, so that a project with only those has 0% coverage and passes", (t) => {
  const root = makeRepo(t, {
    "client/src/features/auth/ui/sign-in-page.tsx": "export {};\n",
    "client/src/features/auth/black-box-tests/sign-up.spec.ts": "export {};\n",
    "client/src/features/notes/ui/notes-page.tsx": "export {};\n",
    "client/src/features/notes/black-box-tests/notes.spec.ts": "export {};\n",
    [COVERAGE_MANIFEST_PATH]: JSON.stringify({ features: {} }),
  });

  const report = analyzeBlackBoxCoverage(root);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.missing, ["auth", "notes"]);
  assert.equal(report.coveredCount, 0);
  assert.equal(report.percent, 0);
  const markdown = formatBlackBoxCoverageMarkdown(report);
  assert.doesNotMatch(markdown, /spec\.ts/);

  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /0 of 2 workflows\/features covered \(0%\)/);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /spec\.ts/);
});

test("refuses the removed legacy status and says how to change the manifest", (t) => {
  const root = makeRepo(t, {
    "client/src/features/auth/ui/sign-in-page.tsx": "export {};\n",
    "client/src/features/auth/black-box-tests/sign-up.spec.ts": "export {};\n",
    [COVERAGE_MANIFEST_PATH]: JSON.stringify({
      features: {
        auth: {
          workflows: {
            "sign-up": {
              status: "legacy",
              scenarios: [
                "client/src/features/auth/black-box-tests/sign-up.spec.ts",
              ],
            },
          },
        },
      },
    }),
  });

  const report = analyzeBlackBoxCoverage(root);
  assert.equal(report.errors.length, 1);
  assert.match(report.errors[0]!, /auth\.sign-up: status "legacy" was removed/);
  assert.match(report.errors[0]!, /Remove this workflow entry/);
  assert.match(report.errors[0]!, /"unstable" with a beads issue/);

  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /status "legacy" was removed/);
});

test("fails when manifest syntax, feature names, or scenario paths are invalid", (t) => {
  const brokenJson = makeRepo(t, {
    [COVERAGE_MANIFEST_PATH]: "{not json",
  });
  assert.equal(
    spawnSync(process.execPath, [scriptPath], { cwd: brokenJson }).status,
    1,
  );

  const badEntries = makeRepo(t, {
    "client/src/features/auth/ui/sign-in-page.tsx": "export {};\n",
    "client/src/features/notes/ui/notes-page.tsx": "export {};\n",
    "client/src/features/core/ui/routes.tsx": "export {};\n",
    [COVERAGE_MANIFEST_PATH]: JSON.stringify({
      extra: true,
      features: {
        ghost: {
          status: "not-applicable",
          reason: "Removed.",
        },
        auth: {
          workflows: {
            "sign-in": {
              status: "covered",
              scenarios: ["testing/e2e/scenarios/missing.e2e.ts"],
            },
          },
        },
        notes: {
          status: "unstable",
          issue: "",
        },
        core: {
          status: "not-applicable",
          reason: "",
        },
      },
    }),
  });

  const report = analyzeBlackBoxCoverage(badEntries);
  assert.ok(
    report.errors.some((error) =>
      error.includes('unexpected top-level field "extra"'),
    ),
  );
  assert.ok(report.errors.some((error) => error.includes("ghost")));
  assert.ok(
    report.errors.some((error) =>
      error.includes("scenario file does not exist"),
    ),
  );
  assert.ok(report.errors.some((error) => error.includes("notes: unstable")));
  assert.ok(
    report.errors.some((error) => error.includes("core: not-applicable")),
  );

  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: badEntries,
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
});

test("rejects directories as scenarios, escapes markdown and actions output, and prunes removed features", (t) => {
  const dirRepo = makeRepo(t, {
    "client/src/features/auth/ui/sign-in-page.tsx": "export {};\n",
    "testing/e2e/scenarios/dir.e2e.ts/keep.txt": "not a file\n",
    [COVERAGE_MANIFEST_PATH]: JSON.stringify({
      features: {
        auth: {
          workflows: {
            "sign-in": {
              status: "covered",
              scenarios: ["testing/e2e/scenarios/dir.e2e.ts"],
            },
          },
        },
      },
    }),
  });
  assert.ok(
    analyzeBlackBoxCoverage(dirRepo).errors.some((error) =>
      error.includes("scenario file does not exist"),
    ),
  );

  const escapeRepo = makeRepo(t, {
    "client/src/features/notes/ui/notes-page.tsx": "export {};\n",
    [COVERAGE_MANIFEST_PATH]: JSON.stringify({
      features: {
        notes: {
          status: "unstable",
          issue: "app-1|2",
          note: "100% draft\nnext | line",
        },
      },
    }),
  });
  const markdown = formatBlackBoxCoverageMarkdown(
    analyzeBlackBoxCoverage(escapeRepo),
  );
  assert.match(markdown, /app-1\\\|2/);
  assert.match(markdown, /100% draft next \\\| line/);

  const pruneRepo = makeRepo(t, {
    "client/src/features/auth/ui/sign-in-page.tsx": "export {};\n",
    "testing/e2e/scenarios/session.e2e.ts": "export {};\n",
    [COVERAGE_MANIFEST_PATH]: JSON.stringify({
      features: {
        auth: {
          workflows: {
            "sign-in": {
              status: "covered",
              scenarios: [
                "testing/e2e/scenarios/session.e2e.ts",
                "testing/e2e/scenarios/removed.e2e.ts",
              ],
            },
            "sign-up": {
              status: "covered",
              scenarios: ["testing/e2e/scenarios/sign-up.e2e.ts"],
            },
          },
        },
        notes: {
          workflows: {
            navigation: {
              status: "covered",
              scenarios: ["testing/e2e/scenarios/notes.e2e.ts"],
            },
          },
        },
      },
    }),
  });
  assert.equal(pruneBlackBoxCoverageManifest(pruneRepo), true);
  const pruned = analyzeBlackBoxCoverage(pruneRepo);
  assert.deepEqual(pruned.errors, []);
  assert.deepEqual(pruned.covered, [
    {
      feature: "auth",
      workflow: "sign-in",
      scenarios: ["testing/e2e/scenarios/session.e2e.ts"],
    },
  ]);
});

test("prune keeps a legacy entry, so that the check names it", (t) => {
  const root = makeRepo(t, {
    "client/src/features/notes/ui/notes-page.tsx": "export {};\n",
    [COVERAGE_MANIFEST_PATH]: JSON.stringify({
      features: {
        notes: {
          workflows: {
            navigation: {
              status: "legacy",
              scenarios: [
                "client/src/features/notes/black-box-tests/notes-navigation.spec.ts",
              ],
            },
          },
        },
      },
    }),
  });
  assert.equal(pruneBlackBoxCoverageManifest(root), false);
  assert.ok(
    analyzeBlackBoxCoverage(root).errors.some((error) =>
      error.startsWith('notes.navigation: status "legacy" was removed'),
    ),
  );
});
