import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8" });
const write = (name: string) => {
  mkdirSync(path.dirname(name), { recursive: true });
  writeFileSync(name, "# Rules\n");
};

test("linked worktrees share preferences and keep private rules outside core", (t) => {
  const temp = realpathSync(mkdtempSync(path.join(tmpdir(), "instructions-")));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const main = path.join(temp, "app");
  const work = path.join(temp, "work");
  const team = path.join(temp, "team");
  mkdirSync(main);
  git(main, "init", "-q", "-b", "main");
  write(path.join(main, ".agents/core/AGENTS.md"));
  writeFileSync(
    path.join(main, "template-version.json"),
    JSON.stringify({ template: "source" }),
  );
  cpSync(import.meta.dirname + "/instructions.mjs", main + "/instructions.mjs");
  git(main, "add", ".");
  git(
    main,
    "-c",
    "user.name=Local",
    "-c",
    "user.email=local@example.org",
    "commit",
    "-qm",
    "Start",
  );
  write(path.join(main, ".beads/config.yaml"));
  git(main, "add", ".beads");
  const checkSetup = () =>
    spawnSync(process.execPath, ["instructions.mjs", "--check-index"], {
      cwd: main,
      encoding: "utf8",
    });
  assert.equal(checkSetup().status, 0);
  write(path.join(main, "other.md"));
  mkdirSync(path.join(main, "scripts"));
  cpSync(import.meta.dirname + "/change.mjs", main + "/scripts/change.mjs");
  git(main, "add", "other.md");
  assert.notEqual(checkSetup().status, 0);
  git(main, "worktree", "add", "-q", "-b", "change", work);
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ["instructions.mjs", ...args], {
      cwd: work,
      encoding: "utf8",
    });
  const personal = path.join(main, ".agents/personal/preferences.md");
  write(personal);
  assert.equal(run("--target", "personal").stdout.trim(), personal);
  assert.equal(
    run("--target", "review").stdout.trim(),
    path.join(work, ".agents/project/review/AGENTS.md"),
  );
  git(work, "config", "template.projectInstructions", team);
  assert.notEqual(run("review").status, 0);
  write(path.join(team, "AGENTS.md"));
  write(path.join(team, "review/AGENTS.md"));
  write(path.join(team, "deployment/AGENTS.md"));
  assert.deepEqual(run("review").stdout.trim().split("\n"), [
    path.join(work, ".agents/core/AGENTS.md"),
    path.join(team, "AGENTS.md"),
    path.join(team, "review/AGENTS.md"),
    personal,
  ]);
  assert.equal(run("--verify").status, 0);
  write(path.join(work, ".agents/core/testing/AGENTS.md"));
  git(work, "add", ".");
  assert.match(run("--verify").stderr, /Change shared instructions upstream/);
  const pin = git(
    work,
    "rev-parse",
    "--path-format=absolute",
    "--git-path",
    "template-sync-target.json",
  ).trim();
  writeFileSync(
    pin,
    JSON.stringify({
      template: "source",
      commit: git(work, "rev-parse", "HEAD").trim(),
    }),
  );
  assert.notEqual(run("--verify").status, 0);
  git(
    work,
    "-c",
    "user.name=Local",
    "-c",
    "user.email=local@example.org",
    "commit",
    "-qm",
    "Record drift",
  );
  git(
    work,
    "restore",
    "--source=HEAD^",
    "--staged",
    "--worktree",
    "--",
    ".agents/core",
  );
  assert.equal(run("--verify").status, 0);
  write(path.join(work, ".agents/project/AGENTS.md"));
  assert.match(run("review").stderr, /Choose either/);
});

test("the template and new projects share the same publishing defaults", (t) => {
  const cwd = realpathSync(mkdtempSync(path.join(tmpdir(), "publishing-")));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  git(cwd, "init", "-q");
  const shared = path.join(cwd, ".agents/core/AGENTS.md");
  write(shared);
  const guides = () =>
    execFileSync(
      process.execPath,
      [path.join(import.meta.dirname, "instructions.mjs"), "publishing"],
      { cwd, encoding: "utf8" },
    )
      .trim()
      .split("\n");
  assert.deepEqual(guides(), [shared]);
  writeFileSync(path.join(cwd, "template-version.json"), "{}");
  assert.deepEqual(guides(), [shared]);
  const own = path.join(cwd, ".agents/project/publishing/AGENTS.md");
  write(own);
  assert.deepEqual(guides(), [shared, own]);
});

test("initialization can remove setup guides but cannot edit them", (t) => {
  const cwd = realpathSync(mkdtempSync(path.join(tmpdir(), "setup-guides-")));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  git(cwd, "init", "-q");
  write(path.join(cwd, ".agents/core/AGENTS.md"));
  const setup = ".agents/core/setup/start-project.md";
  const example = ".agents/core/example/remove-example.md";
  write(path.join(cwd, setup));
  write(path.join(cwd, example));
  git(cwd, "add", ".");
  git(
    cwd,
    "-c",
    "user.name=Local",
    "-c",
    "user.email=local@example.org",
    "commit",
    "-qm",
    "Template",
  );
  writeFileSync(path.join(cwd, "template-version.json"), "{}");
  writeFileSync(path.join(cwd, setup), "Edited");
  git(cwd, "add", ".");
  const check = () =>
    spawnSync(
      process.execPath,
      [path.join(import.meta.dirname, "instructions.mjs"), "--check-index"],
      { cwd, encoding: "utf8" },
    );
  assert.match(check().stderr, /Change shared instructions upstream/);
  git(cwd, "rm", "-qf", setup, example);
  assert.equal(check().status, 0);
});
