import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";

// The names are UTC times, so they sort from the oldest to the newest.
const BACKUP_ID = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}-\d{3}Z$/;

async function readJson(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Removes the oldest backups at the current location; those at an earlier one
 * stay. The new backup and the one that a running update can go back to stay
 * also when the clock was changed. One failed removal does not stop the others.
 */
async function removeOldBackups({
  stateRoot,
  location,
  newBackupId,
  retention,
}) {
  const backupsDirectory = path.join(stateRoot, "backups");
  const update = await readJson(path.join(stateRoot, "last-update.json"));
  const needed = [newBackupId];
  if (update?.state === "running") needed.push(update.backupId);

  const incomplete = [];
  const complete = [];
  for (const entry of await readdir(backupsDirectory, {
    withFileTypes: true,
  })) {
    if (!entry.isDirectory() || !BACKUP_ID.test(entry.name)) continue;
    const metadata = await readJson(
      path.join(backupsDirectory, entry.name, "metadata.json"),
    );
    // No metadata: the process ended before that backup was complete.
    if (!metadata) {
      incomplete.push(entry.name);
    } else if ((metadata.location ?? null) === (location?.id ?? null)) {
      complete.push(entry.name);
    }
  }

  const expired = complete
    .toSorted()
    .toReversed()
    .slice(retention)
    .filter((backupId) => !needed.includes(backupId));
  const errors = [];
  for (const backupId of [...incomplete, ...expired]) {
    try {
      if (expired.includes(backupId)) await location?.remove(backupId);
      await rm(path.join(backupsDirectory, backupId), {
        recursive: true,
        force: true,
      });
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) throw errors[0];
}

/**
 * The new backup is complete, so a failed cleanup must not fail it. The status
 * of the instance shows the failure until a later cleanup works.
 */
export async function cleanUpBackups({ log, atomicJson, ...options }) {
  const report = path.join(
    options.stateRoot,
    "operations",
    "backup-cleanup.json",
  );
  try {
    await removeOldBackups(options);
    await rm(`${report}.failed`, { force: true });
    await rm(`${report}.error`, { force: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`Could not remove old backups: ${message}`);
    const failure = { failedAt: new Date().toISOString(), error: message };
    try {
      await atomicJson(`${report}.error`, failure);
      await atomicJson(`${report}.failed`, failure);
    } catch (reportError) {
      log(`Could not record the failed cleanup: ${reportError}`);
    }
  }
}
