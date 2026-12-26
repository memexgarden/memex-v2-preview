import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import {
  KEEP_AFTER_SESSION_ENV,
  createDevProcessLifecycle,
  findSessionOwner,
  isWrapperProcess,
  shouldKeepAfterSession,
} from "./dev/dev-process-lifecycle.mjs";

const lifecycleModuleUrl = pathToFileURL(
  path.resolve("scripts/dev/dev-process-lifecycle.mjs"),
).href;

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

async function waitUntil(
  predicate: () => boolean,
  timeoutMs = 5_000,
  intervalMs = 50,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await delay(intervalMs);
  }
  return predicate();
}

function forceKill(pid: number | undefined): void {
  if (!pid || !isPidAlive(pid)) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already exited.
    }
  }
}

function writeTestLauncher(dir: string): string {
  const launcherPath = path.join(dir, "launcher.mjs");
  writeFileSync(
    launcherPath,
    `
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import process from "node:process";
import { createDevProcessLifecycle } from ${JSON.stringify(lifecycleModuleUrl)};

const stateFile = process.argv[2];
const childCount = Number(process.argv[3] || "1");
let cleaningUp = false;

function cleanup() {
  if (cleaningUp) return;
  cleaningUp = true;
  lifecycle.terminateAll("SIGTERM");
  setTimeout(() => {
    lifecycle.terminateAll("SIGKILL");
    lifecycle.disarm();
    process.exit(0);
  }, 200).unref();
}

const lifecycle = createDevProcessLifecycle({
  label: "test-launcher",
  checkIntervalMs: 100,
  onCleanup: cleanup,
});

const childPids = [];
for (let i = 0; i < childCount; i += 1) {
  const child = spawn(
    process.execPath,
    ["-e", "setInterval(() => {}, 1000)"],
    { detached: true, stdio: "ignore" },
  );
  lifecycle.trackChild(child);
  childPids.push(child.pid);
}

writeFileSync(
  stateFile,
  JSON.stringify({
    launcherPid: process.pid,
    owner: lifecycle.owner,
    childPids,
  }),
);

process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);
process.on("SIGHUP", cleanup);
setInterval(() => {}, 1000);
`,
  );
  return launcherPath;
}

function readState(stateFile: string): {
  launcherPid: number;
  owner: { pid: number; startTime: string; command: string } | null;
  childPids: number[];
} | null {
  try {
    return JSON.parse(readFileSync(stateFile, "utf8"));
  } catch {
    return null;
  }
}

test("wrapper classification skips shells and package scripts, keeps agents and apps", () => {
  assert.equal(isWrapperProcess("-zsh"), true);
  assert.equal(isWrapperProcess("/bin/sh -c pnpm run dev"), true);
  assert.equal(isWrapperProcess("bash scripts/dev/run-local-dev.sh"), true);
  assert.equal(
    isWrapperProcess(
      "/Users/dev/.cache/node/corepack/v1/pnpm/12.29.0/pnpm-native run dev:web",
    ),
    true,
  );
  assert.equal(
    isWrapperProcess(
      "node /usr/local/lib/node_modules/npm/bin/npm-cli.js run dev",
    ),
    true,
  );
  assert.equal(
    isWrapperProcess("node /repo/node_modules/.bin/concurrently a b"),
    true,
  );

  assert.equal(
    isWrapperProcess(
      "node /repo/node_modules/@anthropic-ai/claude-code/cli.js",
    ),
    false,
  );
  assert.equal(isWrapperProcess("/usr/local/bin/codex"), false);
  assert.equal(
    isWrapperProcess("/Applications/Cursor.app/Contents/MacOS/Cursor"),
    false,
  );
  assert.equal(isWrapperProcess("node -e setInterval(() => {}, 1000)"), false);
});

test("findSessionOwner walks past shells and package managers to the first real owner", () => {
  const table = new Map([
    [
      50,
      {
        pid: 50,
        ppid: 40,
        startTime: "Wed Dec 23 01:00:00 2026",
        command: "pnpm-native run dev:web",
      },
    ],
    [
      40,
      {
        pid: 40,
        ppid: 30,
        startTime: "Wed Dec 23 01:00:00 2026",
        command: "/bin/zsh -c pnpm run dev:web",
      },
    ],
    [
      30,
      {
        pid: 30,
        ppid: 1,
        startTime: "Wed Dec 23 00:50:00 2026",
        command: "/usr/local/bin/claude",
      },
    ],
  ]);

  const owner = findSessionOwner({
    startPid: 50,
    inspect: (pid) => table.get(pid) ?? null,
  });
  assert.deepEqual(owner, {
    pid: 30,
    startTime: "Wed Dec 23 00:50:00 2026",
    command: "/usr/local/bin/claude",
  });

  const none = findSessionOwner({
    startPid: 50,
    inspect: (pid) =>
      pid === 50
        ? {
            pid: 50,
            ppid: 1,
            startTime: "Wed Dec 23 01:00:00 2026",
            command: "/bin/sh",
          }
        : null,
  });
  assert.equal(none, null);
});

