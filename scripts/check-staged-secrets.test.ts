import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

// The pre-commit hook runs the template's scanner on the staged changes, and
// `pnpm run check:secrets` runs the Memex wrapper on the commits of the branch.
// Each case runs one of them in a small Git repository.
const SCANNER = fileURLToPath(
  new URL("./check-staged-secrets.ts", import.meta.url),
);
const BRANCH_CHECK = fileURLToPath(
  new URL("./checks/check-secrets.ts", import.meta.url),
);
// The test builds each value from parts, so that this file has no value that
// a secret scanner takes for a secret.
const TOKEN = ["gh", "p_", "A1b2C3d4E5f6".repeat(3)].join("");
const PRIVATE_KEY = ["-----BEGIN", "OPENSSH PRIVATE KEY-----"].join(" ");
const ENV = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  GIT_CONFIG_GLOBAL: os.devNull,
  GIT_CONFIG_NOSYSTEM: "1",
};

function git(repo: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    env: ENV,
  }).trim();
}

function write(repo: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), text);
  }
}

function commit(
  repo: string,
  files: Record<string, string>,
  message = "change",
) {
  write(repo, files);
  git(repo, "add", "--all");
  git(repo, "commit", "--quiet", "--allow-empty", "-m", message);
  return git(repo, "rev-parse", "HEAD");
}

/** A new folder, by the path that `process.cwd()` gives in it. */
function folder(context: TestContext): string {
  const directory = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "check-secrets-test-")),
  );
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function init(context: TestContext, branch = "main"): string {
  const repo = folder(context);
  git(repo, "init", "--quiet", "--initial-branch", branch);
  git(repo, "config", "user.email", "test@example.test");
  git(repo, "config", "user.name", "Test");
  return repo;
}

/** A repository with a `feature` branch that starts at `branch`. */
function repository(context: TestContext, branch = "main"): string {
  const repo = init(context, branch);
  commit(repo, { "README.md": "# Base\n" });
  git(repo, "switch", "--quiet", "-c", "feature");
  return repo;
}

function run(
  script: string,
  repo: string,
  args: string[] = [],
  env: Record<string, string> = {},
) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: repo,
    encoding: "utf8",
    env: { ...ENV, ...env },
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

const staged = (repo: string, env?: Record<string, string>) =>
  run(SCANNER, repo, [], env);
const branchCheck = (
  repo: string,
  args?: string[],
  env?: Record<string, string>,
) => run(BRANCH_CHECK, repo, args, env);

test("the staged check reads staged changes and not unstaged edits", (context) => {
  const repo = repository(context);
  write(repo, { "src/config.ts": `export const token = "${TOKEN}";\n` });
  let result = staged(repo);
  assert.equal(result.status, 0, result.output);
  assert.equal(result.output, "");

  git(repo, "add", "src/config.ts");
  write(repo, { "src/config.ts": 'export const token = "";\n' });
  result = staged(repo);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /^ {2}src\/config\.ts:1: a GitHub token$/m);
  assert.ok(!result.output.includes(TOKEN), result.output);
});

test("the staged check passes clean changes and placeholders", (context) => {
  const repo = repository(context);
  write(repo, {
    ".env.example": "API_KEY=\n",
    "docs/setup.md": "A GitHub token starts with `ghp_`.\n",
  });
  git(repo, "add", "--all");
  const result = staged(repo);
  assert.equal(result.status, 0, result.output);
  assert.equal(result.output, "");
});

test("SKIP_SECRET_CHECK=1 lets a person commit a value that is not a secret", (context) => {
  const repo = repository(context);
  write(repo, { "src/key.test.ts": `const key = "${PRIVATE_KEY}";\n` });
  git(repo, "add", "--all");
  const result = staged(repo, { SKIP_SECRET_CHECK: "1" });
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /the secret check did not run/);
});

