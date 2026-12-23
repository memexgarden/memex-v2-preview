import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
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
  // The folder gets its name with the process ID in it. A lock without an ID,
  // from a process that stopped in between, would block all others for ever.
  const own = await mkdtemp(`${folder}.`);
  try {
    await writeFile(path.join(own, "pid"), String(process.pid));
    for (;;) {
      try {
        await rename(own, folder);
        break;
      } catch (error) {
        if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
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
  } catch (error) {
    await rm(own, { recursive: true, force: true });
    throw error;
  }
  try {
    return await fn();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
