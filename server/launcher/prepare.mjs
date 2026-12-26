import { Effect } from "effect";
import { io, guarded } from "./io.mjs";
import { spawn } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { buildPostgresPerformanceArgs } from "./performance.mjs";
import { waitForPostgresExit } from "./postgres-exit.mjs";
import { smallWal } from "./postgres-performance.mjs";
import { resolveInstalledBinariesEffect } from "./services.mjs";
import { makeSocketDirEffect } from "./state-dirs.mjs";
import { assertPortAvailable, readServiceState } from "./supervisor.mjs";
import {
  run,
  seedLocalDatabase,
  ensureLocalRuntimeBuilt,
} from "./prepare-local.mjs";
export { seedLocalDemoSearch } from "./prepare-local.mjs";

const isPostgresReady = Effect.fnUntraced(function* (pgIsReadyBin, config) {
  try {
    yield* guarded(
      io(() =>
        run(pgIsReadyBin, [
          "-h",
          config.pgHost,
          "-p",
          String(config.ports.postgres),
          "-U",
          config.pgUser,
          "-d",
          config.pgDatabase,
        ]),
      ),
    );
    return true;
  } catch {
    return false;
  }
});

const ensureQdrantTls = Effect.fnUntraced(function* (config, log) {
  if (!config.qdrantUseTls) return;
  if (existsSync(config.qdrantCertPath) && existsSync(config.qdrantKeyPath)) {
    const parsed = new X509Certificate(
      yield* io(() => readFile(config.qdrantCertPath)),
    );
    if (
      parsed.checkHost("localhost") &&
      Date.parse(parsed.validTo) > Date.now() + 86_400_000
    ) {
      return;
    }
  }
  yield* io(() => mkdir(config.qdrantTlsDir, { recursive: true, mode: 0o700 }));
  log("Generating local self-signed TLS certificate for Qdrant...");
  yield* io(() =>
    run("openssl", [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-sha256",
      "-nodes",
      "-days",
      "365",
      "-subj",
      "/CN=Memex native Qdrant",
      "-addext",
      "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-addext",
      "basicConstraints=critical,CA:TRUE",
      "-addext",
      "extendedKeyUsage=serverAuth",
      "-keyout",
      config.qdrantKeyPath,
      "-out",
      config.qdrantCertPath,
    ]),
  );
});

const ensurePostgresCluster = Effect.fnUntraced(
  function* (config, initdbBin, log) {
    if (existsSync(path.join(config.pgDataDir, "PG_VERSION"))) {
      log(`Postgres cluster already initialized at ${config.pgDataDir}.`);
      return false;
    }
    yield* io(() => mkdir(config.pgDataDir, { recursive: true, mode: 0o700 }));
    const pwFile = path.join(config.stateDir, ".pg-init-pw");
    yield* io(() => mkdir(config.stateDir, { recursive: true, mode: 0o700 }));
    yield* io(() =>
      writeFile(pwFile, `${config.credentials.databasePassword}\n`, {
        mode: 0o600,
      }),
    );
    return yield* Effect.ensuring(
      Effect.gen(function* () {
        log(`Initializing Postgres 17 cluster at ${config.pgDataDir}...`);
        yield* io(() =>
          run(initdbBin, [
            "-D",
            config.pgDataDir,
            "-U",
            config.pgUser,
            "--auth-host=scram-sha-256",
            "--auth-local=trust",
            "--encoding=UTF8",
            "--locale=C",
            "--pwfile",
            pwFile,
            ...(smallWal(config.env) ? ["--wal-segsize=1"] : []),
          ]),
        );
        return true;
      }),
      io(() => rm(pwFile, { force: true }).catch(() => {})),
    );
  },
);

