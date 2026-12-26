import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

// Each case runs the check as CI does, in a small Git repository.
const SCRIPT = fileURLToPath(
  new URL("./checks/check-sql-migrations.ts", import.meta.url),
);
const DIR = "server/database/migrations";
const BASELINE = `${DIR}/20261217120000_baseline.sql`;
const REAL_BASELINE = readFileSync(
  fileURLToPath(new URL(`../${BASELINE}`, import.meta.url)),
);
const NOTES = `${DIR}/20261218090000_create_notes.sql`;
const NOTES_SQL =
  "create table public.notes (id uuid primary key);\n-- Notes of a user.\n";

function git(repo: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
}

function write(repo: string, files: Record<string, string | Buffer>) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), text);
  }
}

function repository(
  context: TestContext,
  files: Record<string, string | Buffer> = {
    [BASELINE]: REAL_BASELINE,
    [NOTES]: NOTES_SQL,
  },
): string {
  const repo = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "check-sql-migrations-")),
  );
  context.after(() => rmSync(repo, { recursive: true, force: true }));
  git(repo, "init", "--quiet", "--initial-branch", "main");
  git(repo, "config", "user.email", "test@example.test");
  git(repo, "config", "user.name", "Test");
  write(repo, files);
  git(repo, "add", "--all");
  git(repo, "commit", "--quiet", "-m", "base");
  git(repo, "switch", "--quiet", "-c", "feature");
  return repo;
}

function commit(repo: string) {
  git(repo, "add", "--all");
  git(repo, "commit", "--quiet", "-m", "change");
}

function check(repo: string, args: string[] = [], env: NodeJS.ProcessEnv = {}) {
  const inherited = { ...process.env };
  for (const name of [
    "CI",
    "GITHUB_EVENT_NAME",
    "GITHUB_EVENT_PATH",
    "PROJECT_PUBLISH_ROOT",
    "PROJECT_PUBLISH_BASE",
  ]) {
    delete inherited[name];
  }
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: repo,
    encoding: "utf8",
    env: { ...inherited, ...env },
  });
}

test("passes the base unchanged and new forward migrations", (context) => {
  const repo = repository(context);
  assert.equal(check(repo).status, 0);
  write(repo, {
    [`${DIR}/20261219000000_add_title.sql`]:
      "alter table public.notes add column title text;\n",
  });
  assert.equal(check(repo).status, 0, "untracked new migration");
  commit(repo);
  write(repo, { [`${DIR}/20261220000000_index.sql`]: "select 1;\n" });
  const result = check(repo);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /are unchanged/);
});

test("passes two new migrations that create and then alter one table", (context) => {
  const repo = repository(context);
  write(repo, {
    [`${DIR}/20261219000000_create_tags.sql`]:
      "create table public.tags (id uuid primary key);\n",
  });
  commit(repo);
  write(repo, {
    [`${DIR}/20261219010000_add_tag_name.sql`]:
      "alter table public.tags add column name text;\n",
  });
  const result = check(repo);
  assert.equal(result.status, 0, result.stderr);
});

test("fails a new migration that sorts before the newest one of the base", (context) => {
  const repo = repository(context);
  write(repo, {
    [`${DIR}/20200101000000_early.sql`]: "select 1;\n",
    [`${DIR}/20261218080000_between.sql`]: "select 1;\n",
    [`${DIR}/20261219000000_after.sql`]: "select 3;\n",
  });
  const result = check(repo);
  assert.equal(result.status, 1);
  assert.deepEqual(
    result.stderr.split("\n").filter((line) => line.startsWith("  ")),
    ["20200101000000_early", "20261218080000_between"].map(
      (name) =>
        `  ${DIR}/${name}.sql is new but sorts before 20261218090000_create_notes.sql. Give it a later timestamp.`,
    ),
  );
});

