import { readFile } from "node:fs/promises";
import path from "node:path";
import { acquireOperationsLock, runInTurn } from "./operations-lock.mjs";

const readJson = async (filePath) =>
  JSON.parse(await readFile(filePath, "utf8"));

/** The database can start after the migration command. */
async function createBackupWhenReady({ createBackup, log, sleep }) {
  let lastError = null;
  for (let attempt = 1; attempt <= 60; attempt += 1) {
    try {
      return await createBackup("before-migration");
    } catch (error) {
      lastError = error;
      if (attempt === 60) break;
      log(
        `Pre-migration backup is waiting for the database (attempt ${attempt}/60)`,
      );
      await sleep(5_000);
    }
  }
  throw new Error(
    `Pre-migration backup could not complete: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
  );
}

/**
 * A running update has the lock and waits for this migration, so this must not
 * wait for the update. After an update that was killed, the lock is free.
 */
export async function createBackupBeforeMigration(options) {
  const { stateRoot, log } = options;
  const update = await readJson(path.join(stateRoot, "last-update.json")).catch(
    () => null,
  );
  if (update?.state !== "running") {
    return await runInTurn({ stateRoot, log }, () =>
      createBackupWhenReady(options),
    );
  }

  if (update.backupId && update.backupCompletedAt) {
    const backup = await readJson(
      path.join(stateRoot, "backups", update.backupId, "metadata.json"),
    ).catch(() => null);
    if (backup) {
      log(
        `Reusing pre-update backup ${update.backupId} for migration rollback`,
      );
      return backup;
    }
  }
  const endTurn = await acquireOperationsLock({ stateRoot, log });
  try {
    return await createBackupWhenReady(options);
  } finally {
    await endTurn?.();
  }
}
