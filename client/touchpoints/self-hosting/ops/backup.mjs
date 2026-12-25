import { copyFile, cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { Effect } from "effect";
import {
  createBackupLocation,
  readBackupSettings,
} from "./backup-location.mjs";
import { cleanUpBackups, io } from "./backup-retention.mjs";
import { acquireOperationsLock } from "./operations-lock.mjs";

/**
 * Makes one encrypted backup and then removes the oldest ones. A backup that
 * started also ends: a stop of the caller waits for it.
 */
export const createBackup = Effect.fnUntraced(function* ({
  reason,
  stateRoot,
  installRoot,
  envPath,
  storageRoot,
  retention,
  operationsEnv,
  log,
  run,
  atomicJson,
  pathExists,
  resolvePostgresTool,
  postgresConnectionArguments,
  postgresEnvironment,
  backupPassphrase,
}) {
  const startedAt = new Date().toISOString();
  const backupId = startedAt.replace(/[:.]/g, "-").replace("T", "_");
  const destination = path.join(stateRoot, "backups", backupId);
  const staging = path.join(destination, "staging");
  yield* io(() => mkdir(staging, { recursive: true }));
  log(`Creating ${reason} backup ${backupId}`);
  const settings = yield* io(() => readBackupSettings(stateRoot));
  const location = yield* Effect.try({
    try: () => createBackupLocation(settings, installRoot),
    catch: (error) => error,
  });

  const writeBackup = Effect.gen(function* () {
    const pgDump = yield* io(() => resolvePostgresTool("pg_dump"));
    yield* io(() =>
      run(
        pgDump,
        [
          ...postgresConnectionArguments(
            operationsEnv.POSTGRES_DB || "postgres",
            "postgres",
          ),
          "--format=custom",
          "--file",
          path.join(staging, "database.dump"),
        ],
        { env: postgresEnvironment() },
      ),
    );

    const configurationIncluded = yield* io(() => pathExists(envPath));
    if (configurationIncluded) {
      yield* io(() => copyFile(envPath, path.join(staging, "instance.env")));
    }
    for (const filename of [
      "migration-status.json",
      "update-preferences.json",
      "backup-recovery-key",
    ]) {
      const source = path.join(stateRoot, filename);
      if (yield* io(() => pathExists(source))) {
        yield* io(() => copyFile(source, path.join(staging, filename)));
      }
    }
    const localStorageIncluded =
      operationsEnv.MEMEX_STORAGE_MODE !== "s3" &&
      (yield* io(() => pathExists(storageRoot)));
    if (localStorageIncluded) {
      yield* io(() =>
        cp(storageRoot, path.join(staging, "storage"), { recursive: true }),
      );
    }

    const archivePath = path.join(destination, "backup.tar.gz");
    yield* io(() => run("tar", ["-czf", archivePath, "-C", staging, "."]));
    const passphrase = backupPassphrase();
    const encryptedPath = `${archivePath}.enc`;
    yield* io(() =>
      run(
        "openssl",
        [
          "enc",
          "-aes-256-cbc",
          "-salt",
          "-pbkdf2",
          "-iter",
          "250000",
          "-in",
          archivePath,
          "-out",
          encryptedPath,
          "-pass",
          passphrase.argument,
        ],
        { env: passphrase.env },
      ),
    );
    yield* io(() => rm(staging, { recursive: true, force: true }));
    yield* io(() => rm(archivePath, { force: true }));
    if (location) {
      yield* io(() => location.upload(backupId, encryptedPath));
      yield* io(() => rm(encryptedPath, { force: true }));
    }
    const metadata = {
      backupId,
      reason,
      // Null: the archive stays in the state folder.
      location: location?.id ?? null,
      startedAt,
      completedAt: new Date().toISOString(),
      encrypted: true,
      compression: "gzip",
      configurationIncluded,
      localStorageIncluded,
      externalStorageBackupRequired: operationsEnv.MEMEX_STORAGE_MODE === "s3",
      serverVersion: operationsEnv.MEMEX_SERVER_VERSION ?? null,
      instanceId: operationsEnv.MEMEX_INSTANCE_ID ?? null,
    };
    yield* io(() =>
      atomicJson(path.join(destination, "metadata.json"), metadata),
    );
    yield* io(() =>
      atomicJson(path.join(stateRoot, "last-backup.json"), metadata),
    );
    return metadata;
  });

  const metadata = yield* Effect.catchCause(writeBackup, (cause) =>
    Effect.andThen(
      io(() => rm(destination, { recursive: true, force: true })),
      Effect.failCause(cause),
    ),
  );
  log(`Backup ${backupId} completed`);
  yield* cleanUpBackups({
    log,
    atomicJson,
    stateRoot,
    location,
    newBackupId: backupId,
    retention,
  });
  return metadata;
}, Effect.uninterruptible);

/**
 * Makes a backup when no other operation runs. The cleanup of another backup
 * would remove this one before it is complete. The lock of an operation that
 * was killed expires, so the wait has an end.
 */
export function createBackupInTurn(options) {
  const { stateRoot, log } = options;
  const waitForTurn = Effect.gen(function* () {
    yield* io(() => mkdir(stateRoot, { recursive: true }));
    let endTurn = yield* io(() => acquireOperationsLock({ stateRoot, log }));
    if (!endTurn) log("Waiting for another operation to end");
    while (!endTurn) {
      yield* Effect.sleep("1 second");
      endTurn = yield* io(() => acquireOperationsLock({ stateRoot, log }));
    }
    return endTurn;
  });
  return Effect.acquireUseRelease(
    waitForTurn,
    () => createBackup(options),
    (endTurn) => Effect.promise(endTurn),
  );
}
