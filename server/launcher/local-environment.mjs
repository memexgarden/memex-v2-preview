import { Effect } from "effect";
import { io, guarded } from "./io.mjs";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { instanceAuthKey } from "../services/railway/auth/credential.mjs";
import { signProjectJwt } from "./service-access.mjs";

export const OAUTH_PROVIDER_KEYS = [
  ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
  ["TWITTER_CLIENT_ID", "TWITTER_CLIENT_SECRET"],
  ["FACEBOOK_CLIENT_ID", "FACEBOOK_CLIENT_SECRET"],
  ["APPLE_CLIENT_ID", "APPLE_CLIENT_SECRET"],
  [
    "PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_ID",
    "PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_SECRET",
  ],
  [
    "PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_ID",
    "PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_SECRET",
  ],
  [
    "PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_ID",
    "PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_SECRET",
  ],
];

export const privateWrite = Effect.fnUntraced(function* (filename, content) {
  yield* io(() =>
    mkdir(path.dirname(filename), { recursive: true, mode: 0o700 }),
  );
  yield* io(() => writeFile(filename, content, { mode: 0o600 }));
});

export const readJson = Effect.fnUntraced(function* (
  filename,
  fallback = null,
) {
  try {
    return JSON.parse(yield* guarded(io(() => readFile(filename, "utf8"))));
  } catch (error) {
    if (error && typeof error === "object" && error.code === "ENOENT") {
      return fallback;
    }
    return yield* Effect.fail(error);
  }
});

export function createFreshCredentials() {
  const jwtSecret = randomBytes(32).toString("hex");
  return {
    jwtSecret,
    anonKey: signProjectJwt(jwtSecret, "anon"),
    serviceKey: signProjectJwt(jwtSecret, "service_role"),
    publishableKey: `mx_publishable_${randomBytes(24).toString("base64url")}`,
    secretKey: `mx_secret_${randomBytes(24).toString("base64url")}`,
    storageGatewaySecret: randomBytes(32).toString("hex"),
    authGatewaySecret: randomBytes(32).toString("hex"),
    databasePassword: "postgres",
    realtimeSecret: randomBytes(32).toString("hex"),
    realtimeEncryptionKey: randomBytes(8).toString("hex"),
    qdrantApiKey: randomBytes(32).toString("hex"),
    backgroundWorkerServiceToken: randomBytes(32).toString("hex"),
    mediaTranscriptionServiceToken: randomBytes(32).toString("hex"),
    // versitygw frontend root credentials (override via MEMEX_OBJECT_STORAGE_*).
    objectStorageAccessKeyId: `GK${randomBytes(12).toString("hex")}`,
    objectStorageSecretAccessKey: randomBytes(32).toString("hex"),
  };
}

function ensureCredentialCompleteness(credentials) {
  let changed = false;
  if (!credentials.publishableKey?.startsWith("mx_publishable_")) {
    credentials.publishableKey = `mx_publishable_${randomBytes(24).toString("base64url")}`;
    changed = true;
  }
  if (!credentials.secretKey?.startsWith("mx_secret_")) {
    credentials.secretKey = `mx_secret_${randomBytes(24).toString("base64url")}`;
    changed = true;
  }
  if (
    typeof credentials.storageGatewaySecret !== "string" ||
    credentials.storageGatewaySecret.length < 32
  ) {
    credentials.storageGatewaySecret = randomBytes(32).toString("hex");
    changed = true;
  }
  if (
    typeof credentials.authGatewaySecret !== "string" ||
    credentials.authGatewaySecret.length < 32
  ) {
    credentials.authGatewaySecret = randomBytes(32).toString("hex");
    changed = true;
  }
  if (
    typeof credentials.qdrantApiKey !== "string" ||
    credentials.qdrantApiKey.length < 24
  ) {
    credentials.qdrantApiKey = randomBytes(32).toString("hex");
    changed = true;
  }
  if (
    typeof credentials.backgroundWorkerServiceToken !== "string" ||
    credentials.backgroundWorkerServiceToken.length < 24
  ) {
    credentials.backgroundWorkerServiceToken = randomBytes(32).toString("hex");
    changed = true;
  }
  if (
    typeof credentials.mediaTranscriptionServiceToken !== "string" ||
    credentials.mediaTranscriptionServiceToken.length < 24
  ) {
    credentials.mediaTranscriptionServiceToken =
      randomBytes(32).toString("hex");
    changed = true;
  }
  if (
    typeof credentials.realtimeEncryptionKey !== "string" ||
    credentials.realtimeEncryptionKey.length !== 16
  ) {
    credentials.realtimeEncryptionKey = randomBytes(8).toString("hex");
    changed = true;
  }
  if (!credentials.objectStorageAccessKeyId) {
    credentials.objectStorageAccessKeyId = `GK${randomBytes(12).toString("hex")}`;
    credentials.objectStorageSecretAccessKey = randomBytes(32).toString("hex");
    changed = true;
  }
  return changed;
}