test("owner start-time mismatch triggers cleanup even when the PID is still alive", async () => {
  let cleanedUp = false;
  const lifecycle = createDevProcessLifecycle({
    label: "reuse-test",
    checkIntervalMs: 30,
    findOwner: () => ({
      pid: 999999,
      startTime: "Wed Dec 23 01:00:00 2026",
      command: "claude",
    }),
    isPidAlive: () => true,
    readStartTime: async () => "Wed Dec 23 02:00:00 2026",
    onCleanup: () => {
      cleanedUp = true;
    },
  });
  try {
    assert.equal(await waitUntil(() => cleanedUp, 2_000), true);
  } finally {
    lifecycle.disarm();
  }
});

test("detached children exit when their launcher is killed with SIGKILL", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "memex-lifecycle-sigkill-"));
  const stateFile = path.join(dir, "state.json");
  const launcherPath = writeTestLauncher(dir);
  const trackedPids: number[] = [];

  try {
    const launcher = spawn(process.execPath, [launcherPath, stateFile, "2"], {
      env: { ...process.env, [KEEP_AFTER_SESSION_ENV]: "1" },
      stdio: "ignore",
    });
    if (launcher.pid) trackedPids.push(launcher.pid);

    assert.equal(
      await waitUntil(() => readState(stateFile) !== null, 5_000),
      true,
    );
    const state = readState(stateFile)!;
    trackedPids.push(...state.childPids);
    assert.equal(state.childPids.length, 2);
    for (const pid of state.childPids) {
      assert.equal(isPidAlive(pid), true);
    }

    // Give the guardian a moment to read the add lines before SIGKILL.
    await delay(150);
    process.kill(state.launcherPid, "SIGKILL");

    assert.equal(
      await waitUntil(
        () => state.childPids.every((pid) => !isPidAlive(pid)),
        5_000,
      ),
      true,
      "all detached children should exit after launcher SIGKILL",
    );
  } finally {
    for (const pid of trackedPids) forceKill(pid);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a process that ignores SIGTERM is killed after its group leader has exited", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "memex-lifecycle-group-"));
  const pidFile = path.join(dir, "member.pid");
  const lifecycle = createDevProcessLifecycle({
    env: { [KEEP_AFTER_SESSION_ENV]: "1" },
  });
  let memberPid = 0;

  try {
    const leader = spawn(
      "/bin/sh",
      [
        "-c",
        `(trap '' TERM; sh -c 'echo $PPID' > "$1"; while :; do sleep 1; done) & wait`,
        "leader",
        pidFile,
      ],
      { detached: true, stdio: "ignore" },
    );
    lifecycle.trackChild(leader);
    const readPid = () => {
      try {
        return Number(readFileSync(pidFile, "utf8"));
      } catch {
        return 0;
      }
    };
    assert.equal(await waitUntil(() => readPid() > 0), true);
    memberPid = readPid();

    const leaderExit = new Promise((resolve) => leader.once("exit", resolve));
    lifecycle.terminateAll("SIGTERM");
    await leaderExit;
    assert.equal(isPidAlive(memberPid), true);

    lifecycle.terminateAll("SIGKILL");
    assert.equal(await waitUntil(() => !isPidAlive(memberPid)), true);
  } finally {
    lifecycle.disarm();
    forceKill(memberPid);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("launcher and children exit when session owner exits, but survive intermediate shell exit", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "memex-lifecycle-owner-"));
  const stateFile = path.join(dir, "state.json");
  const shellDoneFile = path.join(dir, "shell-done");
  const launcherPath = writeTestLauncher(dir);
  const trackedPids: number[] = [];

  try {
    // Owner (plain node process) -> intermediate /bin/sh (exits once launcher writes state) -> launcher -> child.
    const ownerScript = `
      const { spawn } = require("node:child_process");
      const { writeFileSync } = require("node:fs");
      const shellCmd = ${JSON.stringify(
        `${JSON.stringify(process.execPath)} ${JSON.stringify(launcherPath)} ${JSON.stringify(stateFile)} 1 </dev/null >/dev/null 2>&1 &
until [ -f ${JSON.stringify(stateFile)} ]; do sleep 0.05; done
echo done > ${JSON.stringify(shellDoneFile)}
exit 0`,
      )};
      const sh = spawn("/bin/sh", ["-c", shellCmd], { stdio: "ignore" });
      sh.unref();
      setInterval(() => {}, 1000);
    `;
    const env = { ...process.env };
    delete env[KEEP_AFTER_SESSION_ENV];
    const owner = spawn(process.execPath, ["-e", ownerScript], {
      env,
      stdio: "ignore",
    });
    assert.ok(owner.pid);
    trackedPids.push(owner.pid);

    assert.equal(
      await waitUntil(() => readState(stateFile) !== null, 5_000),
      true,
      "launcher should write state",
    );
    const state = readState(stateFile)!;
    trackedPids.push(state.launcherPid, ...state.childPids);

    assert.equal(state.owner?.pid, owner.pid);

    // Wait for the intermediate /bin/sh to exit.
    assert.equal(
      await waitUntil(() => {
        try {
          return readFileSync(shellDoneFile, "utf8").trim() === "done";
        } catch {
          return false;
        }
      }, 5_000),
      true,
    );

    // After intermediate shell exits, owner still lives -> launcher and child MUST stay alive.
    await delay(350);
    assert.equal(isPidAlive(owner.pid), true);
    assert.equal(
      isPidAlive(state.launcherPid),
      true,
      "launcher must stay alive after intermediate shell exits while owner lives",
    );
    assert.equal(
      isPidAlive(state.childPids[0]),
      true,
      "child must stay alive while owner lives",
    );

    // Now end the session owner -> launcher and child MUST exit.
    process.kill(owner.pid, "SIGTERM");
    assert.equal(
      await waitUntil(
        () => !isPidAlive(state.launcherPid) && !isPidAlive(state.childPids[0]),
        5_000,
      ),
      true,
      "launcher and child should exit when owner exits",
    );
  } finally {
    for (const pid of trackedPids) forceKill(pid);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("MEMEX_DEV_KEEP_AFTER_SESSION=1 keeps launcher running after owner exits", async () => {
  assert.equal(shouldKeepAfterSession({ [KEEP_AFTER_SESSION_ENV]: "1" }), true);
  assert.equal(
    shouldKeepAfterSession({ [KEEP_AFTER_SESSION_ENV]: "true" }),
    true,
  );
  assert.equal(shouldKeepAfterSession({}), false);

  const dir = mkdtempSync(path.join(os.tmpdir(), "memex-lifecycle-optout-"));
  const stateFile = path.join(dir, "state.json");
  const launcherPath = writeTestLauncher(dir);
  const trackedPids: number[] = [];

  try {
    const ownerScript = `
      const { spawn } = require("node:child_process");
      const child = spawn(
        process.execPath,
        [${JSON.stringify(launcherPath)}, ${JSON.stringify(stateFile)}, "1"],
        { detached: true, stdio: "ignore" },
      );
      child.unref();
      setInterval(() => {}, 1000);
    `;
    const owner = spawn(process.execPath, ["-e", ownerScript], {
      env: { ...process.env, [KEEP_AFTER_SESSION_ENV]: "1" },
      stdio: "ignore",
    });
    assert.ok(owner.pid);
    trackedPids.push(owner.pid);

    assert.equal(
      await waitUntil(() => readState(stateFile) !== null, 5_000),
      true,
    );
    const state = readState(stateFile)!;
    trackedPids.push(state.launcherPid, ...state.childPids);
    assert.equal(state.owner, null);

    // End the owner -> launcher and child MUST keep running due to opt-out.
    const ownerPid = owner.pid;
    process.kill(ownerPid, "SIGTERM");
    assert.equal(await waitUntil(() => !isPidAlive(ownerPid), 3_000), true);
    await delay(350);
    assert.equal(isPidAlive(state.launcherPid), true);
    assert.equal(isPidAlive(state.childPids[0]), true);

    // Cleanly stop launcher and confirm child stops too.
    process.kill(state.launcherPid, "SIGTERM");
    assert.equal(
      await waitUntil(
        () => !isPidAlive(state.launcherPid) && !isPidAlive(state.childPids[0]),
        5_000,
      ),
      true,
    );
  } finally {
    for (const pid of trackedPids) forceKill(pid);
    rmSync(dir, { recursive: true, force: true });
  }
});
