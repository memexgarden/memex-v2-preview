import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

// Each case runs the lint commands of package.json with the real rules, in a
// small project. The files of this repository do not decide the result.
const repository = fileURLToPath(new URL("..", import.meta.url));
const COPIED = [
  "lint",
  "scripts/checks",
  "scripts/dev-slot.ts",
  ".oxlintrc.json",
];
// `pnpm run lint` names these folders, and oxlint stops when one is missing.
const LINTED = ["server", "client", "common", "testing", ".agents/hooks"];

const LIST = "client/src/features/notes/ui/notes-list.tsx";
const CHANGES = "common/src/features/notes/utils/note-changes.ts";
const CLEAN = {
  [LIST]:
    "export function noteTitles(titles: Record<string, string>) {\n  return Object.values(titles);\n}\n",
  [CHANGES]: "export const noteChanges = 1;\n",
};
// The level of both rules in `.oxlintrc.json` is "warn".
const WARNINGS = [
  {
    file: LIST,
    text: "export function noteTitles(titlesById: Record<string, string>) {\n  return Object.values(titlesById);\n}\n",
    rule: "architecture(cache-map-reads)",
  },
  {
    file: CHANGES,
    text: "export const apiWriteEvents = 1;\n",
    rule: "architecture(removed-names)",
  },
];

function project(t: TestContext) {
  const root = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "lint-commands-")),
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  for (const entry of COPIED) {
    cpSync(path.join(repository, entry), path.join(root, entry), {
      recursive: true,
    });
  }
  // The list names files of this repository, and each one must exist.
  write("scripts/checks/raw-dialog-exceptions.json", "{}");
  for (const folder of LINTED) {
    mkdirSync(path.join(root, folder), { recursive: true });
  }
  symlinkSync(
    path.join(repository, "node_modules"),
    path.join(root, "node_modules"),
  );
  const { scripts } = JSON.parse(
    readFileSync(path.join(repository, "package.json"), "utf8"),
  ) as { scripts: Record<string, string> };
  // The project uses the installed packages of this checkout through a link.
  // Without the setting, pnpm sees a package that needs no dependencies and
  // removes the installed ones through the link.
  write("pnpm-workspace.yaml", "verifyDepsBeforeRun: false\n");
  write(
    "package.json",
    JSON.stringify({
      name: "fixture",
      private: true,
      type: "module",
      scripts: Object.fromEntries(
        ["lint", "lint:files", "check:ui"].map((name) => [name, scripts[name]]),
      ),
    }),
  );
  // The rules that need types read a file only through a tsconfig.
  write("tsconfig.json", "{}");
  write(".gitignore", "node_modules\nchecks\n");
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "--quiet");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  git("add", "--all");
  git("commit", "--quiet", "--no-verify", "-m", "Base");
  for (const [file, text] of Object.entries(CLEAN)) {
    write(file, text);
  }

  // The project has its own queue and slot, so a check of this checkout
  // neither blocks the case nor shares a run with it.
  const slots = path.join(root, "checks/slots");
  const {
    DEV_SLOT_HELD_POOLS,
    GITHUB_EVENT_PATH,
    MEMEX_SHARED_CHECK_RUN,
    ...inherited
  } = process.env;
  const env = {
    ...inherited,
    MEMEX_HEAVY_CHECK_CONCURRENCY: "1",
    MEMEX_HEAVY_CHECK_SLOT_ROOT: slots,
    MEMEX_PUBLISH_BASE: "HEAD",
    MEMEX_SHARED_CHECK_ROOT: path.join(root, "checks/runs"),
  };
  const run = (...args: string[]) =>
    new Promise<{ status: number | null; output: string }>(
      (resolve, reject) => {
        const child = spawn("pnpm", ["run", ...args], { cwd: root, env });
        let output = "";
        child.stdout.on("data", (chunk) => (output += chunk));
        child.stderr.on("data", (chunk) => (output += chunk));
        child.once("error", reject);
        child.once("close", (status) => resolve({ status, output }));
      },
    );
  return { root, slots, env, write, run };
}

