import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { withFolderLock } from "../../testing/e2e/scripts/folder-lock.mjs";

function holder(directory) {
  let owner;
  try {
    owner = JSON.parse(readFileSync(join(directory, "owner.json"), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  if (Number.isSafeInteger(owner?.pid) && owner.pid > 0) {
    try {
      process.kill(owner.pid, 0);
    } catch (error) {
      if (error.code === "ESRCH") return null;
      if (error.code !== "EPERM") throw error;
    }
    return `${owner.label} (PID ${owner.pid}, ${owner.cwd}, since ${owner.acquiredAt})`;
  }
  const stat = statSync(directory, { throwIfNoEntry: false });
  return stat && Date.now() - stat.mtimeMs <= 30_000
    ? "a process writing owner.json"
    : null;
}

// Serialize the stale check and replacement. Otherwise a second waiter can
// delete the first waiter's new lock after both read the same dead PID.
function claim(directory, label) {
  const current = holder(directory);
  if (current) return current;
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory);
  try {
    writeFileSync(
      join(directory, "owner.json"),
      JSON.stringify({
        pid: process.pid,
        cwd: process.cwd(),
        label,
        acquiredAt: new Date().toISOString(),
      }),
    );
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
  return null;
}

function stop(signal) {
  // A mobile runner with a device lease handles the signal itself and
  // returns the device before the lock's finally block runs.
  if (process.listenerCount(signal) === 1) {
    process.exit(signal === "SIGINT" ? 130 : 143);
  }
}

const held = new Set();

function protect(directory) {
  if (!held.size) {
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  }
  held.add(directory);
  function release() {
    process.off("exit", release);
    held.delete(directory);
    if (!held.size) {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
    }
    // Never leave an empty lock at the shared path during deletion.
    const retired = `${directory}.released-${process.pid}`;
    renameSync(directory, retired);
    rmSync(retired, { recursive: true, force: true });
  }
  process.once("exit", release);
  return release;
}

export function defaultMachineLockRoot(
  env = process.env,
  platform = process.platform,
) {
  const configured = env.MEMEX_MACHINE_LOCK_ROOT?.trim();
  if (configured) return resolve(configured);
  // Use `/tmp/memex-machine-locks` on POSIX because macOS gives GUI apps and
  // login shells different `$TMPDIR` paths under `/var/folders`.
  return platform === "win32"
    ? join(tmpdir(), "memex-machine-locks")
    : "/tmp/memex-machine-locks";
}

export async function withMachineLock(
  name,
  fn,
  {
    root = defaultMachineLockRoot(),
    label = name,
    pollMs = 500,
    log = (message) => {
      process.stderr.write(message + "\n");
    },
  } = {},
) {
  if (!/^[\w-]+$/.test(name)) throw new Error("Invalid machine lock name");
  const directory = resolve(root, name);
  let previous;
  for (;;) {
    const current = await withFolderLock(`${directory}.claim`, () =>
      claim(directory, label),
    );
    if (!current) break;
    if (current !== previous) {
      log(`[machine-lock:${name}] Waiting for ${current}.`);
      previous = current;
    }
    await sleep(pollMs);
  }
  const release = protect(directory);
  try {
    return await fn();
  } finally {
    release();
  }
}
