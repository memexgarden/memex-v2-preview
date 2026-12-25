/* global process, setInterval, clearInterval */
import { randomUUID } from "node:crypto";
import { open, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";

const operationsLockHeartbeatMs = 5_000;
const operationsLockStaleMs = 30_000;

/**
 * Lets one operation at a time change the installation. Gives the function that
 * ends the turn, or null while another operation has it.
 */
export async function acquireOperationsLock({ stateRoot, log }) {
  const lockPath = path.join(stateRoot, "operations.lock");
  const owner = `${process.env.RAILWAY_DEPLOYMENT_ID ?? "local"}:${randomUUID()}`;
  let handle = null;
  const writeLease = async () => {
    const value = `${JSON.stringify({
      owner,
      updatedAt: new Date().toISOString(),
    })}\n`;
    // The timestamp has a fixed length. Keep the lease readable during heartbeats.
    await handle.write(value, 0, "utf8");
  };

  try {
    handle = await open(lockPath, "wx", 0o600);
    await writeLease();
  } catch (error) {
    if (handle) {
      await handle.close().catch(() => undefined);
      await rm(lockPath, { force: true });
      throw error;
    }
    if (
      !error ||
      typeof error !== "object" ||
      !("code" in error) ||
      error.code !== "EEXIST"
    ) {
      throw error;
    }
    let modifiedAt;
    try {
      modifiedAt = (await stat(lockPath)).mtimeMs;
    } catch (statError) {
      if (statError?.code === "ENOENT") return null;
      throw statError;
    }
    if (modifiedAt + operationsLockStaleMs >= Date.now()) {
      return null;
    }
    await rm(lockPath, { force: true });
    return acquireOperationsLock({ stateRoot, log });
  }

  const heartbeat = setInterval(
    () =>
      void writeLease().catch((error) =>
        log(
          `Operations lease heartbeat failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        ),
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
