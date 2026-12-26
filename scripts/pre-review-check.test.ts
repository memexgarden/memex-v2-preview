import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { reviewWarnings } from "./checks/pre-review-check.mjs";

function repository(context: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "pre-review-"));
  context.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" });
  const write = (file: string, text: string) =>
    writeFileSync(join(cwd, file), text);
  git("init", "--quiet", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.test");
  mkdirSync(join(cwd, "scripts/checks"), { recursive: true });
  write("scripts/checks/check-touched-file-size.mjs", "");
  write(
    "scripts/template-paths.json",
    JSON.stringify({
      templateOwned: ["owned/"],
      personOnly: ["restricted.ts"],
    }),
  );
  write("template-version.json", '{"ownPaths":[{"path":"owned/local.ts"}]}');
  mkdirSync(join(cwd, "owned"));
  write("owned/base.ts", "export const n = 1;");
  write("source file.ts", "console.log(0);\nreturn 1;\n");
  git("add", ".");
  git("commit", "-qm", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  const run = (...args: string[]) =>
    spawnSync(
      process.execPath,
      [join(import.meta.dirname, "checks/pre-review-check.mjs"), ...args],
      {
        cwd,
        encoding: "utf8",
      },
    );
  return { git, write, run, cwd };
}

test("reports only added source lines, with warnings that do not fail gates", (context) => {
  const { git, write, run } = repository(context);
  write(
    "source file.ts",
    "console.log(0);\n// Return the result.\nreturn result;\ndebugger;\n",
  );
  write("scripts/cli.mjs", "console.log('done');\n");
  write("owned/local.ts", "console.log('check');\n");
  git("add", ".");
  git("commit", "-qm", "add warnings");
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /3 warnings/);
  assert.match(result.stderr, /source file.ts:2: comment-restates-code/);
  assert.match(result.stderr, /source file.ts:4: .*debugger/);
  assert.match(result.stderr, /owned\/local.ts:1: .*console.log/);
  assert.doesNotMatch(result.stderr, /cli.mjs|source file.ts:1/);
  const clean = run("--base", "HEAD");
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /0 warnings/);
});

test("a protected rename or person-only edit fails even if the branch changes its rules", (context) => {
  const { git, write, run } = repository(context);
  git("mv", "owned/base.ts", "moved.ts");
  write("restricted.ts", "export {};");
  write("scripts/template-paths.json", '{"templateOwned":[]}');
  git("add", ".");
  git("commit", "-qm", "change rules");
  const result = run("--base", "main~1");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /owned\/base.ts: protected file/);
  assert.match(result.stderr, /restricted.ts: protected file/);
  assert.match(result.stderr, /Failed: check:template-owned-files/);
  assert.doesNotMatch(result.stdout, /passed/);
});

test("a missing base fails before running checks", (context) => {
  const { run } = repository(context);
  const result = run("--base", "missing");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /merge base with missing/);
});

test("line numbers reset at each hunk and exclude deleted or unchanged debug calls", () => {
  const findings = reviewWarnings(
    [
      "diff --git a/file.ts b/file.ts",
      "+++ b/file.ts",
      "@@ -2,2 +2,2 @@",
      "-debugger;",
      "+// Keep this for offline clients.",
      " console.log(x);",
      "@@ -20,0 +21,2 @@",
      "+// console.log(x)",
      "+debugger;",
    ].join("\n"),
  );
  assert.equal(findings.length, 1);
  assert.match(findings[0] ?? "", /file.ts:22: .*debugger/);
});

test("reports both a forbidden instruction and a secret file removed in a later commit", (context) => {
  const { git, write, run, cwd } = repository(context);
  write(".env", "MODE=development\n");
  git("add", "-f", ".env");
  git("commit", "-qm", "add environment");
  git("rm", ".env");
  git("commit", "-qm", "remove environment");
  mkdirSync(join(cwd, ".agents/personal"), { recursive: true });
  write(".agents/personal/preferences.md", "Local settings");
  git("add", "-f", ".agents/personal/preferences.md");
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /check:instructions/);
  assert.match(result.stderr, /check:secrets/);
  assert.match(result.stderr, /\.env/);
});
