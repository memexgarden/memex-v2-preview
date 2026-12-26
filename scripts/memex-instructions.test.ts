import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("./dev/memex-instructions.mjs", import.meta.url),
);
const env = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  ),
  SKIP_INSTALL_SIMPLE_GIT_HOOKS: "0",
  GIT_CONFIG_GLOBAL: os.devNull,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Person",
  GIT_AUTHOR_EMAIL: "person@example.test",
  GIT_COMMITTER_NAME: "Person",
  GIT_COMMITTER_EMAIL: "person@example.test",
};

function write(file: string, text = "") {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

function repo(t: TestContext, instance = true) {
  const dir = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "memex-instructions-")),
  );
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, "product");
  mkdirSync(root);
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, env, encoding: "utf8" }).trim();
  git("init", "-q", "--initial-branch=main");
  write(path.join(root, "AGENTS.md"));
  const core = write(path.join(root, ".agents/core/AGENTS.md"));
  const testing = write(path.join(root, ".agents/core/testing/AGENTS.md"));
  git("add", ".");
  git("commit", "-qm", "Start upstream");
  if (instance) {
    const commit = git("rev-parse", "HEAD");
    write(path.join(root, "memex-version.json"), JSON.stringify({ commit }));
    git("add", "memex-version.json");
    git("commit", "-qm", "Initialize fork");
  }
  return { dir, root, core, testing, git };
}

function guides(cwd: string, ...args: string[]) {
  const out = execFileSync(process.execPath, [script, ...args], {
    cwd,
    env,
    encoding: "utf8",
  });
  return out.trimEnd().split("\n");
}

function refused(cwd: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd,
    env,
    encoding: "utf8",
  });
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.ok(result.stderr);
}

test("a fork discovers an unlinked scope and routes the next rule without editing core", (t) => {
  const { root, core, testing, git } = repo(t);
  const development = path.join(root, ".agents/project/development/AGENTS.md");
  assert.deepEqual(guides(root, "--target", "development"), [development]);
  assert.equal(existsSync(development), false);
  const review = write(path.join(root, ".agents/project/review/AGENTS.md"));
  write(development);
  assert.deepEqual(guides(root, "development", "testing"), [
    core,
    testing,
    development,
  ]);
  assert.ok(guides(root).includes(review));
  git("add", ".agents/project");
  guides(root, "--check-index");
  guides(root, "--verify");
});

test("the Memex addendum loads after the shared guides and stays protected in a fork", (t) => {
  const { root, core, testing, git } = repo(t);
  const memex = write(path.join(root, ".agents/memex/AGENTS.md"));
  const area = write(path.join(root, ".agents/memex/testing/AGENTS.md"));
  const project = write(path.join(root, ".agents/project/AGENTS.md"));
  assert.deepEqual(guides(root, "testing"), [
    core,
    testing,
    memex,
    area,
    project,
  ]);
  git("add", ".agents/memex");
  refused(root, "--check-index");
});

test("linked worktrees share external team rules and primary checkout preferences", (t) => {
  const { root, dir, git } = repo(t, false);
  refused(root, "--target", "development");
  const linked = path.join(dir, "change");
  const project = path.join(dir, "team rules");
  const team = write(path.join(project, "AGENTS.md"));
  const review = write(path.join(project, "review/AGENTS.md"));
  const personal = write(path.join(root, ".agents/personal/preferences.md"));
  git("config", "--local", "memex.projectInstructions", project);
  git("worktree", "add", "-q", "-b", "change", linked);
  assert.deepEqual(guides(linked, "review"), [
    path.join(linked, ".agents/core/AGENTS.md"),
    team,
    review,
    personal,
  ]);
  assert.deepEqual(guides(linked, "--target", "review"), [review]);
  assert.deepEqual(guides(linked, "--target", "personal"), [personal]);
});

test("invalid targets and missing or redirected guides cannot route a write", (t) => {
  const { root, dir, git } = repo(t);
  refused(root, "--target", "core");
  refused(root, "--target", "../core");
  const project = path.join(dir, "team");
  git("config", "--local", "memex.projectInstructions", project);
  refused(root, "--target", "development");
  write(path.join(project, "AGENTS.md"));
  symlinkSync(
    path.join(root, ".agents/core"),
    path.join(project, "development"),
    "dir",
  );
  refused(root, "--target", "development");
});

test("downstream edits, moves and deletions of upstream instructions are blocked", (t) => {
  const { root, core, git } = repo(t);
  write(core, "# Changed");
  git("add", ".agents/core/AGENTS.md");
  refused(root, "--check-index");
  git("restore", "--staged", "--worktree", ".agents/core/AGENTS.md");
  git("mv", ".agents/core/AGENTS.md", "moved.md");
  refused(root, "--check-index");
  git("restore", "--staged", "--worktree", ".");
  git("rm", "-q", "AGENTS.md");
  refused(root, "--check-index");
});

test("verification detects changes to core already committed in a fork", (t) => {
  const { root, core, git } = repo(t);
  guides(root, "--verify");
  write(core, "# Changed");
  git("commit", "-qam", "Change the core guide");
  refused(root, "--verify");
  git("restore", "--source=HEAD~2", "--staged", "--worktree", ".agents/core");
  guides(root, "--check-index");
  guides(root, "--verify");
});

test("editor hooks block protected files in forks and allow extension edits", (t) => {
  const fork = repo(t);
  const upstream = repo(t, false);
  const guard = fileURLToPath(
    new URL("./dev/guard-memex-instructions.mjs", import.meta.url),
  );
  function decision(tool: string, input: Record<string, string>) {
    const output = execFileSync(process.execPath, [guard], {
      env,
      cwd: upstream.root,
      input: JSON.stringify({
        cwd: fork.root,
        tool_name: tool,
        tool_input: input,
      }),
      encoding: "utf8",
    });
    return output
      ? JSON.parse(output).hookSpecificOutput.permissionDecision
      : undefined;
  }
  assert.equal(decision("Edit", { file_path: upstream.core }), undefined);
  assert.equal(decision("Write", { file_path: fork.core }), "deny");
  assert.equal(
    decision("Write", { file_path: ".agents/project/testing/AGENTS.md" }),
    undefined,
  );
  for (const change of [
    "*** Delete File: AGENTS.md",
    "*** Update File: guide.md\n*** Move to: .agents/core/new.md",
    "*** Update File: .agents/core/AGENTS.md\n*** Move to: guide.md",
  ]) {
    assert.equal(
      decision("apply_patch", {
        command: `*** Begin Patch\n${change}\n*** End Patch`,
      }),
      "deny",
    );
  }
});

test("setup from a linked worktree installs shared checks and preserves custom hooks", (t) => {
  const { dir, root, git } = repo(t);
  const linked = path.join(dir, "change");
  git("worktree", "add", "-q", "-b", "change", linked);
  const installer = fileURLToPath(
    new URL("./dev/install-git-hooks.mjs", import.meta.url),
  );
  const prepare = () =>
    execFileSync(process.execPath, [installer], {
      env,
      cwd: linked,
      stdio: "pipe",
    });
  const hook = path.join(root, ".git/hooks/pre-commit");
  prepare();
  assert.match(
    readFileSync(hook, "utf8"),
    /memex-instructions\.mjs --check-index/,
  );
  const custom = "#!/bin/sh\nexit 0\n";
  write(hook, custom);
  prepare();
  assert.equal(readFileSync(hook, "utf8"), custom);
});
