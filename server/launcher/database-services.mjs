import { Effect } from "effect";
import { io } from "./io.mjs";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { waitForPostgresExit } from "./postgres-exit.mjs";
import {
  httpReady,
  objectStorageReadyOnPort,
  qdrantReadyOnPort,
  realtimeReadyOnPort,
  restReadyOnPort,
} from "./probes.mjs";
import { makeSocketDirEffect } from "./state-dirs.mjs";

const realtimeReady = Effect.fnUntraced(function* (config) {
  if (config.mode === "railway") {
    return yield* httpReady(
      `http://127.0.0.1:${config.ports.realtime}/healthz`,
    );
  }
  const tenantName = config.env.SELF_HOST_TENANT_NAME || "realtime-dev";
  return yield* realtimeReadyOnPort({
    port: config.ports.realtimeInternal,
    tenantName,
  });
});

const qdrantReady = Effect.fnUntraced(function* (config) {
  return yield* qdrantReadyOnPort({
    port: config.ports.qdrant,
    useTls: config.qdrantUseTls,
    certPath: config.qdrantCertPath,
    apiKey: config.credentials.qdrantApiKey,
  });
});

const pgIsReady = Effect.fnUntraced(function* (pgIsReadyBin, config) {
  return yield* io(
    () =>
      new Promise((resolve) => {
        const child = spawn(
          pgIsReadyBin,
          [
            "-h",
            config.pgHost,
            "-p",
            String(config.ports.postgres),
            "-U",
            config.pgUser,
            "-d",
            config.pgDatabase,
          ],
          { stdio: "ignore" },
        );
        child.once("error", () => resolve(false));
        child.once("exit", (code) => resolve(code === 0));
      }),
  );
});

function parseOptionalPositiveIntMb(env, key) {
  const raw = env?.[key]?.trim();
  if (!raw) return null;
  if (!/^[1-9]\d*$/.test(raw)) {
    throw new Error(
      `${key} must be a positive integer in MB (got ${JSON.stringify(raw)}).`,
    );
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(
      `${key} must be a positive integer in MB (got ${JSON.stringify(raw)}).`,
    );
  }
  return parsed;
}

