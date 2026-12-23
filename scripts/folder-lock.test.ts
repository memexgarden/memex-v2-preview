import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const lockModule = new URL(
  "../testing/e2e/scripts/folder-lock.mjs",
  import.meta.url,
).href;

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

  const exits = Array.from({ length: 8 }, async () => {
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", contender, folder],
      { stdio: "ignore" },
    );
    const [code] = await once(child, "exit");
    return code;
  });

  assert.deepEqual(await Promise.all(exits), Array(8).fill(0));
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

  const exits = Array.from({ length: 60 }, async () => {
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", crashingContender, folder],
      { stdio: "ignore" },
    );
    const [code] = await once(child, "exit");
    return code;
  });

  assert.deepEqual(await Promise.all(exits), Array(60).fill(0));
});
