import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Effect } from "effect";
import { waitForPostgresExit } from "../server/launcher/postgres-exit.mjs";

// From /proc/sysvipc/shm and postmaster.pid of a Postgres 17 whose postmaster
// was killed while its checkpointer still ran.
const segment = " 33560206     65551";
const sharedMemory = (attached: number) =>
  `       key      shmid perms                  size  cpid  lpid nattch   uid   gid  cuid  cgid      atime      dtime      ctime                   rss                  swap
  33182693      32821   600                    56 1353681 1353693      0  1000  1000  1000  1000 1798127678 1798127682 1798127618                     0                  4096
  33560206      65551   600                    56 1710821 1710868      ${attached}  1000  1000  1000  1000 1798137214 1798137214 1798137214                  4096                     0
`;

function setup(t: TestContext, pid: number | undefined, attached = 0) {
  const pgDataDir = mkdtempSync(path.join(os.tmpdir(), "postgres-exit-"));
  t.after(() => rmSync(pgDataDir, { recursive: true, force: true }));
  const sharedMemoryTable = path.join(pgDataDir, "shm");
  writeFileSync(sharedMemoryTable, sharedMemory(attached));
  writeFileSync(
    path.join(pgDataDir, "postmaster.pid"),
    `${pid}\n${pgDataDir}\n1798137213\n61922\n/tmp/memex-pg\n127.0.0.1\n${segment}\nready   \n`,
  );
  const wait = (timeoutMs: number) =>
    Effect.runPromise(
      waitForPostgresExit({ pgDataDir, sharedMemoryTable, timeoutMs }),
    );
  return { sharedMemoryTable, wait };
}

async function endedPid() {
  const child = spawn(process.execPath, ["-e", ""]);
  await once(child, "exit");
  return child.pid;
}

async function assertWaitsUntil(waiting: Promise<void>, end: () => unknown) {
  let done = false;
  const finished = waiting.then(() => {
    done = true;
  });
  await delay(400);
  assert.equal(done, false);
  await end();
  await finished;
}

test("waits until the previous postmaster has ended", async (t) => {
  const postmaster = spawn(process.execPath, ["-e", "process.stdin.resume()"]);
  t.after(() => postmaster.kill());
  const { wait } = setup(t, postmaster.pid);

  await assertWaitsUntil(wait(20_000), () => postmaster.stdin.end());
});

test("waits until the children of a killed postmaster leave the shared memory", async (t) => {
  const { sharedMemoryTable, wait } = setup(t, await endedPid(), 1);

  await assertWaitsUntil(wait(20_000), () =>
    writeFileSync(sharedMemoryTable, sharedMemory(0)),
  );
});

test("names what still uses the data directory when the wait ends", async (t) => {
  const { wait } = setup(t, await endedPid(), 1);

  await assert.rejects(
    wait(200),
    /^Error: Cannot start Postgres: .* 1 child process\(es\) .*shared memory 65551/,
  );
});

test("an old file that names the launcher itself does not block the start", async (t) => {
  await setup(t, process.pid).wait(200);
});
