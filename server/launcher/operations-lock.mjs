/* global process, performance, setInterval, clearInterval, setTimeout */
import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rm } from "node:fs/promises";
import path from "node:path";

const operationsLockHeartbeatMs = 5_000;
const operationsLockStaleMs = 30_000;

const pathOfLock = (stateRoot) => path.join(stateRoot, "operations.lock");
export const messageOf = (error) =>
  error instanceof Error ? error.message : String(error);

async function readLock(filePath) {
  try {
    const entry = await lstat(filePath, { bigint: true });
    if (!entry.isFile()) throw new Error("It is not a file");
    // Each heartbeat changes the time, and a new lock can get an old file number.
    return {
      filePath,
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
async function removeExpiredLock(expired, isExpired) {
  const lockPath = expired.filePath;
  const claimPath = `${lockPath}.${expired.version}`;
  const claim = await createFile(claimPath);
  if (!claim) {
    const earlier = await readLock(claimPath);
    // A claim takes a moment, so the process with this one was killed.
    if (earlier && isExpired(earlier)) await rm(claimPath, { force: true });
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
  lockPath = pathOfLock(stateRoot),
  log,
  isExpired = isPastItsTime,
}) {
  let handle = await createFile(lockPath);
  if (!handle) {
    const lock = await readLock(lockPath);
    if (!lock || !isExpired(lock)) return null;
    await removeExpiredLock(lock, isExpired);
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

async function waitForLock({
  lockPath,
  log,
  signal,
  waitIntervalMs,
  waitLimitMs,
}) {
  const startedAt = performance.now();
  const seen = new Map();
  // The time of a file can be in the future, if the clock was ahead. A lock or
  // a claim that does not change has no living owner.
  const isExpired = (lock) => {
    const now = performance.now();
    if (seen.get(lock.filePath)?.version !== lock.version) {
      seen.set(lock.filePath, { version: lock.version, since: now });
    }
    return (
      isPastItsTime(lock) ||
      now - seen.get(lock.filePath).since > operationsLockStaleMs
    );
  };
  await mkdir(path.dirname(lockPath), { recursive: true });
  for (let isWaiting = false; ; isWaiting = true) {
    signal?.throwIfAborted();
    const endTurn = await acquireOperationsLock({ lockPath, log, isExpired });
    if (endTurn) return endTurn;
    if (performance.now() - startedAt > waitLimitMs) {
      throw new Error(`It was in use for ${waitLimitMs / 1_000} seconds`);
    }
    if (!isWaiting) log("Waiting for another operation to end");
    await new Promise((resolve) => setTimeout(resolve, waitIntervalMs));
  }
}

/** Gives the function that ends the turn, when no other operation runs. */
export async function waitForTurn({
  stateRoot,
  lockPath = pathOfLock(stateRoot),
  log,
  signal,
  waitIntervalMs = 1_000,
  waitLimitMs = Infinity,
}) {
  try {
    return await waitForLock({
      lockPath,
      log,
      signal,
      waitIntervalMs,
      waitLimitMs,
    });
  } catch (error) {
    throw new Error(
      `Nothing was changed, because the lock file ${lockPath} cannot be used: ${messageOf(error)}. Make sure that no other operation runs, remove the file, and try again.`,
      { cause: error },
    );
  }
}

/**
 * Runs an operation in its turn. An operation inside it must not ask for a turn
 * again. A restore uses this while the packages are missing, so this file needs
 * only Node.
 */
export async function runInTurn({ stateRoot, log }, operation) {
  const endTurn = await waitForTurn({ stateRoot, log });
  try {
    return await operation();
  } finally {
    await endTurn();
  }
}
