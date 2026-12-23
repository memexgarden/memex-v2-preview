import { Effect } from "effect";
import { io } from "./io.mjs";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { instanceAuthKey } from "../services/railway/auth/credential.mjs";
import { parseEnvFile } from "./storage-environment.mjs";
import { resolveObjectStorageConfig } from "./object-storage-config.mjs";
import { stateDirs } from "./state-dirs.mjs";
import {
  serviceAccess,
  signProjectJwt,
  withoutInstallationAccess,
} from "./service-access.mjs";
import {
  ensureLocalEnvFile,
  extractCredentialsFromEnv,
  dedupeCsv,
  OAUTH_PROVIDER_KEYS,
  readReleaseVersion,
} from "./local-environment.mjs";
import { resolveLauncherPorts } from "./launcher-ports.mjs";
export {
  privateWrite,
  readJson,
  createFreshCredentials,
} from "./local-environment.mjs";

export { parseEnvFile, signProjectJwt };

const launcherDir = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(launcherDir, "../..");

function resolveNodeBin(env = process.env) {
  if (env.MEMEX_NODE_BIN?.trim()) return env.MEMEX_NODE_BIN.trim();
  const currentMajor = Number(process.versions.node.split(".")[0]);
  if (currentMajor >= 24) return process.execPath;
  // Prefer an installed Node 24 binary if present alongside an older default node.
  const candidates = [
    env.NVM_DIR
      ? path.join(env.NVM_DIR, "versions/node/v24.18.0/bin/node")
      : null,
    env.HOME
      ? path.join(env.HOME, ".nvm/versions/node/v24.18.0/bin/node")
      : null,
    "/opt/homebrew/opt/node@24/bin/node",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return process.execPath;
}

export const loadLauncherConfigEffect = Effect.fnUntraced(function* (
  options = {},
) {
  const repoRoot = path.resolve(
    options.repoRoot ?? process.env.MEMEX_REPO_ROOT ?? defaultRepoRoot,
  );
  const mode =
    options.mode ??
    process.env.MEMEX_LAUNCHER_MODE ??
    (process.env.RAILWAY_SERVICE_ID ? "railway" : "local");
  if (!["local", "self-hosted", "railway"].includes(mode)) {
    return yield* Effect.fail(
      new Error(
        `Unsupported MEMEX_LAUNCHER_MODE "${mode}". Expected local, self-hosted, or railway.`,
      ),
    );
  }

  const homeDir = path.resolve(
    options.homeDir ??
      process.env.MEMEX_LAUNCHER_HOME ??
      (mode === "local"
        ? path.join(repoRoot, ".cache/native-backend")
        : "/var/lib/memex"),
  );
  const cacheDir = path.resolve(
    options.cacheDir ??
      process.env.MEMEX_LAUNCHER_CACHE_DIR ??
      path.join(homeDir, "programs"),
  );
  const dataDir = path.resolve(
    options.dataDir ??
      process.env.MEMEX_LAUNCHER_DATA_DIR ??
      path.join(homeDir, "data"),
  );
  const stateDir = path.resolve(
    options.stateDir ??
      process.env.MEMEX_LAUNCHER_STATE_DIR ??
      path.join(homeDir, "state"),
  );

  const hasExplicitEnvFile = Boolean(
    options.envFile ?? process.env.MEMEX_ENV_FILE,
  );
  const envFilePath =
    options.envFile ??
    process.env.MEMEX_ENV_FILE ??
    (mode === "railway" ? null : path.join(homeDir, ".env"));
  if (
    mode === "local" &&
    !hasExplicitEnvFile &&
    envFilePath &&
    !existsSync(envFilePath)
  ) {
    yield* ensureLocalEnvFile({ envFilePath, stateDir, repoRoot });
  }
  const fileEnv =
    envFilePath && existsSync(envFilePath)
      ? parseEnvFile(yield* io(() => readFile(envFilePath, "utf8")))
      : {};
  const env = { ...fileEnv, ...process.env };

  const { localDbConfig, portOffset, ports } = yield* resolveLauncherPorts({
    repoRoot,
    env,
    portOffsetOverride: options.portOffset,
  });

  const credentials = extractCredentialsFromEnv(env);

  const pgHost = env.POSTGRES_HOST?.trim() || "127.0.0.1";
  const pgDatabase = env.POSTGRES_DB?.trim() || "postgres";
  const pgUser = env.POSTGRES_USER?.trim() || "postgres";
  const superuserDatabaseUrl =
    env.MEMEX_DATABASE_URL?.trim() ||
    `postgresql://${encodeURIComponent(pgUser)}:${encodeURIComponent(credentials.databasePassword)}@${pgHost}:${ports.postgres}/${pgDatabase}?connect_timeout=5`;

  const restDatabasePassword =
    env.MEMEX_REST_DATABASE_PASSWORD?.trim() ||
    (credentials.jwtSecret
      ? instanceAuthKey(credentials.jwtSecret, "authenticator-login")
      : "");

  const apiOrigin =
    env.MEMEX_API_URL?.trim() || `http://127.0.0.1:${ports.gateway}`;
  const publicOrigin =
    env.MEMEX_PUBLIC_ORIGIN?.trim() ||
    `http://localhost:${ports.publicGateway}`;
  const authOrigin =
    env.AUTH_ORIGIN?.trim() || `http://127.0.0.1:${ports.auth}`;
  const storageOrigin =
    env.STORAGE_ORIGIN?.trim() || `http://127.0.0.1:${ports.storageGateway}`;
  const alwaysOnFunctionsOrigin =
    env.ALWAYS_ON_FUNCTIONS_ORIGIN?.trim() ||
    `http://127.0.0.1:${ports.functionsAlwaysOn}`;
  const serverlessFunctionsOrigin =
    env.SERVERLESS_FUNCTIONS_ORIGIN?.trim() ||
    `http://127.0.0.1:${ports.functionsServerless}`;
  const workersOrigin =
    env.BACKGROUND_WORKERS_URL?.trim() || `http://127.0.0.1:${ports.workers}`;
  const providerOrigin =
    env.PROVIDER_RUNTIME_URL?.trim() ||
    `http://127.0.0.1:${ports.providerRuntime}`;
  const serverOrigin =
    env.MEMEX_SERVER_ORIGIN?.trim() || `http://127.0.0.1:${ports.server}`;
  const qdrantUseTls = (env.MEMEX_QDRANT_TLS ?? "false") === "true";
  const qdrantUrl =
    env.QDRANT_URL?.trim() ||
    `${qdrantUseTls ? "https" : "http"}://127.0.0.1:${ports.qdrant}`;

  const qdrantTlsDir = path.join(dataDir, "qdrant-tls");
  const qdrantCertPath = path.join(qdrantTlsDir, "cert.pem");
  const qdrantKeyPath = path.join(qdrantTlsDir, "key.pem");

  // MEMEX_LAUNCHER_ISOLATED_ENV=true makes local defaults skip repository
  // env files. The launcher still overlays its process environment on the
  // stack's own .env, and services still inherit process variables.
  const isolatedEnv =
    mode === "local" && env.MEMEX_LAUNCHER_ISOLATED_ENV?.trim() === "true";
  let localDefaults = {};
  if (mode === "local") {
    const localEnvScript = path.join(
      repoRoot,
      "scripts/dev/local-functions-env.mjs",
    );
    if (existsSync(localEnvScript)) {
      const { createLocalFunctionsEnvironment } = yield* io(
        () => import(localEnvScript),
      );
      localDefaults = yield* io(() =>
        createLocalFunctionsEnvironment({
          statusEnv: {
            API_URL: apiOrigin,
            ANON_KEY: credentials.anonKey,
            SERVICE_ROLE_KEY: credentials.serviceKey,
          },
          overrides: {},
          ...(isolatedEnv
            ? { sourcePaths: [], processEnvironment: fileEnv }
            : {}),
        }),
      );
    }
  }

  const webPort = env.MEMEX_WEB_PORT?.trim() || "3002";
  const webAppOrigin =
    env.MEMEX_WEB_APP_ORIGIN?.trim() || `http://localhost:${webPort}`;

  const corsOrigins = dedupeCsv([
    publicOrigin,
    `http://localhost:${ports.publicGateway}`,
    `http://127.0.0.1:${ports.publicGateway}`,
    webAppOrigin,
    `http://localhost:${webPort}`,
    `http://127.0.0.1:${webPort}`,
    `http://localhost:${ports.gateway}`,
    `http://127.0.0.1:${ports.gateway}`,
    env.MEMEX_CORS_ALLOWED_ORIGINS || "",
  ]);
  const redirectUrls = dedupeCsv([
    ...(localDbConfig.auth?.additional_redirect_urls || []),
    `${webAppOrigin}/**`,
    `http://localhost:${webPort}/**`,
    `http://127.0.0.1:${webPort}/**`,
    `http://localhost:${ports.publicGateway}/**`,
    `http://127.0.0.1:${ports.publicGateway}/**`,
    env.MEMEX_AUTH_REDIRECT_URLS || "",
  ]);

  const oauthEnv = {};
  for (const [idKey, secretKey] of OAUTH_PROVIDER_KEYS) {
    const clientId = (env[idKey] || localDefaults[idKey] || "").trim();
    const clientSecret = (
      env[secretKey] ||
      localDefaults[secretKey] ||
      ""
    ).trim();
    if (clientId && clientSecret) {
      oauthEnv[idKey] = clientId;
      oauthEnv[secretKey] = clientSecret;
    }
  }

  const backgroundWorkerServiceToken =
    env.BACKGROUND_WORKER_SERVICE_TOKEN?.trim() ||
    localDefaults.BACKGROUND_WORKER_SERVICE_TOKEN?.trim() ||
    credentials.backgroundWorkerServiceToken ||
    "";

  const objectStorage = resolveObjectStorageConfig(env, {
    dataDir,
    ports,
    credentials,
  });

  const releaseVersion = yield* readReleaseVersion(repoRoot);
  const fileEnvForRuntime = Object.fromEntries(
    Object.entries(fileEnv).filter(
      ([key, value]) =>
        key !== "MEMEX_IDLE_SLEEP_MINUTES" &&
        key !== "MEMEX_REALTIME_IDLE_SLEEP_MINUTES" &&
        value !== "",
    ),
  );

  const sharedRuntimeEnv = {
    ...withoutInstallationAccess(fileEnvForRuntime),
    ...withoutInstallationAccess(localDefaults),
    ...(mode === "self-hosted" && envFilePath
      ? {
          MEMEX_STORAGE_SETTINGS_REVISION:
            env.MEMEX_STORAGE_SETTINGS_REVISION || "",
        }
      : {}),
    MEMEX_OBJECT_STORAGE_BACKEND: objectStorage.backend,
    NODE_ENV: mode === "local" ? "development" : "production",
    ...(env.MEMEX_INSTANCE_ID?.trim()
      ? { MEMEX_INSTANCE_ID: env.MEMEX_INSTANCE_ID.trim() }
      : {}),
    MEMEX_INSTANCE_NAME: env.MEMEX_INSTANCE_NAME?.trim() || "Memex",
    MEMEX_SERVER_VERSION: env.MEMEX_SERVER_VERSION?.trim() || releaseVersion,
    MEMEX_MIN_EXTENSION_VERSION:
      env.MEMEX_MIN_EXTENSION_VERSION?.trim() || releaseVersion,
    MEMEX_RECOMMENDED_EXTENSION_VERSION:
      env.MEMEX_RECOMMENDED_EXTENSION_VERSION?.trim() || releaseVersion,
    MEMEX_COMPATIBILITY_RECORD_ID:
      env.MEMEX_COMPATIBILITY_RECORD_ID?.trim() ||
      `${releaseVersion}:protocol-1`,
    MEMEX_STATE_ROOT: env.MEMEX_STATE_ROOT?.trim() || stateDir,
    MEMEX_MODEL_ORIGIN:
      env.MEMEX_MODEL_ORIGIN?.trim() || "https://huggingface.co",
    MEMEX_API_URL: apiOrigin,
    LOCAL_MEMEX_URL: apiOrigin,
    MEMEX_PUBLIC_ORIGIN: publicOrigin,
    MEMEX_PUBLIC_API_URL: publicOrigin,
    PUBLIC_FUNCTIONS_URL: `${publicOrigin}/api/v1/functions`,
    MEMEX_MCP_AUTH_URL: `${publicOrigin}/auth`,
    MEMEX_FUNCTIONS_URL:
      env.MEMEX_FUNCTIONS_URL?.trim() || `${publicOrigin}/api/v1/functions`,
    AUTH_ORIGIN: authOrigin,
    REST_ORIGIN: apiOrigin,
    REALTIME_ORIGIN: apiOrigin,
    MEMEX_INTERNAL_REST_URL: apiOrigin,
    STORAGE_ORIGIN: storageOrigin,
    MEMEX_INTERNAL_STORAGE_URL: storageOrigin,
    ALWAYS_ON_FUNCTIONS_ORIGIN: alwaysOnFunctionsOrigin,
    SERVERLESS_FUNCTIONS_ORIGIN: serverlessFunctionsOrigin,
    MEMEX_STORAGE_GATEWAY_SECRET: credentials.storageGatewaySecret,
    MEMEX_ANON_KEY: credentials.anonKey,
    MEMEX_PUBLISHABLE_KEY: credentials.anonKey,
    MEMEX_PUBLISHABLE_KEYS: JSON.stringify({
      opaque: credentials.publishableKey,
    }),
    ANON_KEY: credentials.anonKey,
    LOCAL_ANON_KEY: credentials.anonKey,
    BACKGROUND_WORKERS_URL: workersOrigin,
    BACKGROUND_WORKER_SERVICE_TOKEN: backgroundWorkerServiceToken,
    PROVIDER_RUNTIME_URL: providerOrigin,
    MEMEX_TRANSCRIPTION_RUNTIME_URL:
      env.MEMEX_TRANSCRIPTION_RUNTIME_URL?.trim() || workersOrigin,
    QDRANT_URL: qdrantUrl,
    QDRANT_PRIVATE_HTTP_HOST:
      env.QDRANT_PRIVATE_HTTP_HOST?.trim() || "127.0.0.1",
    QDRANT_API_KEY: credentials.qdrantApiKey,
    QDRANT_COLLECTION: env.QDRANT_COLLECTION?.trim() || "memex_search_v1",
    QDRANT_NAMED_ENTITIES_COLLECTION:
      env.QDRANT_NAMED_ENTITIES_COLLECTION?.trim() || "memex_named_entities_v1",
    QDRANT_SYNC_ENABLED: env.QDRANT_SYNC_ENABLED?.trim() || "true",
    ...(qdrantUseTls ? { NODE_EXTRA_CA_CERTS: qdrantCertPath } : {}),
    MEDIA_TRANSCRIPTION_SERVICE_URL: `${workersOrigin}/transcribe`,
    TWITTER_TRANSCRIPTION_SERVICE_URL: `${workersOrigin}/transcribe`,
    MEDIA_TRANSCRIPTION_WORKER_URL: workersOrigin,
    MEDIA_TRANSCRIPTION_SERVICE_TOKEN:
      env.MEDIA_TRANSCRIPTION_SERVICE_TOKEN?.trim() ||
      credentials.mediaTranscriptionServiceToken,
  };

  // Never derive installation credentials inside a Railway runtime container.
  const access =
    !credentials.jwtSecret || !credentials.serviceKey
      ? {}
      : serviceAccess(
          {
            ...env,
            JWT_SECRET: credentials.jwtSecret,
            SERVICE_ROLE_KEY: credentials.serviceKey,
          },
          superuserDatabaseUrl,
          { combined: true },
        );

  return {
    access,
    mode,
    isolatedEnv,
    serviceEnvOnly: options.serviceEnvOnly === true,
    repoRoot,
    homeDir,
    envFilePath,
    cacheDir,
    dataDir,
    stateDir,
    pgDataDir: path.join(dataDir, "postgres", "pgdata"),
    ...stateDirs(stateDir),
    qdrantDataDir: path.join(dataDir, "qdrant"),
    qdrantTlsDir,
    qdrantCertPath,
    qdrantKeyPath,
    qdrantUseTls,
    providerStateDir: path.join(dataDir, "provider-auth"),
    nodeBin: resolveNodeBin(env),
    portOffset,
    ports,
    env,
    localDbConfig,
    credentials,
    backgroundWorkerServiceToken,
    pgHost,
    pgDatabase,
    pgUser,
    superuserDatabaseUrl,
    restDatabasePassword,
    apiOrigin,
    publicOrigin,
    authOrigin,
    storageOrigin,
    alwaysOnFunctionsOrigin,
    serverlessFunctionsOrigin,
    workersOrigin,
    providerOrigin,
    serverOrigin,
    qdrantUrl,
    corsOrigins,
    redirectUrls,
    oauthEnv,
    sharedRuntimeEnv,
    objectStorage,
    // storage-gateway always talks to versitygw via path-style S3.
    s3: {
      endpoint: objectStorage.endpoint,
      region: objectStorage.region,
      bucket: objectStorage.bucket,
      accessKeyId: objectStorage.accessKeyId,
      secretAccessKey: objectStorage.secretAccessKey,
      forcePathStyle: "true",
    },
  };
});
export function loadLauncherConfig(options) {
  return Effect.runPromise(loadLauncherConfigEffect(options));
}

export const localDevelopmentEnvironmentEffect = Effect.fnUntraced(function* (
  options = {},
) {
  const repoRoot = path.resolve(options.repoRoot ?? defaultRepoRoot);
  const homeDir = path.resolve(
    options.homeDir ??
      process.env.MEMEX_LAUNCHER_HOME?.trim() ??
      path.join(repoRoot, ".cache/native-backend"),
  );
  const dataDir = path.resolve(
    options.dataDir ??
      process.env.MEMEX_LAUNCHER_DATA_DIR?.trim() ??
      path.join(homeDir, "data"),
  );
  const envFilePath =
    options.envFile ?? process.env.MEMEX_ENV_FILE ?? path.join(homeDir, ".env");
  const fileEnv = existsSync(envFilePath)
    ? parseEnvFile(yield* io(() => readFile(envFilePath, "utf8")))
    : {};
  const env = { ...fileEnv, ...process.env };
  const credentials = extractCredentialsFromEnv(env);
  if (!credentials.anonKey || !credentials.serviceKey) {
    return yield* Effect.fail(
      new Error(
        `Start the local backend (\`pnpm dev:backend\`) before launching development processes. Expected credentials in ${envFilePath}.`,
      ),
    );
  }

  const { ports } = yield* resolveLauncherPorts({
    repoRoot,
    env,
    portOffsetOverride:
      options.portOffset ??
      env.MEMEX_LAUNCHER_PORT_OFFSET ??
      process.env.MEMEX_LOCAL_PORT_OFFSET,
  });
  const api = `http://127.0.0.1:${ports.gateway}`;
  const authOrigin = `http://127.0.0.1:${ports.auth}`;
  const storageOrigin = `http://127.0.0.1:${ports.storageGateway}`;
  const alwaysOnFunctionsOrigin = `http://127.0.0.1:${ports.functionsAlwaysOn}`;
  const serverlessFunctionsOrigin = `http://127.0.0.1:${ports.functionsServerless}`;
  const publicOrigin = `http://localhost:${ports.publicGateway}`;
  const qdrantUseTls = (env.MEMEX_QDRANT_TLS ?? "false") === "true";
  const qdrantUrl =
    env.QDRANT_URL?.trim() ||
    `${qdrantUseTls ? "https" : "http"}://127.0.0.1:${ports.qdrant}`;
  const qdrantCertPath = path.join(dataDir, "qdrant-tls", "cert.pem");

  return {
    MEMEX_API_URL: api,
    LOCAL_MEMEX_URL: api,
    VITE_MEMEX_URL: api,
    MEMEX_PUBLIC_ORIGIN: publicOrigin,
    VITE_MEMEX_PUBLIC_ORIGIN: publicOrigin,
    AUTH_ORIGIN: authOrigin,
    REST_ORIGIN: api,
    STORAGE_ORIGIN: storageOrigin,
    REALTIME_ORIGIN: api,
    ALWAYS_ON_FUNCTIONS_ORIGIN: alwaysOnFunctionsOrigin,
    SERVERLESS_FUNCTIONS_ORIGIN: serverlessFunctionsOrigin,
    MEMEX_INTERNAL_REST_URL: api,
    MEMEX_INTERNAL_STORAGE_URL: storageOrigin,
    ...(credentials.storageGatewaySecret
      ? { MEMEX_STORAGE_GATEWAY_SECRET: credentials.storageGatewaySecret }
      : {}),
    ...(credentials.authGatewaySecret
      ? { MEMEX_AUTH_GATEWAY_SECRET: credentials.authGatewaySecret }
      : {}),
    MEMEX_PUBLISHABLE_KEY: credentials.anonKey,
    MEMEX_ANON_KEY: credentials.anonKey,
    ANON_KEY: credentials.anonKey,
    LOCAL_ANON_KEY: credentials.anonKey,
    VITE_MEMEX_PUBLISHABLE_KEY: credentials.anonKey,
    MEMEX_SERVICE_ROLE_KEY: credentials.serviceKey,
    SERVICE_ROLE_KEY: credentials.serviceKey,
    LOCAL_SERVICE_ROLE_KEY: credentials.serviceKey,
    DATABASE_URL: `postgresql://postgres:${encodeURIComponent(credentials.databasePassword)}@127.0.0.1:${ports.postgres}/postgres`,
    PROVIDER_RUNTIME_URL: `http://127.0.0.1:${ports.providerRuntime}`,
    BACKGROUND_WORKERS_URL: `http://127.0.0.1:${ports.workers}`,
    MEMEX_TRANSCRIPTION_RUNTIME_URL: `http://127.0.0.1:${ports.workers}`,
    QDRANT_URL: qdrantUrl,
    QDRANT_API_KEY: credentials.qdrantApiKey,
    ...(qdrantUseTls && existsSync(qdrantCertPath)
      ? {
          NODE_EXTRA_CA_CERTS: qdrantCertPath,
        }
      : {}),
  };
});
export function localDevelopmentEnvironment(options) {
  return Effect.runPromise(localDevelopmentEnvironmentEffect(options));
}
