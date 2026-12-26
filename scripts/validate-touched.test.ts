import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { MAX_BYTES } from "./file-size-limit.ts";

const script = join(import.meta.dirname, "checks/validate-touched.mjs");

function repository(context: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "validate-touched-"));
  context.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const write = (file: string, text: string) =>
    writeFileSync(join(cwd, file), text);
  git("init", "--quiet", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.test");
  mkdirSync(join(cwd, "scripts/checks"), { recursive: true });
  write("scripts/checks/check-touched-file-size.mjs", "");
  write("scripts/template-paths.json", '{"templateOwned":[]}');
  write("template-version.json", "{}");
  const content = "//" + "x".repeat(MAX_BYTES + 50);
  write("large file.ts", content);
  git("add", ".");
  git("commit", "-qm", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  const run = (args: string[], env: NodeJS.ProcessEnv = {}) =>
    spawnSync(process.execPath, [script, ...args], {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        MEMEX_PUBLISH_BASE: "",
        VALIDATE_TOUCHED_SHIP_GATES: "0",
        ...env,
      },
    });
  return { cwd, git, write, content, run };
}

test("size check sees an unstaged edit of the same size without staging it", (context) => {
  const { run, git, write, content } = repository(context);
  const before = git("write-tree");
  write("large file.ts", content.replace("x", "y"));
  const result = run(["large file.ts"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /large file\.ts: .*bytes, was/);
  assert.equal(git("write-tree"), before);
  assert.equal(git("rev-parse", "HEAD"), git("rev-parse", "origin/main"));
});

test("hook checks only staged content and accepts a staged reduction", (context) => {
  const { run, git, write, content } = repository(context);
  write("large file.ts", content.replace("x", "y"));
  git("add", ".");
  write("large file.ts", content.slice(0, -1));
  const result = run(["--staged-size"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /large file\.ts/);
  git("add", ".");
  write("large file.ts", content + "z");
  const fixed = run(["--staged-size"]);
  assert.equal(fixed.status, 0, fixed.stderr);
});

test("ship gates are opt-in by flag or environment, even for documentation", (context) => {
  const { cwd, run, git, write } = repository(context);
  write("template-version.json", '{"ownPaths":[]}');
  git("commit", "-qam", "edit protected file");
  const ui = "client/src/features/notes/ui";
  mkdirSync(join(cwd, ui), { recursive: true });
  write(
    `${ui}/notes-logic.ts`,
    'class NotesLogic extends Logic { load() { return this.executeTask("load", async () => this.api.list()); } }',
  );
  assert.equal(run(["README.md"]).status, 0);
  for (const result of [
    run(["--ship-gates", "README.md"]),
    run(["README.md"], { VALIDATE_TOUCHED_SHIP_GATES: "1" }),
  ]) {
    assert.equal(result.status, 1);
    assert.match(result.stderr, /notes-logic\.ts:1:/);
    assert.match(result.stderr, /check:effect/);
    assert.match(result.stderr, /template-version.json: protected file/);
  }
  assert.match(run(["--ship-gates"]).stderr, /Usage:/);
});

test("staged size check skips an in-progress merge while blocking normal oversized edits", (context) => {
  const { run, git, write, content } = repository(context);
  git("checkout", "-qb", "feature");
  write("note.txt", "branch change\n");
  git("add", "note.txt");
  git("commit", "-qm", "branch commit");
  git("checkout", "-q", "main");
  write("large file.ts", content + "// upstream growth\n");
  git("commit", "-qam", "main grows large file");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-q", "feature");
  git("merge", "--no-commit", "--no-ff", "main");
  const duringMerge = run(["--staged-size"]);
  assert.equal(duringMerge.status, 0, duringMerge.stderr);
  git("merge", "--abort");
  write("large file.ts", content.replace("x", "y"));
  git("add", "large file.ts");
  const normalEdit = run(["--staged-size"]);
  assert.equal(normalEdit.status, 1);
});