test("the branch check finds a secret that a later commit removes, and does not show it", (context) => {
  const repo = repository(context);
  const added = commit(repo, {
    "src/settings.ts": `const key = "${TOKEN}";\n`,
  });
  commit(repo, { "src/settings.ts": 'const key = "";\n' });
  const result = branchCheck(repo);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /the merge base with main/);
  assert.match(
    result.output,
    new RegExp(
      `^ {2}${added.slice(0, 7)} src/settings\\.ts:1: a GitHub token$`,
      "m",
    ),
  );
  assert.ok(!result.output.includes(TOKEN), result.output);
});

test("the branch check passes clean commits and a commit marked Not-a-secret", (context) => {
  const repo = repository(context);
  commit(repo, { "src/a.ts": "export const a = 1;\n" });
  let result = branchCheck(repo);
  assert.equal(result.status, 0, result.output);
  assert.match(
    result.output,
    /reads the commits after the merge base with main/,
  );

  commit(
    repo,
    { "src/key.test.ts": `const key = "${PRIVATE_KEY}";\n` },
    "Add a test key\n\nNot-a-secret: only a test reads it.",
  );
  result = branchCheck(repo);
  assert.equal(result.status, 0, result.output);
});

test("the branch check fails without a base, with a wrong base and with unrelated history", (context) => {
  const repo = init(context, "feature");
  commit(repo, { "src/settings.ts": `const key = "${TOKEN}";\n` });
  let result = branchCheck(repo);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /found no base to compare with/);

  result = branchCheck(repo, ["--base", "missing-ref"]);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /The base missing-ref is not a commit/);

  git(repo, "switch", "--quiet", "--orphan", "other");
  const unrelated = commit(repo, { "other.md": "other\n" });
  git(repo, "switch", "--quiet", "feature");
  result = branchCheck(repo, ["--base", unrelated]);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /has no commit in common/);
});

test("the branch check compares with master and with origin/master", (context) => {
  const repo = repository(context, "master");
  commit(repo, { "src/settings.ts": `const key = "${TOKEN}";\n` });
  let result = branchCheck(repo);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /the merge base with master \(/);

  // The clone has `origin/master` and no local `master`.
  git(repo, "switch", "--quiet", "master");
  const clone = folder(context);
  git(clone, "clone", "--quiet", "--branch", "feature", repo, ".");
  result = branchCheck(clone);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /the merge base with origin\/master/);
});

test("the branch check uses the publication base only for its own repository", (context) => {
  const repo = repository(context);
  commit(repo, { "src/settings.ts": `const key = "${TOKEN}";\n` });
  const later = commit(repo, { "src/a.ts": "export const a = 1;\n" });

  let result = branchCheck(repo, [], {
    PROJECT_PUBLISH_ROOT: repo,
    PROJECT_PUBLISH_BASE: later,
  });
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, new RegExp(`after ${later}`));

  result = branchCheck(repo, ["--base", later]);
  assert.equal(result.status, 0, result.output);

  result = branchCheck(repo, [], {
    PROJECT_PUBLISH_ROOT: os.tmpdir(),
    PROJECT_PUBLISH_BASE: later,
  });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /a GitHub token/);
});

test("the branch check of a pull request in CI reads the commits of the pull request", (context) => {
  const repo = repository(context);
  const head = commit(repo, { "src/settings.ts": `const key = "${TOKEN}";\n` });
  git(repo, "switch", "--quiet", "main");
  const base = commit(repo, { "main.md": "main\n" });
  git(repo, "switch", "--quiet", "--detach", "main");
  git(repo, "merge", "--quiet", "--no-ff", "--no-edit", head);
  const event = path.join(repo, ".git", "event.json");
  writeFileSync(
    event,
    JSON.stringify({
      pull_request: { base: { sha: base }, head: { sha: head } },
    }),
  );
  const result = branchCheck(repo, [], {
    CI: "true",
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_EVENT_PATH: event,
  });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /the base of the merge commit/);
  assert.match(result.output, /src\/settings\.ts:1: a GitHub token/);
});
