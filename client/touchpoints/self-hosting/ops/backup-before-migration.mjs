import { readFile } from "node:fs/promises";
import path from "node:path";
import { Effect, Schedule } from "effect";
import { createBackup } from "./backup.mjs";
import { io } from "./backup-retention.mjs";
import {
  acquireOperationsLock,
  messageOf,
  waitForTurn,
} from "../../../../server/launcher/operations-lock.mjs";

const ATTEMPTS = 60;

const readJsonIfUsable = (filePath) =>
  io(async () => JSON.parse(await readFile(filePath, "utf8"))).pipe(
    Effect.orElseSucceed(() => null),
  );

/** The database can start after the migration command. */
const createBackupWhenReady = (options) =>
  Effect.suspend(() => {
    let attempt = 0;
    return createBackup(options).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          attempt += 1;
          if (attempt === ATTEMPTS) return;
          options.log(
            `Pre-migration backup is waiting for the database (attempt ${attempt}/${ATTEMPTS})`,
          );
        }),
      ),
      Effect.retry({
        times: ATTEMPTS - 1,
        schedule: Schedule.spaced("5 seconds"),
      }),
      Effect.mapError(
        (error) =>
          new Error(
            `Pre-migration backup could not complete: ${messageOf(error)}`,
          ),
      ),
    );
  });

/**
 * A running update has the lock and waits for this migration, so this must not
 * wait for the update. After an update that was killed, the lock is free.
 */
export const createBackupBeforeMigration = Effect.fnUntraced(
  function* (options) {
    const { stateRoot, log } = options;
    const update = yield* readJsonIfUsable(
      path.join(stateRoot, "last-update.json"),
    );
    const isUpdateRunning = update?.state === "running";
    if (isUpdateRunning && update.backupId && update.backupCompletedAt) {
      const backup = yield* readJsonIfUsable(
        path.join(stateRoot, "backups", update.backupId, "metadata.json"),
      );
      if (backup) {
        log(
          `Reusing pre-update backup ${update.backupId} for migration rollback`,
        );
        return backup;
      }
    }
    const takeTurn = isUpdateRunning ? acquireOperationsLock : waitForTurn;
    return yield* Effect.acquireUseRelease(
      io(() => takeTurn({ stateRoot, log })),
      () => createBackupWhenReady(options),
      (endTurn) => Effect.promise(async () => endTurn?.()),
    );
  },
);
