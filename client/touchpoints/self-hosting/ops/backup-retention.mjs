import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { Effect } from "effect";

// The names are UTC times, so they sort from the oldest to the newest.
const BACKUP_ID = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}-\d{3}Z$/;

/** One Promise as a step that fails with its own error. */
export function io(operation) {
  return Effect.tryPromise({ try: operation, catch: (error) => error });
}

const readJson = Effect.fnUntraced(function* (filePath) {
  const contents = yield* io(() => readFile(filePath, "utf8")).pipe(
    Effect.catch((error) =>
      error?.code === "ENOENT" ? Effect.succeed(null) : Effect.fail(error),
    ),
  );
  if (contents === null) return null;
  return yield* Effect.try({
    try: () => JSON.parse(contents),
    catch: (error) => error,
  });
});

/**
 * Removes the oldest backups at the current location; those at an earlier one
 * stay. The new backup and the one that a running update can go back to stay
 * also when the clock was changed. One failed removal does not stop the others.
 */
const removeOldBackups = Effect.fnUntraced(function* ({
  stateRoot,
  location,
  newBackupId,
  retention,
}) {
  const backupsDirectory = path.join(stateRoot, "backups");
  const update = yield* readJson(path.join(stateRoot, "last-update.json"));
  const needed = [newBackupId];
  if (update?.state === "running") needed.push(update.backupId);

  const incomplete = [];
  const complete = [];
  const entries = yield* io(() =>
    readdir(backupsDirectory, { withFileTypes: true }),
  );
  for (const entry of entries) {
    if (!entry.isDirectory() || !BACKUP_ID.test(entry.name)) continue;
    const metadata = yield* readJson(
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
  const removeFolder = (backupId) =>
    io(() =>
      rm(path.join(backupsDirectory, backupId), {
        recursive: true,
        force: true,
      }),
    );
  const [, errors] = yield* Effect.partition(
    [
      ...incomplete.map(removeFolder),
      ...expired.map((backupId) =>
        location
          ? Effect.andThen(
              io(() => location.remove(backupId)),
              removeFolder(backupId),
            )
          : removeFolder(backupId),
      ),
    ],
    (removal) => removal,
  );
  if (errors.length > 0) return yield* Effect.fail(errors[0]);
});

/**
 * The new backup is complete, so a failed cleanup must not fail it. The status
 * of the instance shows the failure until a later cleanup works. The file is
 * not in the operation history, which drops old entries.
 */
export function cleanUpBackups({ log, atomicJson, ...options }) {
  const report = path.join(options.stateRoot, "backup-cleanup-failure.json");
  return removeOldBackups(options).pipe(
    Effect.andThen(io(() => rm(report, { force: true }))),
    Effect.catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      log(`Could not remove old backups: ${message}`);
      return io(() =>
        atomicJson(report, {
          failedAt: new Date().toISOString(),
          error: message,
        }),
      );
    }),
    Effect.catch((error) =>
      Effect.sync(() => log(`Could not record the failed cleanup: ${error}`)),
    ),
  );
}
