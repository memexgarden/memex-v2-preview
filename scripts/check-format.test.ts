import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

// Each case runs the check as CI does, in a small Git repository.
const SCRIPT = fileURLToPath(
  new URL("./checks/check-format.ts", import.meta.url),
);
const GOOD = "export const value = 1;\n";
const BAD = "export const value=1\n";

function git(repo: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
}

function write(repo: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), text);
  }
}

function commit(repo: string, files: Record<string, string>) {
  write(repo, files);
  git(repo, "add", "--all");
  git(repo, "commit", "--quiet", "-m", "change");
}

function repository(
  context: TestContext,
  files: Record<string, string>,
): string {
  const repo = mkdtempSync(path.join(os.tmpdir(), "check-format-test-"));
  context.after(() => rmSync(repo, { recursive: true, force: true }));
  git(repo, "init", "--quiet", "--initial-branch", "main");
  git(repo, "config", "user.email", "test@example.test");
  git(repo, "config", "user.name", "Test");
  commit(repo, { ".prettierrc.json": "{}\n", ...files });
  git(repo, "switch", "--quiet", "-c", "feature");
  return repo;
}

function check(repo: string, args: string[] = [], env = {}) {
  const inherited = { ...process.env };
  for (const name of [
    "CI",
    "GITHUB_EVENT_NAME",
    "GITHUB_EVENT_PATH",
    "PROJECT_PUBLISH_ROOT",
  ]) {
    delete inherited[name];
  }
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: repo,
    encoding: "utf8",
    env: { ...inherited, ...env },
  });
  return { ...result, output: result.stdout + result.stderr };
}

/** Each file with its change time, to show that the check writes nothing. */
function snapshot(directory: string, prefix = ""): string[] {
  return readdirSync(path.join(directory, prefix)).flatMap((name) => {
    if (name === ".git") return [];
    const file = path.join(prefix, name);
    const stat = statSync(path.join(directory, file));
    return stat.isDirectory()
      ? snapshot(directory, file)
      : [`${file} ${stat.mtimeMs} ${stat.size}`];
  });
}

test("passes a formatted change and fails an unformatted one", (context) => {
  const repo = repository(context, { "old.ts": BAD });
  commit(repo, { "good.ts": GOOD });
  let result = check(repo);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /read 1 changed file/);

  commit(repo, { "dir with space/bad file.ts": BAD });
  const before = snapshot(repo);
  result = check(repo);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /dir with space\/bad file\.ts/);
  assert.doesNotMatch(result.output, /old\.ts/);
  assert.deepEqual(snapshot(repo), before);
});

test("checks unstaged edits to tracked files and skips untracked files", (context) => {
  const repo = repository(context, { "a.ts": GOOD });
  write(repo, { "a.ts": BAD, "untracked.ts": BAD });
  const result = check(repo);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /a\.ts/);
  assert.doesNotMatch(result.output, /untracked\.ts/);
});

test("skips ignored, unsupported and deleted files", (context) => {
  const repo = repository(context, {
    ".prettierignore": "ignored/\n",
    "gone.ts": BAD,
  });
  git(repo, "rm", "--quiet", "gone.ts");
  commit(repo, {
    "ignored/bad.ts": BAD,
    "notes.unknown": "x  =  1\n",
  });
  const result = check(repo);
  assert.equal(result.status, 0, result.output);
});

test("checks the new path of a renamed file", (context) => {
  const repo = repository(context, { "-old.ts": `${BAD}// keep\n` });
  git(repo, "mv", "--", "-old.ts", "-new.ts");
  commit(repo, { "-new.ts": `${BAD}// keep\n// more\n` });
  const result = check(repo);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /-new\.ts/);
});

test("skips generated files", (context) => {
  const repo = repository(context, {
    ".gitattributes": "made.ts linguist-generated\n",
  });
  commit(repo, { "made.ts": BAD });
  const result = check(repo);
  assert.equal(result.status, 0, result.output);
});

test("checks all tracked files when the Prettier settings change", (context) => {
  const repo = repository(context, { "old.ts": BAD });
  commit(repo, { ".prettierrc.json": '{ "semi": false }\n' });
  let result = check(repo);
  assert.equal(result.status, 1, result.output);
  assert.match(
    result.output,
    /all \d+ tracked file\(s\), because \.prettierrc\.json changed/,
  );
  assert.match(result.output, /old\.ts/);

  git(repo, "reset", "--quiet", "--hard", "main");
  git(repo, "rm", "--quiet", ".prettierrc.json");
  commit(repo, {});
  result = check(repo);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /because \.prettierrc\.json changed/);
});

test("checks all tracked files when the pinned Prettier version changes", (context) => {
  const manifest = (version: string) =>
    `${JSON.stringify({ devDependencies: { prettier: version } }, null, 2)}\n`;
  const repo = repository(context, {
    "package.json": manifest("3.10.2"),
    "old.ts": BAD,
  });
  commit(repo, {
    "package.json": `${JSON.stringify({ name: "x", devDependencies: { prettier: "3.10.2" } }, null, 2)}\n`,
  });
  let result = check(repo);
  assert.equal(result.status, 0, result.output);

  commit(repo, { "package.json": manifest("3.11.0") });
  result = check(repo);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /Prettier version or config in package\.json/);
});

test("compares a pull request with its base and a push with the commit before it", (context) => {
  const repo = repository(context, { "a.ts": GOOD });
  const main = git(repo, "rev-parse", "main");
  commit(repo, { "b.ts": BAD });
  const pushed = git(repo, "rev-parse", "HEAD");
  commit(repo, { "c.ts": GOOD });
  const event = path.join(repo, ".git", "event.json");

  writeFileSync(
    event,
    JSON.stringify({ pull_request: { base: { sha: main } } }),
  );
  let result = check(repo, [], {
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_EVENT_PATH: event,
  });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /b\.ts/);

  writeFileSync(event, JSON.stringify({ before: pushed }));
  result = check(repo, [], {
    GITHUB_EVENT_NAME: "push",
    GITHUB_EVENT_PATH: event,
  });
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /the commit before the push/);
});

test("fails clearly without a base", (context) => {
  const repo = repository(context, { "a.ts": GOOD });
  git(repo, "branch", "--quiet", "-D", "main");
  let result = check(repo);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /found no base to compare with/);

  result = check(repo, ["--base", "missing-ref"]);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /The base missing-ref is not a commit/);

  const event = path.join(repo, ".git", "event.json");
  writeFileSync(event, JSON.stringify({ before: "1".repeat(40) }));
  result = check(repo, [], {
    GITHUB_EVENT_NAME: "push",
    GITHUB_EVENT_PATH: event,
  });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /no commit from before the push/);
});
