import { Effect } from "effect";
import { io } from "./io.mjs";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { parseEnvFile, privateWrite } from "./config.mjs";
import { resolveInstalledBinariesEffect } from "./services.mjs";
import { assertPortAvailable } from "./supervisor.mjs";
import { buildPreservedEnvContent } from "./migration-environment.mjs";
import {
  runCommand,
  runToFile,
  withTempProcess,
  waitForPg,
  precreateMemexRoles,
  waitForHttp,
} from "./migration-process.mjs";
import { copyS3Objects } from "./migrate-objects.mjs";

export const migrateFromCompose = Effect.fnUntraced(function* ({
  config,
  composeDir = null,
  targetEnvFile = null,
  sourceDbUrl = null,
  sourceS3 = null,
  skipComposeDown = false,
  log = (line) => process.stdout.write(`[launcher:migrate] ${line}\n`),
}) {
  const resolvedComposeDir = composeDir ? path.resolve(composeDir) : null;
  const composeEnvPath = resolvedComposeDir
    ? path.join(resolvedComposeDir, ".env")
    : null;
  const composeEnv =
    composeEnvPath && existsSync(composeEnvPath)
      ? parseEnvFile(yield* io(() => readFile(composeEnvPath, "utf8")))
      : {};

  const resolvedTargetEnvFile = path.resolve(
    targetEnvFile || path.join(config.homeDir, "memex.env"),
  );
  const migrationDir = path.join(config.stateDir, "migration");
  const dumpFile = path.join(migrationDir, "compose-source.pgdump");

  yield* io(() => mkdir(migrationDir, { recursive: true, mode: 0o700 }));
  yield* io(() => mkdir(config.dataDir, { recursive: true, mode: 0o700 }));

  // 1. Preserve secrets from Compose .env into launcher env file & credentials.json.
  const { envText, envMap } = buildPreservedEnvContent({
    composeEnv,
    config,
    targetEnvFile: resolvedTargetEnvFile,
  });
  yield* privateWrite(resolvedTargetEnvFile, envText);
  yield* privateWrite(
    path.join(config.stateDir, "credentials.json"),
    `${JSON.stringify(
      {
        jwtSecret: envMap.JWT_SECRET,
        anonKey: envMap.ANON_KEY,
        serviceKey: envMap.SERVICE_ROLE_KEY,
        publishableKey: envMap.MEMEX_PUBLISHABLE_KEY,
        secretKey: envMap.MEMEX_SECRET_KEY,
        storageGatewaySecret: envMap.MEMEX_STORAGE_GATEWAY_SECRET,
        authGatewaySecret: envMap.MEMEX_AUTH_GATEWAY_SECRET,
        databasePassword: envMap.POSTGRES_PASSWORD,
        realtimeSecret: envMap.SECRET_KEY_BASE,
        realtimeEncryptionKey: envMap.REALTIME_DB_ENC_KEY,
        qdrantApiKey: envMap.QDRANT_API_KEY,
        backgroundWorkerServiceToken: envMap.BACKGROUND_WORKER_SERVICE_TOKEN,
        objectStorageAccessKeyId: envMap.MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID,
        objectStorageSecretAccessKey:
          envMap.MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY,
      },
      null,
      2,
    )}\n`,
  );
  log(`Preserved secrets into ${resolvedTargetEnvFile}.`);

  const { resolveBin } = yield* resolveInstalledBinariesEffect(config);
  const initdbBin = yield* resolveBin("postgres", "initdb");
  const postgresBin = yield* resolveBin("postgres", "postgres");
  const pgIsReadyBin = yield* resolveBin("postgres", "pg_isready");
  const psqlBin = yield* resolveBin("postgres", "psql");
  const pgDumpBin = yield* resolveBin("postgres", "pg_dump");
  const pgRestoreBin = yield* resolveBin("postgres", "pg_restore");
  const versitygwBin = yield* resolveBin("versitygw", "versitygw");

  // 2. Read-only pg_dump (custom format -Fc) from Compose Postgres.
  if (sourceDbUrl) {
    log(`Dumping source Postgres (custom format, read-only) to ${dumpFile}...`);
    yield* io(() =>
      runCommand(pgDumpBin, [
        "--format=custom",
        "--no-owner",
        "--file",
        dumpFile,
        sourceDbUrl,
      ]),
    );
  } else if (resolvedComposeDir) {
    const composeFile = path.join(resolvedComposeDir, "docker-compose.yml");
    if (!existsSync(composeFile)) {
      return yield* Effect.fail(
        new Error(
          `Compose file not found at ${composeFile}. Pass --compose-dir or --source-db-url.`,
        ),
      );
    }
    const pgUser = composeEnv.POSTGRES_USER?.trim() || "postgres";
    const pgDb = composeEnv.POSTGRES_DB?.trim() || "postgres";
    log(
      `Dumping Compose Postgres service "db" (custom format, read-only) to ${dumpFile}...`,
    );
    yield* io(() =>
      runToFile(
        "docker",
        [
          "compose",
          "-f",
          composeFile,
          ...(existsSync(composeEnvPath) ? ["--env-file", composeEnvPath] : []),
          "exec",
          "-T",
          "db",
          "pg_dump",
          "-U",
          pgUser,
          "-d",
          pgDb,
          "--format=custom",
          "--no-owner",
        ],
        dumpFile,
      ),
    );
  } else {
    return yield* Effect.fail(
      new Error(
        "Either --compose-dir or --source-db-url is required for migrate-from-compose.",
      ),
    );
  }

  // 3. Initialize target launcher Postgres and restore dump + run migrate.mjs.
  const targetPgUser = envMap.POSTGRES_USER;
  const targetPgDb = envMap.POSTGRES_DB;
  const targetPgPassword = envMap.POSTGRES_PASSWORD;
  const targetDbUrl = `postgresql://${encodeURIComponent(targetPgUser)}:${encodeURIComponent(targetPgPassword)}@127.0.0.1:${config.ports.postgres}/${targetPgDb}?connect_timeout=5`;

  if (!existsSync(path.join(config.pgDataDir, "PG_VERSION"))) {
    yield* io(() => mkdir(config.pgDataDir, { recursive: true, mode: 0o700 }));
    const pwFile = path.join(config.stateDir, ".pg-init-pw");
    yield* io(() =>
      writeFile(pwFile, `${targetPgPassword}\n`, { mode: 0o600 }),
    );
    yield* Effect.ensuring(
      Effect.gen(function* () {
        log(
          `Initializing target Postgres 17 cluster at ${config.pgDataDir}...`,
        );
        yield* io(() =>
          runCommand(initdbBin, [
            "-D",
            config.pgDataDir,
            "-U",
            targetPgUser,
            "--auth-host=scram-sha-256",
            "--auth-local=trust",
            "--encoding=UTF8",
            "--locale=C",
            "--pwfile",
            pwFile,
          ]),
        );
      }),
      io(() => rm(pwFile, { force: true }).catch(() => {})),
    );
  } else {
    log(`Target Postgres cluster already initialized at ${config.pgDataDir}.`);
  }

  yield* assertPortAvailable(config.ports.postgres, "target Postgres", config);
  const pgSocketDir = yield* io(() =>
    mkdtemp(path.join(config.stateDir, "pg-")),
  );
  const dbVerification = yield* Effect.ensuring(
    withTempProcess(
      postgresBin,
      [
        "-D",
        config.pgDataDir,
        "-h",
        "127.0.0.1",
        "-p",
        String(config.ports.postgres),
        "-k",
        pgSocketDir,
        "-c",
        "wal_level=logical",
        "-c",
        "output_plugin_libraries=pgoutput,test_decoding,wal2json",
        "-c",
        "shared_preload_libraries=pg_cron",
        "-c",
        `cron.database_name=${targetPgDb}`,
      ],
      {
        name: "target Postgres",
        env: { PGDATA: config.pgDataDir },
        stopSignal: "SIGINT",
        log,
        readyCheck: (isAlive) =>
          waitForPg(
            pgIsReadyBin,
            {
              ...config,
              pgSocketDir,
              pgUser: targetPgUser,
              pgDatabase: targetPgDb,
            },
            { isAlive },
          ),
      },
      Effect.fnUntraced(function* () {
        yield* precreateMemexRoles(psqlBin, targetDbUrl);
        log(
          `Restoring ${dumpFile} into target Postgres (port ${config.ports.postgres})...`,
        );
        // pg_restore may emit benign warnings for pre-existing public schema or
        // extension comments; inspect exit code and verify restored tables below.
        const restoreResult = yield* io(
          () =>
            new Promise((resolve, reject) => {
              const child = spawn(
                pgRestoreBin,
                [
                  "--dbname",
                  targetDbUrl,
                  "--no-owner",
                  "--role",
                  targetPgUser,
                  dumpFile,
                ],
                {
                  env: { ...process.env, LC_ALL: "C", PG_COLOR: "never" },
                  stdio: ["ignore", "ignore", "pipe"],
                },
              );
              let stderr = "";
              child.stderr.on("data", (chunk) => {
                stderr += chunk.toString("utf8");
              });
              child.once("error", reject);
              child.once("close", (code, signal) =>
                resolve({ code, signal, stderr }),
              );
            }),
        );
        if (restoreResult.code !== 0) {
          const queryErrors = restoreResult.stderr
            .split(/\r?\n/)
            .filter((line) =>
              line.startsWith(
                "pg_restore: error: could not execute query: ERROR:",
              ),
            );
          const ignoredErrorCount = Number(
            restoreResult.stderr.match(
              /^pg_restore: warning: errors ignored on restore: (\d+)$/m,
            )?.[1],
          );
          const onlyBenignErrors =
            restoreResult.code === 1 &&
            queryErrors.length > 0 &&
            queryErrors.length === ignoredErrorCount &&
            queryErrors.every((line) =>
              /ERROR:\s+(?:schema "public" already exists|extension "plpgsql" already exists|must be owner of extension \S+)\s*$/.test(
                line,
              ),
            );
          if (!onlyBenignErrors) {
            return yield* Effect.fail(
              new Error(
                `pg_restore failed (exit ${restoreResult.code}, signal ${restoreResult.signal}):\n${restoreResult.stderr.slice(-4000)}`,
              ),
            );
          }
          log(
            `pg_restore completed with benign pre-existing schema/extension warnings (exit ${restoreResult.code}).`,
          );
        } else {
          log("pg_restore completed cleanly (exit 0).");
        }

        log(
          "Running server/scripts/database/migrate.mjs against restored database...",
        );
        yield* io(() =>
          runCommand(
            config.nodeBin,
            [
              path.join(config.repoRoot, "server/scripts/database/migrate.mjs"),
              "--database-url",
              targetDbUrl,
            ],
            {
              cwd: config.repoRoot,
              env: {
                JWT_SECRET: envMap.JWT_SECRET,
                MEMEX_AUTH_DATABASE_PASSWORD:
                  envMap.MEMEX_AUTH_DATABASE_PASSWORD ?? "",
                MEMEX_REST_DATABASE_PASSWORD:
                  envMap.MEMEX_REST_DATABASE_PASSWORD ?? "",
                MEMEX_STATE_ROOT: config.stateDir,
                MEMEX_MIGRATIONS_DIR: path.join(
                  config.repoRoot,
                  "server/database/migrations",
                ),
                MEMEX_AUTH_PROVISION_SQL: path.join(
                  config.repoRoot,
                  "server/services/railway/auth/provision-role.sql",
                ),
              },
              inherit: true,
            },
          ),
        );

        const { stdout: tableCountOut } = yield* io(() =>
          runCommand(psqlBin, [
            targetDbUrl,
            "-Atc",
            "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'",
          ]),
        );
        const { stdout: migCountOut } = yield* io(() =>
          runCommand(psqlBin, [
            targetDbUrl,
            "-Atc",
            "SELECT count(*) FROM memex_migrations.ledger",
          ]).catch(() => ({ stdout: "0" })),
        );

        return {
          publicTables: Number(tableCountOut.trim() || 0),
          appliedMigrations: Number(migCountOut.trim() || 0),
        };
      }),
    ),
    io(() => rm(pgSocketDir, { recursive: true, force: true })),
  );
  log(
    `Verified target Postgres: ${dbVerification.publicTables} public tables, ${dbVerification.appliedMigrations} recorded migrations.`,
  );

  // 4. Copy objects Garage -> versitygw (S3-to-S3, preserving Content-Type and Cache-Control).
  const resolvedSourceS3 = sourceS3 || {
    endpoint: composeEnv.MEMEX_S3_ENDPOINT?.trim() || "http://127.0.0.1:3900",
    region: composeEnv.MEMEX_S3_REGION?.trim() || "garage",
    bucket: composeEnv.MEMEX_S3_BUCKET?.trim() || "memex-media",
    accessKeyId: composeEnv.MEMEX_S3_ACCESS_KEY_ID?.trim() || "",
    secretAccessKey: composeEnv.MEMEX_S3_SECRET_ACCESS_KEY?.trim() || "",
  };

  let objectCopyResult = null;
  if (resolvedSourceS3.accessKeyId && resolvedSourceS3.secretAccessKey) {
    const targetPosixDir = config.objectStorage.posix.dir;
    const targetBucket = envMap.MEMEX_OBJECT_STORAGE_BUCKET;
    yield* io(() =>
      mkdir(path.join(targetPosixDir, targetBucket), {
        recursive: true,
        mode: 0o700,
      }),
    );
    const targetS3 = {
      endpoint: `http://127.0.0.1:${config.ports.objectStorage}`,
      region: envMap.MEMEX_OBJECT_STORAGE_REGION,
      bucket: targetBucket,
      accessKeyId: envMap.MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID,
      secretAccessKey: envMap.MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY,
    };

    objectCopyResult = yield* withTempProcess(
      versitygwBin,
      [
        "--port",
        `127.0.0.1:${config.ports.objectStorage}`,
        "--region",
        targetS3.region,
        "--health",
        "/healthz",
        "posix",
        targetPosixDir,
      ],
      {
        name: "target versitygw",
        env: {
          ROOT_ACCESS_KEY_ID: targetS3.accessKeyId,
          ROOT_SECRET_ACCESS_KEY: targetS3.secretAccessKey,
        },
        log,
        readyCheck: (isAlive) =>
          waitForHttp(`${targetS3.endpoint}/healthz`, { isAlive }),
      },
      Effect.fnUntraced(function* () {
        return yield* copyS3Objects({
          source: resolvedSourceS3,
          target: targetS3,
          log,
        });
      }),
    );
    log(
      `Copied ${objectCopyResult.copiedCount}/${objectCopyResult.sourceCount} object(s) to versitygw (target count: ${objectCopyResult.targetCount}).`,
    );
  } else {
    log(
      "Source S3 credentials not provided; skipping Garage -> versitygw object copy.",
    );
  }

  // 5. Qdrant strategy (documented decision):
  // Re-sync via qdrant-search-sync worker rather than copying raw Qdrant storage files.
  // Evidence: Compose runs qdrant v1.19.1 inside a named Docker volume while launcher
  // pins v1.20.2; Postgres is the source of truth and qdrant-search-sync performs
  // idempotent backfill (advanceBackfill + namedEntitiesSync.backfill) when
  // QDRANT_SYNC_ENABLED=true without risking cross-version storage corruption.
  log(
    "Qdrant migration strategy: re-sync via qdrant-search-sync background worker (QDRANT_SYNC_ENABLED=true; Postgres is source of truth; avoids v1.19.1 -> v1.20.2 raw storage copy).",
  );

  // 6. Cutover: docker compose down WITHOUT -v (preserves volumes for rollback).
  let composeStopped = false;
  if (!skipComposeDown && resolvedComposeDir) {
    const composeFile = path.join(resolvedComposeDir, "docker-compose.yml");
    if (existsSync(composeFile)) {
      log(
        "Stopping Docker Compose stack with `docker compose down` (WITHOUT -v; volumes preserved for rollback)...",
      );
      yield* io(() =>
        runCommand(
          "docker",
          [
            "compose",
            "-f",
            composeFile,
            ...(existsSync(composeEnvPath)
              ? ["--env-file", composeEnvPath]
              : []),
            "down",
          ],
          { inherit: true },
        ),
      );
      composeStopped = true;
    }
  } else {
    log("Skipping `docker compose down` (--skip-compose-down set).");
  }

  return {
    targetEnvFile: resolvedTargetEnvFile,
    dumpFile,
    dbVerification,
    objectCopyResult,
    qdrantStrategy: "resync-via-qdrant-search-sync",
    composeStopped,
  };
});
