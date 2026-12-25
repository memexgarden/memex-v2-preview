import { Effect } from "effect";
import { io } from "./io.mjs";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { isProgramInstalled } from "./installer.mjs";
import {
  detectPlatform,
  loadManifest,
  programBinaryPath,
  resolveProgramEntry,
} from "./manifest.mjs";
import { applyPerformanceSettings } from "./performance.mjs";
import { httpReady } from "./probes.mjs";
import { STOP_WINDOW_MS } from "./stop-windows.mjs";
import {
  resolveIdleSleepMinutes,
  shouldWatchLocalRuntime,
} from "./socket-sleep.mjs";
import { databaseServices } from "./database-services.mjs";
export {
  LEGACY_MERGED_SERVICES,
  buildLegacySingleService,
} from "./legacy-services.mjs";

export const resolveInstalledBinariesEffect = Effect.fnUntraced(
  function* (config) {
    const manifest = yield* loadManifest();
    const platform = detectPlatform();

    const resolveBin = Effect.fnUntraced(function* (
      programName,
      binaryName,
      { optional = false } = {},
    ) {
      const entry = resolveProgramEntry(manifest, programName, platform);
      const installed = yield* isProgramInstalled(config.cacheDir, entry);
      if (!installed) {
        if (optional) return null;
        return yield* Effect.fail(
          new Error(
            `Program "${programName}" (${entry.version}) is not installed. Run: node server/launcher/cli.mjs install ${programName}`,
          ),
        );
      }
      return programBinaryPath(config.cacheDir, entry, binaryName);
    });

    return {
      platform,
      resolveBin,
    };
  },
);
export function resolveInstalledBinaries(config) {
  return Effect.runPromise(
    Effect.map(
      resolveInstalledBinariesEffect(config),
      ({ platform, resolveBin }) => ({
        platform,
        resolveBin: (...args) => Effect.runPromise(resolveBin(...args)),
      }),
    ),
  );
}

