import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import {
  backendFiles,
  blackBoxGroups,
  exclusions,
} from "./ci/black-box-groups.mjs";
import { formatSummary, joinGroups } from "./ci/black-box-results.mjs";
import { keyProblem, spendReport } from "./ci/openrouter-spend.mjs";
import { foldersWithoutGroup } from "../testing/e2e/scripts/web-groups.mjs";

const source = readFileSync(
  new URL("../.github/workflows/black-box-schedule.yml", import.meta.url),
  "utf8",
);
const counts = (values: Record<string, number>) => ({
  discovered: 9,
  selected: 0,
  executed: 0,
  passed: 0,
  failed: 0,
  interrupted: 0,
  flaky: 0,
  skipped: 0,
  ...values,
});
const passedGroup = {
  name: "content",
  computer: undefined,
  runs: [
    {
      summary: counts({ selected: 1, executed: 1, passed: 1 }),
      results: [{ file: "a.e2e.ts", titlePath: ["works"], status: "passed" }],
    },
  ],
};

test("each scenario folder has a group, and each named file exists", () => {
  assert.deepEqual(foldersWithoutGroup(), []);
  for (const file of [...backendFiles, ...exclusions.map(({ what }) => what)]) {
    assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), file);
  }
});

test("the workflow runs every group, and never for a pull request", () => {
  const triggers = source.slice(
    source.indexOf("\non:"),
    source.indexOf("\npermissions:"),
  );
  assert.deepEqual(triggers.match(/^ {2}\w+(?=:)/gm), [
    "  schedule",
    "  workflow_dispatch",
  ]);
  assert.ok(source.includes(`options: [all, ${blackBoxGroups.join(", ")}]`));
  assert.ok(source.includes(`'${JSON.stringify(blackBoxGroups)}'`));
  assert.ok(source.includes(`'${blackBoxGroups.join(" ")}'`));
});

test("the test groups get a key only on main", () => {
  const steps = source.slice(
    source.indexOf("\n  black-box:"),
    source.indexOf("\n  spend-after:"),
  );
  const uses = steps.match(/\$\{\{[^}]*secrets\.[^}]*\}\}/g) ?? [];
  assert.equal(uses.length, 2);
  for (const use of uses) {
    assert.match(use, /^\$\{\{ github\.ref == 'refs\/heads\/main' && /);
  }
});

test("the joined report passes only when everything ran and passed", () => {
  const join = (groups: unknown[], scenarioFiles = ["a.e2e.ts"]) =>
    joinGroups({ groups, scenarioFiles });
  assert.equal(join([passedGroup]).passed, true);

  const missingFile = join([passedGroup], ["a.e2e.ts", "b.e2e.ts"]);
  assert.equal(missingFile.passed, false);
  assert.match(formatSummary(missingFile), /b\.e2e\.ts did not run/);

  const missingGroup = join([passedGroup, { name: "ai", runs: [] }]);
  assert.equal(missingGroup.passed, false);
  assert.match(formatSummary(missingGroup), /The group ai has no report/);

  const failed = join([
    passedGroup,
    {
      name: "ai",
      runs: [
        {
          summary: counts({ selected: 1, executed: 1, failed: 1 }),
          results: [
            { file: "c.e2e.ts", titlePath: ["answers"], status: "failed" },
          ],
        },
      ],
    },
  ]);
  assert.equal(failed.passed, false);
  assert.equal(failed.summary.selected, 2);
  assert.match(formatSummary(failed), /`c\.e2e\.ts`: answers/);
});

test("a key without a limit or without money stops the suite", () => {
  assert.match(keyProblem({ limit: null }) ?? "", /no spending limit/);
  assert.match(keyProblem({ limit: 5, limit_remaining: 0 }) ?? "", /used/);
  assert.equal(keyProblem({ limit: 5, limit_remaining: 2 }), undefined);
  assert.match(
    spendReport({
      before: 1,
      key: { usage: 1.5, limit: 5, limit_reset: "monthly", limit_remaining: 2 },
    }),
    /This run: \$0\.50[\s\S]*\$15\.21[\s\S]*\$5\.00 \(monthly\), \$2\.00 left/,
  );
});
