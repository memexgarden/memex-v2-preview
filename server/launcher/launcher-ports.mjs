import { Effect } from "effect";
import path from "node:path";
import { readJson } from "./local-environment.mjs";

const DEFAULT_PORTS = {
  gateway: 54321,
  postgres: 54322,
  rest: 3000,
  restAdmin: 3001,
  realtime: 4080,
  realtimeInternal: 4000,
  qdrant: 6333,
  qdrantGrpc: 6334,
  auth: 9999,
  objectStorage: 7070,
  storageGateway: 8083,
  functionsAlwaysOn: 18081,
  functionsServerless: 8085,
  workers: 8082,
  providerRuntime: 18084,
  publicGateway: 8787,
  server: 3210,
};

function resolvePort(env, envName, defaultBase, portOffset) {
  const raw = env[envName]?.trim();
  const port = raw ? Number(raw) : defaultBase + portOffset;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port in ${envName}: ${raw || port}`);
  }
  return port;
}

export const resolveLauncherPorts = Effect.fnUntraced(function* ({
  repoRoot,
  env,
  portOffsetOverride,
}) {
  const portOffset = Number(
    portOffsetOverride ?? env.MEMEX_LAUNCHER_PORT_OFFSET ?? 0,
  );
  if (
    !Number.isSafeInteger(portOffset) ||
    portOffset < 0 ||
    portOffset > 20000
  ) {
    return yield* Effect.fail(new Error(`Invalid port offset: ${portOffset}`));
  }

  const localDbConfig = yield* readJson(
    path.join(repoRoot, "server/database/local.config.json"),
    {
      api: {
        port: DEFAULT_PORTS.gateway,
        schemas: ["public"],
        extra_search_path: ["public", "extensions"],
        max_rows: 1000,
      },
      db: { port: DEFAULT_PORTS.postgres, seed: { sql_paths: [] } },
    },
  );

  const ports = {
    gateway: resolvePort(
      env,
      "MEMEX_GATEWAY_PORT",
      Number(localDbConfig.api?.port ?? DEFAULT_PORTS.gateway),
      portOffset,
    ),
    postgres: resolvePort(
      env,
      "POSTGRES_PORT",
      Number(localDbConfig.db?.port ?? DEFAULT_PORTS.postgres),
      portOffset,
    ),
    rest: resolvePort(env, "PGRST_SERVER_PORT", DEFAULT_PORTS.rest, portOffset),
    restAdmin: resolvePort(
      env,
      "PGRST_ADMIN_SERVER_PORT",
      DEFAULT_PORTS.restAdmin,
      portOffset,
    ),
    realtime: resolvePort(
      env,
      "REALTIME_PORT",
      DEFAULT_PORTS.realtime,
      portOffset,
    ),
    realtimeInternal: resolvePort(
      env,
      "REALTIME_INTERNAL_PORT",
      DEFAULT_PORTS.realtimeInternal,
      portOffset,
    ),
    qdrant: resolvePort(env, "QDRANT_PORT", DEFAULT_PORTS.qdrant, portOffset),
    qdrantGrpc: resolvePort(
      env,
      "QDRANT_GRPC_PORT",
      DEFAULT_PORTS.qdrantGrpc,
      portOffset,
    ),
    auth: resolvePort(env, "MEMEX_AUTH_PORT", DEFAULT_PORTS.auth, portOffset),
    objectStorage: resolvePort(
      env,
      "MEMEX_OBJECT_STORAGE_PORT",
      DEFAULT_PORTS.objectStorage,
      portOffset,
    ),
    storageGateway: resolvePort(
      env,
      "MEMEX_STORAGE_GATEWAY_PORT",
      DEFAULT_PORTS.storageGateway,
      portOffset,
    ),
    functionsAlwaysOn: resolvePort(
      env,
      "MEMEX_FUNCTIONS_ALWAYS_ON_PORT",
      DEFAULT_PORTS.functionsAlwaysOn,
      portOffset,
    ),
    functionsServerless: resolvePort(
      env,
      "MEMEX_FUNCTIONS_SERVERLESS_PORT",
      DEFAULT_PORTS.functionsServerless,
      portOffset,
    ),
    workers: resolvePort(
      env,
      "MEMEX_WORKERS_PORT",
      DEFAULT_PORTS.workers,
      portOffset,
    ),
    providerRuntime: resolvePort(
      env,
      "MEMEX_PROVIDER_RUNTIME_PORT",
      DEFAULT_PORTS.providerRuntime,
      portOffset,
    ),
    publicGateway: resolvePort(
      env,
      "MEMEX_PUBLIC_GATEWAY_PORT",
      DEFAULT_PORTS.publicGateway,
      portOffset,
    ),
    server: resolvePort(
      env,
      env.MEMEX_SERVER_PORT?.trim()
        ? "MEMEX_SERVER_PORT"
        : "MEMEX_CORE_SERVER_PORT",
      DEFAULT_PORTS.server,
      portOffset,
    ),
  };

  return { localDbConfig, portOffset, ports };
});
