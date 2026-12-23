import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { readdirSync } from "node:fs";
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
 *
 * The folder holds one file, whose name is unique to the holder. To take over
 * from a dead holder, a process renames that file. This works only while the
 * dead holder is still there, so it can never remove a newer live lock.
 */
export async function tryFolderLock(folder) {
  await mkdir(path.dirname(folder), { recursive: true });
  const own = await mkdtemp(`${folder}.`);
  const holder = `${process.pid}-${path.basename(own)}`;
  await writeFile(path.join(own, holder), "");
  const discardOwn = () => rm(own, { recursive: true, force: true });
  const unlock = async () => {
    await discardOwn();
    await release(folder, own);
  };
  for (;;) {
    try {
      await rename(own, folder);
      return { abandoned: false, release: unlock };
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) {
        await discardOwn();
        throw error;
      }
    }
    const current = lockHolder(folder);
    // Another process released the lock just now.
    if (!current) continue;
    if (processAlive(Number.parseInt(current, 10))) {
      await discardOwn();
      return null;
    }
    try {
      await rename(path.join(folder, current), path.join(folder, holder));
      return { abandoned: true, release: unlock };
    } catch (error) {
      // Another process took over or released it first.
      if (error.code !== "ENOENT") {
        await discardOwn();
        throw error;
      }
    }
  }
}

function lockHolder(folder) {
  try {
    return readdirSync(folder)[0];
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

// For locks of `tryFolderLock` only.
export function folderLockHeld(folder) {
  const current = lockHolder(folder);
  return current !== undefined && processAlive(Number.parseInt(current, 10));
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