const withTempPostgres = Effect.fnUntraced(function* (
  config,
  { postgresBin, pgIsReadyBin },
  log,
  fn,
) {
  const ownedPostgres = yield* readServiceState(config, "postgres");
  if (ownedPostgres && (yield* isPostgresReady(pgIsReadyBin, config))) {
    return yield* fn();
  }
  yield* waitForPostgresExit({ pgDataDir: config.pgDataDir });
  yield* assertPortAvailable(config.ports.postgres, "postgres", config);
  yield* makeSocketDirEffect(config.pgSocketDir);
  const postgresArgs = yield* buildPostgresPerformanceArgs(
    [
      "-D",
      config.pgDataDir,
      "-h",
      config.pgHost,
      "-p",
      String(config.ports.postgres),
      "-k",
      config.pgSocketDir,
      "-c",
      "wal_level=logical",
      "-c",
      "output_plugin_libraries=pgoutput,test_decoding,wal2json",
      "-c",
      "shared_preload_libraries=pg_cron",
      "-c",
      `cron.database_name=${config.pgDatabase}`,
    ],
    config,
  );
  log(`Starting temporary Postgres on 127.0.0.1:${config.ports.postgres}...`);
  const child = spawn(postgresBin, postgresArgs, {
    env: { ...process.env, PGDATA: config.pgDataDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });

  const isAlive = () =>
    child.pid !== undefined &&
    child.exitCode === null &&
    child.signalCode === null;

  const stopTemp = Effect.fnUntraced(function* () {
    if (!isAlive()) return;
    child.kill("SIGINT");
    const deadline = Date.now() + 15_000;
    while (isAlive() && Date.now() < deadline) {
      yield* Effect.sleep(150);
    }
    if (isAlive()) child.kill("SIGKILL");
  });

  return yield* Effect.ensuring(
    Effect.gen(function* () {
      yield* io(() => once(child, "spawn"));
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        if (!isAlive()) {
          return yield* Effect.fail(
            new Error(
              `Temporary Postgres exited early (${child.exitCode ?? child.signalCode}):\n${stderr.slice(-2000)}`,
            ),
          );
        }
        if (yield* isPostgresReady(pgIsReadyBin, config)) break;
        yield* Effect.sleep(250);
      }
      if (!(yield* isPostgresReady(pgIsReadyBin, config))) {
        return yield* Effect.fail(
          new Error(
            `Temporary Postgres did not become ready on port ${config.ports.postgres}:\n${stderr.slice(-2000)}`,
          ),
        );
      }
      return yield* fn();
    }),
    stopTemp(),
  );
});

const prepareRealtimeDatabase = Effect.fnUntraced(function* (
  config,
  { realtimeBin, realtimePrepareBin },
  log,
) {
  const realtimeEnv = {
    DB_HOST: config.pgHost,
    DB_IP_VERSION: config.mode === "railway" ? "ipv6" : "ipv4",
    DB_PORT: String(config.ports.postgres),
    DB_USER: config.pgUser,
    DB_PASSWORD: config.credentials.databasePassword,
    DB_NAME: config.pgDatabase,
    DB_AFTER_CONNECT_QUERY: "SET search_path TO _realtime",
    API_JWT_SECRET: config.access.realtime.API_JWT_SECRET,
    API_JWT_JWKS: config.access.realtime.API_JWT_JWKS,
    METRICS_JWT_SECRET: config.access.realtime.METRICS_JWT_SECRET,
    SECRET_KEY_BASE: config.credentials.realtimeSecret,
    DB_ENC_KEY: config.credentials.realtimeEncryptionKey,
    ANON_KEY: config.credentials.anonKey,
    MEMEX_PUBLISHABLE_KEY: config.credentials.publishableKey,
    SELF_HOST_TENANT_NAME: config.env.SELF_HOST_TENANT_NAME || "realtime-dev",
    APP_NAME: "realtime",
    POD_IP: "127.0.0.1",
    ERL_AFLAGS: "-proto_dist inet_tcp",
    REALTIME_IP_VERSION: "ipv4",
    SEED_SELF_HOST: "true",
    RUN_JANITOR: "false",
    ERL_CRASH_DUMP: path.join(config.logsDir, "erl_crash.dump"),
  };
  const prepareScript = path.join(
    config.repoRoot,
    "server/services/railway/realtime/prepare-database.exs",
  );
  yield* io(() => mkdir(config.logsDir, { recursive: true, mode: 0o700 }));
  log("Preparing Realtime schemas and roles (_realtime, realtime)...");
  const result = yield* io(() =>
    run(realtimeBin, ["eval", `Code.eval_file("${prepareScript}")`], {
      cwd: config.repoRoot,
      env: realtimeEnv,
    }),
  );
  if (!result.includes("MEMEX_REALTIME_PREPARED")) {
    log("Bootstrapping Realtime schemas with the installer login...");
    yield* io(() =>
      run(realtimePrepareBin, [], {
        cwd: config.repoRoot,
        env: realtimeEnv,
        inherit: true,
      }),
    );
  }
  // bin/prepare persists the connection in the tenant, including its
  // password. Replace the bootstrap connection before starting any service.
  return Effect.fnUntraced(function* () {
    log("Provisioning the Realtime tenant with its runtime login...");
    // The one-shot preparer also creates the tenant schema. The restricted
    // login only needs to replace the installer connection in the seed.
    yield* io(() =>
      run(realtimeBin, ["eval", "Realtime.Release.seeds(Realtime.Repo)"], {
        cwd: config.repoRoot,
        env: {
          ...realtimeEnv,
          ...config.access.realtime,
          PORT: String(config.ports.realtimeInternal),
          GEN_RPC_TCP_SERVER_PORT: String(5369 + config.portOffset),
          GEN_RPC_TCP_CLIENT_PORT: String(5369 + config.portOffset),
        },
        inherit: true,
      }),
    );
  });
});

