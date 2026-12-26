import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { readFileSync, readdirSync } from "node:fs";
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
    if (processAlive(current.pid)) {
      await discardOwn();
      return null;
    }
    try {
      await rename(path.join(folder, current.file), path.join(folder, holder));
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
    const file = readdirSync(folder)[0];
    if (file === undefined) return undefined;
    // Older checkouts can share a lock with this one. They name the file "pid"
    // and write the process ID into it.
    const pid =
      file === "pid" ? readFileSync(path.join(folder, file), "utf8") : file;
    return { file, pid: Number.parseInt(pid, 10) };
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

export function folderLockHeld(folder) {
  const current = lockHolder(folder);
  return current !== undefined && processAlive(current.pid);
}

/** Runs `fn` while no other process holds the lock. A dead process holds none. */
export async function withFolderLock(
  folder,
  fn,
  { interval = 500, onWait } = {},
) {
  let lock = await tryFolderLock(folder);
  while (!lock) {
    onWait?.();
    await sleep(interval);
    lock = await tryFolderLock(folder);
  }
  try {
    return await fn();
  } finally {
    await lock.release();
  }
}