export function databaseServices({
  config,
  requireBin,
  postgresBin,
  pgIsReadyBin,
  realtimeBin,
  realtimeServerBin,
  realtimePrepareBin,
  postgrestBin,
  qdrantBin,
  caddyBin,
  versitygwBin,
  realtimeTenantName,
}) {
  const realtimeUsesCaddy = config.mode === "railway";
  const pgEffectiveCacheSizeMb = parseOptionalPositiveIntMb(
    config.env,
    "MEMEX_PERF_PG_EFFECTIVE_CACHE_SIZE_MB",
  );

  return [
    {
      name: "postgres",
      port: config.ports.postgres,
      dependsOn: [],
      stopSignal: "SIGINT",
      get command() {
        return requireBin(postgresBin, "postgres");
      },
      args: [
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
        // Memex uses no Postgres subscriptions, so the logical
        // replication launcher process is not needed. Realtime's
        // replication slot does not use these workers.
        "-c",
        "max_logical_replication_workers=0",
        // Same as the hosted image: commits do not wait for the WAL
        // flush and checkpoints run less often; disable LLVM JIT and
        // tune random_page_cost for SSD/NVMe storage.
        "-c",
        "synchronous_commit=off",
        "-c",
        "checkpoint_timeout=15min",
        "-c",
        "max_wal_size=4GB",
        "-c",
        "jit=off",
        "-c",
        "random_page_cost=1.1",
        // Per-deployment cache sizing (MEMEX_PERF_PG_SHARED_BUFFERS_MB
        // is applied via applyPerformanceSettings).
        ...(pgEffectiveCacheSizeMb !== null
          ? ["-c", `effective_cache_size=${pgEffectiveCacheSizeMb}MB`]
          : []),
      ],
      env: {
        PGDATA: config.pgDataDir,
      },
      beforeStart({ pgDataDir = config.pgDataDir } = {}) {
        return Effect.gen(function* () {
          requireBin(postgresBin, "postgres");
          if (!existsSync(path.join(pgDataDir, "PG_VERSION"))) {
            return yield* Effect.fail(
              new Error(
                `Postgres data directory ${pgDataDir} is not initialized. Run: node server/launcher/cli.mjs prepare`,
              ),
            );
          }
          yield* waitForPostgresExit({ pgDataDir });
          yield* makeSocketDirEffect(config.pgSocketDir);
        });
      },
      ready: () =>
        pgIsReadyBin ? pgIsReady(pgIsReadyBin, config) : Effect.succeed(false),
    },
    {
      name: "realtime",
      port: realtimeUsesCaddy
        ? config.ports.realtime
        : config.ports.realtimeInternal,
      ...(realtimeUsesCaddy
        ? { extraPorts: [config.ports.realtimeInternal] }
        : {}),
      dependsOn: ["postgres"],
      command: "/bin/sh",
      args: [
        path.join(config.repoRoot, "server/services/railway/realtime/start.sh"),
      ],
      env: {
        ...(realtimeUsesCaddy
          ? {
              PORT: String(config.ports.realtime),
              CADDY_BIN: caddyBin ?? "caddy",
              CADDYFILE: path.join(
                config.repoRoot,
                "server/services/railway/realtime/Caddyfile",
              ),
              REALTIME_ENABLE_CADDY: "true",
            }
          : {
              REALTIME_ENABLE_CADDY: "false",
            }),
        REALTIME_INTERNAL_PORT: String(config.ports.realtimeInternal),
        SELF_HOST_TENANT_NAME: realtimeTenantName,
        GEN_RPC_TCP_SERVER_PORT:
          config.env.GEN_RPC_TCP_SERVER_PORT?.trim() ||
          String(5369 + config.portOffset),
        GEN_RPC_TCP_CLIENT_PORT:
          config.env.GEN_RPC_TCP_CLIENT_PORT?.trim() ||
          String(5369 + config.portOffset),
        DB_HOST: config.pgHost,
        DB_IP_VERSION: "ipv4",
        DB_PORT: String(config.ports.postgres),
        ...config.access.realtime,
        DB_NAME: config.pgDatabase,

        SECRET_KEY_BASE: config.credentials.realtimeSecret,
        DB_ENC_KEY: config.credentials.realtimeEncryptionKey,
        ANON_KEY: config.credentials.anonKey,
        MEMEX_PUBLISHABLE_KEY: config.credentials.publishableKey,
        SEED_SELF_HOST: "true",
        RUN_JANITOR: "true",
        RLIMIT_NOFILE: "10000",
        ERL_CRASH_DUMP: path.join(config.logsDir, "erl_crash.dump"),
        REALTIME_BIN: realtimeBin ?? "",
        REALTIME_SERVER_BIN: realtimeServerBin ?? "",
        REALTIME_PREPARE_BIN: realtimePrepareBin ?? "",
        REALTIME_RUN_SCRIPT: "",
        REALTIME_PREPARE_SCRIPT: path.join(
          config.repoRoot,
          "server/services/railway/realtime/prepare-database.exs",
        ),
        NODE_BIN: config.nodeBin,
      },
      beforeStart() {
        return Effect.sync(() => {
          requireBin(realtimeBin, "realtime");
          requireBin(realtimeServerBin, "realtime");
          if (realtimeUsesCaddy) {
            requireBin(caddyBin, "caddy");
          }
        });
      },
      ready: () => realtimeReady(config),
    },
    {
      name: "rest",
      port: config.ports.rest,
      extraPorts: [config.ports.restAdmin],
      dependsOn: ["postgres"],
      get command() {
        return requireBin(postgrestBin, "postgrest");
      },
      args: [],
      env: {
        PGRST_DB_URI: `postgresql://authenticator:${encodeURIComponent(config.restDatabasePassword)}@${config.pgHost}:${config.ports.postgres}/${config.pgDatabase}?connect_timeout=5`,
        PGRST_DB_SCHEMAS: (
          config.localDbConfig.api?.schemas ?? ["public"]
        ).join(","),
        PGRST_DB_EXTRA_SEARCH_PATH: (
          config.localDbConfig.api?.extra_search_path ?? [
            "public",
            "extensions",
          ]
        ).join(","),
        PGRST_DB_ANON_ROLE: "anon",
        ...config.access.rest,
        PGRST_DB_MAX_ROWS: String(config.localDbConfig.api?.max_rows ?? 1000),
        PGRST_SERVER_HOST: "127.0.0.1",
        PGRST_SERVER_PORT: String(config.ports.rest),
        PGRST_ADMIN_SERVER_HOST: "127.0.0.1",
        PGRST_ADMIN_SERVER_PORT: String(config.ports.restAdmin),
      },
      beforeStart() {
        return Effect.sync(() => {
          requireBin(postgrestBin, "postgrest");
        });
      },
      ready: () => restReadyOnPort({ adminPort: config.ports.restAdmin }),
    },
    {
      name: "qdrant",
      port: config.ports.qdrant,
      extraPorts: [config.ports.qdrantGrpc],
      cwd: config.qdrantDataDir,
      dependsOn: [],
      command: "/bin/sh",
      args: [
        path.join(config.repoRoot, "server/services/railway/qdrant/start.sh"),
      ],
      env: {
        QDRANT_BIN: qdrantBin ?? "",
        QDRANT_STORAGE_ROOT: config.qdrantDataDir,
        QDRANT__SERVICE__HOST: "127.0.0.1",
        QDRANT__SERVICE__HTTP_PORT: String(config.ports.qdrant),
        QDRANT__SERVICE__GRPC_PORT: String(config.ports.qdrantGrpc),
        QDRANT__SERVICE__API_KEY: config.credentials.qdrantApiKey,
        QDRANT_READ_API_KEY: config.env.QDRANT_READ_API_KEY?.trim() || "",
        QDRANT__SERVICE__ENABLE_TLS: config.qdrantUseTls ? "true" : "false",
        ...(config.qdrantUseTls
          ? {
              QDRANT__TLS__CERT: config.qdrantCertPath,
              QDRANT__TLS__KEY: config.qdrantKeyPath,
            }
          : {}),
        QDRANT_DISABLE_STORAGE_MONITOR:
          config.env.QDRANT_DISABLE_STORAGE_MONITOR?.trim() || "false",
      },
      beforeStart() {
        return Effect.gen(function* () {
          requireBin(qdrantBin, "qdrant");
          yield* io(() => mkdir(config.qdrantDataDir, { recursive: true }));
        });
      },
      ready: () => qdrantReady(config),
    },
    {
      name: "object-storage",
      port: config.ports.objectStorage,
      dependsOn: [],
      get command() {
        return requireBin(versitygwBin, "versitygw");
      },
      args: [
        "--port",
        `127.0.0.1:${config.ports.objectStorage}`,
        "--region",
        config.objectStorage.region,
        "--health",
        "/healthz",
        ...(config.objectStorage.backend === "posix"
          ? [
              "posix",
              ...(config.objectStorage.posix.sidecarDir
                ? ["--sidecar", config.objectStorage.posix.sidecarDir]
                : []),
              config.objectStorage.posix.dir,
            ]
          : [
              "s3",
              ...(config.objectStorage.s3.endpoint
                ? ["--endpoint", config.objectStorage.s3.endpoint]
                : []),
              "--region",
              config.objectStorage.s3.region,
              ...(config.objectStorage.s3.forcePathStyle
                ? ["--use-path-style"]
                : []),
              ...(config.objectStorage.s3.disableDataIntegrityCheck
                ? ["--disable-data-integrity-check"]
                : []),
            ]),
      ],
      env: {
        ROOT_ACCESS_KEY_ID: config.objectStorage.accessKeyId,
        ROOT_SECRET_ACCESS_KEY: config.objectStorage.secretAccessKey,
        ...(config.objectStorage.backend === "s3"
          ? {
              VGW_S3_ACCESS_KEY: config.objectStorage.s3.accessKeyId,
              VGW_S3_SECRET_KEY: config.objectStorage.s3.secretAccessKey,
            }
          : {}),
      },
      beforeStart() {
        return Effect.gen(function* () {
          requireBin(versitygwBin, "versitygw");
          if (config.objectStorage.backend === "posix") {
            yield* io(() =>
              mkdir(
                path.join(
                  config.objectStorage.posix.dir,
                  config.objectStorage.bucket,
                ),
                { recursive: true, mode: 0o700 },
              ),
            );
            if (config.objectStorage.posix.sidecarDir) {
              yield* io(() =>
                mkdir(config.objectStorage.posix.sidecarDir, {
                  recursive: true,
                  mode: 0o700,
                }),
              );
            }
            return;
          }
          if (
            !config.objectStorage.s3.accessKeyId ||
            !config.objectStorage.s3.secretAccessKey
          ) {
            return yield* Effect.fail(
              new Error(
                "MEMEX_OBJECT_STORAGE_BACKEND=s3 requires MEMEX_OBJECT_STORAGE_S3_ACCESS_KEY_ID and MEMEX_OBJECT_STORAGE_S3_SECRET_ACCESS_KEY.",
              ),
            );
          }
        });
      },
      ready: () =>
        objectStorageReadyOnPort({ port: config.ports.objectStorage }),
    },
  ];
}
