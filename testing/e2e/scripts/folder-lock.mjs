import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { readFileSync } from "node:fs";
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

// A folder that is deleted in place is empty for a moment, and another process
// could then take the lock while the rest of it is deleted.
async function release(folder, own) {
  await rename(folder, own);
  await rm(own, { recursive: true, force: true });
}

/**
 * Takes the lock if no live process holds it, else returns null. `abandoned`
 * tells that the last holder stopped without a release.
 */
export async function tryFolderLock(folder) {
  await mkdir(path.dirname(folder), { recursive: true });
  const own = await mkdtemp(`${folder}.`);
  await writeFile(path.join(own, "pid"), String(process.pid));
  let abandoned = false;
  for (;;) {
    try {
      await rename(own, folder);
      return { abandoned, release: () => release(folder, own) };
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) {
        await rm(own, { recursive: true, force: true });
        throw error;
      }
    }
    const pid = lockHolder(folder);
    if (pid && processAlive(pid)) {
      await rm(own, { recursive: true, force: true });
      return null;
    }
    // Without a holder, another process released the lock just now.
    if (!pid) continue;
    try {
      await release(folder, `${own}.stopped`);
      abandoned = true;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
}

function lockHolder(folder) {
  try {
    return Number(readFileSync(path.join(folder, "pid"), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

/** Whether a live process holds the lock now. */
export function folderLockHeld(folder) {
  const pid = lockHolder(folder);
  return pid !== undefined && processAlive(pid);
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
          await release(folder, `${own}.stopped`).catch((reason) => {
            // Another process that waits was faster.
            if (reason.code !== "ENOENT") throw reason;
          });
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
    await release(folder, own);
  }
}
