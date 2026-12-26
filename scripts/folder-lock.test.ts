import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  tryFolderLock,
  withFolderLock,
} from "../testing/e2e/scripts/folder-lock.mjs";

const lockModule = new URL(
  "../testing/e2e/scripts/folder-lock.mjs",
  import.meta.url,
).href;

function start(script: string, folder: string) {
  const child = spawn(
    process.execPath,
    ["--input-type=module", "-e", script, folder],
    { stdio: ["pipe", "ignore", "pipe"] },
  );
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const ended = once(child, "close").then(([code]) => ({ code, stderr }));
  return { child, ended };
}

const succeeded = { code: 0, stderr: "" };

async function waitUntil(done: () => boolean, description: string) {
  const deadline = Date.now() + 20_000;
  while (!done()) {
    assert.ok(Date.now() < deadline, `Timed out waiting for ${description}`);
    await delay(10);
  }
}

// mkdir fails when another process is inside the lock at the same time.
const contender = `
  import { mkdir, rmdir } from "node:fs/promises";
  import { withFolderLock } from ${JSON.stringify(lockModule)};
  const folder = process.argv[1];
  for (let round = 0; round < 60; round += 1) {
    await withFolderLock(folder + "/lock", async () => {
      await mkdir(folder + "/inside");
      await rmdir(folder + "/inside");
    }, { interval: 1 });
  }
`;

test("only one process at a time holds the folder lock", async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "folder-lock-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));

  const exits = Array.from({ length: 8 }, () => start(contender, folder).ended);

  for (const exit of await Promise.all(exits))
    assert.deepEqual(exit, succeeded);
});

// Holds the lock until its stdin closes, then releases it and exits.
const holder = `
  import { writeFileSync } from "node:fs";
  import { once } from "node:events";
  import { withFolderLock } from ${JSON.stringify(lockModule)};
  const folder = process.argv[1];
  await withFolderLock(folder + "/lock", async () => {
    writeFileSync(folder + "/held", "");
    process.stdin.resume();
    await once(process.stdin, "end");
  });
`;

// Stops after it read who holds the lock and before it checks that process.
const slowWaiter = `
  import { existsSync, writeFileSync } from "node:fs";
  import { mkdir, rmdir } from "node:fs/promises";
  import { withFolderLock } from ${JSON.stringify(lockModule)};
  const folder = process.argv[1];
  const kill = process.kill.bind(process);
  process.kill = (pid, signal) => {
    process.kill = kill;
    writeFileSync(folder + "/checking", "");
    const cell = new Int32Array(new SharedArrayBuffer(4));
    while (!existsSync(folder + "/continue")) Atomics.wait(cell, 0, 0, 10);
    return kill(pid, signal);
  };
  await withFolderLock(folder + "/lock", async () => {
    await mkdir(folder + "/inside");
    await rmdir(folder + "/inside");
  }, { interval: 10, onWait: () => writeFileSync(folder + "/waiting", "") });
`;

test("a waiter does not take the lock from the process that follows an ended holder", async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "folder-lock-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const at = (name: string) => path.join(folder, name);

  const first = start(holder, folder);
  t.after(() => first.child.kill());
  await waitUntil(() => existsSync(at("held")), "the first holder");
  const waiter = start(slowWaiter, folder);
  t.after(() => waiter.child.kill());
  await waitUntil(() => existsSync(at("checking")), "the waiter");
  first.child.stdin.end();
  assert.deepEqual(await first.ended, succeeded);

  await withFolderLock(at("lock"), async () => {
    await mkdir(at("inside"));
    writeFileSync(at("continue"), "");
    await waitUntil(
      () => existsSync(at("waiting")) || waiter.child.exitCode !== null,
      "the waiter to look at the lock again",
    );
    await rmdir(at("inside"));
  });

  assert.deepEqual(await waiter.ended, succeeded);
});

test("the lock of a running older checkout stays held", async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "folder-lock-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const lock = path.join(folder, "lock");
  await mkdir(lock);
  writeFileSync(path.join(lock, "pid"), String(process.pid));

  assert.equal(await tryFolderLock(lock), null);
});

// Every fourth holder stops without a release, so the others take over from it.
const crashingContender = `
  import { mkdir, rmdir } from "node:fs/promises";
  import { tryFolderLock } from ${JSON.stringify(lockModule)};
  const folder = process.argv[1];
  for (let round = 0; round < 40; ) {
    const lock = await tryFolderLock(folder + "/lock");
    if (!lock) continue;
    await mkdir(folder + "/inside");
    await rmdir(folder + "/inside");
    round += 1;
    if (Math.random() < 0.25) process.exit(0);
    await lock.release();
  }
`;

test("taking over from holders that crashed never gives the lock to two processes", async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "folder-lock-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));

  const exits = Array.from(
    { length: 60 },
    () => start(crashingContender, folder).ended,
  );

  for (const exit of await Promise.all(exits))
    assert.deepEqual(exit, succeeded);
});
