import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const script = path.join(import.meta.dirname, "change.mjs");

test("clean removes only finished worktrees", async (t) => {
  const folder = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "change-clean-")),
  );
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Person",
    GIT_AUTHOR_EMAIL: "person@example.test",
    GIT_COMMITTER_NAME: "Person",
    GIT_COMMITTER_EMAIL: "person@example.test",
  };
  const main = path.join(folder, "app");
  mkdirSync(main);
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8" });
  const commit = (cwd: string, message: string) =>
    git(cwd, "commit", "--quiet", "--allow-empty", "-m", message);
  const clean = (...args: string[]) =>
    execFileSync(process.execPath, [script, "clean", ...args], {
      cwd: main,
      env,
      encoding: "utf8",
    });

  git(main, "init", "--quiet", "--initial-branch=main");
  writeFileSync(path.join(main, ".gitignore"), ".env\n.data/\n.claude/\n");
  writeFileSync(path.join(main, ".env"), "PORT=1\n");
  git(main, "add", ".gitignore");
  commit(main, "Start");

  const add = (name: string, { merge = true, own = true } = {}) => {
    const worktree = path.join(folder, `app-${name}`);
    git(main, "worktree", "add", "--quiet", "-b", name, worktree);
    writeFileSync(path.join(worktree, ".env"), "PORT=1\n");
    if (own) {
      commit(worktree, name);
    }
    if (merge) {
      git(main, "merge", "--quiet", "--no-ff", "--no-edit", name);
    }
    return worktree;
  };

  const finished = add("finished");
  mkdirSync(path.join(finished, ".data"));
  writeFileSync(path.join(finished, ".data/database"), "data");
  writeFileSync(
    path.join(finished, ".env"),
    "PORT=2\nHOST=localhost\nDATABASE_URL=postgresql://127.0.0.1:5433/app\nBETTER_AUTH_SECRET=other\n",
  );
  const kept = {
    unmerged: add("unmerged", { merge: false }),
    changed: add("changed"),
    settings: add("settings"),
    account: add("account"),
    mixed: add("mixed"),
    running: add("running"),
    locked: add("locked"),
    outer: add("outer"),
    fresh: add("fresh", { own: false }),
  };
  writeFileSync(path.join(kept.changed, "new.txt"), "unsaved");
  writeFileSync(path.join(kept.settings, ".env"), "API_KEY=only-here\n");
  writeFileSync(path.join(kept.account, ".env"), "ACCOUNT_ID=1234\n");
  writeFileSync(
    path.join(kept.mixed, ".env"),
    "ORIGINS=https://app.example,http://localhost:5173\n",
  );
  git(
    main,
    "worktree",
    "add",
    "--quiet",
    "-b",
    "inner",
    path.join(kept.outer, ".claude/inner"),
  );
  git(main, "worktree", "lock", kept.locked);
  const server = spawn("sleep", ["60"], { cwd: kept.running });
  t.after(() => server.kill());
  await once(server, "spawn");

  assert.match(clean(), new RegExp(`would go ${finished}\n`));
  assert.ok(existsSync(finished));

  clean("--apply");
  assert.ok(!existsSync(finished));
  assert.match(git(main, "branch", "--list", "finished"), /finished/);
  for (const [name, worktree] of Object.entries(kept)) {
    assert.ok(existsSync(worktree), `${name} must stay`);
  }

  // Naming a worktree says that its work is done, not that it may be lost.
  clean("--apply", kept.unmerged, kept.fresh);
  assert.ok(existsSync(kept.unmerged));
  assert.ok(!existsSync(kept.fresh));
});
