/* global process, performance, setInterval, clearInterval, setTimeout */
import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rm } from "node:fs/promises";
import path from "node:path";

const operationsLockHeartbeatMs = 5_000;
const operationsLockStaleMs = 30_000;
const waitIntervalMs = 1_000;

const pathOfLock = (stateRoot) => path.join(stateRoot, "operations.lock");
const messageOf = (error) =>
  error instanceof Error ? error.message : String(error);

async function readLock(lockPath) {
  try {
    const entry = await lstat(lockPath, { bigint: true });
    if (!entry.isFile()) throw new Error("It is not a file");
    // Each heartbeat changes the time, and a new lock can get an old file number.
    return {
      version: `${entry.dev}-${entry.ino}-${entry.mtimeNs}`,
      modifiedAt: Number(entry.mtimeMs),
    };
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

const isPastItsTime = (lock) =>
  lock.modifiedAt + operationsLockStaleMs < Date.now();

async function createFile(filePath) {
  try {
    return await open(filePath, "wx", 0o600);
  } catch (error) {
    if (error?.code === "EEXIST") return null;
    throw error;
  }
}

/**
 * Two processes can see the same expired lock. Only the one that creates the
 * file with the version of that lock removes it. A process that comes later
 * finds another version, so nothing removes a new lock.
 */
async function removeExpiredLock(lockPath, expired) {
  const claimPath = `${lockPath}.${expired.version}`;
  const claim = await createFile(claimPath);
  if (!claim) {
    const earlier = await readLock(claimPath);
    // A claim takes a moment, so the process with this one was killed.
    if (earlier && isPastItsTime(earlier)) await rm(claimPath, { force: true });
    return;
  }
  try {
    const current = await readLock(lockPath);
    if (current?.version === expired.version) {
      await rm(lockPath, { force: true });
    }
  } finally {
    await claim.close();
    await rm(claimPath, { force: true });
  }
}

/**
 * Lets one operation at a time change the installation. Gives the function that
 * ends the turn, or null while another operation has it.
 */
export async function acquireOperationsLock({
  stateRoot,
  log,
  isExpired = isPastItsTime,
}) {
  const lockPath = pathOfLock(stateRoot);
  let handle = await createFile(lockPath);
  if (!handle) {
    const lock = await readLock(lockPath);
    if (!lock || !isExpired(lock)) return null;
    await removeExpiredLock(lockPath, lock);
    handle = await createFile(lockPath);
    if (!handle) return null;
  }

  const owner = `${process.env.RAILWAY_DEPLOYMENT_ID ?? "local"}:${randomUUID()}`;
  const writeLease = async () => {
    const value = `${JSON.stringify({
      owner,
      updatedAt: new Date().toISOString(),
    })}\n`;
    // The timestamp has a fixed length. Keep the lease readable during heartbeats.
    await handle.write(value, 0, "utf8");
  };
  try {
    await writeLease();
  } catch (error) {
    await handle.close().catch(() => undefined);
    await rm(lockPath, { force: true });
    throw error;
  }

  const heartbeat = setInterval(
    () =>
      void writeLease().catch((error) =>
        log(`Operations lease heartbeat failed: ${messageOf(error)}`),
      ),
    operationsLockHeartbeatMs,
  );
  return async () => {
    clearInterval(heartbeat);
    await handle.close().catch(() => undefined);
    try {
      const existing = JSON.parse(await readFile(lockPath, "utf8"));
      if (existing.owner === owner) await rm(lockPath, { force: true });
    } catch {
      /* ignore */
    }
  };
}

async function waitForOperationsLock({ stateRoot, log }) {
  let seen = null;
  // The time in a lock can be in the future, if the clock was ahead. A lock
  // that does not change has no living owner.
  const isExpired = (lock) => {
    if (seen?.version !== lock.version) {
      seen = { version: lock.version, since: performance.now() };
    }
    return (
      isPastItsTime(lock) ||
      performance.now() - seen.since > operationsLockStaleMs
    );
  };
  await mkdir(stateRoot, { recursive: true });
  for (let isWaiting = false; ; isWaiting = true) {
    const endTurn = await acquireOperationsLock({ stateRoot, log, isExpired });
    if (endTurn) return endTurn;
    if (!isWaiting) log("Waiting for another operation to end");
    await new Promise((resolve) => setTimeout(resolve, waitIntervalMs));
  }
}

/**
 * Runs an operation when no other one runs. An operation inside it must not ask
 * for a turn again. A restore uses this while the packages are missing, so this
 * file needs only Node.
 */
export async function runInTurn({ stateRoot, log }, operation) {
  let endTurn;
  try {
    endTurn = await waitForOperationsLock({ stateRoot, log });
  } catch (error) {
    throw new Error(
      `Nothing was changed, because the lock file ${pathOfLock(stateRoot)} cannot be used: ${messageOf(error)}. Make sure that no other operation runs, remove the file, and try again.`,
      { cause: error },
    );
  }
  try {
    return await operation();
  } finally {
    await endTurn();
  }
}
