/* global process, URL */
// Writes the instance configuration for a new self-hosted Memex: secrets,
// release metadata, the public origin, local storage and default backups. No
// admin: the first person who opens /get-started claims the instance.
//
// Usage: node configure.mjs --env-path <path> --home <path> --install-root <path> [--url <origin>]
import { Effect } from "effect";
import { chmod, chown, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

import { changeEnvFile } from "../../../../server/launcher/env-file.mjs";
import { deriveInstanceCredentials } from "../../../../server/launcher/instance-credentials.mjs";
import { io } from "../../../../server/launcher/io.mjs";
import {
  buildObjectStorageEnvironment,
  parseEnvFile,
  updateEnvironment,
} from "../../../../server/launcher/storage-environment.mjs";
import { buildFeatureEnvironment } from "../../../../server/launcher/feature-environment.mjs";
import {
  loadPerformanceProfilesEffect,
  validatePerformanceValues,
} from "../../../../server/launcher/performance.mjs";

export const DEFAULT_PUBLIC_ORIGIN = "http://localhost:8088";
export const DEFAULT_INSTANCE_NAME = "My Memex";
export const DEFAULT_QDRANT_URL = "http://127.0.0.1:6333";
export const DEFAULT_QDRANT_PRIVATE_HTTP_HOST = "127.0.0.1";
export const DEFAULT_QDRANT_COLLECTION = "memex_search_v1";

export function parsePublicOrigin(value) {
  const origin = new URL(String(value ?? ""));
  const local = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(
    origin.hostname,
  );
  if (origin.protocol !== "https:" && !local) {
    throw new Error("Public instances require an HTTPS origin");
  }
  return { publicOrigin: origin.origin, local };
}

export function buildQdrantEnvironment(currentEnvironment = {}) {
  const { serviceSecrets } = deriveInstanceCredentials(currentEnvironment, {
    generateRoot: true,
    includeDatabasePassword: false,
  });
  return {
    QDRANT_URL: currentEnvironment.QDRANT_URL?.trim() || DEFAULT_QDRANT_URL,
    QDRANT_PRIVATE_HTTP_HOST:
      currentEnvironment.QDRANT_PRIVATE_HTTP_HOST?.trim() ||
      DEFAULT_QDRANT_PRIVATE_HTTP_HOST,
    QDRANT_API_KEY: serviceSecrets.QDRANT_API_KEY,
    QDRANT_READ_API_KEY: serviceSecrets.QDRANT_READ_API_KEY,
    QDRANT_COLLECTION:
      currentEnvironment.QDRANT_COLLECTION?.trim() || DEFAULT_QDRANT_COLLECTION,
    QDRANT_SYNC_ENABLED: "true",
  };
}

function releaseMetadata() {
  const optional = (name, fallback = "") =>
    process.env[name]?.trim() || fallback;

  const serverVersion = optional("MEMEX_SERVER_VERSION", "0.0.0");
  const minExtensionVersion = optional("MEMEX_MIN_EXTENSION_VERSION", "0.0.0");
  const maxExtensionVersion = optional(
    "MEMEX_MAX_EXTENSION_VERSION",
    "999.0.0",
  );
  const recommendedExtensionVersion = optional(
    "MEMEX_RECOMMENDED_EXTENSION_VERSION",
    "0.0.0",
  );
  const schemaVersion = optional("MEMEX_SCHEMA_VERSION", "0");
  const releaseManifestUrl = optional(
    "MEMEX_RELEASE_MANIFEST_URL",
    "https://releases.memex.garden/self-hosted/manifest.json",
  );
  const releaseKeyId = optional("MEMEX_RELEASE_KEY_ID", "memex-release-v1");

  for (const [name, value] of [
    ["server", serverVersion],
    ["minimum extension", minExtensionVersion],
    ["maximum extension", maxExtensionVersion],
    ["recommended extension", recommendedExtensionVersion],
  ]) {
    const parts = value.split(".");
    if (
      parts.length < 3 ||
      parts.length > 4 ||
      parts.some((part) => !/^\d+$/.test(part) || Number(part) > 65_535)
    ) {
      throw new Error(`Installer ${name} version is invalid`);
    }
  }
  if (!Number.isInteger(Number(schemaVersion)) || Number(schemaVersion) < 0) {
    throw new Error("Installer schema version is invalid");
  }
  void new URL(releaseManifestUrl);

  return {
    serverVersion,
    minExtensionVersion,
    maxExtensionVersion,
    recommendedExtensionVersion,
    schemaVersion,
    releaseManifestUrl,
    releaseKeyId,
  };
}

// The instance's database password, signing secret and project keys. Values
// already in the env file are kept, so a re-run never changes them.
export function buildInstanceSecrets(currentEnvironment = {}) {
  return deriveInstanceCredentials(currentEnvironment, {
    generateRoot: true,
    includeDatabasePassword: true,
  }).instanceSecrets;
}

// Writes the env file and the state folders. Secrets and the settings an
// admin chose later (admin email, instance name, sign-up providers, storage,
// SMTP) keep their current values on a re-run.
/** A new instance starts on the Normal preset, which Admin settings then show. */
const loadDefaultPerformance = Effect.fnUntraced(function* () {
  const profiles = yield* loadPerformanceProfilesEffect();
  const { settingValues, envVars } = validatePerformanceValues(
    Object.fromEntries(
      profiles.settings.map((setting) => [setting.id, setting.values.normal]),
    ),
    profiles,
  );
  return { version: profiles.version, settingValues, envVars };
});

const writeDefaultPerformance = Effect.fnUntraced(
  function* (stateRoot, defaultPerformance) {
    const filename = path.join(stateRoot, "performance-settings.json");
    const settings = {
      version: defaultPerformance.version,
      preset: "normal",
      values: defaultPerformance.settingValues,
      updatedAt: new Date().toISOString(),
      updatedBy: "setup",
    };
    yield* io(() =>
      writeFile(filename, `${JSON.stringify(settings, null, 2)}\n`, {
        mode: 0o600,
      }),
    );
    return filename;
  },
);

const writeConfigEffect = Effect.fnUntraced(function* (options) {
  const installRoot = path.resolve(options.installRoot);
  const envPath = path.resolve(options.envPath);
  const launcherHome = path.resolve(options.launcherHome);
  const stateRoot = path.resolve(
    options.stateRoot ?? path.join(launcherHome, "state"),
  );
  const webRoot = path.resolve(
    options.webRoot ?? path.join(installRoot, "dist/server/self-hosted/web"),
  );
  const { publicOrigin, local } = parsePublicOrigin(
    options.publicOrigin ?? DEFAULT_PUBLIC_ORIGIN,
  );
  const release = releaseMetadata();
  const rawUid = process.env.MEMEX_HOST_UID ?? process.getuid?.() ?? "";
  const rawGid = process.env.MEMEX_HOST_GID ?? process.getgid?.() ?? "";
  const uid = Number(rawUid);
  const gid = Number(rawGid);
  if (!Number.isInteger(uid) || uid < 0 || !Number.isInteger(gid) || gid < 0) {
    return yield* Effect.fail(
      new Error("Installer host UID and GID are invalid"),
    );
  }
  yield* io(() =>
    mkdir(path.dirname(envPath), { recursive: true, mode: 0o750 }),
  );
  const stateDirectories = [
    stateRoot,
    path.join(stateRoot, "backups"),
    path.join(stateRoot, "operations"),
    path.join(stateRoot, "restore"),
  ];
  yield* Effect.all(
    stateDirectories.map((directory) =>
      io(() => mkdir(directory, { recursive: true, mode: 0o750 })),
    ),
    { concurrency: "unbounded" },
  );
  yield* io(() =>
    mkdir(path.join(installRoot, "secrets"), { recursive: true }),
  );
  const recoveryKeyPath = path.join(stateRoot, "backup-recovery-key");
  const existingRecoveryKey = yield* io(() =>
    readFile(recoveryKeyPath, "utf8"),
  ).pipe(
    Effect.map((value) => value.trim()),
    Effect.catch((error) =>
      error?.code === "ENOENT" ? Effect.succeed("") : Effect.fail(error),
    ),
  );
  const defaultPerformance = yield* loadDefaultPerformance();
  const origin = new URL(publicOrigin);
  let recoveryKey = existingRecoveryKey;
  let isNewInstance = false;
  const log = (message) => {
    process.stderr.write(`${message}\n`);
  };
  yield* io(() =>
    changeEnvFile({ envPath, log }, (current) => {
      const currentEnvironment = parseEnvFile(current);
      isNewInstance = !currentEnvironment.JWT_SECRET;
      const credentials = deriveInstanceCredentials(
        {
          ...currentEnvironment,
          ...(existingRecoveryKey
            ? { MEMEX_BACKUP_PASSPHRASE: existingRecoveryKey }
            : {}),
        },
        { generateRoot: true, includeDatabasePassword: true },
      );
      recoveryKey = existingRecoveryKey || credentials.backupPassphrase;

      const kept = (name, fallback) =>
        Object.hasOwn(currentEnvironment, name)
          ? currentEnvironment[name]
          : fallback;
      const keptAll = (values) =>
        Object.fromEntries(
          Object.entries(values).map(([name, value]) => [
            name,
            kept(name, value),
          ]),
        );
      const storageMode = kept("MEMEX_STORAGE_MODE", "local");
      const values = {
        ...(isNewInstance ? defaultPerformance.envVars : {}),
        MEMEX_LAUNCHER_MODE: "self-hosted",
        MEMEX_LAUNCHER_HOME: launcherHome,
        MEMEX_REPO_ROOT: installRoot,
        MEMEX_PUBLIC_PROXY_SITE_ADDRESS: origin.origin,
        ...credentials.instanceSecrets,
        SITE_URL: publicOrigin,
        MEMEX_PUBLIC_ORIGIN: publicOrigin,
        MEMEX_AUTH_MODE: "serve",
        BETTER_AUTH_SECRET: credentials.serviceSecrets.BETTER_AUTH_SECRET,
        MEMEX_AUTH_DATABASE_PASSWORD:
          credentials.serviceSecrets.MEMEX_AUTH_DATABASE_PASSWORD,
        MEMEX_AUTH_GATEWAY_SECRET:
          credentials.serviceSecrets.MEMEX_AUTH_GATEWAY_SECRET,
        MEMEX_PUBLIC_API_URL: publicOrigin,
        MEMEX_WEB_ROOT: currentEnvironment.MEMEX_WEB_ROOT || webRoot,
        MEMEX_INSTANCE_ID: credentials.instanceId,
        MEMEX_INSTANCE_NAME:
          currentEnvironment.MEMEX_INSTANCE_NAME?.trim() ||
          DEFAULT_INSTANCE_NAME,
        MEMEX_ADMIN_EMAILS: kept("MEMEX_ADMIN_EMAILS", ""),
        MEMEX_HOST_UID: String(uid),
        MEMEX_HOST_GID: String(gid),
        MEMEX_BUNDLE_DIR: installRoot,
        MEMEX_STATE_ROOT: stateRoot,
        MEMEX_SERVER_VERSION: release.serverVersion,
        MEMEX_MIN_EXTENSION_VERSION: release.minExtensionVersion,
        MEMEX_MAX_EXTENSION_VERSION: release.maxExtensionVersion,
        MEMEX_RECOMMENDED_EXTENSION_VERSION:
          release.recommendedExtensionVersion,
        MEMEX_SCHEMA_VERSION: release.schemaVersion,
        MEMEX_COMPATIBILITY_RECORD_ID: `${release.serverVersion}:protocol-1`,
        MEMEX_UPDATE_HELP_URL: `${publicOrigin}/dashboard?settings=admin`,
        MEMEX_RELEASE_CHANNEL: kept("MEMEX_RELEASE_CHANNEL", "stable"),
        MEMEX_RELEASE_MANIFEST_URL: release.releaseManifestUrl,
        MEMEX_RELEASE_PUBLIC_KEY_FILE:
          currentEnvironment.MEMEX_RELEASE_PUBLIC_KEY_FILE ||
          path.join(installRoot, "secrets", "memex-release-public-key.pem"),
        MEMEX_RELEASE_KEY_ID: release.releaseKeyId,
        MEMEX_CADDY_SITE_ADDRESS: origin.origin,
        MEMEX_HTTP_PORT: local
          ? String(origin.port || 80)
          : String(origin.protocol === "http:" ? origin.port || 80 : 80),
        MEMEX_HTTPS_PORT: local ? "8443" : String(origin.port || 443),
        MEMEX_EMAIL_AUTH_ENABLED: "true",
        ...keptAll({
          SMTP_ADMIN_EMAIL: "",
          SMTP_HOST: "",
          SMTP_PORT: "",
          SMTP_USER: "",
          SMTP_PASS: "",
          SMTP_SENDER_NAME: "Memex",
          MEMEX_AUTH_REDIRECT_URLS: "",
        }),
        PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_ID: "memex-chatgpt-self-hosted",
        PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_SECRET:
          credentials.serviceSecrets
            .PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_SECRET,
        PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_ID: "memex-claude-self-hosted",
        PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_SECRET:
          credentials.serviceSecrets
            .PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_SECRET,
        PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_ID: "memex-grok-self-hosted",
        PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_SECRET:
          credentials.serviceSecrets.PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_SECRET,
        // Social posts and videos come from memex.garden, paid by the account
        // that the admin connects; a save before that offers the connection.
        ...keptAll(buildFeatureEnvironment({ socialProviderMode: "memex" })),
        OPENROUTER_KEY_ENCRYPTION_KEY:
          credentials.serviceSecrets.OPENROUTER_KEY_ENCRYPTION_KEY,
        AGENT_RUNTIME_INTERNAL_TOKEN:
          credentials.serviceSecrets.AGENT_RUNTIME_INTERNAL_TOKEN,
        PROVIDER_RUNTIME_INTERNAL_TOKEN:
          credentials.serviceSecrets.PROVIDER_RUNTIME_INTERNAL_TOKEN,
        PROVIDER_RUNTIME_ENCRYPTION_KEY:
          credentials.serviceSecrets.PROVIDER_RUNTIME_ENCRYPTION_KEY,
        MEDIA_TRANSCRIPTION_SERVICE_TOKEN:
          credentials.serviceSecrets.MEDIA_TRANSCRIPTION_SERVICE_TOKEN,
        BACKGROUND_WORKER_SERVICE_TOKEN:
          credentials.serviceSecrets.BACKGROUND_WORKER_SERVICE_TOKEN,
        ...buildQdrantEnvironment({
          ...currentEnvironment,
          JWT_SECRET: credentials.all.JWT_SECRET,
        }),
        AI_ACTION_SIGNING_KEY: credentials.serviceSecrets.AI_ACTION_SIGNING_KEY,
        ...keptAll({
          XAI_API_KEY: "",
          MEMEX_MEDIA_TRANSCRIPTION_ENABLED: "false",
          MEMEX_BACKUP_INTERVAL_HOURS: "24",
          MEMEX_BACKUP_RETENTION_COUNT: "7",
        }),
        MEMEX_BACKUP_PASSPHRASE_FILE: recoveryKeyPath,
        MEMEX_STORAGE_MODE: storageMode,
        // An S3 setup saved in Settings stays as it is.
        ...(storageMode === "s3"
          ? {}
          : buildObjectStorageEnvironment(
              {
                storageMode: "local",
                s3Endpoint: "",
                s3Bucket: "",
                s3Region: "",
                s3AccessKeyId: "",
                s3SecretAccessKey: "",
              },
              {
                ...currentEnvironment,
                MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID:
                  credentials.objectStorage.accessKeyId,
                MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY:
                  credentials.objectStorage.secretAccessKey,
              },
            )),
      };
      return updateEnvironment(current, values);
    }),
  );
  const performanceFilename = isNewInstance
    ? yield* writeDefaultPerformance(stateRoot, defaultPerformance)
    : null;
  yield* io(() =>
    writeFile(recoveryKeyPath, `${recoveryKey}\n`, { mode: 0o600 }),
  );
  yield* io(() => chmod(envPath, 0o600));
  yield* Effect.all(
    [
      ...stateDirectories,
      envPath,
      recoveryKeyPath,
      ...(performanceFilename ? [performanceFilename] : []),
    ].map((filePath) => io(() => chown(filePath, uid, gid))),
    { concurrency: "unbounded" },
  );
  return { envPath, publicOrigin };
});

export function writeConfig(options) {
  return Effect.runPromise(writeConfigEffect(options));
}

// True through a symlinked install root too (/opt/memex/current).
const isMainModule = import.meta.main;

if (isMainModule) {
  const { values: flags } = parseArgs({
    options: {
      // Not --env-file: Node itself rejects that flag when the file
      // does not exist yet, even after the script name.
      "env-path": { type: "string" },
      home: { type: "string" },
      "install-root": { type: "string" },
      "state-root": { type: "string" },
      url: { type: "string" },
    },
  });
  if (!flags["env-path"] || !flags.home || !flags["install-root"]) {
    process.stderr.write(
      "Usage: configure.mjs --env-path <path> --home <path> --install-root <path> [--url <origin>]\n",
    );
    process.exit(64);
  }
  try {
    const result = await Effect.runPromise(
      writeConfigEffect({
        envPath: flags["env-path"],
        launcherHome: flags.home,
        installRoot: flags["install-root"],
        stateRoot: flags["state-root"],
        webRoot: process.env.MEMEX_WEB_ROOT,
        publicOrigin: flags.url || DEFAULT_PUBLIC_ORIGIN,
      }),
    );
    process.stdout.write(
      `Wrote Memex configuration for ${result.publicOrigin} to ${result.envPath}\n`,
    );
  } catch (error) {
    process.stderr.write(
      `Memex configuration failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  }
}
