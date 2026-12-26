import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("check-preinstall-imports.ts", import.meta.url),
);
const WORKFLOW = `name: CI
on: push
jobs:
  plan:
    runs-on: ubuntu-latest
    steps:
      # node scripts/comment.ts runs nowhere.
      - run: node scripts/plan.ts --github-output
  checks:
    runs-on: ubuntu-latest
    steps:
      - name: Select
        run: |
          echo start
          node --no-warnings testing/performance/check.mjs --plan-hosted
      - name: Install dependencies
        run: pnpm install --frozen-lockfile
      - run: node scripts/after.ts
`;
const FILES = {
  ".github/workflows/ci.yml": WORKFLOW,
  "scripts/comment.ts": 'import "effect";\n',
  "scripts/after.ts": 'import "effect";\n',
  "scripts/plan.ts": 'import { read } from "./read.ts";\nread();\n',
  "scripts/read.ts": `import { readFileSync } from "node:fs";
import type { Effect } from "effect";
export const read = async (): Promise<Effect.Effect<string>> =>
  (await import("effect")).Effect.succeed(readFileSync("a", "utf8"));
`,
  "testing/performance/check.mjs": 'import "node:path";\n',
};

function check(t: TestContext, changes: Record<string, string> = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "preinstall-imports-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, source] of Object.entries({ ...FILES, ...changes })) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), source);
  }
  return spawnSync(
    process.execPath,
    ["--experimental-vm-modules", "--no-warnings", script],
    { cwd: root, encoding: "utf8" },
  );
}

test("accepts built-ins, types, import() and scripts that run after the install", (t) => {
  const result = check(t);
  assert.equal(result.status, 0, result.stderr);
});

test("names the chain of imports from the workflow to the package", (t) => {
  const result = check(t, {
    "scripts/read.ts":
      'import { Effect } from "effect";\nexport const read = Effect;\n',
  });
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /^ {2}\.github\/workflows\/ci\.yml -> scripts\/plan\.ts -> scripts\/read\.ts -> effect$/m,
  );
});

// Node removes only the names of such an import, and still loads the package.
test("rejects an import whose names are all inline types", (t) => {
  const result = check(t, {
    "scripts/plan.ts":
      'import { type Effect } from "effect";\nexport type A = Effect.Effect<1>;\n',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /scripts\/plan\.ts -> effect$/m);
});

test("checks the benchmark registration that the plan step loads", (t) => {
  const result = check(t, {
    "testing/performance.project.mjs":
      'import { chromium } from "@playwright/test";\nexport default { chromium };\n',
  });
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /testing\/performance\.project\.mjs -> @playwright\/test$/m,
  );
});

test("finds each job of a workflow with another indentation", (t) => {
  const result = check(t, {
    ".github/workflows/ci.yml": `on: push
jobs:
    checks:
        steps:
            - run: pnpm install --frozen-lockfile
            - run: node scripts/after.ts
    report:
        steps:
            - run: node scripts/comment.ts
`,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /scripts\/comment\.ts -> effect$/m);
  assert.doesNotMatch(result.stderr, /after\.ts/);
});

test("follows local composite actions for both pre-install scripts and pnpm install", (t) => {
  const setupAction = `name: Setup
inputs:
  install:
    default: "true"
runs:
  using: composite
  steps:
    - name: Pre-install helper
      shell: bash
      run: node scripts/plan.ts
    - name: Install dependencies
      if: \${{ inputs.install == 'true' }}
      shell: bash
      run: pnpm install --frozen-lockfile
`;
  const passing = check(t, {
    ".github/actions/setup/action.yml": setupAction,
    ".github/workflows/ci.yml": `on: push
jobs:
  checks:
    steps:
      - uses: ./.github/actions/setup
      - run: node scripts/after.ts
`,
  });
  assert.equal(passing.status, 0, passing.stderr);

  const installDisabled = check(t, {
    ".github/actions/setup/action.yml": setupAction,
    ".github/workflows/ci.yml": `on: push
jobs:
  plan:
    steps:
      - uses: ./.github/actions/setup
        with:
          install: "false"
      - run: node scripts/after.ts
`,
  });
  assert.equal(installDisabled.status, 1);
  assert.match(
    installDisabled.stderr,
    /\.github\/workflows\/ci\.yml -> scripts\/after\.ts -> effect$/m,
  );

  const preinstallInsideAction = check(t, {
    ".github/actions/setup/action.yml": setupAction.replace(
      "scripts/plan.ts",
      "scripts/comment.ts",
    ),
    ".github/workflows/ci.yml": `on: push
jobs:
  checks:
    steps:
      - uses: ./.github/actions/setup
      - run: node scripts/after.ts
`,
  });
  assert.equal(preinstallInsideAction.status, 1);
  assert.match(
    preinstallInsideAction.stderr,
    /\.github\/workflows\/ci\.yml -> \.github\/actions\/setup\/action\.yml -> scripts\/comment\.ts -> effect$/m,
  );
  assert.doesNotMatch(preinstallInsideAction.stderr, /after\.ts/);
});