export function dedupeCsv(values) {
  return [
    ...new Set(
      values
        .flatMap((value) => (typeof value === "string" ? value.split(",") : []))
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ].join(",");
}

function formatEnvValue(value) {
  const str = String(value ?? "");
  if (str === "") return "";
  if (/[\s#"'\\]/.test(str)) {
    return JSON.stringify(str);
  }
  return str;
}

export function extractCredentialsFromEnv(env) {
  const jwtSecret =
    env.JWT_SECRET?.trim() || env.MEMEX_JWT_SECRET?.trim() || "";
  return {
    jwtSecret,
    anonKey: env.ANON_KEY?.trim() || env.MEMEX_ANON_KEY?.trim() || "",
    serviceKey:
      env.SERVICE_ROLE_KEY?.trim() || env.MEMEX_SERVICE_ROLE_KEY?.trim() || "",
    publishableKey: env.MEMEX_PUBLISHABLE_KEY?.trim() || "",
    secretKey: env.MEMEX_SECRET_KEY?.trim() || "",
    storageGatewaySecret:
      env.MEMEX_STORAGE_GATEWAY_SECRET?.trim() ||
      env.STORAGE_GATEWAY_SECRET?.trim() ||
      "",
    authGatewaySecret: env.MEMEX_AUTH_GATEWAY_SECRET?.trim() || "",
    databasePassword: env.POSTGRES_PASSWORD?.trim() || "postgres",
    realtimeSecret: env.SECRET_KEY_BASE?.trim() || "",
    realtimeEncryptionKey:
      env.DB_ENC_KEY?.trim() || env.REALTIME_DB_ENC_KEY?.trim() || "",
    qdrantApiKey:
      env.QDRANT_API_KEY?.trim() || env.QDRANT__SERVICE__API_KEY?.trim() || "",
    backgroundWorkerServiceToken:
      env.BACKGROUND_WORKER_SERVICE_TOKEN?.trim() || "",
    mediaTranscriptionServiceToken:
      env.MEDIA_TRANSCRIPTION_SERVICE_TOKEN?.trim() || "",
    objectStorageAccessKeyId:
      env.MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID?.trim() ||
      env.MEMEX_S3_ACCESS_KEY_ID?.trim() ||
      "",
    objectStorageSecretAccessKey:
      env.MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY?.trim() ||
      env.MEMEX_S3_SECRET_ACCESS_KEY?.trim() ||
      "",
  };
}

export const readReleaseVersion = Effect.fnUntraced(function* (repoRoot) {
  const release = yield* readJson(
    path.join(repoRoot, "config/release-version.json"),
    null,
  );
  const version =
    typeof release?.version === "string" ? release.version.trim() : "";
  return /^\d+\.\d+\.\d+$/.test(version) ? version : "2026.8.8";
});

function renderDefaultLocalEnvFile({
  credentials,
  releaseVersion,
  migratedFromCredentialsJson = false,
}) {
  const betterAuthSecret = instanceAuthKey(
    credentials.jwtSecret,
    "session-signing",
  );
  const authDatabasePassword = instanceAuthKey(
    credentials.jwtSecret,
    "postgres-login",
  );
  const restDatabasePassword = instanceAuthKey(
    credentials.jwtSecret,
    "authenticator-login",
  );
  const kv = (key, value) => `${key}=${formatEnvValue(value)}`;

  return [
    "# Memex local launcher environment (same key layout as self-hosted .env).",
    ...(migratedFromCredentialsJson
      ? [
          "# Migrated once from state/credentials.json; state/credentials.json can be removed.",
        ]
      : ["# Generated automatically on first local start."]),
    "",
    "# Loopback host/port overrides (left commented so --port-offset works dynamically).",
    "# HOST=127.0.0.1",
    "# PORT=3210",
    "",
    kv("MEMEX_INSTANCE_ID", randomUUID()),
    kv("MEMEX_INSTANCE_NAME", "Memex Local"),
    "# MEMEX_PUBLIC_ORIGIN=http://localhost:8787",
    "# MEMEX_MCP_AUTH_URL=http://localhost:8787/auth",
    kv("MEMEX_SERVER_VERSION", releaseVersion),
    kv("MEMEX_MIN_EXTENSION_VERSION", releaseVersion),
    kv("MEMEX_RECOMMENDED_EXTENSION_VERSION", releaseVersion),
    kv("MEMEX_COMPATIBILITY_RECORD_ID", `${releaseVersion}:protocol-1`),
    "# MEMEX_UPDATE_HELP_URL=",
    "",
    "# Database, JWT signing, and gateway API keys.",
    kv("POSTGRES_DB", "postgres"),
    kv("POSTGRES_USER", "postgres"),
    kv("POSTGRES_PASSWORD", credentials.databasePassword),
    kv("JWT_SECRET", credentials.jwtSecret),
    kv("ANON_KEY", credentials.anonKey),
    kv("MEMEX_ANON_KEY", credentials.anonKey),
    kv("SERVICE_ROLE_KEY", credentials.serviceKey),
    kv("MEMEX_SERVICE_ROLE_KEY", credentials.serviceKey),
    kv("MEMEX_PUBLISHABLE_KEY", credentials.publishableKey),
    kv("MEMEX_SECRET_KEY", credentials.secretKey),
    kv("ANON_KEY_ASYMMETRIC", credentials.anonKey),
    kv("SERVICE_ROLE_KEY_ASYMMETRIC", credentials.serviceKey),
    "",
    "# Internal service URLs (derived from ports/--port-offset unless uncommented).",
    "# MEMEX_API_URL=http://127.0.0.1:54321",
    "# MEMEX_INTERNAL_REST_URL=http://127.0.0.1:54321",
    "# MEMEX_INTERNAL_STORAGE_URL=http://127.0.0.1:8083",
    "# REALTIME_ORIGIN=http://127.0.0.1:4000",
    "# ALWAYS_ON_FUNCTIONS_ORIGIN=http://127.0.0.1:18081",
    "# SERVERLESS_FUNCTIONS_ORIGIN=http://127.0.0.1:8085",
    "# AUTH_ORIGIN=http://127.0.0.1:9999",
    "# MEMEX_PUBLIC_API_URL=http://localhost:8787",
    "# PROVIDER_RUNTIME_URL=http://127.0.0.1:18084",
    "# MEMEX_TRANSCRIPTION_RUNTIME_URL=http://127.0.0.1:8082",
    kv("MEMEX_MODEL_ORIGIN", "https://huggingface.co"),
    "# MEMEX_WEB_ROOT=",
    "",
    "# Qdrant vector search (internal loopback HTTP, matching self-hosted).",
    "# QDRANT_URL=http://127.0.0.1:6333",
    kv("QDRANT_PRIVATE_HTTP_HOST", "127.0.0.1"),
    kv("QDRANT_API_KEY", credentials.qdrantApiKey),
    "# QDRANT_READ_API_KEY=",
    kv("QDRANT_COLLECTION", "memex_search_v1"),
    kv("QDRANT_SYNC_ENABLED", "true"),
    "",
    "# Core auth, storage-gateway, realtime, and worker credentials.",
    kv("MEMEX_AUTH_MODE", "serve"),
    kv("BETTER_AUTH_SECRET", betterAuthSecret),
    kv("MEMEX_AUTH_GATEWAY_SECRET", credentials.authGatewaySecret),
    kv("MEMEX_STORAGE_GATEWAY_SECRET", credentials.storageGatewaySecret),
    kv("MEMEX_STORAGE_WRITES_PAUSED", "0"),
    kv("MEMEX_AUTH_DATABASE_PASSWORD", authDatabasePassword),
    kv("MEMEX_REST_DATABASE_PASSWORD", restDatabasePassword),
    kv("SECRET_KEY_BASE", credentials.realtimeSecret),
    kv("REALTIME_DB_ENC_KEY", credentials.realtimeEncryptionKey),
    kv(
      "BACKGROUND_WORKER_SERVICE_TOKEN",
      credentials.backgroundWorkerServiceToken,
    ),
    kv(
      "MEDIA_TRANSCRIPTION_SERVICE_TOKEN",
      credentials.mediaTranscriptionServiceToken,
    ),
    "",
    "# Object storage (bundled VersityGW).",
    "# MEMEX_S3_ENDPOINT=http://127.0.0.1:7070",
    kv("MEMEX_S3_REGION", "us-east-1"),
    kv("MEMEX_S3_BUCKET", "memex"),
    kv("MEMEX_S3_ACCESS_KEY_ID", credentials.objectStorageAccessKeyId),
    kv("MEMEX_S3_SECRET_ACCESS_KEY", credentials.objectStorageSecretAccessKey),
    kv("MEMEX_S3_FORCE_PATH_STYLE", "true"),
    kv(
      "MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID",
      credentials.objectStorageAccessKeyId,
    ),
    kv(
      "MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY",
      credentials.objectStorageSecretAccessKey,
    ),
    "",
    "# Auth & feature flags.",
    kv("MEMEX_EMAIL_AUTH_ENABLED", "true"),
    "MEMEX_OAUTH_PROVIDERS=",
    "GOOGLE_CLIENT_ID=",
    "GOOGLE_CLIENT_SECRET=",
    "GITHUB_CLIENT_ID=",
    "GITHUB_CLIENT_SECRET=",
    "APPLE_CLIENT_ID=",
    "APPLE_CLIENT_SECRET=",
    "TWITTER_CLIENT_ID=",
    "TWITTER_CLIENT_SECRET=",
    "FACEBOOK_CLIENT_ID=",
    "FACEBOOK_CLIENT_SECRET=",
    "MEMEX_AUTH_REDIRECT_URLS=",
    kv("MEMEX_AI_CHAT_ENABLED", "false"),
    kv("MEMEX_MEDIA_TRANSCRIPTION_ENABLED", "false"),
    "MEMEX_ADMIN_EMAILS=",
    "# MEMEX_STATE_ROOT=",
    "",
    "# Release metadata.",
    "# MEMEX_RELEASE_MANIFEST_URL=https://releases.memex.garden/self-hosted/stable.json",
    "# MEMEX_RELEASE_PUBLIC_KEY_FILE=",
    "# MEMEX_RELEASE_KEY_ID=memex-release-v1",
    kv("MEMEX_RELEASE_CHANNEL", "stable"),
    kv("MEMEX_SCHEMA_VERSION", "0"),
    "",
    "# Social-content acquisition.",
    kv("MEMEX_SOCIAL_PROVIDER_MODE", "disabled"),
    kv(
      "MEMEX_SOCIAL_PROVIDER_OPERATIONS",
      "youtube-transcript,youtube-video,x-post,x-profile,instagram-post,instagram-profile,tiktok-post",
    ),
    kv("MEMEX_SOCIAL_PROVIDER_TIMEOUT_MS", "20000"),
    "SOCIALCRAWL_API_KEY=",
    kv("SOCIALCRAWL_BASE_URL", "https://www.socialcrawl.dev"),
    "# MEMEX_SOCIAL_RAPIDAPI_HOST=",
    "",
    "# Extensions, CORS, and body limits.",
    kv("MEMEX_EXTENSION_IDS", "jafcdndekgfbdajgmkiogbjackacckdp"),
    "MEMEX_CORS_ALLOWED_ORIGINS=",
    kv("MEMEX_MAX_REQUEST_BODY_BYTES", "26214400"),
    "",
  ].join("\n");
}

export const ensureLocalEnvFile = Effect.fnUntraced(function* ({
  envFilePath,
  stateDir,
  repoRoot,
}) {
  if (existsSync(envFilePath)) return false;
  const legacyCredentialsFile = path.join(stateDir, "credentials.json");
  const legacyCredentials = yield* readJson(legacyCredentialsFile, null);
  const migratedFromCredentialsJson = Boolean(
    legacyCredentials && typeof legacyCredentials === "object",
  );
  const credentials = migratedFromCredentialsJson
    ? { ...legacyCredentials }
    : createFreshCredentials();
  if (migratedFromCredentialsJson) {
    ensureCredentialCompleteness(credentials);
  }
  const releaseVersion = yield* readReleaseVersion(repoRoot);
  const content = renderDefaultLocalEnvFile({
    credentials,
    releaseVersion,
    migratedFromCredentialsJson,
  });
  yield* privateWrite(envFilePath, content);
  return true;
});