export const buildServiceRegistry = Effect.fnUntraced(function* (config) {
  const { resolveBin } = yield* resolveInstalledBinariesEffect(config);

  const postgresBin = yield* resolveBin("postgres", "postgres", {
    optional: true,
  });
  const pgIsReadyBin = yield* resolveBin("postgres", "pg_isready", {
    optional: true,
  });
  const realtimeBin = yield* resolveBin("realtime", "realtime", {
    optional: true,
  });
  const realtimeServerBin = yield* resolveBin("realtime", "server", {
    optional: true,
  });
  const realtimePrepareBin = yield* resolveBin("realtime", "prepare", {
    optional: true,
  });
  const postgrestBin = yield* resolveBin("postgrest", "postgrest", {
    optional: true,
  });
  const qdrantBin = yield* resolveBin("qdrant", "qdrant", { optional: true });
  const caddyBin = yield* resolveBin("caddy", "caddy", { optional: true });
  const versitygwBin = yield* resolveBin("versitygw", "versitygw", {
    optional: true,
  });
  const ffmpegBin = yield* resolveBin("ffmpeg", "ffmpeg", { optional: true });
  const museBin = yield* resolveBin("muse", "muse", { optional: true });

  const requireBin = (value, programName) => {
    if (!value) {
      throw new Error(
        `Program "${programName}" is not installed in ${config.cacheDir}. Run: node server/launcher/cli.mjs install`,
      );
    }
    return value;
  };

  const runtimeRoot =
    config.env.MEMEX_RUNTIME_ROOT?.trim() ||
    path.join(config.repoRoot, "dist/server/self-hosted");
  const functionsServerEntry = path.join(runtimeRoot, "functions/server.mjs");
  const bundledWorkersEntry = path.join(runtimeRoot, "runtime/workers.js");
  const bundledProviderEntry = path.join(
    runtimeRoot,
    "runtime/provider-runtime.js",
  );
  const bundledServerEntry = existsSync(
    path.join(runtimeRoot, "runtime/server.js"),
  )
    ? path.join(runtimeRoot, "runtime/server.js")
    : path.join(runtimeRoot, "server.mjs");
  const hasBundledServer = existsSync(bundledServerEntry);
  const serverEntry = hasBundledServer
    ? bundledServerEntry
    : path.join(config.repoRoot, "server/src/runtime/self-hosted/index.ts");
  const bundledWebDir = path.join(runtimeRoot, "web");
  const enableServer =
    config.mode === "railway" && config.serviceEnvOnly
      ? process.env.MEMEX_CORE_ENABLE_SERVER === "true"
      : config.env.MEMEX_CORE_ENABLE_SERVER !== "false";

  const realtimeTenantName = config.env.SELF_HOST_TENANT_NAME || "realtime-dev";
  const useLocalWatch = shouldWatchLocalRuntime(config);
  // An isolated test backend calls no AI provider: this answers in its place.
  const providerPreload =
    config.isolatedEnv && config.env.MEMEX_LAUNCHER_PROVIDER_PRELOAD
      ? ["--import", config.env.MEMEX_LAUNCHER_PROVIDER_PRELOAD]
      : [];
  const services = [
    ...databaseServices({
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
    }),
    {
      name: "core",
      port: config.ports.auth,
      extraPorts: [
        config.ports.storageGateway,
        config.ports.functionsAlwaysOn,
        config.ports.functionsServerless,
        ...(enableServer ? [config.ports.server] : []),
      ],
      dependsOn: ["postgres", "object-storage", "rest", "realtime", "qdrant"],
      restartOnExit: config.mode === "local",
      // Same delay as the systemd unit's RestartSec for core.
      restartDelayMs: 2_000,
      // With idle sleep on, core restarts itself when idle after use. The
      // watchdog then holds core's listening sockets across restarts,
      // like memex-core.socket does under systemd.
      holdListenSockets: resolveIdleSleepMinutes(config) > 0,
      command: config.nodeBin,
      args: [
        ...providerPreload,
        ...(enableServer && !hasBundledServer ? ["--import", "tsx"] : []),
        path.join(config.repoRoot, "server/launcher/core.mjs"),
      ],
      env: {
        ...config.sharedRuntimeEnv,
        NODE_ENV: config.mode === "local" ? "development" : "production",
        HOST: config.mode === "railway" ? "::" : "127.0.0.1",
        MEMEX_SELF_HOSTED_RUNTIME: "native",
        MEMEX_RUNTIME_MODE: config.mode,
        // A supervisor or a watchdog that starts core sets its own window.
        MEMEX_STOP_WINDOW_MS: String(
          config.mode === "railway"
            ? STOP_WINDOW_MS.railway
            : STOP_WINDOW_MS.systemd,
        ),
        // Only Core manages the self-hosted installation.
        ...(config.mode === "self-hosted" && config.envFilePath
          ? { MEMEX_ENV_FILE: path.resolve(config.envFilePath) }
          : {}),
        // Setup restarts the stack with the same launcher flags.
        MEMEX_LAUNCHER_HOME: config.homeDir,
        MEMEX_REPO_ROOT: config.repoRoot,
        MEMEX_LAUNCHER_CACHE_DIR: config.cacheDir,
        MEMEX_CORE_ERROR_HANDLER_ENTRY: path.join(
          runtimeRoot,
          "runtime/core-error-handler.js",
        ),
        MEMEX_CORE_ENABLE_AUTH: "true",
        MEMEX_CORE_ENABLE_STORAGE: "true",
        MEMEX_CORE_ENABLE_FUNCTIONS: "true",
        MEMEX_CORE_ENABLE_SERVER: enableServer ? "true" : "false",
        MEMEX_CORE_AUTH_ENTRY: path.join(
          config.repoRoot,
          "server/services/railway/auth/server.mjs",
        ),
        MEMEX_CORE_AUTH_PORT: String(config.ports.auth),
        MEMEX_CORE_STORAGE_ENTRY: path.join(
          config.repoRoot,
          "server/services/railway/storage-gateway/server.mjs",
        ),
        MEMEX_CORE_STORAGE_PORT: String(config.ports.storageGateway),
        MEMEX_CORE_FUNCTIONS_ENTRY: functionsServerEntry,
        MEMEX_CORE_FUNCTIONS_ALWAYS_ON_PORT: String(
          config.ports.functionsAlwaysOn,
        ),
        MEMEX_CORE_FUNCTIONS_SERVERLESS_PORT: String(
          config.ports.functionsServerless,
        ),
        MEMEX_CORE_SERVER_ENTRY: serverEntry,
        MEMEX_CORE_SERVER_PORT: String(config.ports.server),
        MEMEX_WEB_DIST_DIR:
          config.env.MEMEX_WEB_DIST_DIR?.trim() ||
          (existsSync(bundledWebDir)
            ? bundledWebDir
            : path.join(config.repoRoot, "dist/web")),
        TSX_TSCONFIG_PATH: path.join(config.repoRoot, "server/tsconfig.json"),
        MEMEX_AUTH_PGHOST: config.pgHost,
        MEMEX_AUTH_PGPORT: String(config.ports.postgres),
        MEMEX_AUTH_PGDATABASE: config.pgDatabase,
        MEMEX_AUTH_PGUSER: "memex_auth_service",
        MEMEX_AUTH_MODE: "serve",
        MEMEX_PUBLIC_ORIGIN: config.publicOrigin,
        MEMEX_AUTH_REDIRECT_URLS: config.redirectUrls,
        MEMEX_AUTH_GATEWAY_SECRET: config.credentials.authGatewaySecret,
        ...config.access.core,
        MEMEX_CORS_ALLOWED_ORIGINS: config.corsOrigins,
        MEMEX_EXTENSION_IDS:
          config.env.MEMEX_EXTENSION_IDS || "jafcdndekgfbdajgmkiogbjackacckdp",
        PROVIDER_RUNTIME_URL: config.providerOrigin,
        MEMEX_AUTH_PROVISION_SQL: path.join(
          config.repoRoot,
          "server/services/railway/auth/provision-role.sql",
        ),
        MEMEX_STORAGE_GATEWAY_SECRET: config.credentials.storageGatewaySecret,
        MEMEX_S3_ENDPOINT: config.s3.endpoint,
        MEMEX_S3_REGION: config.s3.region,
        MEMEX_S3_BUCKET: config.s3.bucket,
        MEMEX_S3_ACCESS_KEY_ID: config.s3.accessKeyId,
        MEMEX_S3_SECRET_ACCESS_KEY: config.s3.secretAccessKey,
        MEMEX_S3_FORCE_PATH_STYLE: config.s3.forcePathStyle,
        BACKGROUND_WORKERS_URL: config.workersOrigin,
        BACKGROUND_WORKER_SERVICE_TOKEN: config.backgroundWorkerServiceToken,
        ...config.oauthEnv,
      },
      beforeStart() {
        return Effect.gen({ self: this }, function* () {
          const entry = this.env?.MEMEX_CORE_FUNCTIONS_ENTRY;
          if (
            this.env?.MEMEX_CORE_ENABLE_FUNCTIONS !== "false" &&
            entry &&
            !existsSync(entry)
          ) {
            return yield* Effect.fail(
              new Error(
                `Compiled functions entrypoint not found at ${entry}. Run: node server/launcher/cli.mjs prepare`,
              ),
            );
          }
        });
      },
      ready() {
        return Effect.gen({ self: this }, function* () {
          const checks = [];
          if (this.env?.MEMEX_CORE_ENABLE_AUTH !== "false") {
            const port =
              Number(this.env?.MEMEX_CORE_AUTH_PORT) || config.ports.auth;
            checks.push(
              httpReady(`http://127.0.0.1:${port}/api/v1/auth/healthz`),
            );
          }
          if (this.env?.MEMEX_CORE_ENABLE_STORAGE !== "false") {
            const port =
              Number(this.env?.MEMEX_CORE_STORAGE_PORT) ||
              config.ports.storageGateway;
            checks.push(httpReady(`http://127.0.0.1:${port}/healthz`));
          }
          if (this.env?.MEMEX_CORE_ENABLE_FUNCTIONS !== "false") {
            const alwaysOnPort =
              Number(this.env?.MEMEX_CORE_FUNCTIONS_ALWAYS_ON_PORT) ||
              config.ports.functionsAlwaysOn;
            const serverlessPort =
              Number(this.env?.MEMEX_CORE_FUNCTIONS_SERVERLESS_PORT) ||
              config.ports.functionsServerless;
            checks.push(
              httpReady(`http://127.0.0.1:${alwaysOnPort}/ping`),
              httpReady(`http://127.0.0.1:${serverlessPort}/ping`),
            );
          }
          if (this.env?.MEMEX_CORE_ENABLE_SERVER === "true") {
            const serverPort =
              Number(this.env?.MEMEX_CORE_SERVER_PORT) || config.ports.server;
            checks.push(httpReady(`http://127.0.0.1:${serverPort}/healthz`));
          }
          const results = yield* Effect.all(checks, {
            concurrency: "unbounded",
          });
          return results.every(Boolean);
        });
      },
    },
    {
      name: "gateway",
      port: config.ports.gateway,
      dependsOn: ["realtime", "rest", "core"],
      command: "/bin/sh",
      args: [
        path.join(
          config.repoRoot,
          "server/services/railway/rest-gateway/start.sh",
        ),
      ],
      env: {
        CADDY_BIN: caddyBin ?? "caddy",
        MEMEX_GATEWAY_CADDYFILE: path.join(
          config.repoRoot,
          "server/services/railway/rest-gateway/Caddyfile",
        ),
        ...config.access.gateway,
        MEMEX_GATEWAY_LISTEN_PORT: String(config.ports.gateway),
        MEMEX_GATEWAY_AUTH_UPSTREAM: `127.0.0.1:${config.ports.auth}`,
        MEMEX_GATEWAY_REST_UPSTREAM: `127.0.0.1:${config.ports.rest}`,
        MEMEX_GATEWAY_REALTIME_UPSTREAM: `127.0.0.1:${config.ports.realtimeInternal}`,
        SELF_HOST_TENANT_NAME: realtimeTenantName,
        MEMEX_GATEWAY_STORAGE_UPSTREAM: `127.0.0.1:${config.ports.storageGateway}`,
        MEMEX_GATEWAY_FUNCTIONS_UPSTREAM: `127.0.0.1:${config.ports.functionsAlwaysOn}`,
        MEMEX_STORAGE_GATEWAY_SECRET: config.credentials.storageGatewaySecret,
        ANON_KEY: config.credentials.anonKey,
        SERVICE_ROLE_KEY: config.credentials.serviceKey,
        MEMEX_PUBLISHABLE_KEY: config.credentials.publishableKey,
        MEMEX_SECRET_KEY: config.credentials.secretKey,
        ANON_KEY_ASYMMETRIC:
          config.env.ANON_KEY_ASYMMETRIC?.trim() || config.credentials.anonKey,
        SERVICE_ROLE_KEY_ASYMMETRIC:
          config.env.SERVICE_ROLE_KEY_ASYMMETRIC?.trim() ||
          config.credentials.serviceKey,
      },
      beforeStart() {
        return Effect.sync(() => {
          requireBin(caddyBin, "caddy");
        });
      },
      ready: () =>
        httpReady(`http://127.0.0.1:${config.ports.gateway}/`, {
          acceptStatuses: [403],
        }),
    },
    {
      name: "workers",
      port: config.ports.workers,
      dependsOn: ["postgres", "qdrant", "gateway"],
      command: config.nodeBin,
      args: existsSync(bundledWorkersEntry)
        ? useLocalWatch
          ? ["--watch", bundledWorkersEntry]
          : [...providerPreload, bundledWorkersEntry]
        : [
            "--import",
            "tsx",
            path.join(
              config.repoRoot,
              "server/src/runtime/background-workers/index.ts",
            ),
          ],
      env: {
        ...config.sharedRuntimeEnv,
        PORT: String(config.ports.workers),
        ...config.access.workers,
        MEMEX_RUNTIME_MODE: config.mode,
        ENABLED_BACKGROUND_RUNNERS:
          config.env.ENABLED_BACKGROUND_RUNNERS ||
          "pdf-ingestion,auto-tagging-backfill,named-entity-indexing,save-content-bulk-import,media-transcription",
        // The workers load <root>/server/services/local/.env for
        // unset keys; an isolated stack points them at its home,
        // which has no such file.
        MEMEX_BACKEND_REPO_ROOT: config.isolatedEnv
          ? config.homeDir
          : config.repoRoot,
        TSX_TSCONFIG_PATH: path.join(config.repoRoot, "server/tsconfig.json"),
        ...(ffmpegBin ? { FFMPEG_BIN: ffmpegBin } : {}),
      },
      ready: () => httpReady(`http://127.0.0.1:${config.ports.workers}/ping`),
    },
    {
      name: "provider-runtime",
      port: config.ports.providerRuntime,
      dependsOn: ["postgres", "core"],
      stopWindowMs: STOP_WINDOW_MS.providerRuntime,
      command: config.nodeBin,
      args: existsSync(bundledProviderEntry)
        ? useLocalWatch
          ? ["--watch", bundledProviderEntry]
          : [...providerPreload, bundledProviderEntry]
        : [
            "--import",
            "tsx",
            path.join(
              config.repoRoot,
              "server/services/railway/provider-runtime/src/server.ts",
            ),
          ],
      env: {
        ...Object.fromEntries(
          Object.entries(config.sharedRuntimeEnv).filter(([key]) =>
            /^(?:PROVIDER_RUNTIME_|MEMEX_(?:PUBLIC_ORIGIN|ANON_KEY|API_URL|CORS_ALLOWED_ORIGINS|IDLE_SLEEP_MINUTES)$|AUTH_ORIGIN$|NODE_ENV$|SENTRY_)/.test(
              key,
            ),
          ),
        ),
        ...config.access["provider-runtime"],
        PORT: String(config.ports.providerRuntime),
        PROVIDER_RUNTIME_AUTH_ROOT: config.providerStateDir,
        PROVIDER_RUNTIME_STATE_ROOT: path.join(
          config.providerStateDir,
          "state",
        ),
        PROVIDER_RUNTIME_WORKSPACE_ROOT: path.join(
          config.providerStateDir,
          "workspaces",
        ),
        PROVIDER_RUNTIME_MEMEX_MCP_URL: `${config.alwaysOnFunctionsOrigin}/api/v1/functions/mcp-server`,
        PROVIDER_RUNTIME_ENCRYPTION_KEY:
          config.sharedRuntimeEnv.PROVIDER_RUNTIME_ENCRYPTION_KEY ||
          "memex-local-provider-runtime-encryption-key-v1",
        TSX_TSCONFIG_PATH: path.join(
          config.repoRoot,
          "server/services/railway/provider-runtime/tsconfig.json",
        ),
        ...(museBin
          ? {
              PATH: `${path.dirname(museBin)}:${process.env.PATH ?? ""}`,
            }
          : {}),
      },
      beforeStart() {
        return Effect.gen(function* () {
          yield* io(() =>
            mkdir(path.join(config.providerStateDir, "state"), {
              recursive: true,
              mode: 0o700,
            }),
          );
          yield* io(() =>
            mkdir(path.join(config.providerStateDir, "workspaces"), {
              recursive: true,
              mode: 0o700,
            }),
          );
        });
      },
      ready: () =>
        httpReady(`http://127.0.0.1:${config.ports.providerRuntime}/health`),
    },
  ];

  const registry = new Map(services.map((service) => [service.name, service]));
  return yield* applyPerformanceSettings(registry, config);
});