test("fails each deletion, move, rename and edit, also of a comment, staged or not", (context) => {
  const repo = repository(context, {
    [BASELINE]: REAL_BASELINE,
    [NOTES]: NOTES_SQL,
    [`${DIR}/20261218100000_gone.sql`]: "select 'gone';\n",
    [`${DIR}/20261218110000_moved.sql`]: "select 'moved';\n",
    [`${DIR}/20261218120000_spaces.sql`]: "select 'spaces';\n",
  });
  rmSync(path.join(repo, `${DIR}/20261218100000_gone.sql`));
  git(
    repo,
    "mv",
    `${DIR}/20261218110000_moved.sql`,
    `${DIR}/20261221000000_moved.sql`,
  );
  write(repo, {
    [NOTES]: NOTES_SQL.replace("-- Notes of a user.", "-- The notes."),
    [`${DIR}/20261218120000_spaces.sql`]: "select 'spaces';\n\n",
  });
  git(repo, "add", NOTES);
  const result = check(repo);
  assert.equal(result.status, 1);
  assert.deepEqual(
    result.stderr.split("\n").filter((line) => line.startsWith("  ")),
    [
      `  ${NOTES} changed.`,
      `  ${DIR}/20261218100000_gone.sql is deleted or moved.`,
      `  ${DIR}/20261218110000_moved.sql moved to ${DIR}/20261221000000_moved.sql.`,
      `  ${DIR}/20261218120000_spaces.sql changed.`,
    ],
  );
});

test("protects the real baseline against a new comment and a move out of the folder", (context) => {
  const edited = repository(context);
  appendFileSync(path.join(edited, BASELINE), "-- A note.\n");
  commit(edited);
  const result = check(edited);
  assert.equal(result.status, 1);
  assert.match(result.stderr, new RegExp(`  ${BASELINE} changed\\.`));

  const moved = repository(context);
  write(moved, { "server/database/old/baseline.sql": REAL_BASELINE });
  rmSync(path.join(moved, BASELINE));
  assert.match(check(moved).stderr, /baseline\.sql is deleted or moved\./);
});

test("fails without a base, and with a base that is not a commit", (context) => {
  const repo = repository(context);
  git(repo, "branch", "--quiet", "-D", "main");
  const missing = check(repo);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /found no `origin\/main` or `main`/);
  const wrong = check(repo, ["--base", "no-such-ref"]);
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /no-such-ref is not a commit/);
});

test("compares with --base or the publication base instead of main", (context) => {
  const repo = repository(context);
  git(repo, "tag", "release");
  rmSync(path.join(repo, NOTES));
  commit(repo);
  git(repo, "tag", "later");
  assert.equal(check(repo).status, 1, "merge base with main");
  assert.equal(check(repo, ["--base", "later"]).status, 0);
  assert.equal(check(repo, ["--base", "release"]).status, 1);
  const published = { PROJECT_PUBLISH_BASE: "later" };
  assert.equal(
    check(repo, [], { ...published, PROJECT_PUBLISH_ROOT: repo }).status,
    0,
  );
  assert.equal(
    check(repo, [], { ...published, PROJECT_PUBLISH_ROOT: "/other" }).status,
    1,
    "the publication base of another checkout",
  );
});

test("in CI, compares a pull request with its base and a push with the commit before it", (context) => {
  const repo = repository(context);
  const base = git(repo, "rev-parse", "main");
  write(repo, { [NOTES]: `${NOTES_SQL}-- Edited.\n` });
  commit(repo);
  const head = git(repo, "rev-parse", "HEAD");
  const event = path.join(repo, ".git", "event.json");
  const run = (name: string, payload: unknown) => {
    writeFileSync(event, JSON.stringify(payload));
    return check(repo, [], {
      CI: "true",
      GITHUB_EVENT_NAME: name,
      GITHUB_EVENT_PATH: event,
    });
  };
  const pull = run("pull_request", {
    pull_request: { base: { sha: base }, head: { sha: head } },
  });
  assert.equal(pull.status, 1);
  assert.match(pull.stderr, /merge base with/);
  assert.equal(run("push", { before: base }).status, 1);
  assert.equal(run("push", { before: head }).status, 0);
  const created = run("push", { before: "0".repeat(40) });
  assert.equal(created.status, 1, "a new branch compares with main");
  assert.equal(
    run("pull_request", { pull_request: { base: { sha: "f".repeat(40) } } })
      .status,
    1,
  );
});