const runMigrationsAndProvisionLogins = Effect.fnUntraced(
  function* (config, log, migrationsDir) {
    log("Applying migrations and provisioning auth/PostgREST logins...");
    yield* io(() =>
      run(
        config.nodeBin,
        [path.join(config.repoRoot, "server/scripts/database/migrate.mjs")],
        {
          cwd: config.repoRoot,
          env: {
            MEMEX_DATABASE_URL: config.superuserDatabaseUrl,
            JWT_SECRET: config.credentials.jwtSecret,
            ...(config.env.MEMEX_AUTH_DATABASE_PASSWORD?.trim()
              ? {
                  MEMEX_AUTH_DATABASE_PASSWORD:
                    config.env.MEMEX_AUTH_DATABASE_PASSWORD.trim(),
                }
              : {}),
            ...(config.restDatabasePassword
              ? {
                  MEMEX_REST_DATABASE_PASSWORD: config.restDatabasePassword,
                }
              : {}),
            MEMEX_STATE_ROOT: config.stateDir,
            MEMEX_MIGRATIONS_DIR:
              migrationsDir ??
              path.join(config.repoRoot, "server/database/migrations"),
            MEMEX_AUTH_PROVISION_SQL: path.join(
              config.repoRoot,
              "server/services/railway/auth/provision-role.sql",
            ),
          },
          inherit: true,
        },
      ),
    );
  },
);

export const prepareStack = Effect.fnUntraced(function* ({
  config,
  migrationsDir,
  seed = true,
  skipRealtime = false,
  skipFunctionsBuild = false,
  log = (line) => process.stdout.write(`[launcher] ${line}\n`),
}) {
  const { resolveBin } = yield* resolveInstalledBinariesEffect(config);
  const remotePostgres =
    config.mode === "railway" ||
    (config.pgHost !== "127.0.0.1" && config.pgHost !== "localhost");

  yield* io(() => mkdir(config.stateDir, { recursive: true, mode: 0o700 }));
  yield* io(() => mkdir(config.dataDir, { recursive: true, mode: 0o700 }));

  if (remotePostgres) {
    log(
      `Running remote prepare (mode=${config.mode}) against configured Postgres...`,
    );
    const seedRealtime = skipRealtime
      ? null
      : yield* prepareRealtimeDatabase(
          config,
          {
            realtimeBin: yield* resolveBin("realtime", "realtime"),
            realtimePrepareBin: yield* resolveBin("realtime", "prepare"),
          },
          log,
        );
    yield* runMigrationsAndProvisionLogins(config, log);
    if (seedRealtime) yield* seedRealtime();
    log("Prepare complete.");
    return;
  }

  const initdbBin = yield* resolveBin("postgres", "initdb");
  const postgresBin = yield* resolveBin("postgres", "postgres");
  const pgIsReadyBin = yield* resolveBin("postgres", "pg_isready");
  const psqlBin = yield* resolveBin("postgres", "psql");
  const realtimeBin = skipRealtime
    ? null
    : yield* resolveBin("realtime", "realtime");
  const realtimePrepareBin = skipRealtime
    ? null
    : yield* resolveBin("realtime", "prepare");

  yield* ensureQdrantTls(config, log);
  const freshCluster = yield* ensurePostgresCluster(config, initdbBin, log);
  const realtimeMarker = path.join(
    config.pgDataDir,
    ".realtime-restricted-login",
  );
  const seededMarker = path.join(config.pgDataDir, ".seeded");

  yield* withTempPostgres(
    config,
    { postgresBin, pgIsReadyBin },
    log,
    Effect.fnUntraced(function* () {
      let seedRealtime;
      if (!skipRealtime && (freshCluster || !existsSync(realtimeMarker))) {
        seedRealtime = yield* prepareRealtimeDatabase(
          config,
          { realtimeBin, realtimePrepareBin },
          log,
        );
      }
      yield* runMigrationsAndProvisionLogins(config, log, migrationsDir);
      if (seedRealtime) {
        yield* seedRealtime();
        yield* io(() =>
          writeFile(realtimeMarker, `${new Date().toISOString()}\n`),
        );
      }
      if (
        config.mode === "local" &&
        seed &&
        (freshCluster || !existsSync(seededMarker))
      ) {
        yield* seedLocalDatabase(config, psqlBin, log);
        yield* io(() =>
          writeFile(seededMarker, `${new Date().toISOString()}\n`),
        );
      }
    }),
  );

  if (config.mode === "local" && !skipFunctionsBuild) {
    yield* ensureLocalRuntimeBuilt(config, log);
  }

  log("Prepare complete.");
});