const COMMANDS = [["lint"], ["lint:files", LIST, CHANGES]];

for (const command of COMMANDS) {
  test(`${command[0]} passes clean files and runs the UI check`, async (t) => {
    const result = await project(t).run(...command);

    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /UI design · 2 changed files · 0 findings/);
  });

  for (const { file, text, rule } of WARNINGS) {
    test(`${command[0]} fails on a warning of ${rule}`, async (t) => {
      const fixture = project(t);
      fixture.write(file, text);
      const result = await fixture.run(...command);

      assert.equal(result.status, 1, result.output);
      assert.ok(result.output.includes(rule), result.output);
    });
  }
}

test("callers in one shared run fail only on their own warnings", async (t) => {
  const fixture = project(t);
  const [warning] = WARNINGS;
  assert.ok(warning);
  fixture.write(warning.file, warning.text);
  // The case holds the only slot until both callers wait, so one run serves them.
  const slot = path.join(fixture.slots, "0");
  mkdirSync(slot, { recursive: true });
  writeFileSync(
    path.join(slot, "owner.json"),
    JSON.stringify({ pid: process.pid }),
  );
  const both = Promise.all([
    fixture.run("lint:files", LIST),
    fixture.run("lint:files", CHANGES),
  ]);
  const requests = path.join(fixture.root, "checks/runs/lint-files/requests");
  const waiting = () =>
    existsSync(requests)
      ? readdirSync(requests).filter((name) => name.endsWith(".json")).length
      : 0;
  const deadline = Date.now() + 30_000;
  while (waiting() < 2 && Date.now() < deadline) {
    await sleep(50);
  }
  const queued = waiting();
  rmSync(slot, { recursive: true });
  const [failed, passed] = await both;

  assert.equal(queued, 2);
  assert.match(failed.output, /for 2 request\(s\)/);
  assert.equal(failed.status, 1, failed.output);
  assert.equal(passed.status, 0, passed.output);
  assert.ok(!passed.output.includes(warning.rule), passed.output);
});

function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(done: () => boolean) {
  const deadline = Date.now() + 10_000;
  while (!done() && Date.now() < deadline) {
    await sleep(50);
  }
  return done();
}

test("a stopped run also stops the process that its command waits for", async (t) => {
  const { root, env, write } = project(t);
  // The lint runner waits for oxlint in the same blocking way.
  write(
    "wait.mjs",
    'import { spawnSync } from "node:child_process";\nspawnSync(process.execPath, ["child.mjs"]);\n',
  );
  write(
    "child.mjs",
    'import { renameSync, writeFileSync } from "node:fs";\nwriteFileSync("pid.tmp", String(process.pid));\nrenameSync("pid.tmp", "pid");\nsetTimeout(() => {}, 60_000);\n',
  );
  const caller = spawn(
    process.execPath,
    [
      "scripts/checks/run-shared-check.mjs",
      "--no-confirm",
      "stop",
      process.execPath,
      "wait.mjs",
    ],
    { cwd: root, env, stdio: "ignore" },
  );
  const closed = once(caller, "close");
  const pidFile = path.join(root, "pid");
  const started = await until(() => existsSync(pidFile));
  // The caller leaves first, or it starts a new run for itself.
  caller.kill("SIGTERM");
  await closed;
  assert.ok(started);
  const child = Number(readFileSync(pidFile, "utf8"));
  t.after(() => {
    if (isAlive(child)) {
      process.kill(child, "SIGKILL");
    }
  });
  const runs = path.join(root, "checks/runs/stop/runs");
  const [run] = readdirSync(runs);
  assert.ok(run);
  const worker = JSON.parse(
    readFileSync(path.join(runs, run, "worker.json"), "utf8"),
  ) as { pid: number };
  assert.ok(isAlive(child));
  process.kill(worker.pid, "SIGTERM");

  assert.ok(await until(() => !isAlive(child)));
});
