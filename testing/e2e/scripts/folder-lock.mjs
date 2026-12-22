import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

export function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Runs `fn` while no other process holds the lock. A dead process holds none. */
export async function withFolderLock(
  folder,
  fn,
  { interval = 500, onWait } = {},
) {
  await mkdir(path.dirname(folder), { recursive: true });
  for (;;) {
    try {
      await mkdir(folder);
      await writeFile(path.join(folder, "pid"), String(process.pid));
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const pid = Number(
        await readFile(path.join(folder, "pid"), "utf8").catch(() => "0"),
      );
      if (pid && !processAlive(pid)) {
        await rm(folder, { recursive: true, force: true });
        continue;
      }
      onWait?.();
      await sleep(interval);
    }
  }
  try {
    return await fn();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
